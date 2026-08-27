import { cac } from 'cac'
import pc from 'picocolors'
import { runPipeline } from '../pipeline.js'
import { renderTerminalReport } from '../report/terminal.js'
import { renderHtmlReport } from '../report/html.js'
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
  .command('fix', '为未测 AI 文件自动补测试（v0.2 预留）')
  .action(() => {
    console.log(pc.yellow('⚡ coming in v0.2 — 自动为未测 AI 文件补测试并重跑验证'))
  })

cli.help()
cli.version('0.1.0')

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
}

export async function main(argv: string[]): Promise<void> {
  try {
    cli.parse(argv, { run: true })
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
