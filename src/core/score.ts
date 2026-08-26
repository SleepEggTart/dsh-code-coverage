import type { AnalyzeResult, TrustScore } from './types.js'

/**
 * 信任分（Day 1 简化公式）：
 * 分数 = AI 代码行覆盖率取整；等级 A(≥80) / B(≥60) / C(≥40) / D。
 * 无 AI 代码时返回 null（不该给"没有 AI 代码"的项目打 0 分）。
 */
export function computeTrustScore(result: AnalyzeResult): TrustScore {
  if (result.ai.totalLines === 0) return { score: null, grade: null }
  const score = result.ai.coveragePct
  const grade = score >= 80 ? 'A' : score >= 60 ? 'B' : score >= 40 ? 'C' : 'D'
  return { score, grade }
}
