/**
 * 管线函数：归因 → 覆盖率 → 交叉分析 + 信任分。
 * CLI 与 DSH 插件壳均调用此函数，避免重复逻辑。
 */
import { DshSessionAttribution } from './core/attribution/dsh-session.js'
import { C8Runner } from './core/coverage/c8-runner.js'
import { analyze } from './core/analyze.js'
import { computeTrustScore } from './core/score.js'
import type { AnalyzeResult, CoverageResult, TrustScore } from './core/types.js'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** 管线选项 */
export interface PipelineOptions {
  /** 项目绝对路径 */
  cwd: string
  /** 测试命令（可选，默认自动探测） */
  testCommand?: string
  /** DSH 根目录（可选，默认 ~/.dsh） */
  dshRoot?: string
}

/** 管线结果 */
export interface PipelineResult {
  /** 项目绝对路径 */
  projectRoot: string
  /** 实际参与解析的 session 数（含 subagent） */
  sessionCount: number
  /** 覆盖率运行结果 */
  coverage: CoverageResult
  /** 交叉分析结果 */
  analysis: AnalyzeResult
  /** 信任分 */
  trust: TrustScore
}

/**
 * 执行完整管线：归因 → 覆盖率 → 交叉分析 + 信任分。
 * @param opts - 管线选项
 * @returns 管线结果
 */
export async function runPipeline(opts: PipelineOptions): Promise<PipelineResult> {
  const { cwd, testCommand, dshRoot } = opts
  const projectRoot = cwd

  // 0. 校验项目目录存在：路径打错时应明确报错，而不是静默输出"0 session 0%"的误导性报告
  if (!fs.existsSync(projectRoot) || !fs.statSync(projectRoot).isDirectory()) {
    throw new Error(`项目目录不存在或不是目录: ${projectRoot}`)
  }

  // 0.5 检查 DSH 目录是否存在（未安装 DSH 时给出友好提示而非静默归零）
  const dshDir = dshRoot ?? path.join(os.homedir(), '.dsh')
  if (!fs.existsSync(dshDir)) {
    throw new Error(
      `DSH 根目录不存在: ${dshDir}\n` +
      '请先安装 DeepSeek Harness（https://github.com/nicepkg/deepseek-harness）',
    )
  }

  // 1. 归因
  const attributionProvider = new DshSessionAttribution(dshRoot)
  const attribution = await attributionProvider.attribute(projectRoot)

  // 2. 覆盖率
  const runner = new C8Runner(testCommand)
  const coverage = await runner.run(projectRoot)
  if (!coverage.testRan) {
    throw new Error('未找到测试命令，请设置 package.json 的 scripts.test 或显式指定测试命令')
  }

  // 3. 交叉分析 + 信任分
  const analysis = analyze(attribution, coverage)
  if (analysis.ai.totalLines === 0) {
    throw new Error(
      analysis.aiFilesMissingCoverage > 0
        ? '已归因的 AI 源码缺少可统计的覆盖率数据，请检查文件路径和 c8 配置'
        : '未找到可统计的 AI 源码，无法判断覆盖率，请检查 DSH 会话、日志格式和项目路径',
    )
  }
  const trust = computeTrustScore(analysis)

  return {
    projectRoot,
    sessionCount: attribution.sessionCount,
    coverage,
    analysis,
    trust,
  }
}
