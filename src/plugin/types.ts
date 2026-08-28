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
  /** 可选的展示元数据投影（随 session log 持久化，供 presentResult 重放读取） */
  presentationMeta?: (args: unknown, value: unknown) => unknown
}

/**
 * 传递给 presentResult 的完成态结果投影
 * （与 @deepseek-ai/dsh-tools 的 ToolResult 对齐）
 */
export interface ToolResult {
  /** 最终面向模型的内容块（失败时为渲染后的错误文本） */
  content: TextBlock[]
  /** 调用是否失败 */
  isError: boolean
  /** presentationMeta 投影的展示元数据（未声明投影器或嵌套调用时缺省） */
  meta?: unknown
}

/** 通用完成态卡片：替换标题 + 重组后的 UI 内容 */
export interface GenericResultView {
  card: 'generic'
  /** 完成态卡片的替换标题（缺省沿用 pending 标题） */
  title?: string
  /** UI 侧展示内容块（缺省时 UI 渲染原始结果内容） */
  content?: TextBlock[]
}

/** 完成态渲染意图（封闭联合；本插件仅使用 generic） */
export type ToolResultView = GenericResultView

/** 工具定义 */
export interface ToolDefinition {
  name: string
  description: string
  parameters: Record<string, unknown>
  /** DSH 强制要求：工具输出契约声明 */
  output: ToolOutputDefinition
  execute: (params: Record<string, unknown>) => Promise<unknown>
  /** 可选：完成态展示器（从 result.meta 读回 presentationMeta 投影的数据） */
  presentResult?: (args: unknown, result: ToolResult) => ToolResultView | undefined
}