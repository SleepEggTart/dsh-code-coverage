import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DshSessionAttribution } from '../src/core/attribution/dsh-session.js'
import { C8Runner } from '../src/core/coverage/c8-runner.js'
import { analyze } from '../src/core/analyze.js'
import { computeTrustScore } from '../src/core/score.js'
import { makeFakeDsh } from './helpers/fake-dsh.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const fakeProject = path.resolve(here, 'fixtures', 'fake-project')

describe('端到端：fake-project + fake-dsh（真实 c8）', () => {
  let dshRoot: string
  let cleanup: () => void

  beforeAll(() => {
    const fake = makeFakeDsh(fakeProject)
    dshRoot = fake.dshRoot
    cleanup = fake.cleanup
  }, 30000)
  afterAll(() => cleanup())

  it('完整管线：归因 → c8 覆盖率 → 分析 → 信任分', async () => {
    // 1. 归因：ai-a/ai-b/ai-c/ai-d 为 AI 文件
    const attribution = await new DshSessionAttribution(dshRoot).attribute(fakeProject)
    expect(attribution.files.size).toBe(4)

    // 2. c8 覆盖率：--all 必须包含从未被 import 的文件
    const coverage = await new C8Runner().run(fakeProject)
    expect(coverage.testRan).toBe(true)
    expect(coverage.files.has('src/ai-b.js')).toBe(true)
    expect(coverage.files.has('src/human-b.js')).toBe(true)
    // ai-a 被测试覆盖
    const aiA = coverage.files.get('src/ai-a.js')
    expect(aiA).toBeDefined()
    expect(aiA!.coveredLines).toBe(aiA!.totalLines)
    // ai-b 从未被 import → 0 覆盖
    const aiB = coverage.files.get('src/ai-b.js')
    expect(aiB!.coveredLines).toBe(0)

    // 3. 分析：AI 组覆盖率应低于人工组
    const analysis = analyze(attribution, coverage)
    // ai-a/b/c 在覆盖率报告中归为 AI 组；ai-d 只在归因中（文件不在磁盘）→ 计入 missing
    expect(analysis.ai.fileCount).toBe(3)
    expect(analysis.aiFilesMissingCoverage).toBe(1)

    // 4. 信任分可计算
    const trust = computeTrustScore(analysis)
    expect(trust.score).not.toBeNull()
    expect(['A', 'B', 'C', 'D']).toContain(trust.grade)
  }, 120000)

  it('CLI 二进制 --json 模式端到端', () => {
    // 用 fixture 副本运行：CLI 主命令会写运行存档（.dsh-coverage），
    // 直接跑在共享 fixture 上会与并行的 plugin 测试竞争存档状态。
    // 归因按项目路径匹配 session，因此副本需配套生成专属 fake-dsh root
    const tmpProject = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-e2e-cli-'))
    fs.cpSync(fakeProject, tmpProject, { recursive: true })
    const fake = makeFakeDsh(tmpProject)
    try {
      const cliJs = path.resolve(here, '..', 'dist', 'cli.js')
      const res = spawnSync(
        process.execPath,
        [cliJs, '--cwd', tmpProject, '--dsh-root', fake.dshRoot, '--json'],
        { encoding: 'utf8', timeout: 120000 },
      )
      expect(res.status).toBe(0)
      const out = JSON.parse(res.stdout)
      expect(out.sessionCount).toBe(3)
      expect(out.analysis.ai.totalLines).toBeGreaterThan(0)
      expect(out).toHaveProperty('trust')
    } finally {
      fake.cleanup()
      fs.rmSync(tmpProject, { recursive: true, force: true })
    }
  }, 120000)
})
