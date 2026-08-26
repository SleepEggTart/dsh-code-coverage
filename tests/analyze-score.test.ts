import { describe, it, expect } from 'vitest'
import { analyze } from '../src/core/analyze.js'
import { computeTrustScore } from '../src/core/score.js'
import type { AttributionResult, CoverageResult } from '../src/core/types.js'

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
      entries.map(([file, totalLines, coveredLines]) => [
        file,
        { file, totalLines, coveredLines },
      ]),
    ),
    testCommand: 'fake',
    testRan: true,
  }
}

describe('analyze 交叉分析', () => {
  it('AI/人工分组统计与覆盖率计算', () => {
    const result = analyze(
      mkAttribution(['a.js', 'b.js']),
      mkCoverage([
        ['a.js', 100, 50],
        ['b.js', 100, 0],
        ['c.js', 100, 100],
        ['d.js', 50, 25],
      ]),
    )
    // AI: 200 行总 / 50 覆盖 = 25%；人工: 150 总 / 125 覆盖 ≈ 83%
    expect(result.ai).toMatchObject({ fileCount: 2, totalLines: 200, coveredLines: 50, coveragePct: 25 })
    expect(result.human).toMatchObject({ fileCount: 2, totalLines: 150, coveredLines: 125, coveragePct: 83 })
    expect(result.totalFiles).toBe(4)
  })

  it('未测 AI 文件按未覆盖行数降序，含最后写入时间', () => {
    const result = analyze(
      mkAttribution(['a.js', 'b.js', 'c.js']),
      mkCoverage([
        ['a.js', 100, 100], // 全覆盖，不入清单
        ['b.js', 80, 0],    // 未覆盖 80
        ['c.js', 30, 10],   // 未覆盖 20
      ]),
    )
    expect(result.untestedAiFiles.map((f) => f.file)).toEqual(['b.js', 'c.js'])
    expect(result.untestedAiFiles[0]).toMatchObject({ uncoveredLines: 80, lastWriteAt: 100 })
  })

  it('归因到但不在覆盖率报告中的文件单独计数', () => {
    const result = analyze(
      mkAttribution(['a.js', 'ghost.js']),
      mkCoverage([['a.js', 10, 10]]),
    )
    expect(result.aiFilesMissingCoverage).toBe(1)
  })

  it('testRan=false（空覆盖率）时 AI 组按 0 行处理、不误报', () => {
    const result = analyze(mkAttribution(['a.js']), {
      files: new Map(),
      testCommand: null,
      testRan: false,
    })
    expect(result.ai).toMatchObject({ fileCount: 0, totalLines: 0, coveragePct: 0 })
    expect(result.aiFilesMissingCoverage).toBe(1)
  })
})

describe('computeTrustScore 信任分', () => {
  const mk = (pct: number) =>
    ({ ai: { fileCount: 1, totalLines: 100, coveredLines: pct, coveragePct: pct }, human: { fileCount: 0, totalLines: 0, coveredLines: 0, coveragePct: 0 }, untestedAiFiles: [], aiFilesMissingCoverage: 0, totalFiles: 1 })

  it('等级边界：80→A，79→B，60→B，59→C，40→C，39→D', () => {
    expect(computeTrustScore(mk(80)).grade).toBe('A')
    expect(computeTrustScore(mk(79)).grade).toBe('B')
    expect(computeTrustScore(mk(60)).grade).toBe('B')
    expect(computeTrustScore(mk(59)).grade).toBe('C')
    expect(computeTrustScore(mk(40)).grade).toBe('C')
    expect(computeTrustScore(mk(39)).grade).toBe('D')
  })

  it('分数 = AI 覆盖率取整', () => {
    expect(computeTrustScore(mk(73)).score).toBe(73)
  })

  it('无 AI 代码返回 null', () => {
    const r = computeTrustScore({ ai: { fileCount: 0, totalLines: 0, coveredLines: 0, coveragePct: 0 }, human: { fileCount: 0, totalLines: 0, coveredLines: 0, coveragePct: 0 }, untestedAiFiles: [], aiFilesMissingCoverage: 0, totalFiles: 0 })
    expect(r).toEqual({ score: null, grade: null })
  })
})
