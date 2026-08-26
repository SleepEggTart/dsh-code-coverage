// AI 文件 A：会被测试覆盖
function add(a, b) {
  return a + b
}

function addAll(...nums) {
  return nums.reduce((s, n) => s + n, 0)
}

module.exports = { add, addAll }
