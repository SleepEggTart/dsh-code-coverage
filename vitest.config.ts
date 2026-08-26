import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // fixtures/fake-project 里的 node:test 文件由 c8 子进程执行，不归 vitest 收集
    exclude: ['**/node_modules/**', 'tests/fixtures/**'],
    testTimeout: 120000,
  },
})
