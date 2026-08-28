/**
 * 管线模块单元测试
 */
import { describe, it, expect } from 'vitest'
import { runPipeline } from '../src/pipeline.js'

describe('runPipeline', () => {
  it('应是一个函数', () => {
    expect(typeof runPipeline).toBe('function')
  })

  it('应返回 Promise', () => {
    // 注意：实际调用需要 DSH 环境，这里只测试类型
    expect(runPipeline.toString()).toContain('async')
  })
})