import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { appendHistory, historyFilePath, readHistory } from '../src/core/history.js'
import { C8Runner } from '../src/core/coverage/c8-runner.js'
import { apply } from '../src/plugin/index.js'
import type { ToolDefinition } from '../src/plugin/types.js'
import { makeFakeDsh } from './helpers/fake-dsh.js'

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url))
const cases = [
  { reason: '断言失败但产生覆盖率', mode: 'failed', error: /测试.*失败|退出码/ },
  { reason: '没有测试命令', mode: 'missing', error: /测试命令|scripts\.test/ },
  { reason: '测试通过但没有可统计的源码', mode: 'empty', error: /覆盖率|可统计/ },
  { reason: '只有 c8 --all 补出的零值，无原始采集数据', mode: 'no-v8', error: /V8/ },
  { reason: '有测试数据但未找到归因记录', mode: 'unmatched', error: /未找到可统计的 AI 源码/ },
]

describe.each(cases)('$reason', ({ mode, error }) => {
  let cwd: string
  let fake: ReturnType<typeof makeFakeDsh>
  let history: string
  let plan: string

  beforeEach(() => {
    cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-failed-run-'))
    fake = makeFakeDsh(cwd)
    let script: string | undefined
    if (mode === 'failed') {
      // 先执行唯一的 AI 文件，再故意断言失败。只看覆盖率时会从 0 分升到 100 分。
      fs.mkdirSync(path.join(cwd, 'src'))
      fs.writeFileSync(path.join(cwd, 'src/ai-a.js'), 'module.exports = (a, b) => a + b\n')
      fs.writeFileSync(
        path.join(cwd, 'example.test.js'),
        "require('node:assert/strict').equal(require('./src/ai-a.js')(1, 2), 4)\n",
      )
      script = 'node --test example.test.js'
    } else if (mode === 'empty') {
      // 在 c8 排除的目录运行真实测试，生成空报告。
      fs.mkdirSync(path.join(cwd, 'dist'))
      fs.writeFileSync(path.join(cwd, 'dist/example.test.js'), "require('node:test')('ok', () => {})\n")
      script = 'node --test dist/example.test.js'
    } else if (mode === 'no-v8') {
      fs.mkdirSync(path.join(cwd, 'src'))
      fs.writeFileSync(path.join(cwd, 'src/ai-a.js'), 'module.exports = 42\n')
      script = 'node --version'
    } else if (mode === 'unmatched') {
      fs.writeFileSync(path.join(cwd, 'example.js'), "require('node:test')('ok', () => {})\n")
      script = 'node --test example.js'
      fake.cleanup()
      fake = makeFakeDsh(path.join(cwd, 'other-project'))
    }
    fs.writeFileSync(path.join(cwd, 'package.json'), JSON.stringify({ scripts: { test: script } }))
    appendHistory(cwd, {
      timestamp: '2026-08-28T10:00:00.000Z',
      trustScore: 0, grade: 'D', aiCoveragePct: 0, humanCoveragePct: 0,
      untestedAiCount: 1, untestedAiLines: 1, sessionCount: 1,
    })
    history = fs.readFileSync(historyFilePath(cwd), 'utf8')
    plan = path.join(cwd, 'dsh-fix-plan.json')
    fs.writeFileSync(plan, '{"existing":true}')
  })

  afterEach(() => {
    fake.cleanup()
    fs.rmSync(cwd, { recursive: true, force: true })
  })

  function expectUnchanged() {
    expect(fs.readFileSync(historyFilePath(cwd), 'utf8')).toBe(history)
    expect(fs.readFileSync(plan, 'utf8')).toBe('{"existing":true}')
  }

  it.each(['check', 'fix', 'verify'])('插件 %s 拒绝生成结论并保留历史与计划', async (action) => {
    const tools = new Map<string, ToolDefinition>()
    apply({
      tools: {
        register(value) {
          const tool = value as ToolDefinition
          tools.set(tool.name, tool)
        },
      },
    })
    const tool = tools.get(`code_coverage_${action}`)!
    await expect(tool.execute({ cwd, dshRoot: fake.dshRoot })).rejects.toThrow(error)
    expectUnchanged()
  })

  it.each(['check', 'fix', 'verify'])('CLI %s 非零退出并保留历史与计划', (action) => {
    const args = action === 'check' ? ['--json'] : [action]
    const result = spawnSync(process.execPath, [cli, ...args, '--cwd', cwd, '--dsh-root', fake.dshRoot], {
      cwd, encoding: 'utf8', timeout: 30000,
    })
    expect(result.error).toBeUndefined()
    expect(result.status, result.stdout).toBeGreaterThan(0)
    expect(result.stderr).toMatch(error)
    expect(result.stdout).not.toMatch(/闭环成功|全部.*覆盖|无需修复/)
    expectUnchanged()
  })
})

it('测试确实运行但未加载任何项目源码时保留真实零覆盖', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-zero-'))
  try {
    fs.mkdirSync(path.join(cwd, 'dist'))
    fs.writeFileSync(path.join(cwd, 'dist/suite.test.js'), "require('node:test')('ok', () => {})\n")
    fs.writeFileSync(path.join(cwd, 'a.js'), 'module.exports = 42\n')
    const result = await new C8Runner('node --test dist/suite.test.js').run(cwd)
    expect(result.files.get('a.js')).toMatchObject({ totalLines: 1, coveredLines: 0 })
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true })
  }
})

it('真实 c8 首次检查建立基线，失败后仅在成功补测时报告改善', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-success-'))
  const fake = makeFakeDsh(cwd)
  try {
    const tools = new Map<string, ToolDefinition>()
    apply({ tools: { register(value) {
      const tool = value as ToolDefinition
      tools.set(tool.name, tool)
    } } })
    const run = (action: string) => tools.get('code_coverage_' + action)!.execute({
      cwd, dshRoot: fake.dshRoot, testCommand: 'node --test suite.test.js',
    })
    fs.mkdirSync(path.join(cwd, 'src'))
    for (const name of ['a', 'b', 'c', 'd']) {
      fs.writeFileSync(path.join(cwd, 'src', 'ai-' + name + '.js'), 'module.exports = 42\n')
    }
    const suite = path.join(cwd, 'suite.test.js')
    const test = (names: string, expected = 42) => fs.writeFileSync(suite,
      [...names].map(name => `require('node:assert/strict').equal(require('./src/ai-${name}.js'), ${expected})`).join('\n'))
    test('a')
    await run('check')
    expect(readHistory(cwd)).toMatchObject([{ trustScore: 25, aiFilesMissingCoverage: 0 }])
    test('abcd', 99)
    await expect(run('verify')).rejects.toThrow(/退出码/)
    expect(readHistory(cwd)).toHaveLength(1)
    test('abcd')
    await expect(run('verify')).resolves.toMatchObject({
      summary: { success: true, beforeTrustScore: 25, afterTrustScore: 100 },
    })
    expect(readHistory(cwd)).toHaveLength(2)
    await expect(run('fix')).resolves.toMatchObject({ summary: { targetCount: 0 } })
    const plan = fs.readFileSync(path.join(cwd, 'dsh-fix-plan.json'), 'utf8')
    fs.unlinkSync(path.join(cwd, 'src', 'ai-d.js'))
    test('abc')
    await expect(run('fix')).rejects.toThrow(/数据不完整/)
    expect(fs.readFileSync(path.join(cwd, 'dsh-fix-plan.json'), 'utf8')).toBe(plan)
    await expect(run('verify')).resolves.toMatchObject({ summary: { success: false, incomplete: true } })
    await run('check')
    const cliRun = (...args: string[]) => spawnSync(process.execPath,
      [cli, ...args, '--cwd', cwd, '--dsh-root', fake.dshRoot, '--test-command', 'node --test suite.test.js'],
      { cwd, encoding: 'utf8', timeout: 30000 })
    const partial = cliRun('--json')
    expect(partial.status, partial.stderr).toBe(0)
    expect(JSON.parse(partial.stdout).analysis.aiFilesMissingCoverage).toBe(1)
    const verify = cliRun('verify')
    expect(verify.status, verify.stderr).toBe(1)
    expect(verify.stdout).toContain('数据不完整')
    expect(readHistory(cwd)).toHaveLength(3)
    test('a')
    const fix = cliRun('fix', '--top', '3')
    expect(fix.status, fix.stderr).toBe(0)
    expect(fix.stdout).toContain('数据不完整')
    expect(readHistory(cwd).at(-1)).toMatchObject({ aiFilesMissingCoverage: 1 })
    fs.writeFileSync(path.join(cwd, 'src', 'ai-d.js'), 'module.exports = 42\n')
    await run('check')
    expect(readHistory(cwd).at(-1)).toMatchObject({ aiFilesMissingCoverage: 0, trustScore: 25 })
  } finally {
    fake.cleanup()
    fs.rmSync(cwd, { recursive: true, force: true })
  }
})
