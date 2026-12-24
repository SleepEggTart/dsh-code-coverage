/**
 * v0.2 闭环功能测试：运行存档（history）、补测试计划（fix plan）、verify 对比渲染、
 * 以及 analyze 的测试文件分离统计。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { appendHistory, buildEntry, readHistory, lastEntry, historyFilePath } from '../src/core/history.js'
import { buildFixPlan, renderFixPlan } from '../src/core/fix.js'
import { renderVerifyReport } from '../src/report/verify.js'
import { analyze } from '../src/core/analyze.js'
import type { AttributionResult, CoverageResult, TrustScore } from '../src/core/types.js'

/** 临时项目目录（每个用例独立，避免存档互相污染） */
function mkTempProject(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-cov-fix-'))
}

function mkAttribution(files: string[]): AttributionResult {
  return {
    files: new Map(
      files.map((f) => [f, { file: f, writes: [{ tool: 'write', time: 100, sessionId: 's1' }] }]),
    ),
    sessionCount: 1,
    sessionIds: ['s1'],
  }
}

function mkCoverage(entries: [file: string, total: number, covered: number][]): CoverageResult {
  return {
    files: new Map(
      entries.map(([file, totalLines, coveredLines]) => [file, { file, totalLines, coveredLines }]),
    ),
    testCommand: 'fake',
    testRan: true,
  }
}

const analysisFixture = {
  ai: { fileCount: 2, totalLines: 200, coveredLines: 50, coveragePct: 25 },
  human: { fileCount: 1, totalLines: 100, coveredLines: 100, coveragePct: 100 },
  untestedAiFiles: [
    {
      file: 'src/b.js',
      totalLines: 80,
      uncoveredLines: 80,
      lastWriteAt: 100,
      uncoveredRanges: [{ start: 45, end: 80 }],
    },
    {
      file: 'src/c.js',
      totalLines: 30,
      uncoveredLines: 20,
      lastWriteAt: null,
      uncoveredRanges: [
        { start: 3, end: 3 },
        { start: 10, end: 12 },
      ],
    },
  ],
  aiFilesMissingCoverage: 0,
  totalFiles: 3,
  aiTestFileCount: 0,
}

const trustFixture: TrustScore = { score: 40, grade: 'C' }

describe('运行存档 history', () => {
  let project: string

  beforeEach(() => {
    project = mkTempProject()
  })
  afterEach(() => {
    fs.rmSync(project, { recursive: true, force: true })
  })

  it('无存档时读取返回空数组 / lastEntry 返回 undefined', () => {
    expect(readHistory(project)).toEqual([])
    expect(lastEntry(project)).toBeUndefined()
  })

  it('append 后可读取，条目字段完整', () => {
    const entry = buildEntry(analysisFixture, trustFixture, 3)
    appendHistory(project, entry)
    const history = readHistory(project)
    expect(history).toHaveLength(1)
    expect(history[0]).toMatchObject({
      trustScore: 40,
      grade: 'C',
      aiCoveragePct: 25,
      humanCoveragePct: 100,
      untestedAiCount: 2,
      untestedAiLines: 100,
      sessionCount: 3,
    })
    expect(lastEntry(project)).toEqual(entry)
  })

  it('多条存档按时间升序，lastEntry 取最新', () => {
    const e1 = buildEntry(analysisFixture, trustFixture, 1)
    const e2 = { ...buildEntry(analysisFixture, trustFixture, 1), trustScore: 80, grade: 'A' }
    appendHistory(project, e1)
    appendHistory(project, e2)
    expect(readHistory(project)).toHaveLength(2)
    expect(lastEntry(project)!.trustScore).toBe(80)
  })

  it('损坏行跳过不中断读取', () => {
    fs.mkdirSync(path.dirname(historyFilePath(project)), { recursive: true })
    fs.writeFileSync(historyFilePath(project), 'not-json\n' + JSON.stringify({ timestamp: 't' }) + '\n\n', 'utf-8')
    expect(readHistory(project)).toHaveLength(1)
  })
})

describe('fix 计划构建', () => {
  it('Top N 目标按未覆盖行数排序，含建议测试文件路径', () => {
    const plan = buildFixPlan(analysisFixture, trustFixture, '/proj', 2)
    expect(plan.targets).toHaveLength(2)
    expect(plan.targets[0]).toMatchObject({
      file: 'src/b.js',
      uncoveredLines: 80,
      suggestedTestFile: 'src/b.test.js',
    })
    expect(plan.targets[1]).toMatchObject({ file: 'src/c.js', suggestedTestFile: 'src/c.test.js' })
    expect(plan.baseline).toMatchObject({ trustScore: 40, grade: 'C', aiCoveragePct: 25, untestedAiCount: 2 })
    expect(plan.nextStep).toContain('verify')
  })

  it('topN 截断目标数量', () => {
    const plan = buildFixPlan(analysisFixture, trustFixture, '/proj', 1)
    expect(plan.targets).toHaveLength(1)
    expect(plan.targets[0].file).toBe('src/b.js')
  })

  it('guidance 指向建议的测试文件', () => {
    const plan = buildFixPlan(analysisFixture, trustFixture, '/proj', 1)
    expect(plan.targets[0].guidance).toContain('src/b.test.js')
    expect(plan.targets[0].guidance).toContain('80')
  })

  it('guidance 含未覆盖行区间的精确指引（行级 gap 交叉）', () => {
    const plan = buildFixPlan(analysisFixture, trustFixture, '/proj', 2)
    // 区间透传到 FixTarget
    expect(plan.targets[0].uncoveredRanges).toEqual([{ start: 45, end: 80 }])
    // guidance 渲染为人类可读形式
    expect(plan.targets[0].guidance).toContain('第 45-80 行')
    expect(plan.targets[1].guidance).toContain('第 3 行')
    expect(plan.targets[1].guidance).toContain('第 10-12 行')
    // 终端渲染同步展示未覆盖位置
    const out = renderFixPlan(plan)
    expect(out).toContain('未覆盖位置')
    expect(out).toContain('第 45-80 行')
  })

  it('无未测文件时 targets 为空且 nextStep 说明无需修复', () => {
    const emptyAnalysis = {
      ...analysisFixture,
      ai: { ...analysisFixture.ai, coveredLines: 200, coveragePct: 100 },
      untestedAiFiles: [],
    }
    const plan = buildFixPlan(emptyAnalysis, { score: 100, grade: 'A' }, '/proj', 1)
    expect(plan.targets).toHaveLength(0)
    expect(plan.nextStep).toContain('没有')
    expect(renderFixPlan(plan)).toContain('没有需要修复')
  })

  it('数据不完整或截断数量非法时拒绝生成空计划', () => {
    const empty = { ...analysisFixture, untestedAiFiles: [] }
    expect(() => buildFixPlan(empty, trustFixture, '/proj', 1)).toThrow('数据不完整')
    expect(() => buildFixPlan(analysisFixture, trustFixture, '/proj', 0)).toThrow('正整数')
  })

  it('终端渲染包含文件路径与行数', () => {
    const out = renderFixPlan(buildFixPlan(analysisFixture, trustFixture, '/proj', 1))
    expect(out).toContain('src/b.js')
    expect(out).toContain('80/80')
    expect(out).toContain('dsh-fix-plan.json')
  })

  it('TypeScript 扩展名正确推导（.ts / .tsx / .mts）', () => {
    const tsAnalysis = {
      ...analysisFixture,
      untestedAiFiles: [
        { file: 'src/a.ts', totalLines: 10, uncoveredLines: 10, lastWriteAt: null },
        { file: 'src/b.tsx', totalLines: 10, uncoveredLines: 10, lastWriteAt: null },
        { file: 'src/c.mts', totalLines: 10, uncoveredLines: 10, lastWriteAt: null },
      ],
    }
    const plan = buildFixPlan(tsAnalysis, trustFixture, '/proj', 3)
    expect(plan.targets.map((t) => t.suggestedTestFile)).toEqual([
      'src/a.test.ts',
      'src/b.test.tsx',
      'src/c.test.mts',
    ])
  })
})

describe('verify 对比渲染', () => {
  const baseline = {
    timestamp: '2026-08-28T10:00:00.000Z',
    trustScore: 40,
    grade: 'C',
    aiCoveragePct: 25,
    humanCoveragePct: 100,
    untestedAiCount: 2,
    untestedAiLines: 100,
    sessionCount: 1,
  }

  it('指标提升时输出闭环成功', () => {
    const current = { ...baseline, timestamp: '2026-08-28T11:00:00.000Z', trustScore: 70, aiCoveragePct: 55, untestedAiCount: 1, untestedAiLines: 40 }
    const out = renderVerifyReport(baseline, current)
    expect(out).toContain('闭环成功')
    expect(out).toContain('40 → 70')
    expect(out).toContain('+30')
    expect(out).toContain('↑')
  })

  it('指标未改善时输出闭环未生效', () => {
    const current = { ...baseline, timestamp: '2026-08-28T11:00:00.000Z' }
    const out = renderVerifyReport(baseline, current)
    expect(out).toContain('闭环未生效')
    expect(out).toContain('→')
  })

  it('信任分持平但未覆盖行下降也算成功', () => {
    const current = { ...baseline, timestamp: '2026-08-28T11:00:00.000Z', untestedAiLines: 60 }
    const out = renderVerifyReport(baseline, current)
    expect(out).toContain('闭环成功')
  })

  it('null 信任分（无 AI 代码）不误判为成功', () => {
    const b = { ...baseline, trustScore: null, untestedAiLines: 0 }
    const c = { ...baseline, trustScore: null, untestedAiLines: 0, timestamp: '2026-08-28T11:00:00.000Z' }
    const out = renderVerifyReport(b, c)
    expect(out).toContain('闭环未生效')
  })

  it('缺失源码导致总分上涨时不宣告改善', () => {
    const partial = { ...baseline, trustScore: 100, untestedAiLines: 0, aiFilesMissingCoverage: 1 }
    expect(renderVerifyReport(baseline, partial)).toContain('数据不完整')
    expect(renderVerifyReport({ ...baseline, aiFilesMissingCoverage: 1 },
      { ...baseline, trustScore: 90 })).not.toContain('闭环成功')
    expect(renderVerifyReport({ ...baseline, trustScore: null },
      { ...baseline, trustScore: null, untestedAiLines: 0 })).not.toContain('闭环成功')
  })
})

describe('analyze 测试文件分离统计（F4）', () => {
  it('AI 写的 .test.ts 文件不计入 AI 源码组，单独计数', () => {
    const result = analyze(
      mkAttribution(['src/a.ts', 'src/a.test.ts', 'src/b.js']),
      mkCoverage([
        ['src/a.ts', 100, 50],
        ['src/a.test.ts', 40, 40],
        ['src/b.js', 100, 0],
      ]),
    )
    // AI 源码组只含 a.ts + b.js；测试文件分离
    expect(result.ai).toMatchObject({ fileCount: 2, totalLines: 200, coveredLines: 50 })
    expect(result.aiTestFileCount).toBe(1)
    // 测试文件不入未测清单（a.ts 未覆盖 50、b.js 未覆盖 100，按降序）
    expect(result.untestedAiFiles.map((f) => f.file)).toEqual(['src/b.js', 'src/a.ts'])
  })

  it('__tests__/ 目录与 .spec.js 后缀同样识别为测试文件', () => {
    const result = analyze(
      mkAttribution(['__tests__/unit.js', 'src/api.spec.js', 'src/real.js']),
      mkCoverage([
        ['__tests__/unit.js', 50, 50],
        ['src/api.spec.js', 50, 50],
        ['src/real.js', 100, 0],
      ]),
    )
    expect(result.aiTestFileCount).toBe(2)
    expect(result.ai.fileCount).toBe(1)
  })

  it('人工写的测试文件不影响 AI 组统计', () => {
    const result = analyze(
      mkAttribution(['src/ai.js']),
      mkCoverage([
        ['src/ai.js', 100, 0],
        ['src/human.test.js', 50, 50],
      ]),
    )
    // human.test.js 未归因 → 人工组；aiTestFileCount 只统计 AI 写的测试文件
    expect(result.aiTestFileCount).toBe(0)
    expect(result.human.fileCount).toBe(1)
  })
})
