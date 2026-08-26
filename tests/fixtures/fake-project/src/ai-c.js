// AI 文件 C：从未被测试 import
function div(a, b) {
  if (b === 0) {
    throw new Error('division by zero')
  }
  return a / b
}

module.exports = { div }
