import { defineStore } from 'pinia'
import { apiConvertAcquire, apiDownloadShard, apiDownloadDone } from '../api'
import { createDownloader } from '../utils/downloader.mjs'

// 密钥下载 store：acquire 领 pasKey → 按清单下载 → done 释放引用
export const useDownloadStore = defineStore('download', {
  state: () => ({
    phase: 'idle',   // idle / acquiring / downloading / done / error
    iid: '',
    events: [],
    summary: [],     // [{ table, records }]
    error: ''
  }),
  actions: {
    log(e) {
      this.events.push(e)
      if (this.events.length > 300) this.events.shift()
    },
    async start(iid, pickTables = null) {
      this.phase = 'acquiring'
      this.iid = iid
      this.events = []
      this.summary = []
      this.error = ''

      const downloader = createDownloader({
        iid,
        user: 'web-user',
        pickTables,
        acquire: ({ iid: id, user, wait }) => apiConvertAcquire(id, user, wait),
        downloadFile: p => apiDownloadShard(p),
        release: ({ iid: id, pasKey }) => apiDownloadDone(id, pasKey),
        probe: async () => {
          const t0 = performance.now()
          await fetch(`/health?_=${Date.now()}`)
          const ms = Math.round(performance.now() - t0)
          return { rttUpMs: ms, rttDownMs: ms }
        },
        onEvent: e => {
          this.log(e)
          if (e.type === 'acquire:ok') this.phase = 'downloading'
        }
      })

      try {
        const { tables } = await downloader.run()
        this.summary = Object.entries(tables).map(([table, records]) => ({ table, records: records.length }))
        this.phase = 'done'
      } catch (err) {
        this.phase = 'error'
        this.error = err.message || '下载失败'
      }
    }
  }
})
