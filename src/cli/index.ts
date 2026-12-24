import { cac } from 'cac'
import pc from 'picocolors'
// 版本号从 package.json 读取（tsup 构建时内联），避免与实际发布版本漂移
import pkg from '../../package.json' with { type: 'json' }
import { runPipeline } from '../pipeline.js'
import { renderTerminalReport } from '../report/terminal.js'
import { renderHtmlReport } from '../report/html.js'
import { hasIncompleteEvidence, renderVerifyReport } from '../report/verify.js'
import { buildFixPlan, renderFixPlan } from '../core/fix.js'
import { appendHistory, buildEntry, lastEntry } from '../core/history.js'
import path from 'node:path'
import fs from 'node:fs'

const cli = cac('dsh-code-coverage')

cli
  .command('[dir]', '分析 AI 生成代码的测试覆盖率（默认命令）')
  .option('--cwd <dir>', '目标项目目录（默认当前目录）')
  .option('--test-command <cmd>', '覆盖自动探测的测试命令（如 "npm test -- --pool=threads"）')
  .option('--dsh-root <dir>', 'DSH 根目录（默认 ~/.dsh），主要用于测试')
  .option('--json', '输出 JSON 格式（供脚本/插件消费）')
  .option('--html <file>', '生成 HTML 报告到指定文件路径')
  .option('--top <n>', '高危未测文件显示条数（默认 10）', { default: 10 })
  .action(run)

cli
  .command('fix', '定位高危未测 AI 文件，生成补测试计划（交给 agent 执行）')
  .option('--cwd <dir>', '目标项目目录（默认当前目录）')
  .option('--test-command <cmd>', '覆盖自动探测的测试命令')
  .option('--dsh-root <dir>', 'DSH 根目录（默认 ~/.dsh），主要用于测试')
  .option('--top <n>', '取高危未测文件前 N 个（默认 1）', { default: 1 })
  .action(fix)

cli
  .command('verify', '重跑管线并与上次存档对比，验证补测试闭环效果')
  .option('--cwd <dir>', '目标项目目录（默认当前目录）')
  .option('--test-command <cmd>', '覆盖自动探测的测试命令')
  .option('--dsh-root <dir>', 'DSH 根目录（默认 ~/.dsh），主要用于测试')
  .action(verify)

cli.help()
cli.version(pkg.version)

/** 主流程：归因 → 覆盖率 → 交叉分析 → 信任分 → 报告 */
async function run(dir: string | undefined, options: {
  cwd?: string
  testCommand?: string
  dshRoot?: string
  json?: boolean
  html?: string
  top?: number
}): Promise<void> {
  const projectRoot = path.resolve(options.cwd ?? dir ?? process.cwd())

  // 执行管线
  const result = await runPipeline({
    cwd: projectRoot,
    testCommand: options.testCommand,
    dshRoot: options.dshRoot,
  })

  // 输出
  if (options.json) {
    console.log(
      JSON.stringify(
        {
          projectRoot: result.projectRoot,
          sessionCount: result.sessionCount,
          testCommand: result.coverage.testCommand,
          testRan: result.coverage.testRan,
          analysis: result.analysis,
          trust: result.trust,
        },
        null,
        2,
      ),
    )
  } else {
    console.log(
      renderTerminalReport({
        projectRoot: result.projectRoot,
        sessionCount: result.sessionCount,
        coverage: result.coverage,
        analysis: result.analysis,
        trust: result.trust,
        topN: options.top,
      }),
    )
  }

  // 生成 HTML 报告（如果指定了 --html 选项）
  if (options.html) {
    const htmlPath = path.resolve(options.html)
    const htmlContent = renderHtmlReport({
      projectRoot: result.projectRoot,
      sessionCount: result.sessionCount,
      coverage: result.coverage,
      analysis: result.analysis,
      trust: result.trust,
    })

    try {
      fs.writeFileSync(htmlPath, htmlContent, 'utf-8')
      console.log(pc.green(`✓ HTML 报告已生成: ${htmlPath}`))
    } catch (error) {
      console.error(pc.red(`错误: 无法写入 HTML 报告文件: ${error instanceof Error ? error.message : String(error)}`))
      process.exitCode = 1
    }
  }

  // 部分报告可用于定位缺口，但不能替换可比较的基线。
  if (result.analysis.aiFilesMissingCoverage) return
  try {
    appendHistory(projectRoot, buildEntry(result.analysis, result.trust, result.sessionCount))
  } catch {
    // 存档失败不阻断主流程（如目标项目只读）
  }
}

/** fix 流程：跑管线 → 保存补测试计划 → 记录计划对应的基线 */
async function fix(options: {
  cwd?: string
  testCommand?: string
  dshRoot?: string
  top?: number
}): Promise<void> {
  const projectRoot = path.resolve(options.cwd ?? process.cwd())

  // 执行管线（fix 前存档基线，verify 据此对比）
  const result = await runPipeline({
    cwd: projectRoot,
    testCommand: options.testCommand,
    dshRoot: options.dshRoot,
  })
  // 生成补测试计划
  const plan = buildFixPlan(result.analysis, result.trust, projectRoot, options.top ?? 1)

  // 机器可读版写入项目根（供 agent 消费）
  const planPath = path.join(projectRoot, 'dsh-fix-plan.json')
  try {
    fs.writeFileSync(planPath, JSON.stringify(plan, null, 2) + '\n', 'utf-8')
    appendHistory(projectRoot, buildEntry(result.analysis, result.trust, result.sessionCount))
    console.log(renderFixPlan(plan))
    if (plan.targets.length > 0) {
      console.log(pc.green(`\n✓ 计划已写入: ${planPath}`))
    }
  } catch (error) {
    console.error(pc.red(`错误: 无法保存计划或基线: ${error instanceof Error ? error.message : String(error)}`))
    process.exitCode = 1
  }
}

/** verify 流程：重跑管线 → 与上次存档对比 → 输出闭环结果 */
async function verify(options: {
  cwd?: string
  testCommand?: string
  dshRoot?: string
}): Promise<void> {
  const projectRoot = path.resolve(options.cwd ?? process.cwd())

  // 读取基线（上次运行存档）
  const baseline = lastEntry(projectRoot)
  if (!baseline) {
    console.error(pc.red('错误: 没有可对比的历史存档'))
    console.error(pc.dim('提示: 先运行 dsh-code-coverage fix（或主命令）建立基线，补完测试后再 verify'))
    process.exitCode = 1
    return
  }

  // 重跑管线
  const result = await runPipeline({
    cwd: projectRoot,
    testCommand: options.testCommand,
    dshRoot: options.dshRoot,
  })
  const current = buildEntry(result.analysis, result.trust, result.sessionCount)

  // 输出对比（存档在对比之后追加，确保基线语义正确）
  console.log(renderVerifyReport(baseline, current))
  if (hasIncompleteEvidence(baseline) || hasIncompleteEvidence(current)) process.exitCode = 1
  if (!hasIncompleteEvidence(current)) appendHistory(projectRoot, current)
}

export async function main(argv: string[]): Promise<void> {
  try {
    // cac 的 parse 不等待异步 action，显式等待才能统一处理拒绝与退出码。
    cli.parse(argv, { run: false })
    await cli.runMatchedCommand()
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    // 提供可操作的修复建议，而非仅报错
    if (msg.includes('ENOENT') || msg.includes('不存在')) {
      console.error(pc.red(`错误: ${msg}`))
      console.error(pc.dim('提示: 请确认项目路径正确，且项目中存在 package.json'))
    } else if (msg.includes('.dsh')) {
      console.error(pc.red(`错误: ${msg}`))
      console.error(pc.dim('提示: 请确认已安装 DSH（~/.dsh 目录应存在）'))
    } else {
      console.error(pc.red(`错误: ${msg}`))
    }
    process.exitCode = 1
  }
}

// 直接执行时启动（bin 入口）；被 import 时不执行（供测试与插件壳调用）
if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1].replace(/\\/g, '/')}`).href) {
  void main(process.argv)
}
