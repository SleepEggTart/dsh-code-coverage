import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { decompress } from 'fzstd'
import type { AttributionProvider } from './provider.js'
import { toRelativeKey, type AttributionResult, type FileAttribution, type WriteEvent } from '../types.js'

/** 归因时认可的 JS/TS 扩展名 */
const CODE_EXTENSIONS = new Set(['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs'])

/** str_replace_editor 中真正写文件的子命令（view 为只读，实测 142 次全为 view） */
const SRE_WRITE_COMMANDS = new Set(['create', 'str_replace', 'insert'])

/** session.jsonl.zstd 单事件的最小结构 */
interface SessionEvent {
  type: string
  time?: number
  /** 头部 session 事件 */
  cwd?: string
  /** tool/call 事件 */
  data?: {
    name?: string
    /** 注意：arguments 是 JSON 字符串，需二次 parse（实测坑） */
    arguments?: string
  }
}

/** 归一化比较用：resolve + 小写 + 正斜杠 */
function normKey(p: string): string {
  return path.resolve(p).split(path.sep).join('/').toLowerCase()
}

/**
 * DSH session 日志归因（主实现，spike 已验证可行）。
 *
 * 流程：
 * 1. 读 <dshRoot>/storages/workspace.json，按项目路径匹配拿 sessionIds
 * 2. 用 sessionIds 定位 <dshRoot>/sessions 下的编码目录（同项目路径的 session 都在同一编码目录）
 * 3. 扫描该编码目录下全部子目录（含 subagent 裸 UUID 目录），逐个解压 session.jsonl.zstd
 * 4. 校验头部 session 事件的 cwd 是否等于目标项目路径，不匹配则跳过
 * 5. 提取写文件调用：write/edit 一律算；str_replace_editor 仅 create/str_replace/insert 算
 * 6. 路径归一化 + 相对化 + JS/TS 过滤
 *
 * 注意：workspace.json 缺失或定位失败时回退全扫（正确性优先，归档 session 也天然包含）。
 */
export class DshSessionAttribution implements AttributionProvider {
  /** DSH 根目录（默认 ~/.dsh），可注入以便测试 */
  readonly dshRoot: string

  constructor(dshRoot?: string) {
    this.dshRoot = dshRoot ?? path.join(os.homedir(), '.dsh')
  }

  async attribute(
    projectRoot: string,
    options?: { onProgress?: (sessionId: string) => void },
  ): Promise<AttributionResult> {
    const sessionsRoot = path.join(this.dshRoot, 'sessions')
    const targetKey = normKey(projectRoot)

    // 1. 读 workspace.json 拿 sessionIds（仅用于加速定位编码目录，非正确性依赖）
    const sessionIds = this.readWorkspaceSessionIds(projectRoot)

    // 2/3. 确定要扫描的编码目录列表
    let encodedDirs: string[]
    if (sessionIds.length > 0) {
      const located = this.locateEncodedDirs(sessionsRoot, sessionIds)
      encodedDirs = located.length > 0 ? located : this.allEncodedDirs(sessionsRoot)
    } else {
      // 无映射信息，全扫（覆盖归档/缺 workspace.json 场景）
      encodedDirs = this.allEncodedDirs(sessionsRoot)
    }

    const files = new Map<string, FileAttribution>()
    let sessionCount = 0
    const usedSessionIds: string[] = []

    for (const dir of encodedDirs) {
      const fullDir = path.join(sessionsRoot, dir)
      let subs: string[]
      try {
        subs = readdirSync(fullDir)
      } catch {
        continue
      }
      // 4. 逐个子目录解析（session-xxx 与 subagent 裸 UUID 一视同仁）
      for (const sub of subs) {
        const logFile = path.join(fullDir, sub, 'session.jsonl.zstd')
        try {
          statSync(logFile)
        } catch {
          continue
        }
        const writes = this.parseSessionLog(logFile, projectRoot, targetKey)
        if (!writes) continue // cwd 不匹配或解压失败
        sessionCount++
        usedSessionIds.push(sub)
        options?.onProgress?.(sub)
        for (const w of writes) {
          const existing = files.get(w.file)
          if (existing) {
            existing.writes.push(w.event)
          } else {
            files.set(w.file, { file: w.file, writes: [w.event] })
          }
        }
      }
    }

    return { files, sessionCount, sessionIds: usedSessionIds }
  }

  /** 读 workspace.json，返回项目路径对应的 sessionIds（找不到返回空数组） */
  private readWorkspaceSessionIds(projectRoot: string): string[] {
    try {
      const raw = readFileSync(path.join(this.dshRoot, 'storages', 'workspace.json'), 'utf8')
      const data = JSON.parse(raw) as {
        tables?: { workspaces?: Record<string, { path?: string; sessionIds?: string[] }> }
      }
      const targetKey = normKey(projectRoot)
      const ids: string[] = []
      for (const ws of Object.values(data.tables?.workspaces ?? {})) {
        if (ws.path && normKey(ws.path) === targetKey) {
          ids.push(...(ws.sessionIds ?? []))
        }
      }
      return ids
    } catch {
      return []
    }
  }

  /** 找出包含任一 sessionId 的编码目录 */
  private locateEncodedDirs(sessionsRoot: string, sessionIds: string[]): string[] {
    const idSet = new Set(sessionIds)
    const result: string[] = []
    for (const dir of this.safeReaddir(sessionsRoot)) {
      const fullDir = path.join(sessionsRoot, dir)
      try {
        if (readdirSync(fullDir).some((s) => idSet.has(s))) result.push(dir)
      } catch {
        /* 无权限等，跳过 */
      }
    }
    return result
  }

  private allEncodedDirs(sessionsRoot: string): string[] {
    return this.safeReaddir(sessionsRoot)
  }

  private safeReaddir(dir: string): string[] {
    try {
      return readdirSync(dir, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
    } catch {
      return []
    }
  }

  /**
   * 解压并解析单个 session 日志。
   * @returns 写文件事件列表（含归一化路径）；cwd 不匹配或解压失败返回 null
   */
  private parseSessionLog(
    logFile: string,
    projectRoot: string,
    targetKey: string,
  ): { file: string; event: WriteEvent }[] | null {
    let jsonl: string
    try {
      jsonl = new TextDecoder().decode(decompress(readFileSync(logFile)))
    } catch {
      return null
    }

    const sessionId = path.basename(path.dirname(logFile))
    const writes: { file: string; event: WriteEvent }[] = []
    let cwdMatched = false

    for (const line of jsonl.split('\n')) {
      if (!line) continue
      let ev: SessionEvent
      try {
        ev = JSON.parse(line) as SessionEvent
      } catch {
        continue
      }

      // 头部 session 事件：校验 cwd
      if (ev.type === 'session') {
        if (!ev.cwd || normKey(ev.cwd) !== targetKey) return null
        cwdMatched = true
        continue
      }

      if (ev.type !== 'tool/call' || !ev.data?.name) continue

      // 二次 parse：data.arguments 是 JSON 字符串（实测坑）
      let args: Record<string, unknown>
      try {
        args = JSON.parse(ev.data.arguments ?? '{}') as Record<string, unknown>
      } catch {
        continue
      }

      const filePath = this.extractWrittenFilePath(ev.data.name, args)
      if (!filePath) continue

      const rel = toRelativeKey(projectRoot, filePath)
      // 只统计项目内的 JS/TS 文件
      if (!rel || !CODE_EXTENSIONS.has(path.extname(rel))) continue

      writes.push({
        file: rel,
        event: { tool: ev.data.name, time: ev.time ?? 0, sessionId },
      })
    }

    return cwdMatched ? writes : null
  }

  /** 按工具名提取被写文件的路径；非写操作返回 null */
  private extractWrittenFilePath(
    toolName: string,
    args: Record<string, unknown>,
  ): string | null {
    if (toolName === 'write' || toolName === 'edit') {
      const p = args['file_path']
      return typeof p === 'string' && p ? p : null
    }
    if (toolName === 'str_replace_editor') {
      const cmd = args['command']
      // 仅写子命令算归因；view 只读不算（实测 142 次全为 view）
      if (typeof cmd === 'string' && SRE_WRITE_COMMANDS.has(cmd)) {
        const p = args['path']
        return typeof p === 'string' && p ? p : null
      }
    }
    return null
  }
}
