/**
 * fix 计划构建模块：从分析结果提取高危未测 AI 文件，生成结构化补测试指引。
 * CLI 只负责"发现 + 计划 + 验证"，测试代码的生成交给 DSH agent（吃生态协同）。
 */
import type { AnalyzeResult, LineRange, TrustScore, UntestedAiFile } from './types.js'
import { hasFullCoverage } from './analyze.js'

/** 单个补测试目标 */
export interface FixTarget {
  /** 源文件相对路径（正斜杠） */
  file: string
  /** 可执行行总数 */
  totalLines: number
  /** 未覆盖行数 */
  uncoveredLines: number
  /** 未覆盖行区间（行级 gap 交叉结果，最多 8 个；agent 可精确定位） */
  uncoveredRanges: LineRange[]
  /** 最后一次 AI 写入时间（epoch 毫秒），未知为 null */
  lastWriteAt: number | null
  /** 建议的测试文件路径（与源文件同目录，<name>.test.<ext> 约定） */
  suggestedTestFile: string
  /** 给 agent 的补测试指引 */
  guidance: string
}

/** 将行区间列表渲染为人类可读形式：[45-80, 120] → "第 45-80 行、第 120 行" */
function renderRanges(ranges: LineRange[]): string {
  return ranges
    .map((r) => (r.start === r.end ? `第 ${r.start} 行` : `第 ${r.start}-${r.end} 行`))
    .join('、')
}

/** fix 计划（dsh-fix-plan.json 的结构，供 agent 消费的机器可读格式） */
export interface FixPlan {
  /** 工具标识 */
  tool: 'dsh-code-coverage'
  /** 计划生成时间（ISO 字符串） */
  generatedAt: string
  /** 目标项目根（绝对路径） */
  projectRoot: string
  /** 生成计划时的基线指标 */
  baseline: {
    trustScore: number | null
    grade: string | null
    aiCoveragePct: number
    untestedAiCount: number
    aiFilesMissingCoverage?: number
  }
  /** 补测试目标（按未覆盖行数降序，最多 topN 个） */
  targets: FixTarget[]
  /** 完成后的下一步指引 */
  nextStep: string
}

/**
 * 由源文件路径推导建议测试文件路径：src/foo/bar.ts → src/foo/bar.test.ts
 */
function suggestTestFile(file: string): string {
  const m = file.match(/^(.*?)(\.[cm]?[jt]sx?)$/)
  if (!m) return `${file}.test.ts`
  return `${m[1]}.test${m[2]}`
}

/**
 * 构建 fix 计划
 * @param analysis 交叉分析结果
 * @param trust 信任分
 * @param projectRoot 目标项目根（绝对路径）
 * @param topN 取高危未测 AI 文件前 N 个
 */
export function buildFixPlan(
  analysis: AnalyzeResult,
  trust: TrustScore,
  projectRoot: string,
  topN: number,
): FixPlan {
  if (!Number.isSafeInteger(topN) || topN < 1) {
    throw new Error('补测试目标数 top 必须为正整数')
  }
  if (!analysis.untestedAiFiles.length && !hasFullCoverage(analysis)) {
    throw new Error('覆盖率数据不完整，无法确认是否需要补测试，请检查归因与报告范围')
  }
  const targets: FixTarget[] = analysis.untestedAiFiles.slice(0, topN).map((f: UntestedAiFile) => {
    // 防御性读取：兼容无区间数据的旧格式分析结果
    const ranges = f.uncoveredRanges ?? []
    const rangesHint =
      ranges.length > 0
        ? `未覆盖的具体位置：${renderRanges(ranges)}${ranges.length >= 8 ? '（仅列前 8 个区间）' : ''}。优先为这些行所在的函数与分支编写测试用例。`
        : ''
    return {
      file: f.file,
      totalLines: f.totalLines,
      uncoveredLines: f.uncoveredLines,
      uncoveredRanges: ranges,
      lastWriteAt: f.lastWriteAt,
      suggestedTestFile: suggestTestFile(f.file),
      guidance:
        `为 ${f.file} 编写单元测试到 ${suggestTestFile(f.file)}：` +
        `该文件有 DSH 修改记录，共 ${f.totalLines} 行可执行代码，其中 ${f.uncoveredLines} 行在本次测试中未覆盖。` +
        (rangesHint ? `${rangesHint} ` : '') +
        '优先覆盖其导出的公共函数与主要分支路径。',
    }
  })

  return {
    tool: 'dsh-code-coverage',
    generatedAt: new Date().toISOString(),
    projectRoot,
    baseline: {
      trustScore: trust.score,
      grade: trust.grade,
      aiCoveragePct: analysis.ai.coveragePct,
      untestedAiCount: analysis.untestedAiFiles.length,
      aiFilesMissingCoverage: analysis.aiFilesMissingCoverage,
    },
    targets,
    nextStep:
      targets.length === 0
        ? '没有需要修复的高危未测 AI 文件，已统计源码行均已覆盖'
        : analysis.aiFilesMissingCoverage
          ? '计划仅包含可统计的目标。覆盖率数据不完整，请核对统计范围后重新建立基线。'
          : '按 targets 生成测试后运行 dsh-code-coverage verify 验证信任分提升',
  }
}

/**
 * 渲染 fix 计划的终端摘要（人读版；机器可读版写入 dsh-fix-plan.json）
 */
export function renderFixPlan(plan: FixPlan): string {
  const lines: string[] = []
  const score = plan.baseline.trustScore === null ? '—' : `${plan.baseline.trustScore}/100 (${plan.baseline.grade})`

  lines.push('⚡ dsh-code-coverage fix — 高危未测 AI 文件补测试计划')
  lines.push('')
  lines.push(`  基线: 信任分 ${score} · AI 覆盖率 ${plan.baseline.aiCoveragePct}% · 未测 AI 文件 ${plan.baseline.untestedAiCount} 个`)

  if (plan.baseline.aiFilesMissingCoverage) lines.push(`  ⚠ ${plan.nextStep}`)
  if (plan.targets.length === 0) {
    lines.push('')
    lines.push('  ✓ 没有需要修复的高危未测 AI 文件')
    return lines.join('\n')
  }

  lines.push('')
  lines.push(`  Top ${plan.targets.length} 修复目标:`)
  let i = 0
  for (const t of plan.targets) {
    i++
    lines.push('')
    lines.push(`  ${i}. ${t.file}`)
    lines.push(`     未覆盖 ${t.uncoveredLines}/${t.totalLines} 行 · 建议测试文件: ${t.suggestedTestFile}`)
    if (t.uncoveredRanges.length > 0) {
      lines.push(`     未覆盖位置: ${renderRanges(t.uncoveredRanges)}`)
    }
  }
  lines.push('')
  lines.push('  → 完整指引已写入 dsh-fix-plan.json，交给 agent 按计划补测试')
  if (!plan.baseline.aiFilesMissingCoverage) {
    lines.push('  → 补完后运行 dsh-code-coverage verify 对比文件级覆盖指标')
  }
  return lines.join('\n')
}
