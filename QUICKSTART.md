# 🚀 快速开始 - 5 分钟上手

## 最简单的方式（Windows）

```powershell
# 1. 克隆仓库
git clone https://github.com/SleepEggTart/dsh-code-coverage.git
cd dsh-code-coverage

# 2. 一键安装
.\install-plugin.ps1

# 3. 重启 DSH
dsh web
```

## 最简单的方式（Mac/Linux）

```bash
# 1. 克隆仓库
git clone https://github.com/SleepEggTart/dsh-code-coverage.git
cd dsh-code-coverage

# 2. 一键安装
chmod +x install.sh && ./install.sh

# 3. 重启 DSH
dsh web
```

## 验证安装

在 DSH 中输入：

```
评估一下这个项目的 AI 代码质量
```

或者：

```
分析 D:\project1\my-project 的 AI 代码覆盖率
```

## 使用示例

### 示例 1：分析当前项目
```
用户：评估一下这个项目的 AI 代码质量
DSH：[自动调用插件]
结果：显示信任分卡片和详细报告
```

### 示例 2：分析指定项目
```
用户：分析 D:\project1\my-project 的 AI 代码覆盖率，使用 npm test -- --pool=threads
DSH：[调用插件并指定参数]
结果：显示指定项目的覆盖率分析
```

### 示例 3：查看风险文件
```
用户：哪些 AI 生成的文件没有测试？
DSH：[调用插件]
结果：显示高危未测 AI 文件列表
```

## 输出示例

插件会生成一个美观的卡片：

```
信任分 68/100 (B) · AI 68% vs 人工 5%

AI   ████████████████████ 68%（870 行 · 5 文件）
人工 ░░░░░░░░░░░░░░░░░░░░ 5%（9772 行）

高危未测 Top1: src/userealsendmutation.ts（250 行未覆盖，共 3 个未测 AI 文件）
```

## 常见问题

### Q: 插件没有响应？
A: 检查 DSH 是否重启，查看 `~/.dsh/logs/dsh.log`

### Q: 分析结果为空？
A: 确保 `~/.dsh/sessions/` 目录有 session 日志

### Q: 覆盖率显示为 0%？
A: 测试命令需要加 `--pool=threads`（vitest 3 的限制）

## 获取帮助

- 📖 完整文档：[README.md](README.md)
- 🐛 报告问题：[GitHub Issues](https://github.com/SleepEggTart/dsh-code-coverage/issues)
- 💬 讨论交流：[GitHub Discussions](https://github.com/SleepEggTart/dsh-code-coverage/discussions)

## 下一步

1. **集成到 CI/CD**：在流水线中自动检查 AI 代码质量
2. **设置监控**：定期运行分析，跟踪覆盖率趋势
3. **团队协作**：分享报告，共同提升测试质量

---

🎯 **记住**：覆盖率是起点，不是终点。用这个工具发现盲区，而不是证明质量。