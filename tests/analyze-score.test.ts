import { describe, it, expect } from 'vitest'
import { analyze } from '../src/core/analyze.js'
import { computeTrustScore } from '../src/core/score.js'
import { parseCoverageFinal } from '../src/core/coverage/c8-runner.js'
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

function mkCoverage(
  entries: [file: string, total: number, covered: number, uncoveredLineNumbers?: number[]][],
): CoverageResult {
  return {
    files: new Map(
      entries.map(([file, totalLines, coveredLines, uncoveredLineNumbers]) => [
        file,
        { file, totalLines, coveredLines, uncoveredLineNumbers: uncoveredLineNumbers ?? [] },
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

  it('未覆盖行号压缩为连续区间（单行与跨行混合）', () => {
    const result = analyze(
      mkAttribution(['a.js']),
      // 未覆盖行：45、46、47（连续）+ 120（单行）
      mkCoverage([['a.js', 100, 96, [45, 46, 47, 120]]]),
    )
    expect(result.untestedAiFiles[0].uncoveredRanges).toEqual([
      { start: 45, end: 47 },
      { start: 120, end: 120 },
    ])
  })

  it('未覆盖区间最多保留前 8 个（防超大文件撑爆 JSON）', () => {
    // 构造 10 个互不相邻的未覆盖行（每个成独立单行区间）
    const lines = Array.from({ length: 10 }, (_, i) => i * 2 + 1)
    const result = analyze(
      mkAttribution(['a.js']),
      mkCoverage([['a.js', 100, 100 - lines.length, lines]]),
    )
    const ranges = result.untestedAiFiles[0].uncoveredRanges
    expect(ranges).toHaveLength(8)
    expect(ranges[0]).toEqual({ start: 1, end: 1 })
    expect(ranges[7]).toEqual({ start: 15, end: 15 })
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

  it('边界值：0% 应为 D', () => {
    const r = computeTrustScore(mk(0))
    expect(r.score).toBe(0)
    expect(r.grade).toBe('D')
  })

  it('边界值：100% 应为 A', () => {
    const r = computeTrustScore(mk(100))
    expect(r.score).toBe(100)
    expect(r.grade).toBe('A')
  })
})

describe('analyze 更多边界场景', () => {
  it('完全空的覆盖率和归因（无任何文件）', () => {
    const result = analyze(
      { files: new Map(), sessionCount: 0, sessionIds: [] },
      { files: new Map(), testCommand: null, testRan: false },
    )
    expect(result.ai.totalLines).toBe(0)
    expect(result.human.totalLines).toBe(0)
    expect(result.untestedAiFiles).toHaveLength(0)
    expect(result.totalFiles).toBe(0)
  })

  it('所有 AI 文件全部未覆盖时按未覆盖行数降序', () => {
    const result = analyze(
      mkAttribution(['a.js', 'b.js', 'c.js']),
      mkCoverage([
        ['a.js', 200, 0],   // 未覆盖 200
        ['b.js', 100, 0],   // 未覆盖 100
        ['c.js', 150, 0],   // 未覆盖 150
      ]),
    )
    expect(result.untestedAiFiles.map((f) => f.file)).toEqual(['a.js', 'c.js', 'b.js'])
    expect(result.untestedAiFiles.map((f) => f.uncoveredLines)).toEqual([200, 150, 100])
  })

  it('同未覆盖行数时按路径字典序稳定排序', () => {
    const result = analyze(
      mkAttribution(['z.js', 'a.js']),
      mkCoverage([
        ['z.js', 50, 0],
        ['a.js', 50, 0],
      ]),
    )
    expect(result.untestedAiFiles.map((f) => f.file)).toEqual(['a.js', 'z.js'])
  })

  it('多人写同一文件时 lastWriteAt 取最大时间', () => {
    const attribution: AttributionResult = {
      files: new Map([
        ['shared.js', {
          file: 'shared.js',
          writes: [
            { tool: 'write', time: 100, sessionId: 's1' },
            { tool: 'edit', time: 500, sessionId: 's2' },
            { tool: 'write', time: 300, sessionId: 's3' },
          ],
        }],
      ]),
      sessionCount: 3,
      sessionIds: ['s1', 's2', 's3'],
    }
    const result = analyze(
      attribution,
      mkCoverage([['shared.js', 100, 50]]),
    )
    expect(result.untestedAiFiles[0].lastWriteAt).toBe(500)
  })
})

describe('parseCoverageFinal 行级 gap 数据推导', () => {
  it.each([
    [0, 1, 1], [2, 1, 1], [1, 1.5, 1], [1, 1, -1], [1, 1, undefined],
  ])('拒绝无效区间或计数 (%s, %s, %s)', (start, end, count) => {
    const data = { '/proj/a.js': {
      statementMap: { 0: { start: { line: start }, end: { line: end } } },
      s: { 0: count },
    } }
    expect(() => parseCoverageFinal(JSON.stringify(data), '/proj')).toThrow(/行号或执行次数/)
  })

  /** 构造最小 istanbul coverage-final.json：两个语句，一个命中一个未命中 */
  function mkFinalJson(): string {
    return JSON.stringify({
      '/proj/src/a.js': {
        // 语句 0：第 10-12 行，命中 2 次（已覆盖）
        // 语句 1：第 20 行，命中 0 次（未覆盖）
        // 语句 2：第 30-32 行，命中 0 次（未覆盖）
        statementMap: {
          0: { start: { line: 10 }, end: { line: 12 } },
          1: { start: { line: 20 }, end: { line: 20 } },
          2: { start: { line: 30 }, end: { line: 32 } },
        },
        s: { 0: 2, 1: 0, 2: 0 },
      },
    })
  }

  it('从 statementMap 推导未覆盖的具体行号（升序）', () => {
    const files = parseCoverageFinal(mkFinalJson(), '/proj')
    const cov = files.get('src/a.js')
    expect(cov).toBeDefined()
    expect(cov!.totalLines).toBe(7)          // 10-12（3 行）+ 20（1 行）+ 30-32（3 行）
    expect(cov!.coveredLines).toBe(3)        // 10-12
    expect(cov!.uncoveredLineNumbers).toEqual([20, 30, 31, 32])
  })
})
