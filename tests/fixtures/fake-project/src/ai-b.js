// AI 文件 B：从未被测试 import（验证 c8 --all 的 0% 场景）
function mul(a, b) {
  return a * b
}

function square(n) {
  return mul(n, n)
}

module.exports = { mul, square }
