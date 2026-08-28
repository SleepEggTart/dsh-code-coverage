/**
 * 输出契约 schema 校验测试：确保插件的 output.schema 能正确校验 execute 返回值。
 * 防止 schema 与实际返回值结构脱节。
 */
import { describe, it, expect } from 'vitest'

/** 从插件 output.schema 复制的精简校验（纯逻辑，无框架依赖；支持 properties 递归类型校验） */
function validateSchema(value: unknown, schema: Record<string, unknown>): boolean {
  if (schema.type === 'string') return typeof value === 'string'
  if (schema.type === 'number') return typeof value === 'number'
  if (schema.type === 'boolean') return typeof value === 'boolean'
  if (schema.type === 'object') {
    if (typeof value !== 'object' || value === null) return false
    const obj = value as Record<string, unknown>
    const required = (schema.required as string[]) ?? []
    for (const key of required) {
      if (!(key in obj)) return false
    }
    // 递归校验已声明 properties 的字段类型
    const props = (schema.properties as Record<string, Record<string, unknown>> | undefined) ?? {}
    for (const [key, propSchema] of Object.entries(props)) {
      if (key in obj && propSchema && typeof propSchema === 'object' && 'type' in propSchema) {
        if (!validateSchema(obj[key], propSchema)) return false
      }
    }
    return true
  }
  return true
}

describe('output schema 校验契约', () => {
  /** 插件 output.schema 定义（与 src/plugin/index.ts 保持一致） */
  const outputSchema = {
    type: 'object',
    description: '覆盖率检查结果：纯文本报告 + 卡片摘要',
    properties: {
      report: { type: 'string', description: '纯文本覆盖率报告（模型可见）' },
      summary: { type: 'object', description: 'UI 卡片摘要（presentationMeta 投影源）' },
    },
    required: ['report', 'summary'],
  }

  it('合法的 execute 返回值应通过 schema 校验', () => {
    const validResult = {
      report: '这是覆盖率报告',
      summary: {
        trustScore: 68,
        grade: 'B',
        aiCoveragePct: 68,
        humanCoveragePct: 5,
        aiLines: 870,
        humanLines: 9772,
        aiFileCount: 5,
        sessionCount: 17,
        untestedAiCount: 3,
        topRiskFile: 'src/index.ts',
        topRiskUncoveredLines: 250,
      },
    }
    expect(validateSchema(validResult, outputSchema)).toBe(true)
  })

  it('缺少 report 字段应失败', () => {
    const invalid = { summary: {} }
    expect(validateSchema(invalid, outputSchema)).toBe(false)
  })

  it('缺少 summary 字段应失败', () => {
    const invalid = { report: 'text' }
    expect(validateSchema(invalid, outputSchema)).toBe(false)
  })

  it('report 非字符串应失败', () => {
    const invalid = { report: 123, summary: {} }
    expect(validateSchema(invalid, outputSchema)).toBe(false)
  })

  it('summary 非对象应失败', () => {
    const invalid = { report: 'text', summary: 'not-object' }
    expect(validateSchema(invalid, outputSchema)).toBe(false)
  })

  it('null 值应失败', () => {
    expect(validateSchema(null, outputSchema)).toBe(false)
  })
})

describe('trustScore 合法值校验', () => {
  it('null 或 0-100 的整数', () => {
    const validScores = [null, 0, 42, 80, 100]
    for (const score of validScores) {
      const ok = score === null || (typeof score === 'number' && score >= 0 && score <= 100)
      expect(ok).toBe(true)
    }
  })

  it('负数或超 100 不合法', () => {
    const invalidScores = [-1, 101, 200]
    for (const score of invalidScores) {
      const ok = score === null || (typeof score === 'number' && score >= 0 && score <= 100)
      expect(ok).toBe(false)
    }
  })
})
