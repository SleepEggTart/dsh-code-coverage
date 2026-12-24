/**
 * verify 对比渲染模块：输出当前运行与上次存档（基线）的指标对比。
 */
import type { HistoryEntry } from '../core/history.js'

/** 对比结果行 */
interface DeltaRow {
  /** 指标名（终端显示用） */
  label: string
  /** 基线值 */
  before: number | null
  /** 当前值 */
  after: number | null
  /** 数值越大越好（信任分/覆盖率），还是越小越好（未测数/未覆盖行） */
  higherIsBetter: boolean
}

/** 计算单指标的方向符号：↑ 改善 / ↓ 恶化 / → 持平 */
function deltaSymbol(row: DeltaRow): string {
  const { before, after, higherIsBetter } = row
  if (before === null || after === null) return '→'
  if (after === before) return '→'
  const improved = higherIsBetter ? after > before : after < before
  return improved ? '↑' : '↓'
}

/** 渲染单个指标的对比文本 */
function renderRow(row: DeltaRow): string {
  const sym = deltaSymbol(row)
  const b = row.before === null ? '—' : String(row.before)
  const a = row.after === null ? '—' : String(row.after)
  const d = row.before !== null && row.after !== null ? `${row.after - row.before > 0 ? '+' : ''}${row.after - row.before}` : '—'
  return `  ${row.label}: ${b} → ${a} (${d}) ${sym}`
}

/** 缺少文件或可统计行时，总分变化不能证明覆盖改善。 */
export function hasIncompleteEvidence(entry: HistoryEntry): boolean {
  return !Number.isFinite(entry.trustScore) || Boolean(entry.aiFilesMissingCoverage)
}

/** 文件级改善判定供 CLI、报告和插件卡片共用。 */
export function isClosedLoopSuccess(baseline: HistoryEntry, current: HistoryEntry): boolean {
  if (hasIncompleteEvidence(baseline) || hasIncompleteEvidence(current)) return false
  const trustUp = Number(current.trustScore) > Number(baseline.trustScore)
  const linesDown = current.untestedAiLines < baseline.untestedAiLines
  return trustUp || (current.trustScore === baseline.trustScore && linesDown)
}

/**
 * 渲染 verify 对比报告
 * @param baseline 上次存档（基线）
 * @param current 本次运行结果
 * @returns 终端文本（不含 ANSI 颜色，由调用方决定是否着色）
 */
export function renderVerifyReport(baseline: HistoryEntry, current: HistoryEntry): string {
  const rows: DeltaRow[] = [
    { label: '信任分   ', before: baseline.trustScore, after: current.trustScore, higherIsBetter: true },
    { label: 'AI 覆盖率%', before: baseline.aiCoveragePct, after: current.aiCoveragePct, higherIsBetter: true },
    { label: '未测AI文件', before: baseline.untestedAiCount, after: current.untestedAiCount, higherIsBetter: false },
    { label: '未覆盖行数', before: baseline.untestedAiLines, after: current.untestedAiLines, higherIsBetter: false },
  ]

  const success = isClosedLoopSuccess(baseline, current)

  const lines: string[] = []
  lines.push('🔍 dsh-code-coverage verify — 闭环验证')
  lines.push('')
  lines.push(`  基线: ${baseline.timestamp}`)
  lines.push(`  本次: ${current.timestamp}`)
  lines.push('')
  for (const row of rows) lines.push(renderRow(row))
  lines.push('')
  if (hasIncompleteEvidence(baseline) || hasIncompleteEvidence(current)) {
    lines.push('  ⚠ 闭环未生效，基线或本次覆盖率数据不完整，无法验证改善。请核对统计范围后重新建立基线。')
  } else {
    lines.push(success
      ? '  ✓ 闭环成功，文件级覆盖指标改善。仍需核对原目标行。'
      : '  ✗ 闭环未生效，指标未改善。检查新增测试是否覆盖了目标文件，或重跑 fix 更新计划')
  }
  return lines.join('\n')
}
