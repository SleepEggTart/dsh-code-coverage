/**
 * 静态 HTML 报告生成器：自包含、零外部依赖、中文界面。
 * 内容分四块：AI vs 人工对比卡片、信任分大数字卡片、高危未测 AI 文件表格、页脚免责声明。
 */
import type { AnalyzeResult, CoverageResult, TrustScore } from '../core/types.js'
import { hasFullCoverage } from '../core/analyze.js'

/** 千分位格式化 */
function fmt(n: number): string {
  return n.toLocaleString('en-US')
}

/** epoch 毫秒 → YYYY-MM-DD */
function fmtDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

/** 覆盖率颜色类名（≥80 绿 / ≥60 蓝 / ≥40 黄 / 其余红） */
function coverageColorClass(pct: number): string {
  if (pct >= 80) return 'coverage-green'
  if (pct >= 60) return 'coverage-blue'
  if (pct >= 40) return 'coverage-yellow'
  return 'coverage-red'
}

/**
 * 生成自包含的 HTML 报告字符串。
 * @param opts - 与 renderTerminalReport 一致的选项
 * @returns 完整 HTML 字符串
 */
export function renderHtmlReport(opts: {
  projectRoot: string
  sessionCount: number
  coverage: CoverageResult
  analysis: AnalyzeResult
  trust: TrustScore
}): string {
  const { projectRoot, sessionCount, analysis, trust } = opts

  // 计算信任分等级颜色
  const trustGradeColor = trust.score === null ? 'trust-gray' :
    trust.grade === 'A' ? 'trust-green' :
    trust.grade === 'B' ? 'trust-blue' :
    trust.grade === 'C' ? 'trust-yellow' : 'trust-red'

  // 计算 AI 覆盖率颜色
  const aiCoverageColor = coverageColorClass(analysis.ai.coveragePct)
  // 计算人工覆盖率颜色
  const humanCoverageColor = coverageColorClass(analysis.human.coveragePct)

  // 生成高危文件表格行
  const untestedRows = analysis.untestedAiFiles.map(f => {
    const lastWriteDate = f.lastWriteAt ? fmtDate(f.lastWriteAt) : '—'
    return `
      <tr>
        <td>${f.file}</td>
        <td class="uncovered-lines">${fmt(f.uncoveredLines)}</td>
        <td>${lastWriteDate}</td>
      </tr>`
  }).join('')

  // 生成完整的 HTML
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Dsh Code Coverage 报告</title>
  <style>
    :root {
      --green: #22c55e;
      --blue: #3b82f6;
      --yellow: #eab308;
      --red: #ef4444;
      --gray: #6b7280;
      --card-bg: #ffffff;
      --border: #e5e7eb;
      --text: #1f2937;
      --text-secondary: #6b7280;
    }

    * {
      margin: 0;
      padding: 0;
      box-sizing: border-box;
    }

    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
      line-height: 1.6;
      color: var(--text);
      background-color: #f9fafb;
      padding: 2rem;
    }

    .container {
      max-width: 1200px;
      margin: 0 auto;
    }

    h1 {
      font-size: 2rem;
      font-weight: 700;
      margin-bottom: 0.5rem;
      color: var(--text);
    }

    .subtitle {
      color: var(--text-secondary);
      margin-bottom: 2rem;
    }

    .card-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
      gap: 1.5rem;
      margin-bottom: 2rem;
    }

    .card {
      background: var(--card-bg);
      border-radius: 0.75rem;
      border: 1px solid var(--border);
      padding: 1.5rem;
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.1);
    }

    .card-title {
      font-size: 1.25rem;
      font-weight: 600;
      margin-bottom: 1rem;
      color: var(--text);
    }

    .comparison-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 1.5rem;
      margin-bottom: 1rem;
    }

    .comparison-item {
      padding: 1rem;
      border-radius: 0.5rem;
      background-color: #f8fafc;
    }

    .comparison-label {
      font-size: 0.875rem;
      color: var(--text-secondary);
      margin-bottom: 0.5rem;
    }

    .comparison-value {
      font-size: 1.5rem;
      font-weight: 700;
    }

    .comparison-details {
      font-size: 0.875rem;
      color: var(--text-secondary);
      margin-top: 0.5rem;
    }

    .progress-bar {
      width: 100%;
      height: 0.5rem;
      background-color: #e5e7eb;
      border-radius: 9999px;
      overflow: hidden;
      margin-top: 0.5rem;
    }

    .progress-fill {
      height: 100%;
      border-radius: 9999px;
      transition: width 0.3s ease;
    }

    .trust-score-container {
      text-align: center;
      padding: 1rem;
    }

    .trust-score {
      font-size: 4rem;
      font-weight: 800;
      line-height: 1;
      margin-bottom: 0.5rem;
    }

    .trust-grade {
      font-size: 1.5rem;
      font-weight: 600;
      margin-bottom: 0.5rem;
    }

    .trust-label {
      font-size: 0.875rem;
      color: var(--text-secondary);
    }

    .table-container {
      overflow-x: auto;
    }

    table {
      width: 100%;
      border-collapse: collapse;
      margin-top: 1rem;
    }

    th, td {
      padding: 0.75rem 1rem;
      text-align: left;
      border-bottom: 1px solid var(--border);
    }

    th {
      background-color: #f8fafc;
      font-weight: 600;
      color: var(--text);
    }

    tr:hover {
      background-color: #f9fafb;
    }

    .uncovered-lines {
      color: var(--red);
      font-weight: 600;
    }

    .empty-message {
      color: var(--text-secondary);
      font-style: italic;
      padding: 1rem 0;
    }

    .footer {
      margin-top: 3rem;
      padding-top: 1.5rem;
      border-top: 1px solid var(--border);
      color: var(--text-secondary);
      font-size: 0.875rem;
      text-align: center;
    }

    .coverage-green { color: var(--green); }
    .coverage-blue { color: var(--blue); }
    .coverage-yellow { color: var(--yellow); }
    .coverage-red { color: var(--red); }

    .trust-green { color: var(--green); }
    .trust-blue { color: var(--blue); }
    .trust-yellow { color: var(--yellow); }
    .trust-red { color: var(--red); }
    .trust-gray { color: var(--gray); }

    .bg-green { background-color: var(--green); }
    .bg-blue { background-color: var(--blue); }
    .bg-yellow { background-color: var(--yellow); }
    .bg-red { background-color: var(--red); }
  </style>
</head>
<body>
  <div class="container">
    <h1>Dsh Code Coverage 报告</h1>
    <p class="subtitle">项目: ${projectRoot}（归因 ${sessionCount} 个 session）</p>

    <!-- 第一块：AI vs 人工对比卡片 -->
    <div class="card">
      <h2 class="card-title">AI vs 人工代码覆盖率对比</h2>
      <div class="comparison-grid">
        <div class="comparison-item">
          <div class="comparison-label">AI 生成代码</div>
          <div class="comparison-value ${aiCoverageColor}">${analysis.ai.coveragePct}%</div>
          <div class="comparison-details">
            文件数: ${analysis.ai.fileCount}<br>
            可执行行: ${fmt(analysis.ai.totalLines)}<br>
            覆盖行: ${fmt(analysis.ai.coveredLines)}
          </div>
          <div class="progress-bar">
            <div class="progress-fill ${aiCoverageColor.replace('coverage-', 'bg-')}" style="width: ${analysis.ai.coveragePct}%"></div>
          </div>
        </div>
        <div class="comparison-item">
          <div class="comparison-label">人工代码</div>
          <div class="comparison-value ${humanCoverageColor}">${analysis.human.coveragePct}%</div>
          <div class="comparison-details">
            文件数: ${analysis.human.fileCount}<br>
            可执行行: ${fmt(analysis.human.totalLines)}<br>
            覆盖行: ${fmt(analysis.human.coveredLines)}
          </div>
          <div class="progress-bar">
            <div class="progress-fill ${humanCoverageColor.replace('coverage-', 'bg-')}" style="width: ${analysis.human.coveragePct}%"></div>
          </div>
        </div>
      </div>
    </div>

    <!-- 第二块：信任分大数字卡片 -->
    <div class="card">
      <h2 class="card-title">信任分</h2>
      <div class="trust-score-container">
        ${trust.score === null
          ? `<div class="trust-score trust-gray">—</div>
             <div class="trust-label">未在该项目归因到 AI 代码</div>`
          : `<div class="trust-score ${trustGradeColor}">${trust.score}/100</div>
             <div class="trust-grade ${trustGradeColor}">${trust.grade}</div>`
        }
      </div>
    </div>

    <!-- 第三块：高危未测 AI 文件表格 -->
    <div class="card">
      <h2 class="card-title">高危未测 AI 文件</h2>
      ${analysis.aiFilesMissingCoverage > 0
        ? `<p>⚠ ${analysis.aiFilesMissingCoverage} 个 AI 源文件缺少覆盖率数据，分数仅代表已统计部分</p>`
        : ''}
      ${analysis.untestedAiFiles.length === 0
        ? opts.coverage.testRan && hasFullCoverage(analysis)
          ? '<p class="empty-message">✓ 所有 AI 代码文件均已被测试覆盖</p>'
          : '<p class="empty-message">证据不足，无法确认 AI 代码是否全部覆盖</p>'
        : `<p>共 ${analysis.untestedAiFiles.length} 个文件需要关注</p>
           <div class="table-container">
             <table>
               <thead>
                 <tr>
                   <th>文件路径</th>
                   <th>未覆盖行数</th>
                   <th>最后 AI 写入日期</th>
                 </tr>
               </thead>
               <tbody>
                 ${untestedRows}
               </tbody>
             </table>
           </div>`
      }
    </div>

    <!-- 第四块：页脚免责声明 -->
    <div class="footer">
      <p>⚠ 覆盖率是起点指标，不是质量判决。</p>
      <p>由 dsh-code-coverage 生成</p>
    </div>
  </div>
</body>
</html>`
}
