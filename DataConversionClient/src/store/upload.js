import { defineStore } from 'pinia'
import axios from 'axios'
import http from '../api/http'
import { apiTaskInit, apiTaskComplete, apiTaskAbort, apiUploadChunk } from '../api'
import { createUploader } from '../utils/uploader.mjs'
import { hashFile } from '../utils/filehash.mjs'

// 上传 store：把安全阀 uploader 接到真实后端
export const useUploadStore = defineStore('upload', {
  state: () => ({
    phase: 'idle',   // idle / hashing / probing / uploading / done / instant / busy / error
    fileName: '',
    hashProgress: { done: 0, total: 0 },
    progress: { sent: 0, total: 0 },
    rtt: null,
    timeoutMs: 0,
    events: [],
    resultIid: '',
    error: ''
  }),
  actions: {
    log(e) {
      this.events.push(e)
      if (this.events.length > 300) this.events.shift()
    },

    // 网络探测：下行 GET /health ×3；上行 POST 小 body ×2（400 也算到达）
    async probe() {
      const downs = []
      for (let i = 0; i < 3; i++) {
        const t0 = performance.now()
        await axios.get(`/health?_=${Date.now()}_${i}`)
        downs.push(performance.now() - t0)
      }
      const ups = []
      for (let i = 0; i < 2; i++) {
        const t0 = performance.now()
        try {
          await http.post('/auth/refresh', {})
        } catch (e) {
          if (!e.response) throw e // 无响应 = 网络层故障，向外抛
        }
        ups.push(performance.now() - t0)
      }
      const avg = a => a.reduce((s, x) => s + x, 0) / a.length
      return { rttUpMs: Math.round(avg(ups)), rttDownMs: Math.round(avg(downs)) }
    },

    async start(file) {
      this.phase = 'hashing'
      this.error = ''
      this.events = []
      this.resultIid = ''
      this.fileName = file.name
      this.hashProgress = { done: 0, total: Math.ceil(file.size / (2 * 1024 * 1024)) }
      this.progress = { sent: 0, total: Math.ceil(file.size / (2 * 1024 * 1024)) }

      const uploader = createUploader({
        file,
        // 权威 iid：全文件 MD5 增量计算（决策 1），sampleHash 仅预判
        prepare: async () => {
          const h = await hashFile(file, {
            onProgress: p => { this.hashProgress = p }
          })
          this.phase = 'probing'
          return h
        },
        init: p => apiTaskInit(p),
        uploadChunk: c => apiUploadChunk(c),
        complete: iid => apiTaskComplete(iid),
        abort: (iid, reason) => apiTaskAbort(iid, reason),
        probe: () => this.probe(),
        onEvent: e => {
          this.log(e)
          if (e.type === 'probe:done') {
            this.rtt = e.rtt
            this.timeoutMs = e.timeoutMs
            this.phase = 'uploading'
          }
          if (e.type === 'progress') {
            this.progress = { sent: e.sent, total: e.total }
          }
        }
      })

      try {
        const r = await uploader.run()
        this.resultIid = r.iid
        this.phase = r.instant ? 'instant' : (r.busy ? 'busy' : 'done')
      } catch (err) {
        this.phase = 'error'
        this.error = err.message || '上传失败'
      }
    }
  }
})
