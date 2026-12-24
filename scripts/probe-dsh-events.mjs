// 先运行 npm run build，再运行 node scripts/probe-dsh-events.mjs <@deepseek-ai/dsh 安装目录>
// 真实的 Cordis、会话存储、工具派发与本地文件后端。手动提交轮次边界，
// 仅给派发器提供含 session 的 Agent 替身，不启动模型、用户配置或会话持久化。
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

async function probe(dshDir) {
  const manifest = resolve(dshDir, 'package.json')
  const pkg = JSON.parse(await readFile(manifest, 'utf8'))
  assert.ok(pkg.name === '@deepseek-ai/dsh', '请指定 DSH 包目录')
  const fromDsh = createRequire(manifest)
  const load = (name) => import(pathToFileURL(fromDsh.resolve(`@deepseek-ai/${name}`)).href)
  const { Context } = await load('cordis')
  const ctx = new Context()
  const cwd = await mkdtemp(join(tmpdir(), 'dsh-coverage-probe-'))
  try {
    for (const name of ['system-prompt', 'session', 'fs-local', 'tools', 'tool-fs']) {
      const plugin = await load(`dsh-${name}`)
      await ctx.plugin(plugin.default ?? plugin, name === 'fs-local' ? { cwd } : {}).await()
    }
    await ctx.plugin(await import('../dist/plugin.js')).await()
    const tools = ['code_coverage_check', 'code_coverage_fix', 'code_coverage_verify']
    const files = ['a.js', 'b.js']
    const agents = files.map(() => ({ session: ctx.sessions.create(undefined, { meta: { cwd } }) }))
    const [a, b] = agents
    assert.notEqual(a.session.id, b.session.id)
    for (const agent of agents) {
      for (const name of tools) {
        assert.equal(typeof ctx.tools.get(name, agent)?.execute, 'function', `缺少插件工具 ${name}`)
      }
    }
    // 两个会话共用工作目录和轮次号，交错修改独立文件，不能仅凭 cwd 或 turn 分组。
    const initial = 'export const value = 1\n'
    const updated = 'export const value = 2\n'
    const final = 'export const value = 3\n'
    const events = []
    const activeTurns = new Map()
    const ownerIndex = (owner) => agents.findIndex(({ session }) => session.id === owner?.id)
    function matchesChange(name, result, turn, file) {
      const { value } = result
      if (result.isError) return value === undefined
      if (value?.path !== join(cwd, file)) return false
      if (name === 'write') {
        return value.operation === 'create' && value.before === null && value.after === initial
      }
      if (turn === 1) return value.before === initial && value.after === updated
      return value.before === updated && value.after === final
    }

    // Cordis 会隔离监听器异常，先记录脱敏观测值，在派发完成后统一断言。
    ctx.on('session/event', (owner, event) => {
      if (event.type !== 'turn/start' && event.type !== 'turn/end') return
      const turn = event.data.turn
      events.push([event.type, turn, ownerIndex(owner)])
      if (event.type === 'turn/start') activeTurns.set(owner.id, turn)
      else activeTurns.delete(owner.id)
    })
    ctx.on('tools/result', (exec, result) => {
      const owner = exec.agent?.session
      const index = ownerIndex(owner)
      const activeTurn = activeTurns.get(owner?.id)
      const check = index >= 0 && owner.header.cwd === cwd &&
        matchesChange(exec.name, result, activeTurn, files[index])
      events.push([exec.name, activeTurn, index, result.isError, check])
    })

    let count = 0
    async function call(agent, name, args, expectFailure = false) {
      const result = await ctx.tools.execute({
        agent,
        name,
        callId: `probe-${++count}`,
        arguments: { file_path: files[agents.indexOf(agent)], ...args },
        signal: new AbortController().signal,
      })
      assert.equal(result.isError, expectFailure, `${name} 的执行状态不符合预期`)
    }

    a.session.append('turn/start', { turn: 1 })
    await call(a, 'write', { content: initial })
    b.session.append('turn/start', { turn: 1 })
    await call(b, 'write', { content: initial })
    await call(a, 'edit', { old_string: '1', new_string: '2' })
    await call(a, 'edit', { old_string: 'missing', new_string: '4' }, true)
    a.session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    a.session.append('turn/start', { turn: 2 })
    await call(b, 'edit', { old_string: '1', new_string: '2' })
    b.session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    await call(a, 'edit', { old_string: '2', new_string: '3' })
    a.session.append('turn/end', { turn: 2, reason: { kind: 'completed' } })

    assert.deepEqual(events, [
      ['turn/start', 1, 0],
      ['write', 1, 0, false, true],
      ['turn/start', 1, 1],
      ['write', 1, 1, false, true],
      ['edit', 1, 0, false, true],
      ['edit', 1, 0, true, true],
      ['turn/end', 1, 0],
      ['turn/start', 2, 0],
      ['edit', 1, 1, false, true],
      ['turn/end', 1, 1],
      ['edit', 2, 0, false, true],
      ['turn/end', 2, 0],
    ])
    assert.equal(activeTurns.size, 0)
    assert.ok((await readFile(join(cwd, files[0]), 'utf8')) === final, '会话 A 写入不符')
    assert.ok((await readFile(join(cwd, files[1]), 'utf8')) === updated, '会话 B 写入不符')
    return {
      dsh: pkg.version,
      registeredTools: tools.length,
      sessions: agents.length,
      turns: 3,
      calls: count,
      expectedFailures: 1,
      verified: true,
    }
  } finally {
    try {
      await ctx.fiber.dispose()
    } finally {
      await rm(cwd, { recursive: true, force: true })
    }
  }
}

if (!process.argv[2]) {
  console.error('用法：node scripts/probe-dsh-events.mjs <@deepseek-ai/dsh 安装目录>')
  process.exitCode = 1
} else {
  try {
    console.log(JSON.stringify(await probe(process.argv[2])))
  } catch (error) {
    console.error('DSH 事件探针失败', error instanceof assert.AssertionError ? error.message : error.code ?? error.name)
    process.exitCode = 1
  }
}
