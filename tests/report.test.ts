/**
 * 报告生成模块单元测试
 */
import { describe, it, expect } from 'vitest'
import { renderTerminalReport } from '../src/report/terminal.js'
import { renderHtmlReport } from '../src/report/html.js'

describe('报告生成', () => {
  it('renderTerminalReport 应是一个函数', () => {
    expect(typeof renderTerminalReport).toBe('function')
  })

  it('renderHtmlReport 应是一个函数', () => {
    expect(typeof renderHtmlReport).toBe('function')
  })

  it('renderHtmlReport 应生成包含关键信息的 HTML', () => {
    const mockData = {
      projectRoot: '/test/project',
      sessionCount: 5,
      coverage: {
        testCommand: 'npm test',
        testRan: true,
        totalLines: 1000,
        coveredLines: 500,
      },
      analysis: {
        ai: {
          fileCount: 3,
          totalLines: 200,
          coveredLines: 150,
          coveragePct: 75,
        },
        human: {
          fileCount: 10,
          totalLines: 800,
          coveredLines: 350,
          coveragePct: 43.75,
        },
        untestedAiFiles: [],
        aiFilesMissingCoverage: 0,
        totalFiles: 13,
        aiTestFileCount: 0,
      },
      trust: {
        score: 68,
        grade: 'B',
      },
    }

    const html = renderHtmlReport(mockData)
    
    expect(html).toContain('dsh-code-coverage')
    expect(html).toContain('AI 代码')
    expect(html).toContain('人工代码')
    expect(html).toContain('75%') // AI 覆盖率（mock 数据 coveragePct: 75）
    expect(html).toContain('43.75%') // 人工覆盖率（渲染器直接输出原始值，不舍入）
  })
})