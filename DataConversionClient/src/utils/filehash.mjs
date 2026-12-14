// 文件指纹：全文件 MD5（权威 iid）+ 三块采样 hash（秒传预判）
// 增量计算，20MB 约几十毫秒；与后端 hasher.sampleHash 同构：
// sampleHash = md5( String(size) + ':' + head(64KB) + mid(64KB) + tail(64KB) )
import SparkMD5 from 'spark-md5'

export const SAMPLE_WINDOW = 64 * 1024

export async function hashFile(file, { chunkSize = 2 * 1024 * 1024, sampleWindow = SAMPLE_WINDOW, onProgress } = {}) {
  // 全文件增量 MD5
  const spark = new SparkMD5.ArrayBuffer()
  const total = Math.ceil(file.size / chunkSize)
  for (let i = 0; i < total; i++) {
    const blob = file.slice(i * chunkSize, Math.min((i + 1) * chunkSize, file.size))
    spark.append(await blob.arrayBuffer())
    if (onProgress) onProgress({ done: i + 1, total })
  }
  const md5 = spark.end()

  // 三块采样（头/中/尾，size 参与，防不同大小文件碰撞）
  const size = file.size
  const w = sampleWindow
  const head = file.slice(0, Math.min(w, size))
  const midStart = Math.max(0, Math.floor(size / 2) - Math.floor(w / 2))
  const mid = file.slice(midStart, Math.min(size, midStart + w))
  const tail = file.slice(Math.max(0, size - w), size)

  const sample = new SparkMD5.ArrayBuffer()
  sample.append(new TextEncoder().encode(`${size}:`).buffer)
  sample.append(await head.arrayBuffer())
  sample.append(await mid.arrayBuffer())
  sample.append(await tail.arrayBuffer())

  return { md5, sampleHash: sample.end() }
}
