'use strict'

// SQL dump 解析：状态机切 VALUES（不用正则，避免 JSON 内逗号/引号/括号导致切错）
// 针对 Navicat 风格 INSERT INTO `table` VALUES (...); 每行一条

// SQL 反转义：顺序很重要 —— 先 \\ 再 \" 和 \'（与实测一致）
function unescapeSql(s) {
  return s
    .replace(/\\\\/g, '\\')
    .replace(/\\"/g, '"')
    .replace(/\\'/g, "'")
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
}

// 状态机切分 VALUES 括号内的字段，按"是否在单引号内"区分分隔符
function splitValues(text) {
  const out = []
  let cur = ''
  let inStr = false
  let esc = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (esc) { cur += ch; esc = false; continue }
    if (ch === '\\' && inStr) { cur += ch; esc = true; continue }
    if (ch === "'") { inStr = !inStr; cur += ch; continue }
    if (ch === ',' && !inStr) { out.push(cur.trim()); cur = ''; continue }
    cur += ch
  }
  out.push(cur.trim())
  return out
}

// 从完整 SQL 文本提取全部建表语句的列定义。
// 注意：CREATE TABLE 跨多行，必须在完整文本上匹配，不能逐行调用（逐行永远匹配不到 ) ENGINE）。
function parseAllSchemas(text) {
  const schemas = {}
  const re = /CREATE TABLE\s+`?(\w+)`?\s*\(([\s\S]*?)\)\s*ENGINE/g
  let m
  while ((m = re.exec(text))) {
    const cols = []
    for (const row of m[2].split('\n')) {
      const c = row.trim().match(/^`(\w+)`/)
      if (c && !['PRIMARY', 'KEY', 'UNIQUE', 'INDEX'].includes(c[1].toUpperCase())) {
        cols.push(c[1])
      }
    }
    schemas[m[1]] = cols
  }
  return schemas
}

// 解析单行 CREATE TABLE（保留兼容；多行场景请用 parseAllSchemas）
function parseColumns(line) {
  const m = line.match(/CREATE TABLE\s+`?(\w+)`?\s*\(([\s\S]*?)\)\s*ENGINE/)
  if (!m) return null
  const cols = []
  for (const row of m[2].split('\n')) {
    const c = row.trim().match(/^`(\w+)`/)
    if (c && !['PRIMARY', 'KEY', 'UNIQUE', 'INDEX'].includes(c[1].toUpperCase())) {
      cols.push(c[1])
    }
  }
  return { table: m[1], columns: cols }
}

// 从完整 SQL 文本解析出按表归类的对象数组
// 返回 { tables: { name: rows[] }, schemas }
function parseSqlDump(text) {
  const lines = text.split(/\r?\n/)
  // 关键修复：先对完整文本提取建表列定义（跨行），否则 schemas 恒为空，
  // 所有表退化为单列 'data'，多列表的字段会被静默错配/丢弃。
  const schemas = parseAllSchemas(text)
  const tables = {}

  for (const line of lines) {
    const ins = line.match(/^INSERT INTO\s+`(\w+)`\s+VALUES\s+\((.*)\);\s*$/)
    if (!ins) continue
    const [, table, valuesBody] = ins
    if (!tables[table]) tables[table] = []
    const cols = schemas[table] || ['data']
    const vals = splitValues(valuesBody).slice(0, cols.length)
    const rec = {}
    for (let i = 0; i < cols.length; i++) {
      let raw = vals[i] === undefined ? '' : vals[i]
      if (raw.startsWith("'") && raw.endsWith("'")) raw = raw.slice(1, -1)
      const value = unescapeSql(raw)
      const col = cols[i]
      if (col === 'data') {
        assignDataColumn(rec, value)
      } else {
        rec[col] = value
      }
    }
    tables[table].push(rec)
  }
  return { tables, schemas }
}

// 单行 INSERT 解析（供流式处理单条使用）
function parseInsertLine(line, schemas) {
  const ins = line.match(/^INSERT INTO\s+`(\w+)`\s+VALUES\s+\((.*)\);\s*$/)
  if (!ins) return null
  const [, table, valuesBody] = ins
  const cols = schemas[table] || ['data']
  const vals = splitValues(valuesBody).slice(0, cols.length)
  const rec = {}
  for (let i = 0; i < cols.length; i++) {
    let raw = vals[i] === undefined ? '' : vals[i]
    if (raw.startsWith("'") && raw.endsWith("'")) raw = raw.slice(1, -1)
    const value = unescapeSql(raw)
    const col = cols[i]
    if (col === 'data') {
      assignDataColumn(rec, value)
    } else { rec[col] = value }
  }
  return { table, record: rec }
}

// data 列统一处理：JSON 对象平铺合并进记录（保持既有结构）；
// 数组/标量/非 JSON 保留在 data 键下，避免 Object.assign(rec, 数组)
// 把下标展开成 "0","1",... 的脏字段
function assignDataColumn(rec, value) {
  try {
    const parsed = JSON.parse(value)
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      Object.assign(rec, parsed)
    } else {
      rec.data = parsed
    }
  } catch (_) {
    rec.data = value
  }
}

module.exports = { unescapeSql, splitValues, parseColumns, parseAllSchemas, parseSqlDump, parseInsertLine }
