/**
 * DSH 插件快速测试
 */
import { describe, it, expect, vi } from 'vitest'
import { apply, name, inject } from '../src/plugin/index.js'

describe('DSH 插件快速测试', () => {
  it('插件元数据正确', () => {
    expect(name).toBe('dsh-code-coverage')
    expect(inject).toEqual(['tools'])
    expect(typeof apply).toBe('function')
  })

  it('插件注册工具', () => {
    const registerMock = vi.fn()
    const ctx = { tools: { register: registerMock } }

    apply(ctx)

    // v0.2.1 起注册 check/fix/verify 三个工具
    expect(registerMock).toHaveBeenCalledTimes(3)
    expect(registerMock).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'code_coverage_check',
      })
    )
  })
})