// 找出一条 str_replace_editor 的 tool/call 样例
import { readFileSync, readdirSync } from 'node:fs'
import { decompress } from 'fzstd'

const root = 'C:/Users/lrx1lx1/.dsh/sessions'
for (const d of readdirSync(root)) {
  for (const s of readdirSync(root + '/' + d)) {
    let t
    try {
      t = new TextDecoder().decode(decompress(readFileSync(root + '/' + d + '/' + s + '/session.jsonl.zstd')))
    } catch { continue }
    const line = t.split('\n').find(l => l.includes('"str_replace_editor"'))
    if (line) {
      console.log(line.slice(0, 700))
      process.exit(0)
    }
  }
}
console.log('not found')