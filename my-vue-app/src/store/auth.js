import { defineStore } from 'pinia'
import { apiLogin, apiMe } from '../api'
import { getAccessToken, setTokens, clearTokens } from '../api/http'

// 鉴权状态：token 持久化在 localStorage，store 做内存镜像
export const useAuthStore = defineStore('auth', {
  state: () => ({
    user: null,
    loggedIn: !!getAccessToken()
  }),
  actions: {
    async login(username, password) {
      const data = await apiLogin(username, password)
      setTokens(data.accessToken, data.refreshToken)
      this.loggedIn = true
      this.user = data.user || { username }
      return data
    },
    async fetchMe() {
      this.user = await apiMe()
      return this.user
    },
    logout() {
      clearTokens()
      this.user = null
      this.loggedIn = false
    }
  }
})
