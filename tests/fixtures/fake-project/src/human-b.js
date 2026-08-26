// 人工文件 B：从未被测试 import
function hash(s) {
  let h = 0
  for (let i = 0; i < s.length; i++) {
    h = (h * 31 + s.charCodeAt(i)) | 0
  }
  return h
}

module.exports = { hash }
