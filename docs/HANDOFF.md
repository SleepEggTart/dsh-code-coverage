# 开发任务：dsh-code-coverage —— DSH 生态的「AI 代码信任验证」插件

> 交接文档。本文件是给 AI 开发会话的完整上下文，直接阅读即可开工，无需额外背景。

## 〇、当前进展（2026-08-29 更新，优先阅读）

**状态：npm 包 v0.1.1 已推送 GitHub（commit 55d78c3），profile 安装验证通过。本文档下半部分的"任务规划"均已执行完毕，仅作背景参考。**

**版本口径说明**：npm 包版本（0.1.0 / 0.1.1）与本文件早期使用的功能里程碑代号（v0.2 / v0.2.1）是两套编号——里程碑"v0.2"对应包版本 0.1.0 后期的 CLI 闭环，"v0.2.1"对应插件侧闭环。下文统一以 npm 包版本 + 功能描述表述，避免歧义。

已完成：
- **v0.1.0**：核心管线（session 归因 + c8 覆盖率 + 交叉分析 + 信任分）、CLI（终端/`--json`/`--html`）、DSH 插件（`code_coverage_check`）；真实项目验收（毕设 17 session：AI 68% vs 人工 5%，信任分 68/B）；Discussion #2000 回帖
- **信任分卡片升级（08-27）**：execute 返回 `{ report, summary }`，presentationMeta 持久化，presentResult 渲染 GenericResultView（标题 + unicode 条形图）
- **CLI 闭环（08-28，commit 99923bd）**：CLI `fix`（高危未测 AI 文件 → `dsh-fix-plan.json` 补测试计划）/ `verify`（与上次存档对比 Δ + 闭环结论）；运行存档 `.dsh-coverage/history.jsonl`（已 gitignore）；analyze 测试文件分离统计（`aiTestFileCount`）
- **插件侧闭环（08-28，commit f081c49）**：DSH 插件注册全部 3 个工具 `code_coverage_check` / `code_coverage_fix` / `code_coverage_verify`，对话内说"帮我提高信任分"即可走完 发现→补测→验证 全链路
- **v0.1.1 行级归因 × 行级 gap 交叉（08-29，commit 55d78c3）**：c8 statementMap → FileCoverage.uncoveredLineNumbers（升序）→ 压缩连续行为闭区间（上限 8 个防撑爆 JSON）→ FixTarget.uncoveredRanges + guidance"第 X-Y 行"精确指引；核心代码对旧格式分析结果防御性读取（`f.uncoveredRanges ?? []`），插件端拿旧缓存不崩溃；同时修复 postinstall 阻断插件登记事故（见下）
- 测试全量通过；npm 发布暂缓（流程繁琐），分发走 GitHub clone + install-plugin.ps1 或 tgz + `dsh plugin add`

已踩坑（勿重复）：
- DSH 工具注册**强制要求** `output: { schema, render, presentationMeta? }` 输出契约
- vitest 3 默认 `pool=forks` 屏蔽 `NODE_V8_COVERAGE`，跑测试须加 `--pool=threads`
- TRAE 沙箱禁止写 `C:\Users\<user>\.dsh\` 目录，同步插件 dist 到 profile 需用户在终端手动执行
- cac 子命令（无位置参数的）action 签名不能带 `dir` 形参，否则 options 错位 crash
- PowerShell 终端里 heredoc（`<<'EOF'`）不可用，git commit 多行信息用多个 `-m`
- **禁止在 package.json 声明 lifecycle scripts（postinstall 等）**：pnpm ≥10 默认拦截且非零退出，dsh 的 reconcilePlugins 只在退出码 0 时运行——一个插件的问题会阻断同 profile 所有后续插件自动登记（v0.1.0 真实事故，v0.1.1 已修复）
- pnpm `file:` 路径依赖按路径记录进 lockfile：同路径同版本号的 tgz 更新内容后 pnpm 判定无变化直接复用旧缓存（added 0）不重新解包——发本地包必须升版本号（新文件名）才能触发重装
- 修复 profile 里的坏插件流程：`dsh plugin remove` 清 lockfile 记录 → 升版本重新 pack → `dsh plugin add 新文件名.tgz`
- DSH 工具注册在会话创建时固定：同步新 dist 后必须新开会话才生效，旧会话看不到新工具
- agent 补测后不会主动调 verify：check 工具报告末尾检测到存档时需显式引导调用 `code_coverage_verify`
- vitest 并行测试竞争：e2e CLI 测试会写运行存档到共享 fixture，与 plugin 测试的"无存档"断言冲突——"单独跑全过、全量跑失败"通常是这个问题；根治方案 = fixture 临时副本 + 为副本生成专属 fake-dsh（归因按项目路径匹配 session）
- HTML 报告渲染器直接输出原始 coveragePct，不做四舍五入（写断言注意）
- dsh web 会话里的 agent 会自己写测试文件留在工作区（plugin-quick/plugin-unit/report/pipeline.test.ts）：发现后应修复过时断言而非删除（共存原则）
- 用户终端可能是 cmd.exe（`#` 注释行会报"不是内部或外部命令"），给命令时不要带注释行；npm pack 偶发被沙箱拦存放临时文件，单独重试即可

**下一步（未开工）：趋势追踪**——`history.jsonl` 数据变现（`--trend`），存档地基已就绪。

战略备忘：护城河 = DSH session 日志归因 × 覆盖率 × 行动闭环（竞品均只占单点）。已放弃方向：AI 贡献统计（ai-credit/ai-stats 已卷）、纯覆盖率解析增强（dsh-test-coverage 已占位），不要再投入。

## 一、项目定位

为 DeepSeek Harness（DSH，"一切皆插件"的 AI Agent 运行框架，GitHub 2800+ 第三方插件）开发开源插件，完成后发布 GitHub 并去官方 Discussion #2000 回帖 showcase（官方确认「评测」方向生态空白，竞品为零）。

一句话卖点：**"AI 给你写的代码，到底有多少在被测试保护着？"**

注意：这不是又一个覆盖率工具（c8 早已解决覆盖率本身）。差异化在 DSH 独有的**归因能力**——解析 DSH session 日志知道哪些文件是 AI 写的（外部工具如 Qodo/Diffblue 做不到的护城河），再叠加 c8 覆盖率，产出「AI 代码 vs 人工代码」覆盖率对比、未测 AI 文件风险清单、信任分。v0.2 方向（本次不做）：发现未测 AI 代码 → agent 自动补测试 → 重跑验证。

## 二、已完成的 Spike 结论（实测验证过，直接采信，不要重新调研）

### 2.1 数据源

**workspace 映射**：`C:\Users\<user>\.dsh\storages\workspace.json`
```json
{
  "tables": {
    "workspaces": {
      "<workspace-id>": {
        "path": "D:\\project\\AI-Agent",
        "title": "AI-Agent",
        "sessionIds": ["session-1ad38389-...", "session-60c8b9ef-..."]
      }
    }
  }
}
```
用途：项目路径 → session ID 列表。（顶层还有 `global.archivedSessionIds`，归档 session 磁盘上仍在、同样写过文件，归因时要包含。）

**session 日志**：`C:\Users\<user>\.dsh\sessions\<编码目录>\<session-id>\session.jsonl.zstd`
- zstd 压缩的 JSONL。解压用 `fzstd`（纯 JS，**已装在本项目 node_modules**）：
  `new TextDecoder().decode(decompress(readFileSync(f)))`
- 本机 22 个 session 全部解压成功，零失败
- 目录名编码规则（实测推导，仅供参考、不要依赖它做匹配）：`--` + 路径（删除 `:`，`\`→`-`，非 ASCII 字符→`~`+大写4位十六进制码点）+ `--`。例：`D:\project\AI-Agent` → `--D-project-AI-Agent--`
- **重要**：同一编码目录下除了 `session-xxx` 目录，还有裸 UUID 目录（subagent 子会话，如 `6f37782d-...`），它们也会写文件，归因必须包含。推荐流程：workspace.json 拿 sessionIds → 定位到编码目录 → 扫描该目录下全部子目录 → 逐个读 session 头部事件校验 `cwd` 是否等于目标项目路径

**session 元数据（可选加分项）**：`storages/session_projcache.json`（4MB+，需分段读取）含 `identity.cwd`、`sessionStats`（turns/llmMs/tokenUsage）、`title`，可用于信任分卡片的"本周 AI 生成 X 行"叙事。

### 2.2 JSONL 事件结构（实测）

- 头部 `session` 事件：`{"type":"session","id":"session-xxx","createdAt":1786893245997,"cwd":"D:\\project\\AI-Agent","delegationDepth":0,"agentPreset":"standard"}`
- `tool/call`（归因核心）：
```json
{"type":"tool/call","seq":460,"time":1786893335680,
 "data":{"turn":2,"step":1,"callId":"call_xxx","name":"glob","arguments":"{\"pattern\":\"...\"}"}}
```
- **两个已踩过的坑**：① 工具名在 `data.name`（不是 data.tool）；② `data.arguments` 是 JSON **字符串**，需二次 `JSON.parse`
- 其余事件类型：tool/result、step/start|end、turn/start|end、user/message、assistant/message、request/header 等（`time` 为 epoch 毫秒）

### 2.3 写文件类工具（全部 session 实测统计）

| 工具名 | 次数 | arguments 结构 |
|--------|------|----------------|
| `write` | 62 | `{file_path, content}` 已确认 |
| `edit` | 93 | `{file_path, old_string, new_string}` 已确认 |
| `str_replace_editor` | 142 | **未确认 ← 你的第一个任务就是 spike 它** |

已知局限：`pwsh`/`bash`（543+6 次）可通过 shell 重定向写文件，MVP 不解析 shell 命令，README 明示该边界。

## 三、项目当前状态

本目录 `dsh-code-coverage` 已有：
- `package.json`：npm init 默认产物，待重写
- `node_modules/fzstd`：已安装（本机 Node v22.16.0）
- `scripts/spike-session.mjs`：解压单个 session 并统计事件类型
- `scripts/scan-tools.mjs`：遍历全部 session 统计工具调用（工具名字段为 `data.name`）
- `scripts/find-sre.mjs`：查找 `str_replace_editor` 调用样例（进行中/已执行，若已拿到样例请直接采用其结论）
- `docs/`：仅存本 HANDOFF 与 `PRD.md`（需求文档）；早期对话历史总结、已放弃方向提示词等归档文件已于 08-29 清理删除，如需查阅走 git 历史

注：第三节描述的是交接时（08-26）的初始状态，spike 结论均已吸收进 `src/core/`，脚本仅作参考。

## 四、架构（已定，按此搭建）

```
src/
├── core/                        # 纯逻辑层，零框架耦合
│   ├── types.ts                 # 共享类型契约
│   ├── attribution/
│   │   ├── provider.ts          # AttributionProvider 接口（薄）
│   │   └── dsh-session.ts       # 解析 ~/.dsh/sessions（主实现，spike 已验证可行）
│   ├── coverage/
│   │   └── c8-runner.ts         # spawn c8，解析 coverage-final.json
│   ├── analyze.ts               # 归因 × 覆盖率交叉分析
│   └── score.ts                 # 信任分计算
├── report/
│   ├── terminal.ts              # 终端表格（Day 1）
│   └── html.ts                  # 静态 HTML 报告（Day 2）
├── cli/
│   └── index.ts                 # cac 命令入口
└── plugin/                      # DSH/Cordis 插件封装（Day 2，本次不做）
tests/
└── fixtures/
    └── fake-project/            # 假项目：3 个"AI 文件"+ 2 个"人工文件"+ 覆盖一半的测试
```

关键设计决策：
1. core 纯逻辑、CLI 与插件是两个薄壳入口，Day 2 的插件封装不能推翻 Day 1 的 core
2. **可测试性**：sessions 根路径必须可注入（构造参数），fixtures 用 `fzstd.compress()` 在测试里现场生成假 session 日志，绝不依赖真实 `~/.dsh`
3. c8 作为本项目**直接依赖**、spawn 调用（不假设目标项目装了 c8）；**必须加 `--all` 标志**——否则从未被测试 import 的文件根本不会出现在覆盖率报告里，而"AI 写了但从未被加载"恰恰是最危险的场景；解析 `coverage-final.json`
4. 路径归一化：session 写入事件里是绝对 Windows 路径，c8 输出的 key 也是路径，匹配前统一 separator/大小写并相对化到项目根
5. 测试命令自动探测：读目标项目 package.json 的 scripts（test 优先），支持 `--test-command` 覆盖；目标项目无测试时优雅降级为"AI 代码 0% 受保护"
6. PowerShell 下 `node -e` 内联脚本极易语法出错（已踩坑两次），一律写 .mjs 文件执行

依赖：runtime = cac / picocolors / c8 / fzstd；dev = typescript / tsup / vitest / @types/node

## 五、MVP 边界（不许扩散）

- 仅支持 JS/TS 项目
- 文件级归因（不做行级，留 v0.3）
- 归因规则：被 write/edit/str_replace_editor 写过的文件 = AI 文件（人工事后手改仍算 AI 文件，README 写明）
- README 必须主动声明："覆盖率是起点指标，不是质量判决"（2026 年社区已有"91% 覆盖率抓 0 bug"的反面叙事，先堵住懂行者的挑战）
- v0.2 预留：analyze 输出包含 `untestedFiles` 清单结构；CLI 留 `fix` 命令占位（输出 "coming in v0.2"）

## 六、任务清单（按序执行）

1. **Spike**：确认 `str_replace_editor` 的 arguments 结构（scripts/find-sre.mjs 已在做，打印完整参数样例）
2. 重写 `package.json`（bin 入口 `dsh-code-coverage`）+ `tsconfig.json` + `tsup.config.ts`，安装依赖
3. `core/types.ts` + `core/attribution/`（provider 接口 + dsh-session 实现，含 subagent 目录扫描 + cwd 校验）
4. `core/coverage/c8-runner.ts` + `core/analyze.ts` + `core/score.ts`
5. `cli/index.ts` + `report/terminal.ts`（命令：`dsh-code-coverage [--cwd <dir>] [--test-command <cmd>]`）
6. `tests/fixtures/fake-project/`（可用 Node 内置 `node --test` 跑测试，方便 c8 包装）+ vitest 用例
7. 构建 + 在真实项目上跑通验收

## 七、验收标准（Day 1）

对真实项目执行 CLI，终端输出：
- AI 代码 X 行 / 覆盖率 Y% vs 人工代码 Z 行 / 覆盖率 W%
- 高危未测 AI 文件 Top N（按未覆盖行数排序）

## 八、工作方式

- 所有代码注释用中文
- 动手写代码前先用几句话说明方案理解，等我确认再写
- 遇到未知数据结构先写 spike 脚本验证，再写正式代码
- 修改聚焦，不过度设计；Day 2（Cordis 插件、信任分卡片、README、Discussion 发帖）在 Day 1 验收通过后再启动


## 九、2026-08-26 会话补充（交接前最后一次更新）

1. **str_replace_editor 仍未确认**：scripts/find-sre.mjs 有缺陷——用字符串包含匹配，命中的是 request/header 事件里的工具声明文本而非真实调用。正确做法：逐行 JSON.parse，过滤 o.type === 'tool/call' 且 o.data.name === 'str_replace_editor'，再二次 JSON.parse data.arguments，统计 command 字段分布。
2. **沙箱限制（实测）**：会话工作目录不是项目目录时，对 D:\project1 的文件写入会被沙箱拒绝。新开发会话必须以 D:\project1\dsh-code-coverage 为工作目录打开，否则写不了代码。
3. **Day 2 战术要点**（方向讨论确定，此前未落档）：信任分卡片（AI 生成 X 行 · 覆盖 Y% · N 个高危模块裸奔）是传播核心，优先级高于功能完善；README 三件套（指标声明 + Demo GIF + Roadmap）；MVP 完成当天回 Discussion #2000 回帖，官方红利期有限。

## 十、Day 1 完成纪要（2026-08-26，验收通过）

### 验收结果（真实项目 D:\编程学习\毕设，17 session 归因）

AI 代码 870 行 / 68% vs 人工代码 9,772 行 / 5%，信任分 68/B；高危未测 Top1 为 userealsendmutation.ts（250 行未覆盖）。两次 git 提交：6080639（骨架）、9ec2268（MVP）。

### 本会话新踩的坑（后续会话必读）

1. **str_replace_editor 结论**（任务 1 完成）：142 次调用全部 command=view（只读），零写操作。归因规则已按语义实现：仅 create/str_replace/insert 算写文件，路径取 args.path；view 忽略。
2. **fzstd 没有压缩 API**：只有 decompress。HANDOFF 原方案"fixtures 用 fzstd.compress() 现场生成假日志"不可行。已用手写 zstd raw-block 帧编码器替代（tests/helpers/fake-dsh.ts 的 makeRawZstdFrame，约 20 行）。
3. **c8 报告目录选项是 `--reports-dir`**：写成 `--reporter-dir` 会被 yargs 静默忽略，报告落入默认 ./coverage。
4. **vitest 3 默认 pool=forks 会屏蔽 NODE_V8_COVERAGE**（c8 依赖它采集），导致 c8 包装 vitest 时覆盖率恒为 0。解决：测试命令加 `--pool=threads`（如 `npm test -- --pool=threads`）。Node 24 下 threads 池每个 worker 都写 V8 覆盖文件，数据完整。**README 已知限制必须写这条**。
5. 本机 Node v24 下 `node --test test/`（目录带斜杠）报 Cannot find module，须用 `node --test` 自动发现形式。
6. tsup 双入口同名输出互相覆盖：entry 必须用对象形式 `{ cli: ..., index: ... }`。
7. **测试文件自身的覆盖率语义**：AI 写的 .test.ts 文件执行时会覆盖自己（如 ssestream.test.ts 仅 3 行未覆盖），属于预期行为；v0.2 可考虑把测试文件与源码文件分开统计。

### 其他备忘

- C8Runner spawn 用 shell:false 数组传参（不依赖 cmd.exe），testCommand 按空白拆分，不支持带引号的复杂命令（README 需注明）
- 毕设项目 yujie-agent-frontend 曾补装 vitest（npm install -D vitest，写入其 package.json）
- Day 2 待办：Cordis 插件封装（dsh.bundle manifest + cordis.patch.yml，参考官方 Discussion #2428 的已验证插件）、html.ts 报告、README、信任分卡片、发帖
