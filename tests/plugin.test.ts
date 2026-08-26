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
          schema: expect.objectContaining({ type: 'string' }),
          render: expect.any(Function),
        }),
        execute: expect.any(Function),
      }),
    )
  })

  it('工具 execute 应返回纯文本报告', async () => {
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

    // 验证返回的是纯文本（不包含 ANSI 转义码）
    expect(typeof result).toBe('string')
    expect(result).not.toMatch(/\x1B\[[0-9;]*m/)
    
    // 验证包含关键信息
    expect(result).toContain('dsh-code-coverage')
    expect(result).toContain('AI 代码')
    expect(result).toContain('人工代码')
    expect(result).toContain('信任分')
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
})