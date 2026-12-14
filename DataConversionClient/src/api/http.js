import axios from 'axios'

// 双 token http 客户端：
// - 请求自动携带 access token（Authorization: Bearer）
// - 401 时用 refresh token 换发 access，单飞（并发请求共享一次刷新），重试原请求
// - 刷新失败：清空凭证，回登录页
//
// 注意：store 模块也 import 本文件，不能在模块顶层 useAuthStore()，
// 令牌读写走 localStorage 直读，store 只做状态镜像。

const ACCESS_KEY = 'bf_access_token'
const REFRESH_KEY = 'bf_refresh_token'

export function getAccessToken() {
  return localStorage.getItem(ACCESS_KEY) || ''
}

export function getRefreshToken() {
  return localStorage.getItem(REFRESH_KEY) || ''
}

export function setTokens(access, refresh) {
  if (access) localStorage.setItem(ACCESS_KEY, access)
  if (refresh) localStorage.setItem(REFRESH_KEY, refresh)
}

export function clearTokens() {
  localStorage.removeItem(ACCESS_KEY)
  localStorage.removeItem(REFRESH_KEY)
}

const http = axios.create({
  baseURL: '/api',
  timeout: 30000
})

http.interceptors.request.use(config => {
  const token = getAccessToken()
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})

// 刷新单飞：并发 401 只触发一次 /auth/refresh
let refreshing = null

async function refreshAccessToken() {
  if (!refreshing) {
    const refreshToken = getRefreshToken()
    refreshing = axios.post('/api/auth/refresh', { refreshToken })
      .then(res => {
        const data = res.data && res.data.data
        if (!data || !data.accessToken) throw new Error('refresh 响应缺少 accessToken')
        setTokens(data.accessToken, data.refreshToken || refreshToken)
        return data.accessToken
      })
      .finally(() => { refreshing = null })
  }
  return refreshing
}

http.interceptors.response.use(
  res => res,
  async err => {
    const original = err.config || {}
    const status = err.response && err.response.status
    // 登录/刷新接口自身的 401 不再续签，直接抛出
    const isAuthApi = /\/auth\/(login|refresh)$/.test(original.url || '')
    if (status === 401 && !original.__retried && !isAuthApi) {
      original.__retried = true
      try {
        const token = await refreshAccessToken()
        original.headers = Object.assign({}, original.headers, { Authorization: `Bearer ${token}` })
        return http(original)
      } catch (refreshErr) {
        clearTokens()
        if (window.location.hash !== '#/login') window.location.hash = '#/login'
        return Promise.reject(refreshErr)
      }
    }
    return Promise.reject(err)
  }
)

export default http
