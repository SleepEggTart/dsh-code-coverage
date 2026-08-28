# 🎯 使用指南

## 快速上手

### 1. 安装插件

**Windows 用户：**
```powershell
git clone https://github.com/SleepEggTart/dsh-code-coverage.git
cd dsh-code-coverage
.\install-plugin.ps1
```

**Mac/Linux 用户：**
```bash
git clone https://github.com/SleepEggTart/dsh-code-coverage.git
cd dsh-code-coverage
chmod +x install.sh && ./install.sh
```

### 2. 重启 DSH
```bash
dsh web
```

### 3. 开始使用

在 DSH 对话中直接输入自然语言：

```
评估一下这个项目的 AI 代码质量
```

## 使用场景

### 场景一：项目质量评估
```
用户：评估一下这个项目的 AI 代码质量
DSH：[自动调用插件]
结果：显示信任分卡片和详细报告
```

### 场景二：风险识别
```
用户：哪些 AI 生成的文件没有测试？
DSH：[自动调用插件]
结果：显示高危未测 AI 文件列表
```

### 场景三：指定项目分析
```
用户：分析 D:\project1\my-project 的 AI 代码覆盖率
DSH：[调用插件并指定参数]
结果：显示指定项目的覆盖率分析
```

### 场景四：自定义测试命令
```
用户：分析当前项目，使用 npm test -- --pool=threads
DSH：[调用插件并指定测试命令]
结果：使用指定命令运行测试
```

## 输出说明

### 信任分卡片
```
信任分 68/100 (B) · AI 68% vs 人工 5%

AI   ████████████████████ 68%（870 行 · 5 文件）
人工 ░░░░░░░░░░░░░░░░░░░░ 5%（9772 行）

高危未测 Top1: src/userealsendmutation.ts（250 行未覆盖，共 3 个未测 AI 文件）
```

### 详细报告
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
```

## 常见问题

### Q: 插件没有响应？
A: 
1. 检查 DSH 是否重启：`dsh web`
2. 查看日志：`~/.dsh/logs/dsh.log`
3. 确认插件路径正确

### Q: 分析结果为空？
A:
1. 确保 `~/.dsh/sessions/` 目录有 session 日志
2. 检查项目是否是 JavaScript/TypeScript 项目
3. 确认测试命令正确

### Q: 覆盖率显示为 0%？
A: 
1. 测试命令需要加 `--pool=threads`（vitest 3 的限制）
2. 确保测试能正常运行
3. 检查项目是否有测试文件

### Q: 如何更新插件？
A:
```bash
cd dsh-code-coverage
git pull
npm run build
# 重启 DSH
dsh web
```

## 高级用法

### 集成到 CI/CD
```yaml
# .github/workflows/coverage.yml
name: AI Code Coverage
on: [push, pull_request]
jobs:
  coverage:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v3
      - uses: actions/setup-node@v3
        with:
          node-version: '18'
      - run: npm install -g dsh-code-coverage
      - run: dsh-code-coverage --json > coverage.json
      - uses: actions/upload-artifact@v3
        with:
          name: coverage-report
          path: coverage.json
```

### 定期监控
```bash
# 每天运行一次
0 0 * * * cd /path/to/project && dsh-code-coverage --json >> coverage-history.json
```

### 团队协作
```bash
# 生成报告并分享
dsh-code-coverage --json > report.json
# 发送给团队成员
```

## 获取帮助

- 📖 完整文档：[README.md](README.md)
- 🚀 快速开始：[QUICKSTART.md](QUICKSTART.md)
- 🐛 报告问题：[GitHub Issues](https://github.com/SleepEggTart/dsh-code-coverage/issues)
- 💬 讨论交流：[GitHub Discussions](https://github.com/SleepEggTart/dsh-code-coverage/discussions)

---

💡 **提示**：覆盖率是起点，不是终点。用这个工具发现盲区，而不是证明质量。