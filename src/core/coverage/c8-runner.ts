import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { toRelativeKey, type CoverageResult, type FileCoverage } from '../types.js'

/** istanbul coverage-final.json 的单文件结构（只取行级推导所需字段） */
interface IstanbulFileCoverage {
  statementMap?: Record<string, { start: { line: number }; end: { line: number } }>
  s?: Record<string, number>
}

/**
 * c8 覆盖率运行器。
 *
 * 关键设计：
 * - c8 是本项目直接依赖，spawn 本包 node_modules 里的 c8（不假设目标项目装了 c8）
 * - 必须加 --all：否则从未被测试 import 的文件不会出现在报告里，
 *   而"AI 写了但从未被加载"恰恰是最危险的场景
 * - 输出到临时目录，解析 coverage-final.json 后清理
 * - 测试命令探测：显式传入 > 目标项目 scripts.test；缺少命令与覆盖率为零分开处理
 */
export class C8Runner {
  /** 显式测试命令（--test-command），优先级最高 */
  readonly testCommandOverride: string | null

  constructor(testCommandOverride?: string) {
    this.testCommandOverride = testCommandOverride ?? null
  }

  /** 探测测试命令：显式 > scripts.test；都没有返回 null */
  detectTestCommand(cwd: string): string | null {
    if (this.testCommandOverride !== null) return this.testCommandOverride.trim() || null
    try {
      const pkg = JSON.parse(readFileSync(path.join(cwd, 'package.json'), 'utf8')) as {
        scripts?: Record<string, string>
      }
      return pkg.scripts?.test?.trim() || null
    } catch {
      return null
    }
  }

  /**
   * 在 cwd 下跑测试并收集覆盖率。
   * 无测试命令时返回 testRan=false 的空结果（优雅降级）。
   */
  async run(cwd: string): Promise<CoverageResult> {
    const testCommand = this.detectTestCommand(cwd)
    if (!testCommand) {
      return { files: new Map(), testCommand: null, testRan: false }
    }

    // 解析本包 node_modules 中 c8 的 bin 路径
    const require = createRequire(import.meta.url)
    const c8Bin = require.resolve('c8/bin/c8.js')

    const reportDir = mkdtempSync(path.join(tmpdir(), 'dsh-cov-'))
    const rawDir = path.join(reportDir, 'raw')
    try {
      // 显式 include 覆盖 JS/TS；显式 exclude 排除产物目录（c8 默认排除 node_modules）
      // 注意：报告目录选项是 --reports-dir（--reporter-dir 会被 yargs 静默忽略）
      const args = [
        '--all',
        '--reporter=json',
        `--reports-dir=${reportDir}`,
        // c8 会清理原始数据目录，避免沿用外层进程的 NODE_V8_COVERAGE。
        `--temp-directory=${rawDir}`,
        '--include=**/*.js',
        '--include=**/*.cjs',
        '--include=**/*.mjs',
        '--include=**/*.ts',
        '--include=**/*.tsx',
        '--include=**/*.jsx',
        '--exclude=**/node_modules/**',
        '--exclude=**/coverage/**',
        '--exclude=**/dist/**',
        '--exclude=**/build/**',
        '--',
        // 按空白拆分测试命令（MVP 不支持带引号的复杂命令，README 注明）
        ...testCommand.split(/\s+/).filter(Boolean),
      ]
      // c8 在断言失败后仍可能写出完整报告。必须先校验进程结果。
      const run = spawnSync(process.execPath, [c8Bin, ...args], {
        cwd,
        stdio: 'ignore',
      })
      if (run.error) throw new Error(`测试执行失败（${run.error.message}）`)
      if (run.signal) throw new Error(`测试执行失败，进程被信号 ${run.signal} 中断`)
      if (run.status !== 0) {
        throw new Error(`测试或覆盖率采集失败（退出码 ${run.status}），请单独运行测试命令排查`)
      }

      let files: Map<string, FileCoverage>
      try {
        const finalJson = readFileSync(path.join(reportDir, 'coverage-final.json'), 'utf8')
        files = parseCoverageFinal(finalJson, cwd)
      } catch {
        throw new Error('覆盖率报告缺失或格式无效，无法判断测试覆盖情况')
      }
      if (![...files.values()].some((file) => file.totalLines > 0)) {
        throw new Error('覆盖率报告中没有可统计的项目源码行，请检查测试范围与 c8 配置')
      }
      // --all 在没有任何采集数据时也能生成全零报告。仅在全零时复核原始记录。
      if (![...files.values()].some((file) => file.coveredLines > 0) && !hasV8Data(rawDir)) {
        throw new Error('未采集到有效的 V8 覆盖率数据，无法确认零覆盖，请检查测试命令与进程配置')
      }
      return { files, testCommand, testRan: true }
    } finally {
      rmSync(reportDir, { recursive: true, force: true })
    }
  }
}

function hasV8Data(dir: string): boolean {
  try {
    return readdirSync(dir).some((name) => {
      if (!name.endsWith('.json')) return false
      try {
        const data = JSON.parse(readFileSync(path.join(dir, name), 'utf8'))
        return Array.isArray(data?.result) && data.result.length > 0
      } catch {
        return false
      }
    })
  } catch {
    return false
  }
}

/** 解析 coverage-final.json，将 istanbul 数据推导为行级覆盖 */
export function parseCoverageFinal(json: string, projectRoot: string): Map<string, FileCoverage> {
  const data = JSON.parse(json) as Record<string, IstanbulFileCoverage>
  const files = new Map<string, FileCoverage>()

  for (const [absPath, cov] of Object.entries(data)) {
    const rel = toRelativeKey(projectRoot, absPath)
    if (!rel) continue

    // 行集合推导：每个语句展开为 [start.line, end.line] 的行集；命中语句同理
    const totalLines = new Set<number>()
    const coveredLines = new Set<number>()
    const statementMap = cov.statementMap ?? {}
    const counts = cov.s ?? {}
    for (const [idx, loc] of Object.entries(statementMap)) {
      const count = counts[idx]
      if (count === undefined || !Number.isSafeInteger(count) || count < 0 ||
          !Number.isSafeInteger(loc.start.line) || !Number.isSafeInteger(loc.end.line) ||
          loc.start.line < 1 || loc.end.line < loc.start.line) {
        throw new Error('覆盖率报告中的语句行号或执行次数无效')
      }
      for (let line = loc.start.line; line <= loc.end.line; line++) {
        totalLines.add(line)
        if (count > 0) coveredLines.add(line)
      }
    }

    // 未覆盖行号（升序）：供行级 gap 交叉使用
    const uncoveredLineNumbers = [...totalLines]
      .filter((line) => !coveredLines.has(line))
      .sort((a, b) => a - b)

    files.set(rel, {
      file: rel,
      totalLines: totalLines.size,
      coveredLines: coveredLines.size,
      uncoveredLineNumbers,
    })
  }

  return files
}
