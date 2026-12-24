# dsh-code-coverage

> **研究记录 · 2026-12-24**　我们决定停止开发独立的单轮覆盖率插件，也不再把实验 Skill 做成新的产品。这个分支保留实验代码和数据，未发布新版本。

## 为什么做到这里就停了

我们想回答一个很具体的问题。**刚才 AI 改的那一行，补完测试后真的跑到了吗？**

一次实验里，AI 改了第 6 行。我们给同一个文件的第 3 行和第 9 行补了测试，信任分就从 **50 升到 83**。文件级覆盖率确实提高了，**第 6 行依然没跑到**。如果要回答最初的问题，复验时就得保留原来的行号和文件版本。

为此需要专门装一个插件吗？我们比较了五种办法。只看 Git 差异，在 10 个合成场景中有 8 个混入了其他改动。允许脚本读取当前会话的差异片段后，Skill 和实时监听插件在这 10 个场景里都找准了目标。

监听仍有优势。两处代码连上下文都相同时，它能分辨改了哪一处。检查前同一文件的其他位置发生变化时，它也能发现版本已经过期。日志方案则需要读取可能含有对话和源码的会话文件。

我们没有真实用户持续使用的数据，也不知道这些额外能力多常改变补测决定。现有证据不足以支持继续维护一套依赖宿主事件的独立插件。我们把能复现的部分留在这里。

**[阅读完整实验报告](experiments/skill-comparison/README.md)** · [查看原始结果](experiments/skill-comparison/results.json) · [查看实验脚本](experiments/skill-comparison/run.mjs)

## 已有插件说明

以下保留文件级插件的使用说明。安装命令默认使用原仓库的默认分支。要复现实验，请按上方报告中的步骤检出研究分支。

[![CI](https://github.com/SleepEggTart/dsh-code-coverage/actions/workflows/ci.yml/badge.svg)](https://github.com/SleepEggTart/dsh-code-coverage/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/dsh-code-coverage)](https://www.npmjs.com/package/dsh-code-coverage)
[![license](https://img.shields.io/npm/l/dsh-code-coverage)](LICENSE)
[![node](https://img.shields.io/node/v-lts/dsh-code-coverage)](package.json)

> DSH 改过的文件里，还有哪些行没跑到？

插件从 DeepSeek Harness（DSH）的项目会话日志提取文件写入调用，结合 [c8](https://github.com/bcoe/c8) 报告，列出未覆盖的文件和行区间。适合已有可运行测试的 Node.js / JS / TS 项目。

**当前按项目历史、整份文件统计。** 报告中的“AI”表示日志中有相关写入调用，“人工”表示未匹配到记录。调用可能失败，文件也可能经过多人编辑。仅凭这份报告无法确定某一行的作者或最近一轮改动的覆盖情况。

## 真实项目数据

一个实际项目的归因结果（17 个 DSH session）：

| 指标 | AI 代码 | 人工代码 |
|------|---------|----------|
| 行数 | 870 | 9,772 |
| 覆盖率 | **68%** | 5% |

**信任分：68 / B**

这是历史样例。信任分取已统计 AI 组的行覆盖率并四舍五入，不能据此比较作者的代码质量。

## 安装

### 方式一：一键安装（推荐）

```bash
# Windows
git clone https://github.com/SleepEggTart/dsh-code-coverage.git
cd dsh-code-coverage
.\install-plugin.ps1

# Mac/Linux
git clone https://github.com/SleepEggTart/dsh-code-coverage.git
cd dsh-code-coverage
chmod +x install.sh && ./install.sh
```

### 方式二：作为 DSH 插件安装（npm）

```bash
# 安装到 DSH web profile（dsh 官方插件安装方式）
dsh plugin --profile web add dsh-code-coverage

# 重启 DSH
dsh web
```

### 方式三：手动安装（本地开发）

```bash
git clone https://github.com/SleepEggTart/dsh-code-coverage.git
cd dsh-code-coverage
npm install
npm run build

# 打包并安装到 DSH web profile（版本号以 npm pack 实际输出为准）
npm pack
dsh plugin --profile web add ./dsh-code-coverage-0.1.2.tgz

# 重启 DSH
dsh web
```

> 注意：DSH 不读取 `~/.dsh/config.yml` 之类的配置文件来加载插件。
> 插件统一通过 `dsh plugin --profile <name> add <包>` 安装到对应 profile。

**前提条件**：
- Node.js ≥ 18
- 本机已安装 DeepSeek Harness（`~/.dsh` 目录存在）
- 项目中有可运行的 `scripts.test`，或显式指定测试命令。只在可信项目中执行。

## 快速开始（CLI 独立使用）

```bash
# 安装 CLI（独立于 DSH 插件使用）
npm install -g dsh-code-coverage

# 分析当前目录
dsh-code-coverage

# 分析指定项目
dsh-code-coverage --cwd /path/to/your/project

# 覆盖自动探测的测试命令
dsh-code-coverage --test-command "npm test -- --pool=threads"

# 输出 JSON（供脚本/插件消费）
dsh-code-coverage --json

# 生成 HTML 报告
dsh-code-coverage --html report.html

# 限制"高危未测文件"显示条数
dsh-code-coverage --top 5

# 定位高危未测 AI 文件，生成补测试计划（写入 dsh-fix-plan.json）
dsh-code-coverage fix --top 3

# 按计划补完测试后，与上次存档对比验证提升效果
dsh-code-coverage verify
```

### 参数说明

| 参数 | 说明 |
|------|------|
| `--cwd <dir>` | 目标项目目录（默认：当前工作目录） |
| `--test-command <cmd>` | 覆盖自动探测的测试命令 |
| `--dsh-root <dir>` | DSH 根目录（默认：`~/.dsh`，主要用于测试） |
| `--json` | 输出 JSON 格式 |
| `--html <file>` | 生成 HTML 报告到指定文件路径 |
| `--top <n>` | 高危未测文件显示条数（默认：10） |
| `--help` | 查看帮助 |
| `--version` | 查看版本 |

### 输出示例

```
╭─────────────────────────────────────────────────────╮
│  dsh-code-coverage — AI 代码信任报告                │
╰─────────────────────────────────────────────────────╯

  项目:         /path/to/project
  Session 数:   17 个 DSH session 已归因
  测试命令:     vitest --pool=threads

  ┌──────────────┬────────┬──────────┐
  │              │   行数 │ 覆盖率   │
  ├──────────────┼────────┼──────────┤
  │  AI 代码     │    870 │     68%  │
  │  人工代码    │  9,772 │      5%  │
  └──────────────┴────────┴──────────┘

  信任分: 68 / B

  ⚠ 高危未测 AI 文件（Top 3）:
    1. src/hooks/userealsendmutation.ts — 250 行未覆盖
    2. ...
```

## 作为 DSH 插件使用

将本包安装为 DSH 插件后，Agent 在会话中可直接调用三个工具，无需手动运行 CLI：

```bash
# 安装到 DSH web profile（不要用 npm install -g，全局安装不会进入 DSH）
dsh plugin --profile web add dsh-code-coverage

# 重启 DSH
dsh web
```

| 工具 | 用途 |
|---|---|
| `code_coverage_check` | 分析 AI 代码覆盖率，产出信任分卡片 |
| `code_coverage_fix` | 定位高危未测 AI 文件，生成补测试计划（写入 `dsh-fix-plan.json`） |
| `code_coverage_verify` | 补测后重跑测试，对比文件级覆盖指标 |

先说“检查这个项目里 DSH 改过的文件有哪些没测到，先别写测试”。看过结果后，如果决定补测，再说“给第一个目标补测试，完成后复验”。插件负责检查、生成计划和复验，测试由 Agent 编写。三个工具都会执行项目测试命令。

### 如何判断结果有效

- 缺少命令、测试非零退出、采集失败、报告缺失或无效、没有可统计的 AI 源码时，插件报错，CLI 非零退出。此时保留已有计划和基线。全零报告还需存在 V8 原始记录。
- 一部分 AI 源文件缺少数据时，分数只代表已统计部分。即使显示 100 分，也不能认定全部覆盖。若还有明确缺口，`fix` 可生成部分计划并标记基线不完整。没有明确缺口时，`fix` 会拒绝用空计划覆盖旧计划。
- 运行记录在项目的 `.dsh-coverage/history.jsonl`。插件首次取得完整数据时建立基线，后续检查保留已有完整基线。CLI 主命令在数据完整时追加记录。`fix` 写入计划后记录对应基线。
- `verify` 将本次结果与最近记录比较。任一侧数据不完整时无法验证改善，CLI 退出码为 1。仅本次数据完整时追加记录。旧版记录缺少文件缺失标记，升级后建议先用 `fix` 重新建立基线。
- “闭环成功”表示文件级分数上升，或分数持平且未覆盖行数减少。统计范围变化也会影响结果，仍需核对原目标行及断言。

## 工作原理

三步自动化完成：

1. **归因** — 解析 `~/.dsh/sessions/` 下的 session 日志，识别 AI 创建或修改过的文件。支持 `write`、`edit`、`str_replace_editor` 三类工具调用，包含 subagent 子会话。

2. **覆盖率** — spawn `c8 --all` 收集测试套件的 V8 覆盖率数据。`--all` 标志确保从未被测试 import 的文件也会出现在报告中——AI 写了但从未被加载的文件恰恰是最危险的。

3. **交叉分析** — 将归因结果与覆盖率数据交叉比对，产出：
   - AI 代码 vs 人工代码的行数与覆盖率对比
   - 未测 AI 文件风险清单（按未覆盖行数排序）
   - 信任分（0–100 分，附字母等级）

## 已知限制

提 issue 前请先阅读这些边界：

- **测试进程隔离。** V8 记录可能只来自测试启动器，无法保证每个子进程都上报了数据。Vitest 3 使用 forks 结果异常时，可尝试 `npm test -- --pool=threads` 并核对测试运行器的原始报告。

- **Shell 命令写文件不解析。** `pwsh`/`bash` 通过输出重定向（`>` / `>>`）写入文件的调用，MVP 不做解析。目前仅归因 `write`、`edit`、`str_replace_editor` 三种工具调用。

- **仅支持 JS/TS。** c8 的覆盖率采集针对 JavaScript 和 TypeScript，不支持其他语言。

- **历史归因。** 文件后续经人工修改仍留在原组，删除的文件可能造成数据不完整。

- **测试命令按空白拆分。** `--test-command` 按空白字符拆分参数，不支持带引号的复杂命令。建议传入 wrapper 脚本。

## 关于覆盖率数字

行覆盖率只说明代码是否执行过。例如测试调用了某个函数却从未断言返回值，也能提高覆盖率。

## 开发记录

| 版本 | 状态 | 说明 |
|------|------|------|
| **v0.1** | ✅ 已发布 | 文件级归因、c8 覆盖率叠加、信任分、终端 + JSON + HTML 输出 |
| **v0.1.1** | ✅ 已发布 | `fix` / `verify` 补测试闭环（插件三工具 + CLI 子命令）、行级 gap 精确指引（补测计划定位到"第 X-Y 行"） |
| **P0** | 研究分支已实现 | 拒绝失败或无有效证据的结论，标记部分数据 |
| **P1** | 本地探针通过 | 验证 DSH 文件工具事件和会话轮次的关联，插件尚未监听这些事件 |
| **P2–P4** | 仅保留实验原型 | 单轮改动定位、检查改动行、补测后按原目标复验 |
| **P5–P6** | 停止推进 | 未完成真实 DSH 对话验收和用户复用验证 |

## 开发

```bash
# 克隆仓库
git clone --branch research/skill-vs-plugin https://github.com/SleepEggTart/dsh-code-coverage.git
cd dsh-code-coverage

# 安装依赖
npm install

# 构建
npm run build

# 运行测试
npm test

# 类型检查
npm run typecheck

# 可选，构建后指定本机已安装的 DSH 包目录
node scripts/probe-dsh-events.mjs "/path/to/node_modules/@deepseek-ai/dsh"
```

事件探针在临时目录中使用真实的 DSH 会话存储、工具派发和文件工具，手动发送轮次边界，用最小 Agent 替身提供会话。已在 DSH `0.1.2-rc.1` 验证，不启动模型，不读取真实用户会话。详见 [开发交接](docs/HANDOFF.md)。

## License

[MIT](LICENSE)
