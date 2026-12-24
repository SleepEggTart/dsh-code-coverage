# dsh-code-coverage 产品需求文档（PRD）

> 2026-12-24 研究结束。单轮检查方案停止产品化。本页保留原始需求和判断标准，实验结论见[研究记录](../experiments/skill-comparison/README.md)。

## 一、产品定位

面向使用 DSH 修改 Git 项目、已有可运行测试的 Node.js / JS / TS 个人开发者。优先观察用户是否在后续任务里主动再次检查，以及检查结果是否改变补测决策。有跨平台使用证据后再评估扩展。

当前插件仍按项目历史对文件分组，能给出文件内的未覆盖行。P0 增加失败和数据有效性检查，P1 通过宿主事件探针。详情见 [交接文档](HANDOFF.md)。下列单轮流程仅在合成项目中验证了部分行为，未接入正式插件。

## 二、目标流程

1. 用户在 DSH 对话中主动发起检查。范围限定为当前会话最近一个已完成且发生文件变更的轮次。混合编辑时不声称能证明每一行的作者。
2. 插件仅在本机内存中短暂处理内置文件工具返回的前后内容，只保留最近一轮需要的路径、行号和版本摘要。源码不落盘、不上传，监听期间不自动跑测试。重启或证据不足时提示范围不可用，不扩大到整个工作区。
3. 插件定位未覆盖的改动行。用户明确要求补测后，DSH Agent 编写测试。复验沿用检查时的目标，避免用总分变化代替原目标的结果。

以下第三至第五节记录历史版本和市场调研。运行行为以 [当前说明](../README.md#如何判断结果有效) 为准。

## 三、已完成功能（v0.1.0，已发布）

### 3.1 核心管线
- **归因**：解析 `~/.dsh/sessions` 下 zstd 压缩的 JSONL 日志，识别 write/edit/str_replace_editor 写过的文件为 AI 文件；含 subagent 裸 UUID 目录扫描 + cwd 校验
- **覆盖率**：spawn c8（自带依赖、`--all` 含未加载文件、`--reports-dir` 指定输出），测试命令自动探测（`--test-command` 优先，其次目标项目 `scripts.test`）
- **交叉分析**：AI 组 vs 人工组的文件数/行数/覆盖率；高危未测 AI 文件清单（按未覆盖行数降序）
- **信任分**取 AI 组的行覆盖率整数值，附 A/B/C/D 等级。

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
- `fix` 命令运行管线，写入 `dsh-fix-plan.json` 后记录基线。
- `verify` 命令：重跑管线 → 与上次存档对比（信任分/覆盖率/未测数 Δ + ↑↓）→ 输出闭环成功/未生效结论
- 运行存档保存在 `<项目>/.dsh-coverage/history.jsonl`，解析时跳过无法解析的行。
- 测试文件分离统计：AI 写的 `*.test.*`/`__tests__/` 不计入 AI 源码组，单独输出 `aiTestFileCount`
- 71/71 测试通过；已提交 GitHub

## 三A、v0.2.1 插件侧闭环（已实现）

### 目标

在 DSH 对话里调用检查、计划和复验工具。用户决定是否让 Agent 补测。

### 功能需求

#### F5：`code_coverage_fix` 工具
- 参数：`cwd`（必填）、`testCommand?`、`dshRoot?`、`top?`（默认 1）
- 行为：跑管线 → 生成并写入 `<cwd>/dsh-fix-plan.json` → 记录基线 → 返回 `{ report, summary }`
- `report`（模型可见）：计划文本（目标文件、未覆盖行数、建议测试文件路径），引导 agent 按计划写测试
- 卡片：标题"补测试计划 · N 个目标 · 高危 xxx（M 行未覆盖）"

#### F6：`code_coverage_verify` 工具
- 参数：`cwd`（必填）、`testCommand?`、`dshRoot?`
- 行为：读上次存档基线（无基线报错）→ 重跑管线 → 对比输出 → 本次数据完整时追加存档 → 返回 `{ report, summary }`
- `report`（模型可见）：对比文本（各指标 before→after + Δ + 闭环结论），agent 据此判断是否继续补测
- 卡片：标题"闭环成功/未生效 · 信任分 X → Y"

#### 共通约定
- 两个工具均声明 `output: { schema, render, presentationMeta }` 契约 + `presentResult` 卡片（复用既有模式）
- `render` 只投影 `report`；`presentationMeta` 投影 `summary`
- 仅在已归因源码有可统计行、全部命中且没有缺失文件时，fix 才返回空计划。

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

此表仅作历史参考，不能据此判断当前市场空白。

## 五、v0.2 补测计划与验证（历史需求）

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
- 数据完整且信任分提升，或同分时未覆盖行数减少，判为文件级改善。其余情况提示原因。

#### F3：运行存档（趋势追踪的地基）
- CLI 主命令数据完整时追加本地存档。`fix` 保存计划后记录对应基线，`verify` 对比最近记录与本次结果。
- 手动忽略：`.gitignore` 建议写入 README（数据留在用户机器，不外传）

#### F4：测试文件与源码分开统计（语义修正）
- AI 写的 `.test.ts`/`__tests__` 文件不再计入"AI 源码"覆盖率组（消除"测试覆盖自己"的噪音），单独输出"AI 测试文件数"

### 5.3 非目标（本期不做）
- 不自动调用 LLM 生成测试代码（agent 的职责）
- 当时仅实现文件级归因，单轮行定位见第六节。
- 不做多语言支持（仍仅 JS/TS）

### 5.4 验收标准
- fake-project fixture 上：`fix` 产出正确的 plan（Top1 高危文件 + 指引）→ 手动/agent 按指引补测试 → `verify` 显示信任分提升
- 全量测试通过；真实项目冒烟

## 六、原路线图（停止推进）

| 阶段 | 功能 | 验收重点 |
|---|---|---|
| P2 | 单轮改动行追踪 | 会话隔离、轮次边界、证据缺失 |
| P3 | 改动行与覆盖报告交叉 | 区分漏测行和无法统计的行 |
| P4 | 按原目标复验 | 其他文件涨分不能代替原目标命中 |
| P5–P6 | 独立异常验证、真实对话验收 | 用户主动检查、选择补测、按原目标复验 |

## 七、约束与原则

- 仅支持 JS/TS 项目，当前按文件归因。
- 核心逻辑框架无关（core 零耦合），CLI 与插件是薄壳
- 归因规则：被 write/edit/str_replace_editor（写语义 command）写过的文件 = AI 文件；shell 重定向写文件不归因（README 明示边界）
- README 必须声明："覆盖率是起点指标，不是质量判决"
- DSH 工具注册强制 `output: { schema, render, presentationMeta? }` 契约
- vitest 3 测试必须 `--pool=threads`（forks 屏蔽 NODE_V8_COVERAGE）
- 代码注释一律中文
