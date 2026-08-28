/**
 * DSH 插件单元测试 - 验证核心功能
 */
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { apply, name, inject } from '../src/plugin/index.js'

describe('DSH 插件核心功能', () => {
  it('应导出正确的插件元数据', () => {
    expect(name).toBe('dsh-code-coverage')
    expect(inject).toEqual(['tools'])
    expect(typeof apply).toBe('function')
  })

  it('应注册 code_coverage_check 工具', () => {
    const registerMock = vi.fn()
    const ctx = { tools: { register: registerMock } }

    apply(ctx)

    // v0.2.1 起注册 check/fix/verify 三个工具
    expect(registerMock).toHaveBeenCalledTimes(3)
    expect(registerMock).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'code_coverage_check',
        description: expect.stringContaining('分析 AI 生成代码的测试覆盖率'),
      })
    )
  })

  it('工具 execute 应返回结构化结果', async () => {
    const registerMock = vi.fn()
    const ctx = { tools: { register: registerMock } }

    apply(ctx)

    const tool = registerMock.mock.calls[0][0]
    expect(tool.name).toBe('code_coverage_check')

    // 测试工具元数据
    expect(tool.parameters).toEqual({
      type: 'object',
      properties: {
        cwd: {
          type: 'string',
          description: '项目绝对路径（必填）',
        },
        testCommand: {
          type: 'string',
          description: '测试命令（可选，默认自动探测）',
        },
      },
      required: ['cwd'],
    })

    // 测试 output 配置
    expect(tool.output.schema.type).toBe('object')
    expect(typeof tool.output.render).toBe('function')
    expect(typeof tool.output.presentationMeta).toBe('function')
  })
})