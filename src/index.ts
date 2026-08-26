/**
 * 库入口：导出 core 纯逻辑层，供 CLI 与 Day 2 的 DSH/Cordis 插件壳复用。
 */
export type {
  AttributionResult,
  FileAttribution,
  WriteEvent,
  CoverageResult,
  FileCoverage,
  GroupStats,
  UntestedAiFile,
  AnalyzeResult,
  TrustScore,
} from './core/types.js'
export { toRelativeKey } from './core/types.js'
export type { AttributionProvider } from './core/attribution/provider.js'
export { DshSessionAttribution } from './core/attribution/dsh-session.js'
export { C8Runner, parseCoverageFinal } from './core/coverage/c8-runner.js'
export { analyze } from './core/analyze.js'
export { computeTrustScore } from './core/score.js'
export { renderTerminalReport } from './report/terminal.js'
export { renderHtmlReport } from './report/html.js'
export { runPipeline } from './pipeline.js'
export type { PipelineOptions, PipelineResult } from './pipeline.js'
export { main } from './cli/index.js'
