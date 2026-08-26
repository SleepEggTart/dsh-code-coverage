// 扫描所有 DSH session，统计工具调用并抽取 write 类样例
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { decompress } from 'fzstd'

const root = 'C:/Users/lrx1lx1/.dsh/sessions'
const toolNames = {}
const writeSamples = []
let failCount = 0

// Spike 任务：分析 str_replace_editor 的 arguments 结构
const sreKeySigs = {}   // 参数 key 组合签名 → 次数（判断结构是否统一）
const sreCommands = {}  // command 字段取值分布（判断哪些子命令真正写文件）
const sreSamples = []   // 参数样例（长字符串截断，只看结构）

for (const d of readdirSync(root)) {
  const wd = join(root, d)
  let subs
  try { subs = readdirSync(wd) } catch { continue }
  for (const s of subs) {
    const f = join(wd, s, 'session.jsonl.zstd')
    try { statSync(f) } catch { continue }
    let lines
    try {
      const t = new TextDecoder().decode(decompress(readFileSync(f)))
      lines = t.split('\n').filter(Boolean)
    } catch (e) {
      failCount++
      console.log('FAIL', f, e.message)
      continue
    }
    for (const l of lines) {
      let o
      try { o = JSON.parse(l) } catch { continue }
      if (o.type === 'tool/call') {
        const tn = o.data?.name ?? '?'
        toolNames[tn] = (toolNames[tn] || 0) + 1
        if (/write|edit|patch|apply/i.test(tn) && writeSamples.length < 3) {
          writeSamples.push({ session: s, tool: tn, args: String(o.data?.arguments).slice(0, 400) })
        }
        // 解析 str_replace_editor 参数：key 组合 + command 分布 + 截断样例
        if (tn === 'str_replace_editor') {
          let args = null
          try { args = JSON.parse(o.data?.arguments ?? '{}') } catch {}
          if (args && typeof args === 'object') {
            const sig = Object.keys(args).sort().join(',')
            sreKeySigs[sig] = (sreKeySigs[sig] || 0) + 1
            if (args.command != null) {
              const cmd = String(args.command)
              sreCommands[cmd] = (sreCommands[cmd] || 0) + 1
            }
            if (sreSamples.length < 6) {
              const trunc = {}
              for (const [k, v] of Object.entries(args)) {
                trunc[k] = typeof v === 'string'
                  ? (v.length > 120 ? `${v.slice(0, 120)}…(共${v.length}字符)` : v)
                  : v
              }
              sreSamples.push({ session: s.slice(0, 16), args: trunc })
            }
          }
        }
      }
    }
  }
}

console.log('=== 工具名统计 ===')
console.log(JSON.stringify(toolNames, null, 1))
console.log('=== write 类样例 ===')
console.log(JSON.stringify(writeSamples, null, 1))
console.log('=== str_replace_editor 参数 key 组合 ===')
console.log(JSON.stringify(sreKeySigs, null, 1))
console.log('=== str_replace_editor command 取值分布 ===')
console.log(JSON.stringify(sreCommands, null, 1))
console.log('=== str_replace_editor 参数样例（长字符串已截断） ===')
console.log(JSON.stringify(sreSamples, null, 1))
console.log('failCount:', failCount)