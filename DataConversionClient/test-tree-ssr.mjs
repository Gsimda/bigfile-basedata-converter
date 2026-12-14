// 用真实 ObjectTree.vue + 全部真实表数据做 SSR 渲染复现
// 目的：复现"纯树（MongoDB 直出模式）"的渲染期错误
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, join } from 'node:path'
import { parse, compileScript, compileTemplate } from '@vue/compiler-sfc'
import { createSSRApp, h } from 'vue'
import { renderToString } from '@vue/server-renderer'

const ROOT = dirname(fileURLToPath(import.meta.url))

// 把 SFC 编译成可 import 的 .mjs
function compileSFCToModule(sfcPath, outPath) {
  const { descriptor, errors } = parse(readFileSync(sfcPath, 'utf8'), { filename: sfcPath })
  if (errors.length) throw new Error(`SFC 解析失败: ${errors[0].message}`)
  const script = compileScript(descriptor, { id: 'ssrtest' })
  const tpl = compileTemplate({
    source: descriptor.template.content,
    filename: sfcPath,
    id: 'ssrtest'
  })
  if (tpl.errors.length) throw new Error(`模板编译失败: ${tpl.errors[0]}`)
  const code = [
    tpl.code.replace('export function render', 'function render'),
    script.content.replace('export default', 'const __sfc__ ='),
    '__sfc__.render = render',
    'export default __sfc__'
  ].join('\n')
  writeFileSync(outPath, code)
}

compileSFCToModule(join(ROOT, 'src/components/ObjectTree.vue'), join(ROOT, '.tmp-object-tree.mjs'))
const { default: ObjectTree } = await import(pathToFileURL(join(ROOT, '.tmp-object-tree.mjs')).href)

const RESULT_DIR = 'F:/项目/DataConversionServer/storage/result/3270cdc4dd1091689a8c2b187d34116f'
// 从 manifest 取文件清单（大表会分片，不能写死文件名）
const manifest = JSON.parse(readFileSync(`${RESULT_DIR}/manifest.json`, 'utf8'))
const files = manifest.tables.flatMap(t => t.files.map(f => f.file))

let total = 0
for (const f of files) {
  const records = JSON.parse(readFileSync(`${RESULT_DIR}/${f}`, 'utf8'))
  try {
    // 模拟纯树模式：每条记录一棵根树
    const app = createSSRApp({
      render() {
        return records.map((rec, i) =>
          h(ObjectTree, { nodeKey: `记录 ${i}`, value: rec, depth: 0, key: rec.iid || i }))
      }
    })
    const html = await renderToString(app)
    console.log(`✓ ${f}: ${records.length} 条记录渲染成功（${html.length} 字符）`)
    total += records.length
  } catch (err) {
    console.error(`✗ ${f}: 渲染报错 ->`, err.message)
    console.error(err.stack.split('\n').slice(0, 6).join('\n'))
    process.exit(1)
  }
}
console.log(`== 纯树模式 SSR 复现完成，共 ${total} 条记录，无渲染错误 ==`)
