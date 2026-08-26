// 只覆盖部分文件：ai-a 与 human-a 被测；ai-b/ai-c/human-b 从未被 import
const test = require('node:test')
const assert = require('node:assert/strict')
const { add, addAll } = require('../src/ai-a.js')
const { greet, shout } = require('../src/human-a.js')

test('add', () => {
  assert.equal(add(1, 2), 3)
  assert.equal(addAll(1, 2, 3), 6)
})

test('greet', () => {
  assert.equal(greet('dsh'), 'hello, dsh')
  assert.equal(shout('dsh'), 'HELLO, DSH')
})
