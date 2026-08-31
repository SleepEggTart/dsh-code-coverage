/**
 * 共享类型契约：core 纯逻辑层的输入输出定义。
 * CLI 与 Day 2 插件壳均依赖此契约，不得引入框架耦合。
 */
import path from 'node:path'

/** 归因结果中的单条写文件记录 */
export interface WriteEvent {
  /** 工具名：write / edit / str_replace_editor */
  tool: string
  /** 事件时间（epoch 毫秒，取自 session 日志 time 字段） */
  time: number
  /** 来源 session 目录名（session-xxx 或 subagent 裸 UUID） */
  sessionId: string
}

/** 单个 AI 归因文件 */
export interface FileAttribution {
  /** 相对项目根的路径，统一正斜杠 + 小写（Windows 大小写不敏感） */
  file: string
  /** 该文件被 AI 写过的记录（可能多条） */
  writes: WriteEvent[]
}

/** 归因提供者的输出 */
export interface AttributionResult {
  /** key = 归一化相对路径 */
  files: Map<string, FileAttribution>
  /** 实际参与解析的 session 数（含 subagent） */
  sessionCount: number
  /** 归因到的 session 目录名列表 */
  sessionIds: string[]
}

/** 单文件覆盖率（行级，由 statementMap 区间推导） */
export interface FileCoverage {
  /** 相对项目根的路径，统一正斜杠 + 小写 */
  file: string
  /** 可执行行总数 */
  totalLines: number
  /** 已覆盖行数 */
  coveredLines: number
  /** 未覆盖的具体行号（升序；供行级 gap 交叉使用） */
  uncoveredLineNumbers: number[]
}

/** 覆盖率运行结果 */
export interface CoverageResult {
  /** key = 归一化相对路径 */
  files: Map<string, FileCoverage>
  /** 实际执行的测试命令；null 表示未找到测试 */
  testCommand: string | null
  /** 测试是否真的跑过 */
  testRan: boolean
}

/** 分组统计（AI 组或人工组） */
export interface GroupStats {
  /** 文件数 */
  fileCount: number
  /** 可执行行总数 */
  totalLines: number
  /** 已覆盖行数 */
  coveredLines: number
  /** 覆盖率（0-100，totalLines 为 0 时为 0） */
  coveragePct: number
}

/** 连续行区间（闭区间，如 45-80；单行时 start === end） */
export interface LineRange {
  start: number
  end: number
}

/** 高危未测 AI 文件条目（v0.2 自动补测试的输入） */
export interface UntestedAiFile {
  file: string
  /** 可执行行总数 */
  totalLines: number
  /** 未覆盖行数 */
  uncoveredLines: number
  /** 最后一次 AI 写入时间（epoch 毫秒），未知为 null */
  lastWriteAt: number | null
  /** 未覆盖行区间（连续行压缩；最多前 8 个，防超大文件撑爆 JSON） */
  uncoveredRanges: LineRange[]
}

/** 交叉分析结果 */
export interface AnalyzeResult {
  ai: GroupStats
  human: GroupStats
  /** 未测 AI 文件清单，按未覆盖行数降序 */
  untestedAiFiles: UntestedAiFile[]
  /** 归因到但未出现在覆盖率报告中的 AI 文件数 */
  aiFilesMissingCoverage: number
  /** 参与分析的文件总数 */
  totalFiles: number
  /** AI 编写的测试文件数（不计入 AI 源码组，避免"测试覆盖自己"的语义噪音） */
  aiTestFileCount: number
}

/** 信任分 */
export interface TrustScore {
  /** 0-100；无 AI 代码时为 null */
  score: number | null
  grade: 'A' | 'B' | 'C' | 'D' | null
}

/**
 * 路径归一化：绝对路径 → 相对项目根的正斜杠小写路径。
 * @returns 越界（项目外）或无效时返回 null
 */
export function toRelativeKey(projectRoot: string, absPath: string): string | null {
  let rel: string
  try {
    rel = path.relative(path.resolve(projectRoot), path.resolve(absPath))
  } catch {
    return null
  }
  // 仅当 rel 是 ".." 本身或以 "../" 开头（真正的上级目录）才算项目外；"..foo" 这类文件名不算
  if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return null
  return rel.split(path.sep).join('/').toLowerCase()
}
