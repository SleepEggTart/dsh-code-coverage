/**
 * DSH 插件单元测试
 */
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { apply, name, inject } from '../src/plugin/index.js'
import { makeFakeDsh } from './helpers/fake-dsh.js'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const fakeProject = path.resolve(here, 'fixtures', 'fake-project')

describe('DSH 插件', () => {
  let dshRoot: string
  let cleanup: () => void

  beforeAll(() => {
    const fake = makeFakeDsh(fakeProject)
    dshRoot = fake.dshRoot
    cleanup = fake.cleanup
  }, 30000)

  afterAll(() => cleanup())

  it('应导出正确的插件元数据', () => {
    expect(name).toBe('dsh-code-coverage')
    expect(inject).toEqual(['tools'])
    expect(typeof apply).toBe('function')
  })

  it('应注册 code_coverage_check 工具', () => {
    const registerMock = vi.fn()
    const ctx = { tools: { register: registerMock } }

    apply(ctx)

    expect(registerMock).toHaveBeenCalledOnce()
    expect(registerMock).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'code_coverage_check',
        description: expect.stringContaining('分析 AI 生成代码的测试覆盖率'),
        parameters: expect.objectContaining({
          properties: expect.objectContaining({
            cwd: expect.objectContaining({ type: 'string' }),
            testCommand: expect.objectContaining({ type: 'string' }),
          }),
          required: ['cwd'],
        }),
        output: expect.objectContaining({
          schema: expect.objectContaining({ type: 'object' }),
          render: expect.any(Function),
          presentationMeta: expect.any(Function),
        }),
        execute: expect.any(Function),
        presentResult: expect.any(Function),
      }),
    )
  })

  it('工具 execute 应返回结构化结果（报告 + 摘要）', async () => {
    const registerMock = vi.fn()
    const ctx = { tools: { register: registerMock } }

    apply(ctx)

    // 获取注册的工具
    const tool = registerMock.mock.calls[0][0]
    expect(tool.name).toBe('code_coverage_check')

    // 执行工具
    const result = await tool.execute({
      cwd: fakeProject,
      dshRoot,
    })

    // 返回对象而非字符串
    expect(typeof result).toBe('object')
    expect(result).not.toBeNull()

    // 类型断言收窄（TS 下 result 是 unknown/Promise<unknown>）
    const r = result as { report: string; summary: Record<string, unknown> }

    // report：纯文本，无 ANSI 转义码，含关键信息
    expect(typeof r.report).toBe('string')
    expect(r.report).not.toMatch(/\x1B\[[0-9;]*m/)
    expect(r.report).toContain('dsh-code-coverage')
    expect(r.report).toContain('AI 代码')
    expect(r.report).toContain('人工代码')
    expect(r.report).toContain('信任分')

    // summary：卡片摘要字段齐全
    expect(typeof r.summary.trustScore).toBe('number')
    expect(['A', 'B', 'C', 'D']).toContain(r.summary.grade)
    expect(typeof r.summary.aiCoveragePct).toBe('number')
    expect(typeof r.summary.humanCoveragePct).toBe('number')
    expect(typeof r.summary.sessionCount).toBe('number')
    expect(typeof r.summary.untestedAiCount).toBe('number')
  }, 120000)

  it('presentResult 应从 meta 渲染信任分卡片', () => {
    const registerMock = vi.fn()
    const ctx = { tools: { register: registerMock } }
    apply(ctx)
    const tool = registerMock.mock.calls[0][0]

    const view = tool.presentResult(undefined, {
      content: [],
      isError: false,
      meta: {
        trustScore: 68,
        grade: 'B',
        aiCoveragePct: 68,
        humanCoveragePct: 5,
        aiLines: 870,
        humanLines: 9772,
        aiFileCount: 5,
        sessionCount: 17,
        untestedAiCount: 3,
        topRiskFile: 'src/userealsendmutation.ts',
        topRiskUncoveredLines: 250,
      },
    })

    expect(view.card).toBe('generic')
    expect(view.title).toContain('信任分 68/100 (B)')
    expect(view.title).toContain('AI 68% vs 人工 5%')
    // 条形图字符 + 高危文件提示
    expect(view.content[0].text).toContain('█')
    expect(view.content[0].text).toContain('userealsendmutation.ts')
  })

  it('presentResult 对无效 meta 应返回 undefined（降级为通用卡片）', () => {
    const registerMock = vi.fn()
    const ctx = { tools: { register: registerMock } }
    apply(ctx)
    const tool = registerMock.mock.calls[0][0]

    const view = tool.presentResult(undefined, { content: [], isError: false, meta: 'garbage' })
    expect(view).toBeUndefined()
  })

  it('工具 execute 应处理错误情况', async () => {
    const registerMock = vi.fn()
    const ctx = { tools: { register: registerMock } }

    apply(ctx)

    // 获取注册的工具
    const tool = registerMock.mock.calls[0][0]

    // 测试无效路径
    await expect(
      tool.execute({
        cwd: '/invalid/path',
      }),
    ).rejects.toThrow('代码覆盖率分析失败')
  })
})