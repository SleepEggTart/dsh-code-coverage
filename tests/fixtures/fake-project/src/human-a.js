// 人工文件 A：会被测试覆盖
function greet(name) {
  return `hello, ${name}`
}

function shout(name) {
  return greet(name).toUpperCase()
}

module.exports = { greet, shout }
