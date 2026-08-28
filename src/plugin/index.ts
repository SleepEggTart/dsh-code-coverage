/**
 * DSH 插件入口：注册 code_coverage_check 工具。
 * 遵循 DSH 插件规范：导出 name/inject/apply。
 */
import { runPipeline } from '../pipeline.js'
import { renderTerminalReport } from '../report/terminal.js'
import type { ToolContext, ToolDefinition, ToolResult } from './types.js'

/** 插件名称 */
export const name = 'dsh-code-coverage'

/** 插件依赖注入 */
export const inject = ['tools']

/** 卡片摘要：presentationMeta 持久化 → presentResult 读回的最小数据集 */
interface CoverageSummary {
  /** 信任分 0-100（无 AI 代码时为 null） */
  trustScore: number | null
  /** 信任等级（无 AI 代码时为 null） */
  grade: string | null
  /** AI 代码覆盖率（0-100） */
  aiCoveragePct: number
  /** 人工代码覆盖率（0-100） */
  humanCoveragePct: number
  /** AI 代码可执行行数 */
  aiLines: number
  /** 人工代码可执行行数 */
  humanLines: number
  /** AI 文件数 */
  aiFileCount: number
  /** 参与归因的 session 数 */
  sessionCount: number
  /** 未测 AI 文件数 */
  untestedAiCount: number
  /** 高危未测 Top1 文件（无则为 null） */
  topRiskFile: string | null
  /** 高危未测 Top1 的未覆盖行数（无则为 null） */
  topRiskUncoveredLines: number | null
}

/** execute 的结构化返回值（报告 + 卡片摘要） */
interface CoverageCheckResult {
  /** 模型可见的纯文本报告 */
  report: string
  /** UI 卡片摘要（经 presentationMeta 持久化） */
  summary: CoverageSummary
}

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
 * 生成 20 格 unicode 条形图（█ 已覆盖 / ░ 未覆盖）
 * @param pct - 覆盖率 0-100
 */
function bar(pct: number): string {
  const filled = Math.max(0, Math.min(20, Math.round(pct / 5)))
  return '█'.repeat(filled) + '░'.repeat(20 - filled)
}

/**
 * 校验并收窄 meta 为卡片摘要（presentResult 读回路径，不可信输入需防御）
 */
function toSummary(meta: unknown): CoverageSummary | undefined {
  if (typeof meta !== 'object' || meta === null) return undefined
  const s = meta as Record<string, unknown>
  if (typeof s.trustScore !== 'number' && s.trustScore !== null) return undefined
  if (typeof s.aiCoveragePct !== 'number' || typeof s.humanCoveragePct !== 'number') return undefined
  return meta as CoverageSummary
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
        type: 'object',
        description: '覆盖率检查结果：纯文本报告 + 卡片摘要',
        properties: {
          report: { type: 'string', description: '纯文本覆盖率报告（模型可见）' },
          summary: { type: 'object', description: 'UI 卡片摘要（presentationMeta 投影源）' },
        },
        required: ['report', 'summary'],
      },
      // 模型只看纯文本报告，summary 仅供 UI 卡片使用
      render: (_args, value) => {
        const v = value as { report: string }
        return [{ type: 'text', text: v.report }]
      },
      // 卡片摘要随 session log 持久化，presentResult 在实时与重放路径统一读回
      presentationMeta: (_args, value) => (value as CoverageCheckResult).summary,
    },
    execute: async (params: Record<string, unknown>): Promise<CoverageCheckResult> => {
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
        const report = stripAnsi(
          renderTerminalReport({
            projectRoot: result.projectRoot,
            sessionCount: result.sessionCount,
            coverage: result.coverage,
            analysis: result.analysis,
            trust: result.trust,
          }),
        )

        // 投影卡片摘要
        const summary: CoverageSummary = {
          trustScore: result.trust.score,
          grade: result.trust.grade,
          aiCoveragePct: result.analysis.ai.coveragePct,
          humanCoveragePct: result.analysis.human.coveragePct,
          aiLines: result.analysis.ai.totalLines,
          humanLines: result.analysis.human.totalLines,
          aiFileCount: result.analysis.ai.fileCount,
          sessionCount: result.sessionCount,
          untestedAiCount: result.analysis.untestedAiFiles.length,
          topRiskFile: result.analysis.untestedAiFiles[0]?.file ?? null,
          topRiskUncoveredLines: result.analysis.untestedAiFiles[0]?.uncoveredLines ?? null,
        }

        return { report, summary }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        throw new Error(`代码覆盖率分析失败: ${message}`)
      }
    },
    // 完成态展示器：从持久化的 meta 读回摘要，生成信任分卡片（标题 + unicode 条形图）
    presentResult: (_args, result: ToolResult) => {
      const summary = toSummary(result.meta)
      if (!summary) return undefined

      // 标题：信任分 68/100 (B) · AI 68% vs 人工 5%
      const title =
        summary.trustScore === null || summary.grade === null
          ? '未发现 AI 生成代码'
          : `信任分 ${summary.trustScore}/100 (${summary.grade}) · AI ${Math.round(summary.aiCoveragePct)}% vs 人工 ${Math.round(summary.humanCoveragePct)}%`

      // 内容：双条形图 + 高危未测提示
      const lines = [
        `AI   ${bar(summary.aiCoveragePct)} ${Math.round(summary.aiCoveragePct)}%（${summary.aiLines} 行 · ${summary.aiFileCount} 文件）`,
        `人工 ${bar(summary.humanCoveragePct)} ${Math.round(summary.humanCoveragePct)}%（${summary.humanLines} 行）`,
      ]
      if (summary.topRiskFile && summary.topRiskUncoveredLines !== null) {
        lines.push(
          `高危未测 Top1: ${summary.topRiskFile}（${summary.topRiskUncoveredLines} 行未覆盖，共 ${summary.untestedAiCount} 个未测 AI 文件）`,
        )
      }

      return {
        card: 'generic',
        title,
        content: [{ type: 'text', text: lines.join('\n') }],
      }
    },
  }

  // 注册工具（红线：只允许 ctx.tools.register）
  ctx.tools.register(tool)
}