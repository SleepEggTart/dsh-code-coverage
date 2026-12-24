/**
 * 运行存档模块：把基线和复验指标追加到 <项目>/.dsh-coverage/history.jsonl。
 * 数据留在用户本机，供 verify 对比。
 */
import fs from 'node:fs'
import path from 'node:path'
import type { AnalyzeResult, TrustScore } from './types.js'

/** 存档目录名（位于目标项目根下） */
const HISTORY_DIR = '.dsh-coverage'

/** 存档文件名 */
const HISTORY_FILE = 'history.jsonl'

/** 单次运行存档条目 */
export interface HistoryEntry {
  /** 运行时间（ISO 字符串） */
  timestamp: string
  /** 信任分（无 AI 代码时为 null） */
  trustScore: number | null
  /** 信任等级（无 AI 代码时为 null） */
  grade: string | null
  /** AI 源码覆盖率（0-100） */
  aiCoveragePct: number
  /** 人工代码覆盖率（0-100） */
  humanCoveragePct: number
  /** 未测 AI 文件数 */
  untestedAiCount: number
  /** 未测 AI 未覆盖总行数 */
  untestedAiLines: number
  /** 旧版存档不含此字段。存在未计量源码时不可据此宣告验证成功。 */
  aiFilesMissingCoverage?: number
  /** 参与归因的 session 数 */
  sessionCount: number
}

/** 存档目录绝对路径 */
function historyDir(projectRoot: string): string {
  return path.join(projectRoot, HISTORY_DIR)
}

/** 存档文件绝对路径 */
export function historyFilePath(projectRoot: string): string {
  return path.join(historyDir(projectRoot), HISTORY_FILE)
}

/**
 * 从分析结果构造存档条目
 * @param analysis 交叉分析结果
 * @param trust 信任分
 * @param sessionCount 参与归因的 session 数
 */
export function buildEntry(analysis: AnalyzeResult, trust: TrustScore, sessionCount: number): HistoryEntry {
  return {
    timestamp: new Date().toISOString(),
    trustScore: trust.score,
    grade: trust.grade,
    aiCoveragePct: analysis.ai.coveragePct,
    humanCoveragePct: analysis.human.coveragePct,
    untestedAiCount: analysis.untestedAiFiles.length,
    untestedAiLines: analysis.untestedAiFiles.reduce((s, f) => s + f.uncoveredLines, 0),
    aiFilesMissingCoverage: analysis.aiFilesMissingCoverage,
    sessionCount,
  }
}

/**
 * 追加一条运行存档（目录不存在则创建）
 * @param projectRoot 目标项目根
 * @param entry 存档条目
 */
export function appendHistory(projectRoot: string, entry: HistoryEntry): void {
  const dir = historyDir(projectRoot)
  fs.mkdirSync(dir, { recursive: true })
  fs.appendFileSync(historyFilePath(projectRoot), JSON.stringify(entry) + '\n', 'utf-8')
}

/**
 * 读取全部运行存档（按时间升序）
 * @returns 存档条目数组；无存档文件时返回空数组；损坏行跳过
 */
export function readHistory(projectRoot: string): HistoryEntry[] {
  const file = historyFilePath(projectRoot)
  if (!fs.existsSync(file)) return []
  const entries: HistoryEntry[] = []
  for (const line of fs.readFileSync(file, 'utf-8').split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    try {
      entries.push(JSON.parse(trimmed) as HistoryEntry)
    } catch {
      // 损坏行跳过，不中断整体读取
    }
  }
  return entries
}

/**
 * 读取最近一条存档（verify 的基线）
 * @returns 最近条目；无存档时返回 undefined
 */
export function lastEntry(projectRoot: string): HistoryEntry | undefined {
  const entries = readHistory(projectRoot)
  return entries.length > 0 ? entries[entries.length - 1] : undefined
}
