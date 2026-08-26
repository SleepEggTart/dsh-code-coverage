/**
 * DSH 工具类型定义
 * 由于 @deepseek-ai/dsh-tools 类型可能不可用，这里定义基本接口
 */

/** 工具上下文 */
export interface ToolContext {
  tools: {
    register: (tool: unknown) => void
  }
}

/** 内容块（与 dsh-llm 的 TextBlock 对齐） */
export interface TextBlock {
  type: 'text'
  text: string
}

/** 工具输出声明：DSH 要求注册工具必须声明 */
export interface ToolOutputDefinition {
  /** 校验 execute 返回值的 JSON Schema */
  schema: Record<string, unknown>
  /** 把校验后的返回值投影为模型可见内容块 */
  render: (args: unknown, value: unknown) => TextBlock[]
  /** 可选的展示元数据投影 */
  presentationMeta?: (args: unknown, value: unknown) => unknown
}

/** 工具定义 */
export interface ToolDefinition {
  name: string
  description: string
  parameters: Record<string, unknown>
  /** DSH 强制要求：工具输出契约声明 */
  output: ToolOutputDefinition
  execute: (params: Record<string, unknown>) => Promise<string>
}