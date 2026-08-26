import { defineConfig } from 'tsup'

// 构建配置：
// - cli 入口带 shebang，打包为可执行脚本（bin）
// - index 入口导出 core 纯逻辑层，供 Day 2 插件壳复用
// - plugin 入口为 DSH 插件壳
export default defineConfig([
  {
    entry: { cli: 'src/cli/index.ts' },
    outDir: 'dist',
    format: 'esm',
    platform: 'node',
    target: 'node18',
    banner: {
      js: '#!/usr/bin/env node',
    },
    sourcemap: true,
    clean: false,
    // c8 是带动态加载的完整 CLI，必须 external，运行时从本包 node_modules 解析
    external: ['c8', 'cac', 'fzstd', 'picocolors'],
  },
  {
    entry: { index: 'src/index.ts' },
    outDir: 'dist',
    format: 'esm',
    platform: 'node',
    target: 'node18',
    dts: true,
    sourcemap: true,
    clean: false,
    // 库入口保持 external，由安装方解析依赖
    external: ['c8', 'cac', 'fzstd', 'picocolors'],
  },
  {
    entry: { plugin: 'src/plugin/index.ts' },
    outDir: 'dist',
    format: 'esm',
    platform: 'node',
    target: 'node18',
    dts: true,
    sourcemap: true,
    clean: false,
    // 插件入口保持 external，由安装方解析依赖
    external: ['c8', 'cac', 'fzstd', 'picocolors', '@deepseek-ai/dsh-tools'],
  },
])
