import type { AttributionResult } from '../types.js'

/**
 * 归因提供者接口：识别一个项目里哪些文件是 AI 写的。
 * 薄接口，便于 Day 2+ 扩展其他来源（如 git blame 归因）。
 */
export interface AttributionProvider {
  /**
   * @param projectRoot 目标项目根目录（绝对路径）
   * @param options.onProgress 可选进度回调（解析到的 session 目录名）
   */
  attribute(
    projectRoot: string,
    options?: { onProgress?: (sessionId: string) => void },
  ): Promise<AttributionResult>
}
