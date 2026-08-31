import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DshSessionAttribution } from '../src/core/attribution/dsh-session.js'
import { toRelativeKey } from '../src/core/types.js'
import { makeFakeDsh } from './helpers/fake-dsh.js'

const fixturesDir = path.dirname(fileURLToPath(import.meta.url))

describe('toRelativeKey 路径归一化', () => {
  // 用当前平台真实路径构造，避免 CI（Linux）上 path.resolve('C:', ...) 解析成 cwd 子路径导致测试输入失效
  const isWin = process.platform === 'win32'
  // 平台原生分隔符构造：Windows 用盘符反斜杠，Linux/macOS 用根路径正斜杠
  const root = isWin ? 'C:\\proj' : '/proj'
  const join = (...parts: string[]) => (isWin ? parts.join('\\') : parts.join('/'))
  const outside = isWin ? 'C:\\other' : '/other'

  it('绝对路径 → 项目根相对小写正斜杠', () => {
    expect(toRelativeKey(root, join(root, 'src', 'Foo.JS'))).toBe('src/foo.js')
  })
  it('项目外路径返回 null', () => {
    expect(toRelativeKey(root, join(outside, 'x.js'))).toBeNull()
  })
  it('项目根本身返回 null', () => {
    expect(toRelativeKey(root, root)).toBeNull()
  })
  it('子目录深层嵌套路径正确归一化', () => {
    expect(toRelativeKey(root, join(root, 'src', 'components', 'ui', 'Button.TSX'))).toBe(
      'src/components/ui/button.tsx',
    )
  })
  it('空路径返回 null', () => {
    expect(toRelativeKey(root, '')).toBeNull()
  })
  it('相对路径（无盘符/无根）可能被解析为项目内或外，不崩溃', () => {
    // 不应抛异常
    const result = toRelativeKey(root, join('relative', 'path', 'x.js'))
    expect(result === null || typeof result === 'string').toBe(true)
  })
  it('路径分隔符统一为正斜杠', () => {
    const result = toRelativeKey(root, join(root, 'a', 'b', 'c.ts'))
    expect(result).not.toContain('\\')
  })
  it('.. 开头的文件名（如 ..foo）不被误判为项目外', () => {
    // rel.startsWith('..') 会把 ..foo.js 误判为项目外，正确判断应基于路径段
    expect(toRelativeKey(root, join(root, '..foo.js'))).toBe('..foo.js')
  })
})

describe('DshSessionAttribution 归因', () => {
  const projectRoot = path.resolve(fixturesDir, 'fixtures', 'fake-project')
  let dshRoot: string
  let cleanup: () => void

  beforeAll(() => {
    const fake = makeFakeDsh(projectRoot)
    dshRoot = fake.dshRoot
    cleanup = fake.cleanup
  })
  afterAll(() => cleanup())

  it('write/edit 写过的 JS 文件被归因为 AI 文件', async () => {
    const result = await new DshSessionAttribution(dshRoot).attribute(projectRoot)
    expect(result.files.has('src/ai-a.js')).toBe(true)
    expect(result.files.has('src/ai-b.js')).toBe(true)
    expect(result.files.has('src/ai-c.js')).toBe(true)
  })

  it('subagent 裸 UUID 目录的写入被包含（ai-b 来自 subagent 的 edit）', async () => {
    const result = await new DshSessionAttribution(dshRoot).attribute(projectRoot)
    const b = result.files.get('src/ai-b.js')
    expect(b?.writes[0]?.sessionId).toBe('6f37782d-0000-4000-8000-000000000000')
    expect(result.sessionIds).toContain('6f37782d-0000-4000-8000-000000000000')
  })

  it('cwd 不匹配的 session 被整体排除（src/evil.js 不出现）', async () => {
    const result = await new DshSessionAttribution(dshRoot).attribute(projectRoot)
    expect(result.files.has('src/evil.js')).toBe(false)
    expect(result.sessionIds).not.toContain('session-other-project')
  })

  it('str_replace_editor 的 view 不算写、create 算写', async () => {
    const result = await new DshSessionAttribution(dshRoot).attribute(projectRoot)
    // view 了 human-a.js 但不归因
    expect(result.files.has('src/human-a.js')).toBe(false)
    // create 了 ai-d.js 则归因
    expect(result.files.has('src/ai-d.js')).toBe(true)
  })

  it('非 JS/TS 扩展名与项目外路径被过滤', async () => {
    const result = await new DshSessionAttribution(dshRoot).attribute(projectRoot)
    expect(result.files.has('readme.md')).toBe(false)
    expect([...result.files.keys()].some((f) => f.includes('outside'))).toBe(false)
  })

  it('session 计数只含 cwd 匹配的（主 + subagent + sre = 3）', async () => {
    const result = await new DshSessionAttribution(dshRoot).attribute(projectRoot)
    expect(result.sessionCount).toBe(3)
  })
})
