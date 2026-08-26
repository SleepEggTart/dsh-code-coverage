/**
 * DSH 插件入口：注册 code_coverage_check 工具。
 * 遵循 DSH 插件规范：导出 name/inject/apply。
 */
import { runPipeline } from '../pipeline.js'
import { renderTerminalReport } from '../report/terminal.js'
import type { ToolContext, ToolDefinition } from './types.js'

/** 插件名称 */
export const name = 'dsh-code-coverage'

/** 插件依赖注入 */
export const inject = ['tools']

/**
 * 移除 ANSI 转义码（用于生成纯文本报告）
 * @param str - 包含 ANSI 转义码的字符串
 * @returns 移除转义码后的字符串
 */
function stripAnsi(str: string): string {
  // 匹配 ANSI 转义码（包括颜色、样式等）
  return str.replace(/\x1B\[[0-9;]*m/g, '')
}

/**
 * 应用插件：注册 code_coverage_check 工具
 * @param ctx - 工具上下文
 */
export function apply(ctx: ToolContext): void {
  const tool: ToolDefinition = {
    name: 'code_coverage_check',
    description: `分析 AI 生成代码的测试覆盖率。

何时调用：
- 当用户想了解 AI 生成代码的测试覆盖情况时
- 当用户需要评估 AI 代码的质量和风险时

前置条件：
- 目标项目是 JavaScript/TypeScript 项目
- 读取 ~/.dsh session 日志做归因
- 项目中有测试文件

副作用：
- 会运行目标项目的测试命令（如 npm test）
- 会生成覆盖率报告`,
    parameters: {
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
    },
    // DSH 强制要求：声明输出契约（schema 校验 execute 返回值，render 投影为模型可见内容）
    output: {
      schema: {
        type: 'string',
        description: '纯文本覆盖率报告',
      },
      render: (_args, value) => [{ type: 'text', text: String(value) }],
    },
    execute: async (params: Record<string, unknown>): Promise<string> => {
      const { cwd, testCommand, dshRoot } = params as {
        cwd: string
        testCommand?: string
        dshRoot?: string
      }

      try {
        // 执行管线
        const result = await runPipeline({
          cwd,
          testCommand,
          dshRoot,
        })

        // 生成纯文本报告（移除 ANSI 转义码）
        const report = renderTerminalReport({
          projectRoot: result.projectRoot,
          sessionCount: result.sessionCount,
          coverage: result.coverage,
          analysis: result.analysis,
          trust: result.trust,
        })

        // 移除 ANSI 转义码，返回纯文本
        return stripAnsi(report)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        throw new Error(`代码覆盖率分析失败: ${message}`)
      }
    },
  }

  // 注册工具（红线：只允许 ctx.tools.register）
  ctx.tools.register(tool)
}