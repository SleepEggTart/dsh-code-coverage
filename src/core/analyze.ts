import type {
  AnalyzeResult,
  AttributionResult,
  CoverageResult,
  GroupStats,
  UntestedAiFile,
} from './types.js'

/** 汇总一组文件的行级统计 */
function summarize(covs: { totalLines: number; coveredLines: number }[]): GroupStats {
  const totalLines = covs.reduce((s, c) => s + c.totalLines, 0)
  const coveredLines = covs.reduce((s, c) => s + c.coveredLines, 0)
  return {
    fileCount: covs.length,
    totalLines,
    coveredLines,
    coveragePct: totalLines === 0 ? 0 : Math.round((coveredLines / totalLines) * 100),
  }
}

/**
 * 归因 × 覆盖率交叉分析。
 *
 * 分组规则：覆盖率报告中的文件，出现在归因结果里 → AI 组，否则 → 人工组。
 * 归因到但不在覆盖率报告中的 AI 文件单独计数（aiFilesMissingCoverage）。
 *
 * @param attribution DSH session 归因结果
 * @param coverage c8 覆盖率结果（testRan=false 时 files 为空，AI 组全部按 0% 处理）
 */
export function analyze(attribution: AttributionResult, coverage: CoverageResult): AnalyzeResult {
  const aiCovs: { totalLines: number; coveredLines: number; file: string }[] = []
  const humanCovs: { totalLines: number; coveredLines: number }[] = []
  const untested: UntestedAiFile[] = []
  let missingCoverage = 0

  for (const [file, cov] of coverage.files) {
    if (attribution.files.has(file)) {
      aiCovs.push({ ...cov })
      // 未测 AI 文件：存在未覆盖行即入清单（v0.2 自动补测试的输入）
      if (cov.coveredLines < cov.totalLines) {
        untested.push({
          file,
          totalLines: cov.totalLines,
          uncoveredLines: cov.totalLines - cov.coveredLines,
          lastWriteAt: lastWriteTime(attribution, file),
        })
      }
    } else {
      humanCovs.push({ totalLines: cov.totalLines, coveredLines: cov.coveredLines })
    }
  }

  // 归因到但覆盖率报告中不存在的文件（如被 --exclude 误伤、文件已删除）
  for (const file of attribution.files.keys()) {
    if (!coverage.files.has(file)) missingCoverage++
  }

  // 按未覆盖行数降序，同数按路径字典序稳定排序
  untested.sort((a, b) => b.uncoveredLines - a.uncoveredLines || a.file.localeCompare(b.file))

  return {
    ai: summarize(aiCovs),
    human: summarize(humanCovs),
    untestedAiFiles: untested,
    aiFilesMissingCoverage: missingCoverage,
    totalFiles: coverage.files.size,
  }
}

/** 取某文件最后一次 AI 写入时间 */
function lastWriteTime(attribution: AttributionResult, file: string): number | null {
  const writes = attribution.files.get(file)?.writes
  if (!writes || writes.length === 0) return null
  return Math.max(...writes.map((w) => w.time))
}
