// Spike 脚本：解压 DSH session 日志，分析 JSONL 结构
import { readFileSync } from 'node:fs'
import { decompress } from 'fzstd'

const file = process.argv[2]
if (!file) {
  console.error('usage: node scripts/spike-session.mjs <session.jsonl.zstd>')
  process.exit(1)
}

const compressed = readFileSync(file)
const jsonl = new TextDecoder().decode(decompress(compressed))
const lines = jsonl.split('\n').filter(Boolean)
console.log('total lines:', lines.length)

const typeCount = {}
const samples = {}
for (const line of lines) {
  let obj
  try {
    obj = JSON.parse(line)
  } catch {
    continue
  }
  const key = obj.type ?? obj.kind ?? obj.event ?? '(unknown)'
  typeCount[key] = (typeCount[key] ?? 0) + 1
  if (!samples[key]) samples[key] = obj
}

console.log('\n=== event type distribution ===')
for (const [k, v] of Object.entries(typeCount).sort((a, b) => b[1] - a[1])) {
  console.log(`${k}: ${v}`)
}

console.log('\n=== first sample per type (truncated 800 chars) ===')
for (const [k, v] of Object.entries(samples)) {
  console.log(`\n--- ${k} ---`)
  console.log(JSON.stringify(v).slice(0, 800))
}