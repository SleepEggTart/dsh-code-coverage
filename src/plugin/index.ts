/**
 * DSH 插件入口：注册 code_coverage_check / code_coverage_fix / code_coverage_verify 三个工具。
 * 遵循 DSH 插件规范：导出 name/inject/apply。
 */
import path from 'node:path'
import fs from 'node:fs'
import { runPipeline } from '../pipeline.js'
import { renderTerminalReport } from '../report/terminal.js'
import { hasIncompleteEvidence, renderVerifyReport, isClosedLoopSuccess } from '../report/verify.js'
import { buildFixPlan } from '../core/fix.js'
import { appendHistory, buildEntry, lastEntry } from '../core/history.js'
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
  aiFilesMissingCoverage?: number
}

/** execute 的结构化返回值（报告 + 卡片摘要） */
interface CoverageCheckResult {
  /** 模型可见的纯文本报告 */
  report: string
  /** UI 卡片摘要（经 presentationMeta 持久化） */
  summary: CoverageSummary
}

/** fix 工具的卡片摘要 */
interface FixSummary {
  aiFilesMissingCoverage?: number
  /** 补测试目标数 */
  targetCount: number
  /** 高危未测 Top1 文件（无则为 null） */
  topFile: string | null
  /** Top1 未覆盖行数（无则为 null） */
  topUncoveredLines: number | null
  /** Top1 建议测试文件路径（无则为 null） */
  topSuggestedTestFile: string | null
  /** 生成计划时的信任分（无 AI 代码时为 null） */
  trustScore: number | null
}

/** fix 工具的结构化返回值 */
interface CoverageFixResult {
  report: string
  summary: FixSummary
}

/** verify 工具的卡片摘要 */
interface VerifySummary {
  incomplete?: boolean
  /** 闭环是否成功（信任分提升，或持平但未覆盖行下降） */
  success: boolean
  /** 基线信任分（无 AI 代码时为 null） */
  beforeTrustScore: number | null
  /** 本次信任分（无 AI 代码时为 null） */
  afterTrustScore: number | null
  /** 基线 AI 覆盖率（0-100） */
  beforeAiCoveragePct: number
  /** 本次 AI 覆盖率（0-100） */
  afterAiCoveragePct: number
  /** 本次未测 AI 文件数 */
  untestedAiCount: number
}

/** verify 工具的结构化返回值 */
interface CoverageVerifyResult {
  report: string
  summary: VerifySummary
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

/** 校验并收窄 meta 为 fix 卡片摘要 */
function toFixSummary(meta: unknown): FixSummary | undefined {
  if (typeof meta !== 'object' || meta === null) return undefined
  const s = meta as Record<string, unknown>
  if (typeof s.targetCount !== 'number') return undefined
  if (typeof s.trustScore !== 'number' && s.trustScore !== null) return undefined
  return meta as FixSummary
}

/** 校验并收窄 meta 为 verify 卡片摘要 */
function toVerifySummary(meta: unknown): VerifySummary | undefined {
  if (typeof meta !== 'object' || meta === null) return undefined
  const s = meta as Record<string, unknown>
  if (typeof s.success !== 'boolean') return undefined
  if (typeof s.afterTrustScore !== 'number' && s.afterTrustScore !== null) return undefined
  if (typeof s.beforeAiCoveragePct !== 'number' || typeof s.afterAiCoveragePct !== 'number') return undefined
  return meta as VerifySummary
}

/**
 * 应用插件：注册 code_coverage_check / code_coverage_fix / code_coverage_verify 三个工具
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
- 会生成覆盖率报告，首次数据完整的检查在 <cwd>/.dsh-coverage/history.jsonl 建立基线`,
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
        let report = stripAnsi(
          renderTerminalReport({
            projectRoot: result.projectRoot,
            sessionCount: result.sessionCount,
            coverage: result.coverage,
            analysis: result.analysis,
            trust: result.trust,
          }),
        )

        // 存在历史存档时提示 agent 可用 verify 直接对比（引导闭环行为）
        const baseline = lastEntry(cwd)
        if (baseline && !hasIncompleteEvidence(baseline)) {
          const prevScore = baseline.trustScore === null ? '无 AI 代码' : `${baseline.trustScore}（${baseline.grade}）`
          report += `\n\n上次运行存档: 信任分 ${prevScore} · AI 覆盖率 ${baseline.aiCoveragePct}% · ${baseline.timestamp}\n如需与上次对比验证变化，调用 code_coverage_verify。`
        } else if (result.analysis.aiFilesMissingCoverage) {
          report += '\n\n覆盖率数据不完整，未建立可复验的基线。'
        } else {
          appendHistory(cwd, buildEntry(result.analysis, result.trust, result.sessionCount))
          report += '\n\n已建立检查基线，补测后可调用 code_coverage_verify。'
        }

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
          aiFilesMissingCoverage: result.analysis.aiFilesMissingCoverage,
        }

        return { report, summary }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        throw new Error(`代码覆盖率分析失败: ${message}`)
      }
    },
    // 完成态展示器：从持久化的 meta 读回摘要，生成信任分卡片（标题 + unicode 条形图）
    presentResult: (_args, result: ToolResult) => {
      if (result.isError) return undefined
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
      if (summary.aiFilesMissingCoverage) {
        lines.push(`⚠ ${summary.aiFilesMissingCoverage} 个 AI 源文件缺少覆盖率数据，分数仅代表已统计部分`)
      }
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

  // ===== v0.2.1 插件侧闭环：fix（发现+计划）与 verify（验证）=====

  /** fix 工具：定位高危未测 AI 文件，生成补测试计划（计划写入 dsh-fix-plan.json，测试代码由 agent 编写） */
  const fixTool: ToolDefinition = {
    name: 'code_coverage_fix',
    description: `定位高危未测 AI 文件并生成补测试计划。

何时调用：
- 当用户想提高信任分 / 给 AI 代码补测试时
- 仅检查时停在 code_coverage_check，用户明确要求制定计划或补测时才调用本工具

行为：
- 运行目标项目测试并分析覆盖率
- 生成补测试计划写入 <cwd>/dsh-fix-plan.json（含目标文件、未覆盖行数、建议测试文件路径）
- 仅在用户要求补测后按计划编写测试，完成后调用 code_coverage_verify 验证

前置条件：
- 目标项目是 JavaScript/TypeScript 项目
- 先运行过测试（存在测试命令）

副作用：
- 会运行目标项目的测试命令
- 会写 <cwd>/dsh-fix-plan.json 与 <cwd>/.dsh-coverage/history.jsonl`,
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
        top: {
          type: 'number',
          description: '取高危未测文件前 N 个（可选，默认 1）',
        },
      },
      required: ['cwd'],
    },
    output: {
      schema: {
        type: 'object',
        description: '补测试计划结果：纯文本计划 + 卡片摘要',
        properties: {
          report: { type: 'string', description: '纯文本补测试计划（模型可见，含每个目标的编写指引）' },
          summary: { type: 'object', description: 'UI 卡片摘要（presentationMeta 投影源）' },
        },
        required: ['report', 'summary'],
      },
      render: (_args, value) => {
        const v = value as { report: string }
        return [{ type: 'text', text: v.report }]
      },
      presentationMeta: (_args, value) => (value as CoverageFixResult).summary,
    },
    execute: async (params: Record<string, unknown>): Promise<CoverageFixResult> => {
      const { cwd, testCommand, dshRoot, top } = params as {
        cwd: string
        testCommand?: string
        dshRoot?: string
        top?: number
      }

      try {
        // 先验证计划可生成，避免失败时覆盖基线。
        const result = await runPipeline({ cwd, testCommand, dshRoot })

        // 生成补测试计划并写入项目根（供 agent 与外部工具消费）
        const plan = buildFixPlan(result.analysis, result.trust, cwd, top ?? 1)
        fs.writeFileSync(
          path.join(cwd, 'dsh-fix-plan.json'),
          JSON.stringify(plan, null, 2) + '\n',
          'utf-8',
        )
        appendHistory(cwd, buildEntry(result.analysis, result.trust, result.sessionCount))

        // 模型可见报告：计划摘要 + 每个目标的补测试指引
        const guidance = plan.targets.map((t) => `- ${t.guidance}`).join('\n')
        const nextStep = result.analysis.aiFilesMissingCoverage
          ? `${plan.nextStep}在此之前，code_coverage_verify 无法判断改善。`
          : '用户要求补测并完成后，调用 code_coverage_verify 对比文件级覆盖指标。'
        const report = plan.targets.length === 0
          ? plan.nextStep
          : `已生成补测试计划（完整版已写入 ${path.join(cwd, 'dsh-fix-plan.json')}）：\n\n${guidance}\n\n${nextStep}`
        const summary: FixSummary = {
          aiFilesMissingCoverage: result.analysis.aiFilesMissingCoverage,
          targetCount: plan.targets.length,
          topFile: plan.targets[0]?.file ?? null,
          topUncoveredLines: plan.targets[0]?.uncoveredLines ?? null,
          topSuggestedTestFile: plan.targets[0]?.suggestedTestFile ?? null,
          trustScore: plan.baseline.trustScore,
        }

        return { report, summary }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        throw new Error(`生成补测试计划失败: ${message}`)
      }
    },
    presentResult: (_args, result: ToolResult) => {
      if (result.isError) return undefined
      const summary = toFixSummary(result.meta)
      if (!summary) return undefined

      const title =
        summary.targetCount === 0
          ? '补测试计划 · 无目标'
          : `补测试计划 · ${summary.targetCount} 个目标 · 高危 ${summary.topFile}（${summary.topUncoveredLines} 行未覆盖）`

      const lines: string[] = []
      if (summary.targetCount > 0 && summary.topFile && summary.topSuggestedTestFile) {
        lines.push(`高危: ${summary.topFile} → 建议测试 ${summary.topSuggestedTestFile}`)
        if (summary.trustScore !== null && !summary.aiFilesMissingCoverage) {
          lines.push(`当前信任分: ${summary.trustScore}/100 · 补测后运行 code_coverage_verify 验证提升`)
        }
      } else {
        lines.push('本次计划没有补测目标，请结合检查报告确认统计范围')
      }
      if (summary.aiFilesMissingCoverage) lines.push(`⚠ ${summary.aiFilesMissingCoverage} 个 AI 源文件缺少覆盖率数据`)

      return {
        card: 'generic',
        title,
        content: [{ type: 'text', text: lines.join('\n') }],
      }
    },
  }

  /** verify 工具：重跑管线并与上次存档对比，验证补测试闭环效果 */
  const verifyTool: ToolDefinition = {
    name: 'code_coverage_verify',
    description: `重跑覆盖率分析并与上次存档对比，验证补测试闭环效果。

何时调用：
- 在按补测试计划（code_coverage_fix）编写测试之后
- 当用户想确认信任分/覆盖率变化时

行为：
- 读取上次运行存档作为基线（无存档时报错）
- 重跑管线并对比信任分、AI 覆盖率、未测文件数、未覆盖行数
- 输出闭环结论：成功（指标改善）或未生效（需检查测试是否真正覆盖目标文件）

前置条件：
- 此前运行过 code_coverage_check 或 code_coverage_fix（建立基线存档）

副作用：
- 会运行目标项目的测试命令
- 会追加 <cwd>/.dsh-coverage/history.jsonl`,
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
    output: {
      schema: {
        type: 'object',
        description: '闭环验证结果：对比报告 + 卡片摘要',
        properties: {
          report: { type: 'string', description: '纯文本对比报告（模型可见）' },
          summary: { type: 'object', description: 'UI 卡片摘要（presentationMeta 投影源）' },
        },
        required: ['report', 'summary'],
      },
      render: (_args, value) => {
        const v = value as { report: string }
        return [{ type: 'text', text: v.report }]
      },
      presentationMeta: (_args, value) => (value as CoverageVerifyResult).summary,
    },
    execute: async (params: Record<string, unknown>): Promise<CoverageVerifyResult> => {
      const { cwd, testCommand, dshRoot } = params as {
        cwd: string
        testCommand?: string
        dshRoot?: string
      }

      try {
        // 读取基线（上次运行存档）
        const baseline = lastEntry(cwd)
        if (!baseline) {
          throw new Error('没有可对比的历史存档，请先运行 code_coverage_check 或 code_coverage_fix 建立基线')
        }

        // 重跑管线
        const result = await runPipeline({ cwd, testCommand, dshRoot })
        const current = buildEntry(result.analysis, result.trust, result.sessionCount)

        // 对比输出（存档在对比后追加，确保基线语义正确）
        const report = renderVerifyReport(baseline, current)
        if (!hasIncompleteEvidence(current)) appendHistory(cwd, current)

        const summary: VerifySummary = {
          incomplete: hasIncompleteEvidence(baseline) || hasIncompleteEvidence(current),
          success: isClosedLoopSuccess(baseline, current),
          beforeTrustScore: baseline.trustScore,
          afterTrustScore: current.trustScore,
          beforeAiCoveragePct: baseline.aiCoveragePct,
          afterAiCoveragePct: current.aiCoveragePct,
          untestedAiCount: current.untestedAiCount,
        }

        return { report, summary }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        throw new Error(`闭环验证失败: ${message}`)
      }
    },
    presentResult: (_args, result: ToolResult) => {
      if (result.isError) return undefined
      const summary = toVerifySummary(result.meta)
      if (!summary) return undefined

      const before = summary.beforeTrustScore === null ? '—' : String(summary.beforeTrustScore)
      const title = `闭环${summary.success ? '成功' : '未生效'} · 信任分 ${before} → ${summary.afterTrustScore}`

      const lines = [
        `AI 覆盖率: ${summary.beforeAiCoveragePct}% → ${summary.afterAiCoveragePct}%`,
        `剩余未测 AI 文件: ${summary.untestedAiCount} 个`,
      ]
      if (summary.incomplete) {
        lines.push('覆盖率数据不完整，请核对统计范围后重新建立基线')
      } else if (!summary.success) {
        lines.push('提示: 检查新增测试是否真正覆盖了计划中的目标文件')
      }

      return {
        card: 'generic',
        title,
        content: [{ type: 'text', text: lines.join('\n') }],
      }
    },
  }

  ctx.tools.register(fixTool)
  ctx.tools.register(verifyTool)
}
