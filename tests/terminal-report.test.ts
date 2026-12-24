/**
 * 终端报告渲染测试：验证报告输出的关键结构和边界情况。
 */
import { describe, it, expect } from 'vitest'
import { renderTerminalReport } from '../src/report/terminal.js'
import type { AnalyzeResult, CoverageResult, TrustScore } from '../src/core/types.js'

/** 构造最小 AnalyzeResult */
function mkAnalysis(overrides: Partial<AnalyzeResult> = {}): AnalyzeResult {
  return {
    ai: { fileCount: 0, totalLines: 0, coveredLines: 0, coveragePct: 0 },
    human: { fileCount: 0, totalLines: 0, coveredLines: 0, coveragePct: 0 },
    untestedAiFiles: [],
    aiFilesMissingCoverage: 0,
    totalFiles: 0,
    ...overrides,
  }
}

/** 构造最小 CoverageResult */
function mkCoverage(overrides: Partial<CoverageResult> = {}): CoverageResult {
  return {
    files: new Map(),
    testCommand: null,
    testRan: false,
    ...overrides,
  }
}

describe('renderTerminalReport', () => {
  it('信任分为 null 时显示"未归因到 AI 代码"', () => {
    const report = renderTerminalReport({
      projectRoot: '/test',
      sessionCount: 0,
      coverage: mkCoverage(),
      analysis: mkAnalysis(),
      trust: { score: null, grade: null },
    })
    expect(report).toContain('未在该项目归因到 AI 代码')
  })

  it('无测试命令时显示警告', () => {
    const report = renderTerminalReport({
      projectRoot: '/test',
      sessionCount: 1,
      coverage: mkCoverage({ testCommand: null, testRan: false }),
      analysis: mkAnalysis(),
      trust: { score: null, grade: null },
    })
    expect(report).toContain('未探测到测试命令')
    expect(report).not.toContain('均已被测试覆盖')
  })

  it('有测试命令但测试未产出数据时显示另一条警告', () => {
    const report = renderTerminalReport({
      projectRoot: '/test',
      sessionCount: 1,
      coverage: mkCoverage({ testCommand: 'vitest', testRan: false }),
      analysis: mkAnalysis(),
      trust: { score: null, grade: null },
    })
    expect(report).toContain('测试执行未产出覆盖率数据')
    expect(report).not.toContain('均已被测试覆盖')
  })

  it('所有 AI 文件已覆盖时显示绿色 ✓', () => {
    const report = renderTerminalReport({
      projectRoot: '/test',
      sessionCount: 1,
      coverage: mkCoverage({ testCommand: 'vitest', testRan: true }),
      analysis: mkAnalysis({
        ai: { fileCount: 2, totalLines: 100, coveredLines: 100, coveragePct: 100 },
      }),
      trust: { score: 100, grade: 'A' },
    })
    expect(report).toContain('所有 AI 代码文件均已被测试覆盖')
  })

  it('topN=3 时只显示前 3 个高危文件', () => {
    const files = Array.from({ length: 10 }, (_, i) => ({
      file: `src/file-${i}.ts`,
      totalLines: 100,
      uncoveredLines: 100 - i * 5,
      lastWriteAt: null,
    }))
    const report = renderTerminalReport({
      projectRoot: '/test',
      sessionCount: 1,
      coverage: mkCoverage({ testCommand: 'vitest', testRan: true }),
      analysis: mkAnalysis({ untestedAiFiles: files }),
      trust: { score: 50, grade: 'D' },
      topN: 3,
    })
    expect(report).toContain('file-0.ts')
    expect(report).toContain('file-2.ts')
    expect(report).not.toContain('file-3.ts')
    expect(report).toContain('其余 7 个文件')
  })

  it('aiFilesMissingCoverage > 0 时显示提示', () => {
    const report = renderTerminalReport({
      projectRoot: '/test',
      sessionCount: 1,
      coverage: mkCoverage({ testCommand: 'vitest', testRan: true }),
      analysis: mkAnalysis({ aiFilesMissingCoverage: 3 }),
      trust: { score: 60, grade: 'B' },
    })
    expect(report).toContain('3 个 AI 文件未出现在覆盖率报告中')
    expect(report).not.toContain('均已被测试覆盖')
  })

  it('报告包含项目路径和 session 数', () => {
    const report = renderTerminalReport({
      projectRoot: '/my/project',
      sessionCount: 42,
      coverage: mkCoverage(),
      analysis: mkAnalysis(),
      trust: { score: null, grade: null },
    })
    expect(report).toContain('/my/project')
    expect(report).toContain('42')
  })
})
