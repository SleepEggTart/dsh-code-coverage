import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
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
 * - 测试命令探测：显式传入 > 目标项目 scripts.test > 降级为不跑（AI 代码按 0% 处理）
 */
export class C8Runner {
  /** 显式测试命令（--test-command），优先级最高 */
  readonly testCommandOverride: string | null

  constructor(testCommandOverride?: string) {
    this.testCommandOverride = testCommandOverride ?? null
  }

  /** 探测测试命令：显式 > scripts.test；都没有返回 null */
  detectTestCommand(cwd: string): string | null {
    if (this.testCommandOverride) return this.testCommandOverride
    try {
      const pkg = JSON.parse(readFileSync(path.join(cwd, 'package.json'), 'utf8')) as {
        scripts?: Record<string, string>
      }
      return pkg.scripts?.test ?? null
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
    try {
      // 显式 include 覆盖 JS/TS；显式 exclude 排除产物目录（c8 默认排除 node_modules）
      // 注意：报告目录选项是 --reports-dir（--reporter-dir 会被 yargs 静默忽略）
      const args = [
        '--all',
        '--reporter=json',
        `--reports-dir=${reportDir}`,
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
      // shell:false 直接 spawn，避免依赖 cmd.exe；容忍非零退出码（测试失败仍有覆盖率数据）
      spawnSync(process.execPath, [c8Bin, ...args], {
        cwd,
        stdio: 'pipe',
        encoding: 'utf8',
      })

      let finalJson: string
      try {
        finalJson = readFileSync(path.join(reportDir, 'coverage-final.json'), 'utf8')
      } catch {
        // c8 没产出覆盖率数据（比如测试命令本身崩溃）
        return { files: new Map(), testCommand, testRan: false }
      }

      const files = parseCoverageFinal(finalJson, cwd)
      return { files, testCommand, testRan: true }
    } finally {
      rmSync(reportDir, { recursive: true, force: true })
    }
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
      const count = counts[idx] ?? 0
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
