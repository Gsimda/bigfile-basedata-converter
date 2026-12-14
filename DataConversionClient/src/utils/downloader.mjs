// 密钥下载链路（需求文档第五节③）：acquire 领 pasKey → 按清单下载 → done 释放引用
// 下载安全阀与上传一致（合同原文）：
// - 超时基于网络探测自适应（复用 RTT 初值 + 实测耗时滚动校准）
// - 失败进重试队列，单文件上限 n1、任务级上限 n2，超限明确告知网络不佳
// - 断网周期性重探测，恢复后续传
// - acquire 在 converting 时挂起（wait=true），被后端 notify 唤醒后领 pasKey

export const DL_DEFAULTS = {
  n1: 3,
  n2: 8,
  rttFactor: 6,
  maxTimeoutMs: 120000,
  backoffBaseMs: 1000,
  backoffMaxMs: 10000,
  acquirePollMs: 1500 // acquire 返回 202（转换中）时的重试间隔
}

const defaultSleep = ms => new Promise(resolve => setTimeout(resolve, ms))

export function createDownloader(opts) {
  const {
    iid,
    user = 'web',
    acquire,       // async ({ iid, user, wait }) => { pasKey?, manifest?, status?, phase?, timeout? }
    downloadFile,  // async ({ iid, pasKey, file, timeoutMs }) => Uint8Array（失败抛错）
    release,       // async ({ iid, pasKey }) => void（download/done，释放引用）
    probe,
    sleep = defaultSleep,
    pickTables = null,  // 可选：只下载指定表（数组）
    onEvent = () => {},
    n1 = DL_DEFAULTS.n1,
    n2 = DL_DEFAULTS.n2
  } = opts

  const emit = (type, detail = {}) => onEvent({ type, time: Date.now(), ...detail })

  const durations = []
  let rttTimeoutMs = 60000 // 未探测时的保守初值，探测后立即被覆盖

  function currentTimeout() {
    if (!durations.length) return rttTimeoutMs
    const avg = durations.reduce((s, x) => s + x, 0) / durations.length
    return Math.min(Math.max(rttTimeoutMs, Math.ceil(avg * 3)), DL_DEFAULTS.maxTimeoutMs)
  }

  function isNetworkError(err) {
    return !!(err && (err.network === true || err.code === 'ERR_NETWORK' ||
      err.code === 'ECONNRESET' || err.name === 'TypeError' || err.status === 0))
  }

  async function fail(reason) {
    const message = `${reason}。当前网络不佳，请检查网络后重试`
    emit('abort', { reason: message })
    const err = new Error(message)
    err.aborted = true
    throw err
  }

  async function run() {
    // ① 探测定超时初值
    if (probe) {
      try {
        const rtt = await probe()
        const rttMax = Math.max(rtt.rttUpMs, rtt.rttDownMs, 1)
        rttTimeoutMs = Math.min(Math.max(rttMax * DL_DEFAULTS.rttFactor * 2, rttMax * 3), DL_DEFAULTS.maxTimeoutMs)
        emit('probe:done', { rtt, timeoutMs: rttTimeoutMs })
      } catch (err) {
        return fail('下载前网络探测失败')
      }
    }

    // ② acquire：converting 时挂起等待唤醒（wait=true）；202 则轮询重试
    let pasKey = null
    let manifest = null
    for (let round = 0; round < 120; round++) {
      emit('acquire:try', { round })
      const r = await acquire({ iid, user, wait: true })
      if (r.pasKey) {
        pasKey = r.pasKey
        manifest = r.manifest || null
        break
      }
      emit('acquire:wait', { status: r.status, phase: r.phase })
      await sleep(DL_DEFAULTS.acquirePollMs)
    }
    if (!pasKey) return fail('等待转换完成超时')
    emit('acquire:ok', { pasKey: pasKey.slice(0, 6) + '…' })

    // ③ 按 manifest 清单逐文件下载（安全阀同上传）
    let files = []
    for (const t of (manifest ? manifest.tables : [])) {
      if (pickTables && !pickTables.includes(t.table)) continue
      for (const f of t.files) files.push({ table: t.table, file: f.file })
    }
    let taskFailures = 0
    const attempts = new Map()
    const tables = {}

    async function fetchOne(item) {
      try {
        const t0 = Date.now()
        const bytes = await downloadFile({ iid, pasKey, file: item.file, timeoutMs: currentTimeout() })
        durations.push(Date.now() - t0)
        if (durations.length > 5) durations.shift()
        emit('file:ok', { file: item.file })
        return bytes
      } catch (err) {
        attempts.set(item.file, (attempts.get(item.file) || 0) + 1)
        taskFailures++
        emit('file:fail', { file: item.file, error: err.message, taskFailures })
        if (isNetworkError(err)) {
          emit('network:down', { file: item.file })
          let recovered = false
          let waits = 0
          while (taskFailures <= n2) {
            waits++
            await sleep(Math.min(DL_DEFAULTS.backoffBaseMs * waits, DL_DEFAULTS.backoffMaxMs))
            try { await probe(); recovered = true; break } catch (_) {
              taskFailures++
              emit('network:wait', { taskFailures })
            }
          }
          if (recovered) {
            try {
              const t0 = Date.now()
              const bytes = await downloadFile({ iid, pasKey, file: item.file, timeoutMs: currentTimeout() })
              durations.push(Date.now() - t0)
              emit('file:ok', { file: item.file, recovered: true })
              return bytes
            } catch (err2) {
              attempts.set(item.file, (attempts.get(item.file) || 0) + 1)
              taskFailures++
            }
          }
        }
        if ((attempts.get(item.file) || 0) > n1) return null
        return false
      }
    }

    const retryQueue = []
    for (const item of files) {
      const r = await fetchOne(item)
      if (r === false) { retryQueue.push(item); continue }
      if (r === null) return fail(`文件 ${item.file} 下载失败超过 ${n1} 次`)
      if (taskFailures > n2) return fail(`任务级失败超过 ${n2} 次`)
      tables[item.table] = (tables[item.table] || []).concat(parseJson(r))
      emit('progress', { done: Object.keys(tables).length, total: files.length })
    }
    // 顺序轮结束，先清空重试队列
    while (retryQueue.length) {
      const item = retryQueue.shift()
      emit('retry:send', { file: item.file })
      const r = await fetchOne(item)
      if (r === false) { retryQueue.push(item); continue }
      if (r === null) return fail(`文件 ${item.file} 下载失败超过 ${n1} 次`)
      if (taskFailures > n2) return fail(`任务级失败超过 ${n2} 次`)
      tables[item.table] = (tables[item.table] || []).concat(parseJson(r))
    }

    // ④ 全部接收完毕 → done 释放引用（引用计数归零触发 Final）
    emit('release:send')
    await release({ iid, pasKey })
    emit('done', { tables: Object.keys(tables).length })
    return { pasKey, tables }
  }

  return { run }
}

function parseJson(bytes) {
  if (typeof bytes === 'string') return JSON.parse(bytes)
  return JSON.parse(new TextDecoder().decode(bytes))
}
