import http from './http'
import axios from 'axios'

// 后端统一响应包：{ code, message, data }
function unwrap(res) {
  const body = res.data
  if (body && typeof body === 'object' && 'code' in body) {
    if (body.code !== 200) {
      const err = new Error(body.message || `业务错误 ${body.code}`)
      err.code = body.code
      err.body = body
      throw err
    }
    return body.data
  }
  return body
}

// ===== 鉴权 =====
export async function apiLogin(username, password) {
  const res = await http.post('/auth/login', { username, password })
  return unwrap(res)
}

export async function apiMe() {
  return unwrap(await http.get('/auth/me'))
}

// ===== 任务 =====
export async function apiTaskStatus(iid) {
  return unwrap(await http.get('/task/status', { params: { iid } }))
}

export async function apiTaskInit(payload) {
  return unwrap(await http.post('/task/init', payload))
}

export async function apiTaskComplete(iid) {
  return unwrap(await http.post('/task/complete', { iid }))
}

export async function apiTaskAbort(iid, reason) {
  return unwrap(await http.post('/task/abort', { iid, reason }))
}

// 分片上传（multipart），超时由安全阀按 RTT 自适应计算后传入
export async function apiUploadChunk({ iid, index, total, blob, timeoutMs }) {
  const form = new FormData()
  form.append('iid', iid)
  form.append('index', String(index))
  form.append('total', String(total))
  form.append('chunk', blob, `chunk_${index}`)
  return unwrap(await http.post('/chunk/upload', form, { timeout: timeoutMs }))
}

export async function apiConvertAcquire(iid, user, wait = false) {
  // 202（转换中）是正常业务状态，不当错误抛
  const res = await http.post('/convert/acquire', { iid, user, wait }, { validateStatus: s => s < 500 })
  const body = res.data
  if (body && body.code === 200) return body.data
  return body && body.data ? body.data : {}
}

export async function apiConvertResult(iid, pasKey) {
  return unwrap(await http.get('/convert/result', { params: { iid, pasKey } }))
}

export async function apiDownloadDone(iid, pasKey) {
  return unwrap(await http.post('/download/done', { iid, pasKey }))
}

// 按清单下载单个结果分片（字节流），超时由安全阀传入
export async function apiDownloadShard({ iid, pasKey, file, timeoutMs }) {
  const res = await http.get('/chunk/download', {
    params: { iid, pasKey, file },
    responseType: 'arraybuffer',
    timeout: timeoutMs
  })
  return new Uint8Array(res.data)
}

// ===== 结果静态放行（决策 2：无 token，不走 http 实例） =====
export async function apiPublicManifest(iid) {
  const res = await axios.get(`/results/${iid}/manifest.json`)
  return res.data
}

// 拉取单张表/单个分片文件（静态放行通道）
export async function apiPublicFile(iid, file) {
  const res = await axios.get(`/results/${iid}/${encodeURIComponent(file)}`)
  return res.data
}
