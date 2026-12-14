<template>
  <div class="upload">
    <h2>分片上传</h2>

    <div class="pick">
      <input type="file" @change="onFile" :disabled="running" />
      <button @click="onStart" :disabled="!file || running">{{ running ? '上传中…' : '开始上传' }}</button>
    </div>
    <p v-if="file" class="muted">
      {{ file.name }} · {{ (file.size / 1024 / 1024).toFixed(1) }}MB · {{ store.progress.total }} 片（2MB/片）
    </p>

    <div v-if="store.phase === 'hashing'" class="bar">
      <div class="fill hash" :style="{ width: hashPct + '%' }"></div>
      <span class="pct">计算全文件 MD5（权威 iid）：{{ store.hashProgress.done }}/{{ store.hashProgress.total }}</span>
    </div>

    <div v-if="store.rtt" class="probe">
      网络探测：上行 {{ store.rtt.rttUpMs }}ms / 下行 {{ store.rtt.rttDownMs }}ms
      → 单分片超时自适应为 {{ store.timeoutMs }}ms（非写死）
    </div>

    <div v-if="store.progress.total && store.phase !== 'hashing'" class="bar">
      <div class="fill" :style="{ width: pct + '%' }"></div>
      <span class="pct">{{ store.progress.sent }}/{{ store.progress.total }}（{{ pct }}%）</span>
    </div>

    <p v-if="store.phase === 'instant'" class="ok">
      秒传命中：文件已存在，iid = {{ store.resultIid }}（未重复上传）
    </p>
    <p v-if="store.phase === 'busy'" class="ok">
      任务已存在（{{ store.resultIid }}），后端处理中/已就绪，按合同转入下载流程
    </p>
    <p v-if="store.phase === 'done'" class="ok">
      上传完成，权威 iid = {{ store.resultIid }}，可前往
      <router-link to="/old">旧视图</router-link> 查看数据
    </p>
    <p v-if="store.phase === 'error'" class="err">{{ store.error }}</p>

    <!-- 密钥下载（需求文档第五节③） -->
    <div v-if="['done', 'instant', 'busy'].includes(store.phase)" class="dl">
      <button @click="onDownload" :disabled="dlRunning">
        {{ dlRunning ? '下载中…' : '领取密钥并下载转换结果' }}
      </button>
      <span v-if="download.phase === 'done'" class="ok">
        下载完成：{{ download.summary.map(s => `${s.table}(${s.records})`).join('、') }}
      </span>
      <span v-if="download.phase === 'error'" class="err">{{ download.error }}</span>
    </div>

    <div v-if="store.events.length" class="log">
      <div v-for="(e, i) in shownEvents" :key="i" :class="['ev', e.type.split(':')[0]]">
        {{ fmtEvent(e) }}
      </div>
    </div>

    <p><router-link to="/">返回工作台</router-link></p>
  </div>
</template>

<script>
import { useUploadStore } from '../store/upload'
import { useDownloadStore } from '../store/download'

export default {
  name: 'UploadView',
  data() {
    return {
      file: null,
      store: useUploadStore(),
      download: useDownloadStore()
    }
  },
  computed: {
    running() {
      return ['hashing', 'probing', 'uploading'].includes(this.store.phase)
    },
    dlRunning() {
      return ['acquiring', 'downloading'].includes(this.download.phase)
    },
    pct() {
      const { sent, total } = this.store.progress
      return total ? Math.round(sent / total * 100) : 0
    },
    hashPct() {
      const { done, total } = this.store.hashProgress
      return total ? Math.round(done / total * 100) : 0
    },
    shownEvents() {
      return this.store.events.slice(-60)
    }
  },
  methods: {
    onFile(e) {
      this.file = e.target.files[0] || null
    },
    onStart() {
      if (this.file) this.store.start(this.file)
    },
    onDownload() {
      if (this.store.resultIid) this.download.start(this.store.resultIid)
    },
    fmtEvent(e) {
      const t = new Date(e.time).toLocaleTimeString()
      switch (e.type) {
        case 'prepare:start': return `${t} 开始计算全文件 MD5…`
        case 'prepare:done': return `${t} 指纹完成：md5=${(e.md5 || '').slice(0, 12)}…`
        case 'busy': return `${t} 命中已有任务（${e.status}/${e.phase || '-'}），转下载`
        case 'probe:start': return `${t} 开始网络探测…`
        case 'probe:done': return `${t} 探测完成：上行 ${e.rtt.rttUpMs}ms / 下行 ${e.rtt.rttDownMs}ms，超时 ${e.timeoutMs}ms`
        case 'chunk:ok': return `${t} 分片 ${e.index} 上传成功${e.recovered ? '（断网恢复后）' : ''}`
        case 'chunk:skip': return `${t} 分片 ${e.index} 已存在，跳过（断点续传）`
        case 'chunk:fail': return `${t} 分片 ${e.index} 失败（${e.error}），进重试队列`
        case 'chunk:exceeded': return `${t} 分片 ${e.index} 重试超限`
        case 'retry:send': return `${t} 重试队列补传分片 ${e.index}（队列剩 ${e.queued}）`
        case 'network:down': return `${t} 检测到断网，进入恢复等待…`
        case 'network:wait': return `${t} 网络未恢复，继续探测…`
        case 'complete:send': return `${t} 重试队列已空，发送"传输完毕"`
        case 'instant': return `${t} 秒传命中`
        case 'done': return `${t} 完成，iid=${e.iid}`
        case 'abort': return `${t} 终止：${e.reason}`
        default: return `${t} ${e.type}`
      }
    }
  }
}
</script>

<style scoped>
.upload { max-width: 860px; margin: 24px auto; padding: 0 16px; }
.pick { display: flex; gap: 12px; align-items: center; }
.muted { color: #888; font-size: 12px; }
.probe { background: #eef4ff; padding: 8px 12px; margin: 12px 0; font-size: 13px; }
.bar { position: relative; height: 22px; background: #eee; margin: 12px 0; }
.fill { height: 100%; background: #0969da; transition: width .2s; }
.fill.hash { background: #6f42c1; }
.dl { margin: 12px 0; display: flex; gap: 12px; align-items: center; }
.pct { position: absolute; inset: 0; text-align: center; font-size: 12px; line-height: 22px; }
.ok { color: #1a7f37; }
.err { color: #c0392b; }
.log { border: 1px solid #e1e4e8; max-height: 280px; overflow: auto; padding: 8px; font-family: Consolas, monospace; font-size: 12px; }
.ev { line-height: 1.6; }
.ev.network, .ev.abort { color: #c0392b; }
.ev.retry, .ev.chunk { color: #555; }
</style>
