/**
 * HTML 报告生成测试
 */
import { describe, it, expect } from 'vitest'
import { renderHtmlReport } from '../src/report/html.js'
import type { AnalyzeResult, CoverageResult, TrustScore } from '../src/core/types.js'

describe('HTML 报告生成', () => {
  const mockCoverage: CoverageResult = {
    files: new Map(),
    testCommand: 'npm test',
    testRan: true,
  }

  const mockAnalysis: AnalyzeResult = {
    ai: {
      fileCount: 5,
      totalLines: 100,
      coveredLines: 80,
      coveragePct: 80,
    },
    human: {
      fileCount: 10,
      totalLines: 200,
      coveredLines: 160,
      coveragePct: 80,
    },
    untestedAiFiles: [
      {
        file: 'src/untested.js',
        totalLines: 50,
        uncoveredLines: 30,
        lastWriteAt: Date.now(),
      },
    ],
    aiFilesMissingCoverage: 0,
    totalFiles: 15,
  }

  const mockTrust: TrustScore = {
    score: 75,
    grade: 'B',
  }

  it('应生成包含四块内容的 HTML 报告', () => {
    const html = renderHtmlReport({
      projectRoot: '/test/project',
      sessionCount: 3,
      coverage: mockCoverage,
      analysis: mockAnalysis,
      trust: mockTrust,
    })

    // 验证 HTML 基本结构
    expect(html).toContain('<!DOCTYPE html>')
    expect(html).toContain('<html lang="zh-CN">')
    expect(html).toContain('</html>')

    // 验证第一块：AI vs 人工对比卡片
    expect(html).toContain('AI vs 人工代码覆盖率对比')
    expect(html).toContain('AI 生成代码')
    expect(html).toContain('人工代码')
    expect(html).toContain('80%') // AI 覆盖率
    expect(html).toContain('80%') // 人工覆盖率

    // 验证第二块：信任分卡片
    expect(html).toContain('信任分')
    expect(html).toContain('75/100')
    expect(html).toContain('B')

    // 验证第三块：高危未测 AI 文件表格
    expect(html).toContain('高危未测 AI 文件')
    expect(html).toContain('src/untested.js')
    expect(html).toContain('30') // 未覆盖行数

    // 验证第四块：页脚免责声明
    expect(html).toContain('覆盖率是起点指标，不是质量判决')
  })

  it('当无 AI 代码时，信任分应显示"—"', () => {
    const trustWithoutAi: TrustScore = {
      score: null,
      grade: null,
    }

    const html = renderHtmlReport({
      projectRoot: '/test/project',
      sessionCount: 0,
      coverage: mockCoverage,
      analysis: mockAnalysis,
      trust: trustWithoutAi,
    })

    expect(html).toContain('—')
    expect(html).toContain('未在该项目归因到 AI 代码')
  })

  it('当所有 AI 文件均被测试覆盖时，应显示相应提示', () => {
    const analysisWithoutUntested: AnalyzeResult = {
      ...mockAnalysis,
      ai: { ...mockAnalysis.ai, coveredLines: 100, coveragePct: 100 },
      untestedAiFiles: [],
    }

    const html = renderHtmlReport({
      projectRoot: '/test/project',
      sessionCount: 3,
      coverage: mockCoverage,
      analysis: analysisWithoutUntested,
      trust: { score: 100, grade: 'A' },
    })

    expect(html).toContain('✓ 所有 AI 代码文件均已被测试覆盖')
  })

  it('空清单不能抵消缺失文件或未覆盖行', () => {
    for (const analysis of [
      { ...mockAnalysis, untestedAiFiles: [] },
      { ...mockAnalysis, ai: { ...mockAnalysis.ai, coveredLines: 100, coveragePct: 100 },
        aiFilesMissingCoverage: 1, untestedAiFiles: [] },
    ]) {
      const html = renderHtmlReport({
        projectRoot: '/test', sessionCount: 1, coverage: mockCoverage, analysis, trust: mockTrust,
      })
      expect(html).toContain('证据不足')
      expect(html).not.toContain('均已被测试覆盖')
    }
  })

  it('应包含正确的颜色类名', () => {
    const html = renderHtmlReport({
      projectRoot: '/test/project',
      sessionCount: 3,
      coverage: mockCoverage,
      analysis: mockAnalysis,
      trust: mockTrust,
    })

    // 80% 覆盖率应为绿色
    expect(html).toContain('coverage-green')
    expect(html).toContain('bg-green')
  })

  it('应包含项目路径和 session 数量', () => {
    const html = renderHtmlReport({
      projectRoot: '/test/project',
      sessionCount: 3,
      coverage: mockCoverage,
      analysis: mockAnalysis,
      trust: mockTrust,
    })

    expect(html).toContain('/test/project')
    expect(html).toContain('归因 3 个 session')
  })
})
