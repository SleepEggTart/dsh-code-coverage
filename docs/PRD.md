# dsh-code-coverage 产品需求文档（PRD）

> 版本：v0.2.1 开发期 · 更新日期：2026-08-28
> 一句话卖点：**AI 给你写的代码，到底有多少在被测试保护着？**

## 一、产品定位

DSH（DeepSeek Harness）生态的「AI 代码信任验证」插件。差异化不在覆盖率本身（c8 早已解决），而在 DSH 独有的**归因能力**——解析 DSH session 日志识别哪些文件是 AI 写的（外部工具做不到的护城河），叠加 c8 覆盖率，产出「AI vs 人工」覆盖率对比、高危未测 AI 文件清单与信任分。

**产品演进主线**：评测工具（告诉你 AI 代码没被测）→ 修复工具（自动救回裸奔代码并证明救回来了）。

核心公式：**护城河 = DSH session 归因 × 覆盖率 × 行动闭环**。所有功能演进都必须同时吃满这三个因子，单点功能（纯统计、纯覆盖率解析）不碰。

## 二、目标用户与场景

- **个人开发者**：用 DSH/AI 写了大量代码，想知道哪些 AI 代码在"裸奔"（无测试保护）
- **技术负责人**：团队引入 AI 编码后，需要一个可量化、可追踪的 AI 代码质量指标
- **典型场景**：跑一次分析 → 看到信任分 68/B，Top1 高危文件 250 行未覆盖 → 让 agent 补测试 → 重跑验证信任分提升

## 三、已完成功能（v0.1.0，已发布）

### 3.1 核心管线
- **归因**：解析 `~/.dsh/sessions` 下 zstd 压缩的 JSONL 日志，识别 write/edit/str_replace_editor 写过的文件为 AI 文件；含 subagent 裸 UUID 目录扫描 + cwd 校验
- **覆盖率**：spawn c8（自带依赖、`--all` 含未加载文件、`--reports-dir` 指定输出），测试命令自动探测（`--test-command` 优先，其次目标项目 `scripts.test`）
- **交叉分析**：AI 组 vs 人工组的文件数/行数/覆盖率；高危未测 AI 文件清单（按未覆盖行数降序）
- **信任分**：0-100 + A/B/C/D 等级，综合 AI 代码覆盖率与占比

### 3.2 CLI（`dsh-code-coverage`）
- 终端表格报告（默认）、`--json`、`--html` 三种输出

### 3.3 DSH 插件（`code_coverage_check` 工具）
- 注册为 DSH 工具，agent 对话中可调用
- **信任分卡片**（2026-08-27 完成）：`execute` 返回 `{ report, summary }` 结构化对象 → `output.presentationMeta` 持久化 summary → `presentResult` 从 `result.meta` 读回，渲染 GenericResultView（标题"信任分 68/100 (B) · AI 68% vs 人工 5%" + unicode 条形图 + 高危未测提示）；模型侧仍只看纯文本 report
- 29/29 测试通过；真实项目验收（毕设 17 session：AI 68% vs 人工 5%，信任分 68/B）

### 3.4 发布状态
- GitHub：https://github.com/SleepEggTart/dsh-code-coverage（v0.1.0）
- Discussion #2000 showcase 回帖已发
- npm 发布：暂缓（安装走 GitHub clone + install-plugin.ps1）

### 3.5 v0.2 已完成（2026-08-28，CLI 侧闭环）
- `fix` 命令：跑管线 → 存档基线 → Top N 高危未测 AI 文件摘要 + 写 `dsh-fix-plan.json`（含建议测试文件路径与 agent 指引）
- `verify` 命令：重跑管线 → 与上次存档对比（信任分/覆盖率/未测数 Δ + ↑↓）→ 输出闭环成功/未生效结论
- 运行存档：每次运行追加 `<项目>/.dsh-coverage/history.jsonl`（损坏行容错）
- 测试文件分离统计：AI 写的 `*.test.*`/`__tests__/` 不计入 AI 源码组，单独输出 `aiTestFileCount`
- 71/71 测试通过；已提交 GitHub

## 三A、v0.2.1 需求：插件侧闭环（本期开发）

### 目标

v0.2 的 fix/verify 目前只是 CLI 命令，DSH 对话里的 agent 无法调用。本期把它们注册为 DSH 工具，让用户在对话里说"帮我提高信任分"即可走完 发现→补测→验证 全链路——**主场景（DSH 对话用户）的闭环收口**。

### 功能需求

#### F5：`code_coverage_fix` 工具
- 参数：`cwd`（必填）、`testCommand?`、`dshRoot?`、`top?`（默认 1）
- 行为：跑管线 → 存档基线 → 生成补测试计划 → 写 `<cwd>/dsh-fix-plan.json` → 返回 `{ report, summary }`
- `report`（模型可见）：计划文本（目标文件、未覆盖行数、建议测试文件路径），引导 agent 按计划写测试
- 卡片：标题"补测试计划 · N 个目标 · 高危 xxx（M 行未覆盖）"

#### F6：`code_coverage_verify` 工具
- 参数：`cwd`（必填）、`testCommand?`、`dshRoot?`
- 行为：读上次存档基线（无基线报错）→ 重跑管线 → 对比输出 → 追加存档 → 返回 `{ report, summary }`
- `report`（模型可见）：对比文本（各指标 before→after + Δ + 闭环结论），agent 据此判断是否继续补测
- 卡片：标题"闭环成功/未生效 · 信任分 X → Y"

#### 共通约定
- 两个工具均声明 `output: { schema, render, presentationMeta }` 契约 + `presentResult` 卡片（复用既有模式）
- `render` 只投影 `report`；`presentationMeta` 投影 `summary`
- 无高危未测文件时 fix 返回"无需修复"报告（targets 为空）

### 验收标准
- 插件测试：两个新工具的 execute 返回结构、schema 契约、presentResult 卡片渲染、无基线时 verify 报错
- 全量测试通过 + build
- 真机：同步 dist 到 profile 后在 dsh web 里对话驱动 fix → agent 补测 → verify

## 四、竞品格局（2026-08-28 调研）

| 竞品 | 做什么 | 与我们的差异 |
|---|---|---|
| uckkk/dsh-test-coverage | 解析 LCOV/Cobertura/Istanbul/Go 报告，输出未覆盖行区间，指导补测试 | **无归因**——不知道该优先补谁的测试；生态位互补（它解析报告，我们负责归因） |
| Bilanc/posthook（DSH 外部） | Claude Code/Cursor/Codex 行级 AI 归因 + git 关联 + dashboard | 尚未支持 DSH session 日志，但移植只是时间问题——**行级归因是防御重点** |
| ai-credit / ai-stats / Code Crawler（DSH 外部） | AI 贡献统计（行数/占比/时间线）、编辑器行为检测 | **全部不碰覆盖率**，纯统计向，已内卷，我们不碰 |

**结论**：归因 × 覆盖率 × 闭环的交叉点目前生态内外均无人占据，窗口期有限。

## 五、v0.2 需求：自动补测试闭环（本期开发）

### 5.1 目标

把产品从"评测"升级为"发现 → 修复 → 验证"闭环：定位高危未测 AI 文件 → 引导 agent 生成测试 → 重跑管线对比信任分变化。

### 5.2 功能需求

#### F1：CLI `fix` 命令（替换 "coming in v0.2" 占位）
- `dsh-code-coverage fix [--cwd <dir>] [--top <N>]`（N 默认 1）
- 执行完整管线 → 取高危未测 AI 文件 Top N
- 为每个文件输出**结构化补测试指引**：文件路径、未覆盖行数、最后一次 AI 写入时间、建议的测试文件路径（`<file>.test.ts` 约定）、写入 `dsh-fix-plan.json`（供 agent 消费的机器可读格式）
- 不直接生成测试代码——生成动作交给 DSH agent（吃生态协同），CLI 只负责"发现 + 计划 + 验证"

#### F2：`verify` 子命令（闭环的"验证"环）
- `dsh-code-coverage verify [--cwd <dir>]`
- 读取上次运行的存档（见 F3），重跑管线，输出信任分/覆盖率的前后对比（Δ 值 + 方向箭头）
- 信任分提升 → 绿色输出"闭环成功"；下降/持平 → 提示原因

#### F3：运行存档（趋势追踪的地基）
- 每次管线运行结束，将 `{ 时间戳, 信任分, AI 覆盖率, 人工覆盖率, untestedAiCount }` 追加写入 `<cwd>/.dsh-coverage/history.jsonl`
- `fix` 前自动存档基线，`verify` 对比最近两条
- 手动忽略：`.gitignore` 建议写入 README（数据留在用户机器，不外传）

#### F4：测试文件与源码分开统计（语义修正）
- AI 写的 `.test.ts`/`__tests__` 文件不再计入"AI 源码"覆盖率组（消除"测试覆盖自己"的噪音），单独输出"AI 测试文件数"

### 5.3 非目标（本期不做）
- 不自动调用 LLM 生成测试代码（agent 的职责）
- 不做行级归因（v0.2.x 防御性再做，见第六节）
- 不做多语言支持（仍仅 JS/TS）

### 5.4 验收标准
- fake-project fixture 上：`fix` 产出正确的 plan（Top1 高危文件 + 指引）→ 手动/agent 按指引补测试 → `verify` 显示信任分提升
- 全量测试通过；真实项目冒烟

## 六、后续路线图（v0.2.x 及以后）

| 版本 | 功能 | 优先级与理由 |
|---|---|---|
| v0.2.x | **行级归因 × 行级 gap 交叉**：AI 写的哪几行没被测到（不是通用 blame，是归因与 gap 的交叉查询） | 防御性——posthook 随时可能进 DSH；交叉点仍是独占 |
| v0.3 | 趋势追踪 UI：基于 history.jsonl 输出信任分随时间的曲线（`--trend`） | 强化"评测"心智占位，生态内无人做 |
| v0.3+ | npm 正式发布 | 传播瓶颈，需用户注册 npm 账号 |
| 远期 | 覆盖率回归守护：CI 模式，信任分低于阈值时 exit 1 | 团队场景 |

## 七、约束与原则

- 仅支持 JS/TS 项目；文件级归因（v0.2.x 前不做行级）
- 核心逻辑框架无关（core 零耦合），CLI 与插件是薄壳
- 归因规则：被 write/edit/str_replace_editor（写语义 command）写过的文件 = AI 文件；shell 重定向写文件不归因（README 明示边界）
- README 必须声明："覆盖率是起点指标，不是质量判决"
- DSH 工具注册强制 `output: { schema, render, presentationMeta? }` 契约
- vitest 3 测试必须 `--pool=threads`（forks 屏蔽 NODE_V8_COVERAGE）
- 代码注释一律中文
