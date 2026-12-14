// 分片上传安全阀（需求文档第五节②，行为边界按合同实现）：
// - 传输前网络探测（上下行 RTT），单分片超时 = f(RTT, 分片大小) 自适应，不写死秒数
// - 顺序轮发送；失败分片进重试队列
// - 单分片重试上限 n1、任务级失败上限 n2，超限终止并明确告知用户网络不佳
// - 顺序轮结束后先检查重试队列，为空才发"传输完毕"（用户明确补充，必须遵守）
// - 断网（网络层错误）进入恢复等待：周期性重新探测，恢复后继续；累计超 n2 放弃
// - 断点续传：init 返回 uploadedChunks，已传分片直接跳过
//
// 纯 JS 无框架依赖，依赖全部注入（init/uploadChunk/complete/abort/probe/sleep），
// 供 node 直接做故障注入测试。

export const DEFAULTS = {
  chunkSize: 2 * 1024 * 1024,
  n1: 3,           // 单分片重试上限
  n2: 8,           // 任务级失败上限
  rttFactor: 6,    // 超时基数 = RTT 上限 × rttFactor（按分片 MB 数线性放大）
  maxTimeoutMs: 120000,
  backoffBaseMs: 1000,   // 断网恢复等待基数（随失败数线性增长）
  backoffMaxMs: 10000
}

const defaultSleep = ms => new Promise(resolve => setTimeout(resolve, ms))

export function createUploader(opts) {
  const {
    file,
    chunkSize = DEFAULTS.chunkSize,
    n1 = DEFAULTS.n1,
    n2 = DEFAULTS.n2,
    init,          // async ({ fileSize, chunkTotal }) => { iid, uploadedChunks?, instant? }
    uploadChunk,   // async ({ iid, index, total, blob, timeoutMs }) => void，失败抛错
    complete,      // async (iid) => result
    abort,         // async (iid, reason) => void
    probe,         // async () => { rttUpMs, rttDownMs }，断网时应抛错
    prepare,       // 可选：init 前的准备（如算全文件 MD5 + 采样 hash），返回对象并入 init 入参
    sleep = defaultSleep,
    onEvent = () => {}
  } = opts

  if (!file || typeof file.size !== 'number' || typeof file.slice !== 'function') {
    throw new Error('file 必须提供 size 与 slice(start, end)')
  }

  const total = Math.ceil(file.size / chunkSize)
  const emit = (type, detail = {}) => onEvent({ type, time: Date.now(), ...detail })

  // 自适应超时：由实测 RTT 推导初值，不写死秒数；
  // 再用成功分片的实测传输耗时滚动校准（RTT 只反映延迟，不反映带宽，
  // 局域网 RTT≈1ms 时纯 RTT 公式会把超时压得过小）
  function adaptiveTimeout(rtt) {
    const rttMax = Math.max(rtt.rttUpMs, rtt.rttDownMs, 1)
    const mb = Math.max(1, chunkSize / (1024 * 1024))
    const t = Math.ceil(rttMax * DEFAULTS.rttFactor * mb)
    return Math.min(Math.max(t, rttMax * 3), DEFAULTS.maxTimeoutMs)
  }

  const durations = [] // 最近成功分片的传输耗时（保留 5 个滚动窗口）
  let rttTimeoutMs = 0

  function currentTimeout() {
    if (!durations.length) return rttTimeoutMs
    const avg = durations.reduce((s, x) => s + x, 0) / durations.length
    return Math.min(Math.max(rttTimeoutMs, Math.ceil(avg * 3)), DEFAULTS.maxTimeoutMs)
  }

  function recordDuration(ms) {
    durations.push(ms)
    if (durations.length > 5) durations.shift()
  }

  function isNetworkError(err) {
    return !!(err && (err.network === true || err.code === 'ERR_NETWORK' ||
      err.code === 'ECONNRESET' || err.name === 'TypeError' || err.status === 0))
  }

  async function fail(iid, reason) {
    const message = `${reason}。当前网络不佳，请检查网络后重新上传`
    emit('abort', { reason: message })
    try { await abort(iid, message) } catch (_) { /* 终止请求本身失败也照常抛出 */ }
    const err = new Error(message)
    err.aborted = true
    throw err
  }

  async function run() {
    // ① 传输前网络探测（上下行 RTT）
    emit('probe:start')
    let rtt
    try {
      rtt = await probe()
    } catch (err) {
      emit('probe:fail')
      throw Object.assign(new Error('网络探测失败：当前网络不佳，请检查网络后重新上传'), { cause: err })
    }
    const timeoutMs = adaptiveTimeout(rtt)
    rttTimeoutMs = timeoutMs
    emit('probe:done', { rtt, timeoutMs })

    // ② 首次传输：元信息核对（可先做指纹准备，如全文件 MD5）
    let prepared = {}
    if (prepare) {
      emit('prepare:start')
      prepared = await prepare()
      emit('prepare:done', { md5: prepared.md5 })
    }
    const meta = await init({ fileSize: file.size, chunkTotal: total, ...prepared })
    // 秒传命中：直接转入下载
    if (meta.instant) {
      emit('instant', { iid: meta.iid })
      return { instant: true, iid: meta.iid, manifest: meta.manifest }
    }
    // 需求文档⑤①：命中已有任务（非 Initial）→ 前端据状态转入下载，
    // 不得再发 complete（会 409 状态冲突）
    if (meta.status && meta.status !== 'Initial') {
      emit('busy', { iid: meta.iid, status: meta.status, phase: meta.phase })
      return { instant: false, busy: true, iid: meta.iid, status: meta.status, phase: meta.phase }
    }
    const iid = meta.iid
    const uploaded = new Set(meta.uploadedChunks || [])

    // ③ 顺序轮 + 失败进重试队列
    const retryQueue = []
    const attempts = new Map() // index -> 已失败次数
    let taskFailures = 0

    // 返回 true=成功，false=待重试，null=单分片超限（不可恢复）
    async function send(index) {
      const blob = file.slice(index * chunkSize, Math.min((index + 1) * chunkSize, file.size))
      try {
        const t0 = Date.now()
        await uploadChunk({ iid, index, total, blob, timeoutMs: currentTimeout() })
        recordDuration(Date.now() - t0)
        emit('chunk:ok', { index, timeoutMs: currentTimeout() })
        return true
      } catch (err) {
        attempts.set(index, (attempts.get(index) || 0) + 1)
        taskFailures++
        emit('chunk:fail', { index, error: err.message, taskFailures })

        // 断网恢复：周期性重新探测，恢复后原地重发；累计超 n2 放弃
        if (isNetworkError(err)) {
          emit('network:down', { index, taskFailures })
          let recovered = false
          let waits = 0
          while (taskFailures <= n2) {
            waits++
            await sleep(Math.min(DEFAULTS.backoffBaseMs * waits, DEFAULTS.backoffMaxMs))
            try {
              await probe()
              recovered = true
              break
            } catch (_) {
              taskFailures++
              emit('network:wait', { index, taskFailures })
            }
          }
          if (recovered) {
            try {
              const t0 = Date.now()
              await uploadChunk({ iid, index, total, blob, timeoutMs: currentTimeout() })
              recordDuration(Date.now() - t0)
              emit('chunk:ok', { index, recovered: true, timeoutMs: currentTimeout() })
              return true
            } catch (err2) {
              attempts.set(index, (attempts.get(index) || 0) + 1)
              taskFailures++
              emit('chunk:fail', { index, error: err2.message, taskFailures })
            }
          }
        }

        if ((attempts.get(index) || 0) > n1) {
          emit('chunk:exceeded', { index, attempts: attempts.get(index) })
          return null
        }
        return false
      }
    }

    for (let i = 0; i < total; i++) {
      if (uploaded.has(i)) {
        emit('chunk:skip', { index: i })
        continue
      }
      const r = await send(i)
      if (r === false) retryQueue.push(i)
      if (r === null) return fail(iid, `分片 ${i} 失败超过单分片重试上限（${n1} 次）`)
      if (taskFailures > n2) return fail(iid, `任务级失败超过上限（${n2} 次）`)
      emit('progress', { sent: i + 1, total, queued: retryQueue.length })
    }

    // ④ 顺序轮结束 —— 先检查重试队列，为空才发"传输完毕"
    while (retryQueue.length > 0) {
      const index = retryQueue.shift()
      emit('retry:send', { index, queued: retryQueue.length })
      const r = await send(index)
      if (r === false) retryQueue.push(index)
      if (r === null) return fail(iid, `分片 ${index} 失败超过单分片重试上限（${n1} 次）`)
      if (taskFailures > n2) return fail(iid, `任务级失败超过上限（${n2} 次）`)
    }

    // ⑤ 重试队列已空 —— 传输完毕，通知后端合并
    emit('complete:send')
    const result = await complete(iid)
    const finalIid = result && result.iid ? result.iid : iid
    emit('done', { iid: finalIid, result })
    return { instant: false, iid: finalIid, result }
  }

  return { run, total, chunkSize }
}
