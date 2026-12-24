import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { decompress } from 'fzstd'
import { pathToFileURL } from 'node:url'
import { C8Runner } from '../../../../../dist/index.js'

// 只对实验夹具的平铺 JS 文件进行比对。目标不含源码。
export function source(file) {
  if (!/^[a-z]+\.js$/.test(file) || !existsSync(file)) throw Error('scope')
  return readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
}

export function target(file, lines) {
  return { file, lines, digest: createHash('sha256').update(source(file)).digest('hex') }
}

// 在检查时反向重放模型可见的成功编辑。重复片段无法确定位置。
export function reconstruct(edits) {
  if (!edits?.length) throw Error('scope')
  const file = edits[0].file_path
  const rows = source(file).split('\n')
  const lines = new Set()
  for (const e of [...edits].reverse()) {
    if (e.file_path !== file || e.replace_all) throw Error('scope')
    if (e.create && edits.length === 1 && rows.length === 2 && e.content === source(file)) {
      return target(file, [1])
    }
    if (!e.new_string || !e.old_string || e.new_string.includes('\n') || e.old_string.includes('\n')) {
      throw Error('scope')
    }
    const index = rows.indexOf(e.new_string)
    if (index < 0 || rows.lastIndexOf(e.new_string) !== index) throw Error('scope')
    rows[index] = e.old_string
    lines.add(index + 1)
  }
  const current = source(file).split('\n')
  const changed = [...lines].filter(n => rows[n - 1] !== current[n - 1]).sort((a, b) => a - b)
  if (!changed.length) throw Error('scope')
  return target(file, changed)
}

// 实验专用。仅在测试驱动显式选择时读取夹具内的会话，禁止搜索真实用户目录。
function fromLabLog() {
  const path = resolve(process.env.DSH_SESSION_JSONL ?? '')
  if (!path.startsWith(resolve('sessions') + sep) || !process.env.DSH_SESSION_ID) throw Error('scope')
  const file = 'price.js'
  const events = Buffer.from(decompress(readFileSync(path))).toString('utf8').trim().split('\n').map(JSON.parse)
  const last = events.findLastIndex(e => e.type === 'turn/end' && e.data.reason.kind === 'completed')
  const first = events.findLastIndex((e, i) => i < last && e.type === 'turn/start')
  if (first < 0) throw Error('scope')
  const results = events.slice(first + 1, last).filter(e => e.type === 'tool/result' && e.data.message.content[0].isError === false)
  if (!results.length || results.some(e => !e.data.meta?.diffs?.length)) throw Error('scope')
  const rows = source(file).split('\n')
  const current = [...rows]
  for (const { path, oldText, newText } of results.flatMap(e => e.data.meta.diffs).reverse()) {
    if (path !== file || oldText == null || !newText) throw Error('scope')
    const oldRows = oldText.split('\n')
    const after = newText.split('\n')
    if (oldRows.length !== after.length) throw Error('scope')
    const positions = rows.flatMap((_, i) => after.every((v, j) => v === rows[i + j]) ? [i] : [])
    if (positions.length !== 1) throw Error('scope')
    rows.splice(positions[0], after.length, ...oldRows)
  }
  const changed = rows.flatMap((v, i) => v !== current[i] ? [i + 1] : [])
  if (!changed.length) throw Error('scope')
  return target(file, changed)
}

export async function check(input) {
  try {
    const t = input.target ?? (input.labLog ? fromLabLog() : reconstruct(input.edits))
    const unchanged = () => target(t.file, t.lines).digest === t.digest
    if (!unchanged()) return { status: 'stale' }
    const result = await new C8Runner('node --test suite.test.js').run(process.cwd())
    if (!unchanged()) return { status: 'stale' }
    const cov = result.files.get(t.file)
    // 仅在每行都可统计的合成样例上使用总行数，不能推广到稀疏映射。
    if (!cov || cov.totalLines !== source(t.file).trimEnd().split('\n').length ||
        !t.lines.length || t.lines.some(n => !Number.isInteger(n) || n < 1 || n > cov.totalLines)) {
      return { status: 'unmeasured' }
    }
    return { status: 'ok', target: t, missing: t.lines.filter(n => cov.uncoveredLineNumbers.includes(n)) }
  } catch (error) {
    return { status: error.message === 'scope' ? 'unknown' : 'failed' }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const result = await check(JSON.parse(readFileSync(0, 'utf8').replace(/^\uFEFF/, '')))
  console.log(JSON.stringify(result))
  if (result.status !== 'ok') process.exitCode = 1
}
