import pc from 'picocolors'
import { hasFullCoverage } from '../core/analyze.js'
import type { AnalyzeResult, CoverageResult, TrustScore } from '../core/types.js'

/** 千分位格式化 */
function fmt(n: number): string {
  return n.toLocaleString('en-US')
}

/** 覆盖率条形图（10 格） */
function bar(pct: number): string {
  const filled = Math.round(pct / 10)
  return '█'.repeat(filled) + '░'.repeat(10 - filled)
}

/** epoch 毫秒 → YYYY-MM-DD */
function fmtDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

/**
 * 终端报告：AI vs 人工覆盖率对比 + 高危未测 AI 文件清单。
 * 不引入表格库，手工对齐（padEnd/padStart）。
 */
export function renderTerminalReport(opts: {
  projectRoot: string
  sessionCount: number
  coverage: CoverageResult
  analysis: AnalyzeResult
  trust: TrustScore
  topN?: number
}): string {
  const { projectRoot, sessionCount, coverage, analysis, trust } = opts
  const topN = opts.topN ?? 10
  const lines: string[] = []

  lines.push(pc.bold('dsh-code-coverage') + pc.dim(' v0.1.0'))
  lines.push(pc.dim(`项目: ${projectRoot}（归因 ${sessionCount} 个 session）`))
  lines.push('')

  // 对比表
  const header = ['归因', '文件', '可执行行', '覆盖行', '覆盖率']
    .map((h, i) => (i === 0 ? pc.bold(h.padEnd(10)) : pc.bold(h)))
    .join('  ')
  lines.push(header)
  lines.push(pc.dim('─'.repeat(56)))
  lines.push(renderRow('AI 代码', analysis.ai))
  lines.push(renderRow('人工代码', analysis.human))
  lines.push('')

  // 信任分
  if (trust.score === null) {
    lines.push(pc.yellow('信任分: —（未在该项目归因到 AI 代码）'))
  } else {
    const color = trust.grade === 'A' ? pc.green : trust.grade === 'B' ? pc.blue : trust.grade === 'C' ? pc.yellow : pc.red
    lines.push(`信任分: ${pc.bold(color(`${trust.score}/100`))} ${color(`(${trust.grade})`)}`)
  }
  lines.push('')

  // 测试命令说明
  if (!coverage.testRan) {
    lines.push(
      pc.yellow(
        coverage.testCommand === null
          ? '⚠ 未探测到测试命令（package.json 无 scripts.test），无法判断覆盖情况'
          : '⚠ 测试执行未产出覆盖率数据，无法判断覆盖情况',
      ),
    )
    lines.push('')
  } else {
    lines.push(pc.dim(`测试命令: ${coverage.testCommand}`))
    lines.push('')
  }

  // 高危未测 AI 文件
  if (analysis.untestedAiFiles.length === 0) {
    lines.push(coverage.testRan && hasFullCoverage(analysis)
      ? pc.green('✓ 所有 AI 代码文件均已被测试覆盖')
      : pc.yellow('⚠ 证据不足，无法确认 AI 代码是否全部覆盖'))
  } else {
    lines.push(pc.bold(`高危未测 AI 文件 Top ${Math.min(topN, analysis.untestedAiFiles.length)}`) + pc.dim('（按未覆盖行数）'))
    lines.push(pc.dim('─'.repeat(56)))
    analysis.untestedAiFiles.slice(0, topN).forEach((f, i) => {
      const when = f.lastWriteAt ? `最后 AI 写入 ${fmtDate(f.lastWriteAt)}` : ''
      lines.push(
        `  ${String(i + 1).padStart(2)}. ${f.file}`.padEnd(46) +
          pc.red(`未覆盖 ${fmt(f.uncoveredLines)} 行`) +
          (when ? pc.dim(`  ${when}`) : ''),
      )
    })
    if (analysis.untestedAiFiles.length > topN) {
      lines.push(pc.dim(`  … 其余 ${analysis.untestedAiFiles.length - topN} 个文件见 --json 输出`))
    }
    lines.push('')
  }

  if (analysis.aiFilesMissingCoverage > 0) {
    lines.push(pc.yellow(`⚠ ${analysis.aiFilesMissingCoverage} 个 AI 文件未出现在覆盖率报告中或没有可统计行，分数仅代表已统计部分`))
    lines.push('')
  }

  lines.push(pc.dim('⚠ 覆盖率是起点指标，不是质量判决。'))
  return lines.join('\n')
}

function renderRow(label: string, stats: { fileCount: number; totalLines: number; coveredLines: number; coveragePct: number }): string {
  const pct = stats.coveragePct
  const pctStr = `${String(pct).padStart(3)}%`
  const coloredPct =
    pct >= 80 ? pc.green(pctStr) : pct >= 60 ? pc.blue(pctStr) : pct >= 40 ? pc.yellow(pctStr) : pc.red(pctStr)
  return (
    label.padEnd(12) +
    String(stats.fileCount).padStart(4) +
    String(fmt(stats.totalLines)).padStart(10) +
    String(fmt(stats.coveredLines)).padStart(8) +
    '  ' +
    coloredPct +
    '  ' +
    pc.dim(bar(pct))
  )
}
