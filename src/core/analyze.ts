import type {
  AnalyzeResult,
  AttributionResult,
  CoverageResult,
  GroupStats,
  LineRange,
  UntestedAiFile,
} from './types.js'

/** 行级 gap 区间上限：防超大文件的行号列表撑爆 fix 计划 JSON */
const MAX_UNCOVERED_RANGES = 8

/** 空缺口列表只有在测量范围完整时才能表示全部覆盖。 */
export function hasFullCoverage(analysis: AnalyzeResult): boolean {
  return analysis.ai.totalLines > 0 &&
    analysis.ai.coveredLines === analysis.ai.totalLines &&
    analysis.aiFilesMissingCoverage === 0 &&
    analysis.untestedAiFiles.length === 0
}

/** 将升序行号数组压缩为连续行区间（闭区间），最多保留前 MAX_UNCOVERED_RANGES 个 */
function toRanges(lineNumbers: number[]): LineRange[] {
  const ranges: LineRange[] = []
  let start = -1
  let prev = -1
  for (const line of lineNumbers) {
    if (start === -1) {
      start = line
    } else if (line !== prev + 1) {
      ranges.push({ start, end: prev })
      if (ranges.length >= MAX_UNCOVERED_RANGES) return ranges
      start = line
    }
    prev = line
  }
  if (start !== -1 && ranges.length < MAX_UNCOVERED_RANGES) {
    ranges.push({ start, end: prev })
  }
  return ranges
}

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
 * 判断是否为测试文件：*.test.* / *.spec.* 后缀，或位于 __tests__/ 目录。
 * AI 写的测试文件不计入 AI 源码组（执行时会覆盖自己，属预期行为，无风险语义）。
 */
function isTestFile(file: string): boolean {
  const base = file.split('/').pop() ?? ''
  return (
    /\.(test|spec)\.[cm]?[jt]sx?$/.test(base) ||
    file.split('/').includes('__tests__')
  )
}

/**
 * 归因 × 覆盖率交叉分析。
 *
 * 分组规则：覆盖率报告中的文件，出现在归因结果里 → AI 组（测试文件除外），否则 → 人工组。
 * AI 测试文件单独计数（aiTestFileCount），不计入 AI 源码组，避免"测试覆盖自己"的语义噪音。
 * 归因到但不在覆盖率报告中的 AI 文件单独计数（aiFilesMissingCoverage）。
 *
 * @param attribution DSH session 归因结果
 * @param coverage c8 覆盖率结果（没有数据时不应据此下覆盖结论）
 */
export function analyze(attribution: AttributionResult, coverage: CoverageResult): AnalyzeResult {
  const aiCovs: { totalLines: number; coveredLines: number; file: string }[] = []
  const humanCovs: { totalLines: number; coveredLines: number }[] = []
  const untested: UntestedAiFile[] = []
  let missingCoverage = 0
  let aiTestFileCount = 0

  for (const [file, cov] of coverage.files) {
    if (attribution.files.has(file)) {
      // AI 写的测试文件：单独计数，不进 AI 源码组
      if (isTestFile(file)) {
        aiTestFileCount++
        continue
      }
      aiCovs.push({ ...cov })
      // 存在未覆盖行即进入补测候选清单。
      if (cov.coveredLines < cov.totalLines) {
        untested.push({
          file,
          totalLines: cov.totalLines,
          uncoveredLines: cov.totalLines - cov.coveredLines,
          lastWriteAt: lastWriteTime(attribution, file),
          uncoveredRanges: toRanges(cov.uncoveredLineNumbers ?? []),
        })
      }
    } else {
      humanCovs.push({ totalLines: cov.totalLines, coveredLines: cov.coveredLines })
    }
  }

  // 被排除、已删除或缺失语句数据的源码不能视作已覆盖。
  for (const file of attribution.files.keys()) {
    if (!isTestFile(file) && !coverage.files.get(file)?.totalLines) missingCoverage++
  }

  // 按未覆盖行数降序，同数按路径字典序稳定排序
  untested.sort((a, b) => b.uncoveredLines - a.uncoveredLines || a.file.localeCompare(b.file))

  return {
    ai: summarize(aiCovs),
    human: summarize(humanCovs),
    untestedAiFiles: untested,
    aiFilesMissingCoverage: missingCoverage,
    totalFiles: coverage.files.size,
    aiTestFileCount,
  }
}

/** 取某文件最后一次 AI 写入时间 */
function lastWriteTime(attribution: AttributionResult, file: string): number | null {
  const writes = attribution.files.get(file)?.writes
  if (!writes || writes.length === 0) return null
  return Math.max(...writes.map((w) => w.time))
}
