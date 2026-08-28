#!/bin/bash
# DSH 代码覆盖率插件安装脚本（Mac/Linux）
# 使用方法：chmod +x install.sh && ./install.sh
# 通过 dsh 官方插件机制安装到 web profile

echo "🚀 开始安装 dsh-code-coverage 插件..."

# 检查 Node.js
if ! command -v node &> /dev/null; then
    echo "❌ 未找到 Node.js，请先安装 Node.js >= 18"
    exit 1
fi
echo "✅ Node.js 版本: $(node --version)"

# 检查 DSH CLI
if ! command -v dsh &> /dev/null; then
    echo "❌ 未找到 DSH CLI，请先安装 DeepSeek Harness"
    exit 1
fi
echo "✅ DSH CLI 已安装"

# 构建插件
echo "🔨 构建插件..."
npm run build
if [ $? -ne 0 ]; then
    echo "❌ 构建失败"
    exit 1
fi

# 打包 tgz
echo "📦 打包..."
npm pack
if [ $? -ne 0 ]; then
    echo "❌ npm pack 失败"
    exit 1
fi
TGZ=$(ls -t dsh-code-coverage-*.tgz | head -1)
echo "✅ 已生成: $TGZ"

# 安装到 DSH web profile
echo "📥 安装到 DSH web profile..."
dsh plugin --profile web add "./$TGZ"
if [ $? -ne 0 ]; then
    echo "❌ 安装失败"
    exit 1
fi

echo "✅ 安装完成!"
echo ""
echo "📋 后续步骤:"
echo "1. 重启 DSH: dsh web"
echo "2. 在 DSH 中测试: '评估一下这个项目的 AI 代码质量'"
echo ""
echo "ℹ️  DSH 通过 'dsh plugin add' 加载插件，不读取 ~/.dsh/config.yml"
echo "📖 更多信息: https://github.com/SleepEggTart/dsh-code-coverage"
