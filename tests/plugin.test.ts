/**
 * DSH 插件单元测试
 */
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { apply, name, inject } from '../src/plugin/index.js'
import { makeFakeDsh } from './helpers/fake-dsh.js'
import { appendHistory } from '../src/core/history.js'
import fs from 'node:fs'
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

  afterAll(() => {
    cleanup()
    // 清理插件 execute 产生的运行产物，保持 fixture 干净
    fs.rmSync(path.join(fakeProject, 'dsh-fix-plan.json'), { force: true })
    fs.rmSync(path.join(fakeProject, '.dsh-coverage'), { recursive: true, force: true })
  })

  /** 从注册 mock 中按名取工具 */
  function getTool(registerMock: ReturnType<typeof vi.fn>, toolName: string) {
    const tool = registerMock.mock.calls.map((c) => c[0]).find((t) => t.name === toolName)
    expect(tool).toBeDefined()
    return tool
  }

  it('应导出正确的插件元数据', () => {
    expect(name).toBe('dsh-code-coverage')
    expect(inject).toEqual(['tools'])
    expect(typeof apply).toBe('function')
  })

  it('应注册 check/fix/verify 三个工具', () => {
    const registerMock = vi.fn()
    const ctx = { tools: { register: registerMock } }

    apply(ctx)

    expect(registerMock).toHaveBeenCalledTimes(3)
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

    // fix / verify 工具同样带完整契约注册
    const fixTool = getTool(registerMock, 'code_coverage_fix')
    expect(fixTool.output).toEqual(
      expect.objectContaining({
        schema: expect.objectContaining({ type: 'object' }),
        render: expect.any(Function),
        presentationMeta: expect.any(Function),
      }),
    )
    const verifyTool = getTool(registerMock, 'code_coverage_verify')
    expect(verifyTool.output).toEqual(
      expect.objectContaining({
        schema: expect.objectContaining({ type: 'object' }),
        render: expect.any(Function),
        presentationMeta: expect.any(Function),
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

  it('check 工具存在历史存档时报告应提示可调用 verify', async () => {
    // 写入一条确定性基线存档
    fs.rmSync(path.join(fakeProject, '.dsh-coverage'), { recursive: true, force: true })
    appendHistory(fakeProject, {
      timestamp: '2026-08-28T10:00:00.000Z',
      trustScore: 30,
      grade: 'D',
      aiCoveragePct: 20,
      humanCoveragePct: 100,
      untestedAiCount: 3,
      untestedAiLines: 60,
      sessionCount: 1,
    })

    const registerMock = vi.fn()
    const ctx = { tools: { register: registerMock } }
    apply(ctx)
    const tool = getTool(registerMock, 'code_coverage_check')

    const result = await tool.execute({ cwd: fakeProject, dshRoot })
    const r = result as { report: string }

    // 报告末尾包含上次存档摘要与 verify 引导
    expect(r.report).toContain('上次运行存档')
    expect(r.report).toContain('30（D）')
    expect(r.report).toContain('code_coverage_verify')

    // 无存档时不出现提示（清空后重跑）
    fs.rmSync(path.join(fakeProject, '.dsh-coverage'), { recursive: true, force: true })
    const result2 = await tool.execute({ cwd: fakeProject, dshRoot })
    const r2 = result2 as { report: string }
    expect(r2.report).not.toContain('上次运行存档')
  }, 120000)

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

  it('fix 工具 execute 应生成补测试计划并写入 dsh-fix-plan.json', async () => {
    const registerMock = vi.fn()
    const ctx = { tools: { register: registerMock } }
    apply(ctx)
    const fixTool = getTool(registerMock, 'code_coverage_fix')

    const result = await fixTool.execute({ cwd: fakeProject, dshRoot })
    const r = result as { report: string; summary: Record<string, unknown> }

    // fake-project 中 ai-b.js 0 覆盖 → 必有修复目标
    expect(r.summary.targetCount).toBeGreaterThanOrEqual(1)
    expect(typeof r.summary.topFile).toBe('string')
    expect(typeof r.summary.topUncoveredLines).toBe('number')
    // 报告含 agent 指引与验证提示
    expect(r.report).toContain('补测试计划')
    expect(r.report).toContain('code_coverage_verify')

    // 计划文件已写入项目根，含 baseline 与 targets
    const planPath = path.join(fakeProject, 'dsh-fix-plan.json')
    expect(fs.existsSync(planPath)).toBe(true)
    const plan = JSON.parse(fs.readFileSync(planPath, 'utf-8')) as Record<string, unknown>
    expect(plan.tool).toBe('dsh-code-coverage')
    expect(Array.isArray(plan.targets)).toBe(true)
    expect((plan.targets as unknown[]).length).toBeGreaterThanOrEqual(1)

    // 运行存档已建立（verify 的基线）
    expect(fs.existsSync(path.join(fakeProject, '.dsh-coverage', 'history.jsonl'))).toBe(true)
  }, 120000)

  it('fix 工具 presentResult 应渲染补测试计划卡片', () => {
    const registerMock = vi.fn()
    const ctx = { tools: { register: registerMock } }
    apply(ctx)
    const fixTool = getTool(registerMock, 'code_coverage_fix')

    const view = fixTool.presentResult(undefined, {
      content: [],
      isError: false,
      meta: {
        targetCount: 1,
        topFile: 'src/ai-b.js',
        topUncoveredLines: 12,
        topSuggestedTestFile: 'src/ai-b.test.js',
        trustScore: 55,
      },
    })

    expect(view.card).toBe('generic')
    expect(view.title).toContain('1 个目标')
    expect(view.title).toContain('src/ai-b.js')
    expect(view.content[0].text).toContain('src/ai-b.test.js')
  })

  it('fix 工具 presentResult 对无效 meta 应返回 undefined', () => {
    const registerMock = vi.fn()
    const ctx = { tools: { register: registerMock } }
    apply(ctx)
    const fixTool = getTool(registerMock, 'code_coverage_fix')

    expect(fixTool.presentResult(undefined, { content: [], isError: false, meta: {} })).toBeUndefined()
  })

  it('verify 工具 execute 应输出与基线的对比报告', async () => {
    // 先写入确定性基线（低信任分低覆盖，确保对比语义明确）
    fs.rmSync(path.join(fakeProject, '.dsh-coverage'), { recursive: true, force: true })
    appendHistory(fakeProject, {
      timestamp: '2026-08-28T10:00:00.000Z',
      trustScore: 30,
      grade: 'D',
      aiCoveragePct: 20,
      humanCoveragePct: 100,
      untestedAiCount: 3,
      untestedAiLines: 60,
      sessionCount: 1,
    })

    const registerMock = vi.fn()
    const ctx = { tools: { register: registerMock } }
    apply(ctx)
    const verifyTool = getTool(registerMock, 'code_coverage_verify')

    const result = await verifyTool.execute({ cwd: fakeProject, dshRoot })
    const r = result as { report: string; summary: Record<string, unknown> }

    // 报告含对比与闭环结论
    expect(r.report).toContain('闭环')
    expect(r.report).toContain('30 →')
    // 摘要字段完整
    expect(typeof r.summary.success).toBe('boolean')
    expect(r.summary.beforeTrustScore).toBe(30)
    expect(typeof r.summary.afterTrustScore).toBe('number')
    expect(typeof r.summary.afterAiCoveragePct).toBe('number')
  }, 120000)

  it('verify 工具无基线时应报错', async () => {
    // 清空存档制造"无基线"状态
    fs.rmSync(path.join(fakeProject, '.dsh-coverage'), { recursive: true, force: true })

    const registerMock = vi.fn()
    const ctx = { tools: { register: registerMock } }
    apply(ctx)
    const verifyTool = getTool(registerMock, 'code_coverage_verify')

    await expect(verifyTool.execute({ cwd: fakeProject, dshRoot })).rejects.toThrow('闭环验证失败')
  })

  it('verify 工具 presentResult 应渲染闭环结果卡片', () => {
    const registerMock = vi.fn()
    const ctx = { tools: { register: registerMock } }
    apply(ctx)
    const verifyTool = getTool(registerMock, 'code_coverage_verify')

    const view = verifyTool.presentResult(undefined, {
      content: [],
      isError: false,
      meta: {
        success: true,
        beforeTrustScore: 30,
        afterTrustScore: 55,
        beforeAiCoveragePct: 20,
        afterAiCoveragePct: 45,
        untestedAiCount: 1,
      },
    })

    expect(view.card).toBe('generic')
    expect(view.title).toContain('闭环成功')
    expect(view.title).toContain('30 → 55')
    expect(view.content[0].text).toContain('20% → 45%')
  })

  it('verify 工具 presentResult 闭环未生效时应包含提示', () => {
    const registerMock = vi.fn()
    const ctx = { tools: { register: registerMock } }
    apply(ctx)
    const verifyTool = getTool(registerMock, 'code_coverage_verify')

    const view = verifyTool.presentResult(undefined, {
      content: [],
      isError: false,
      meta: {
        success: false,
        beforeTrustScore: 30,
        afterTrustScore: 30,
        beforeAiCoveragePct: 20,
        afterAiCoveragePct: 20,
        untestedAiCount: 3,
      },
    })

    expect(view.title).toContain('闭环未生效')
    expect(view.content[0].text).toContain('检查新增测试')
  })

  it('verify 工具 presentResult 对无效 meta 应返回 undefined', () => {
    const registerMock = vi.fn()
    const ctx = { tools: { register: registerMock } }
    apply(ctx)
    const verifyTool = getTool(registerMock, 'code_coverage_verify')

    expect(verifyTool.presentResult(undefined, { content: [], isError: false, meta: 'garbage' })).toBeUndefined()
  })
})