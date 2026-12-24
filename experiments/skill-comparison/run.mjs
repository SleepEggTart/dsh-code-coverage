// 在仓库构建后运行。仅合成项目，全部写入在临时目录内。
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { zstdCompressSync } from 'node:zlib'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { performance } from 'node:perf_hooks'
import { source, target } from './skills/check-turn/scripts/check.mjs'
import { C8Runner } from '../../dist/index.js'
import { apply as applyExisting } from '../../dist/plugin.js'

const manifest = resolve(process.argv[2], 'package.json')
const dsh = JSON.parse(readFileSync(manifest, 'utf8'))
assert.equal(dsh.name, '@deepseek-ai/dsh')
const fromDsh = createRequire(manifest)
const load = name => import(pathToFileURL(fromDsh.resolve('@deepseek-ai/' + name)).href)
const { Context } = await load('cordis')
const { createToolResultMessage } = await load('dsh-llm')
const { structuredPatch } = createRequire(fromDsh.resolve('@deepseek-ai/dsh-tool-fs'))('diff')
const skills = fileURLToPath(new URL('./skills/', import.meta.url))
const lab = mkdtempSync(join(tmpdir(), 'dsh-skill-lab-'))
const previous = process.cwd()
const file = 'price.js'
const base = [
  'exports.cost = (n) => {', '  if (n < 0) {', '    return -1', '  }',
  '  if (n === 0) {', '    return 5', '  }', '  if (n > 100) {',
  '    return 30', '  }', '  return n', '}', '',
].join('\n')
const dirty = base.replace('return -1', 'return -2').replace('return 30', 'return 33')
const final = dirty.replace('return 5', 'return 4')
const fixture = (...cases) => writeFileSync('suite.test.js',
  [[2, 2], ...cases].map(([n, expected]) =>
    `require('node:assert/strict').equal(require('./price.js').cost(${n}), ${expected})\n`).join(''))

function git(...args) {
  return execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'core.hooksPath=' + join(lab, 'no-hooks'),
    '-c', 'user.name=Lab', '-c', 'user.email=lab@example.invalid', ...args], {
    encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(lab, 'no-config') },
  })
}

// 每个夹具仅有一个目标文件，按会话合并同轮连续的文件工具结果。
// 仅作实验对照，遇到插入、删除、重复行等通用问题还需要独立验证。
function observe(ctx) {
  const active = new Map()
  const finished = new Map()
  ctx.on('session/event', (owner, event) => {
    if (event.type === 'turn/start') active.set(owner.id, { turn: event.data.turn })
    if (event.type !== 'turn/end') return
    const state = active.get(owner.id)
    active.delete(owner.id)
    if (!state || state.turn !== event.data.turn || event.data.reason.kind !== 'completed') return
    if (state.invalid) return finished.delete(owner.id)
    if (state.after === undefined || state.after === state.before) return
    const lines = structuredPatch('', '', state.before, state.after, '', '', { context: 0 })
      .hunks.flatMap(h => Array.from({ length: h.newLines }, (_, i) => h.newStart + i))
    if (!lines.length || state.after !== source(file)) return finished.delete(owner.id)
    finished.set(owner.id, target(file, lines))
  })
  ctx.on('tools/result', (exec, result) => {
    const state = active.get(exec.agent?.session?.id)
    if (!state || result.isError || !['write', 'edit'].includes(exec.name)) return
    const v = result.value
    if (v.path !== join(lab, file) || (v.before === null && v.operation !== 'create') ||
        (state.after !== undefined && state.after !== v.before)) {
      state.invalid = true
      return
    }
    state.before ??= v.before ?? ''
    state.after = v.after
  })
  ctx.tools.register({
    name: 'lab_turn_target', description: '返回本轮实验的可核验目标',
    parameters: { type: 'object', properties: {} },
    output: { schema: { type: 'object', properties: { target: { type: 'object' } } },
      render: (_, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    execute: async (_, exec) => {
      const t = finished.get(exec.agent.session.id)
      return t ? { target: t } : {}
    },
  })
}

const ctx = new Context()
let count = 0
const turns = new Map()
async function tool(agent, name, args, failure = false) {
  const callId = 'case-' + ++count
  const turn = turns.get(agent)
  const record = name === 'edit' || name === 'write'
  const call = record && agent.session.append('tool/call', {
    turn, step: count, callId, name, arguments: JSON.stringify(args),
  })
  const result = await ctx.tools.execute({
    agent, name, callId, arguments: args, signal: new AbortController().signal,
  })
  assert.equal(result.isError, failure, name + ' 工具状态异常 ' + JSON.stringify(result.content))
  // 按本机 agent-loop 的投影形式回放。只持久化工具真实返回的 UI 元数据与消息，不传 result.value。
  if (record) agent.session.append('tool/result', {
    turn, step: count, message: createToolResultMessage({ callId, content: result.content, isError: result.isError }),
    ...(result.meta === undefined ? {} : { meta: result.meta }),
  }, { surfaceOp: 'append', sourceEventSeqs: [call.seq] })
  return result
}
function user() {
  return { session: ctx.sessions.create(undefined, { meta: { cwd: lab } }) }
}
function start(a, turn = 1) {
  turns.set(a, turn)
  a.session.append('turn/start', { turn })
}
const end = (a, turn = 1) => a.session.append('turn/end', { turn, reason: { kind: 'completed' } })
const edit = (from, to) => ({ file_path: file, old_string: '    return ' + from, new_string: '    return ' + to })
let checker
const times = { git: [], skill: [], plugin: [], prepared: [], log: [] }
function execute(input, env = {}) {
  const proc = spawnSync(process.execPath, [checker], {
    input: JSON.stringify(input), encoding: 'utf8', timeout: 30000, env: { ...process.env, ...env },
  })
  assert.ok([0, 1].includes(proc.status) && proc.stdout, proc.stderr)
  const answer = JSON.parse(proc.stdout)
  assert.equal(proc.status, answer.status === 'ok' ? 0 : 1)
  return answer
}

async function gitOnly() {
  const patch = git('diff', '--no-ext-diff', '--no-textconv', '-U0', 'HEAD', '--', file)
  const lines = [...patch.matchAll(/^@@ .*?\+(\d+)(?:,(\d+))? @@/gm)]
    .flatMap(m => Array.from({ length: Number(m[2] ?? 1) }, (_, i) => Number(m[1]) + i))
  if (!lines.length) return { status: 'unknown' }
  const cov = (await new C8Runner('node --test suite.test.js').run(lab)).files.get(file)
  return { status: 'ok', target: target(file, lines), missing: lines.filter(n => cov.uncoveredLineNumbers.includes(n)) }
}
const matrix = []
const durations = []
// 给 Skill 额外一次在改动前介入的机会。仅适用于本实验等行替换，禁止把摘要当作作者证明。
function fingerprints() {
  return source(file).split('\n').map(line => createHash('sha256').update(line).digest('hex'))
}
const compact = r => r.status === 'ok' ? { scope: r.target.lines, missing: r.missing } : r.status
function fromLog(a) {
  const env = ctx.shellEnv.collect({ agent: a })
  assert.equal(env.DSH_SESSION_ID, a.session.id)
  assert.ok(env.DSH_SESSION_JSONL.startsWith(join(lab, 'sessions') + sep))
  return execute({ labLog: true }, env)
}
async function compare(name, original, steps, expected, mode = '') {
  writeFileSync(file, original)
  fixture()
  const a = user()
  if (mode === 'prior') {
    start(a, 0)
    await tool(a, 'edit', edit(-1, -2))
    end(a, 0)
  }
  start(a)
  const before = fingerprints()
  if (mode === 'parallel') {
    const b = user()
    start(b)
    await tool(b, 'edit', edit(30, 33))
    end(b)
  }
  if (mode === 'failed') await tool(a, 'edit', edit(999, 4), true)
  for (const args of steps) await tool(a, args.content ? 'write' : 'edit', args)
  end(a)
  const edits = mode === 'lost' ? [] : steps
  await ctx.sessions.flush(a.session)
  if (name === 'mixed' && process.argv.includes('--show-sample')) {
    console.error(JSON.stringify((await tool(a, 'lab_turn_target', {})).value))
  }
  const result = {}
  const elapsed = {}
  const arms = {
    git: gitOnly,
    skill: () => execute({ edits }),
    log: () => fromLog(a),
    plugin: async () => execute((await tool(a, 'lab_turn_target', {})).value),
    prepared: () => {
      const changed = fingerprints().flatMap((hash, i) => hash !== before[i] ? [i + 1] : [])
      return execute({ target: target(file, changed) })
    },
  }
  const order = Object.keys(arms)
  for (let i = 0; i < matrix.length % order.length; i++) order.push(order.shift())
  for (const key of order) {
    const t = performance.now()
    result[key] = await arms[key]()
    elapsed[key] = Math.round(performance.now() - t)
    if (result[key].status === 'ok') times[key].push(elapsed[key])
  }
  assert.deepEqual(result.plugin.target?.lines, expected, name)
  assert.deepEqual(result.plugin.missing, expected, name)
  assert.deepEqual(result.log.target?.lines, expected, name + ' 日志')
  const unavailable = ['duplicate', 'lost-context', 'overwrite-zero', 'overwrite-negative'].includes(name)
  assert.equal(result.skill.status, unavailable ? 'unknown' : 'ok', name)
  if (!unavailable) assert.deepEqual(result.skill.target.lines, expected)
  assert.deepEqual(result.prepared.target?.lines, mode === 'parallel' ? [6, 9] : expected)
  for (const r of [result.skill, result.git, result.prepared, result.log]) {
    assert.ok(['ok', 'unknown'].includes(r.status))
    if (r.status === 'ok') assert.deepEqual(r.missing, r.target.lines)
  }
  matrix.push({ name, expected, git: compact(result.git), skill: compact(result.skill),
    plugin: compact(result.plugin), prepared: compact(result.prepared), log: compact(result.log) })
  if (Object.values(result).every(r => r.status === 'ok')) durations.push({ name, ...elapsed })
  return result
}

async function verify(result) {
  const checks = []
  for (const [name, changes, expected] of [
    ['unrelated', [[-1, -2], [101, 33]], [6]],
    ['broken', [[0, 99]], 'failed'],
    ['fixed', [[0, 4]], []],
    ['drift', [[0, 4]], 'stale'],
  ]) {
    fixture(...changes)
    if (name === 'drift') writeFileSync(file, '\n' + source(file))
    const row = { name }
    for (const key of ['skill', 'plugin', 'prepared', 'log']) {
      const answer = execute({ target: result[key].target })
      row[key] = answer.status === 'ok' ? answer.missing : answer.status
      assert.deepEqual(row[key], expected)
    }
    checks.push(row)
  }
  return checks
}

async function crossCheck() {
  // 直接执行当前构建产物的工具，使用合成日志把 price.js 归入 AI 组。
  const dshRoot = join(lab, 'fake-host')
  const folder = join(dshRoot, 'sessions', 'fake', 'session-lab')
  mkdirSync(folder, { recursive: true })
  const events = [
    { type: 'session', cwd: lab },
    { type: 'tool/call', time: 1, data: { name: 'edit', arguments: JSON.stringify(edit(5, 4)) } },
  ]
  writeFileSync(join(folder, 'session.jsonl.zstd'), zstdCompressSync(Buffer.from(
    events.map(e => JSON.stringify(e)).join('\n') + '\n')))
  const registry = new Map()
  applyExisting({ tools: { register: t => registry.set(t.name, t) } })
  const run = action => registry.get('code_coverage_' + action).execute({ cwd: lab, dshRoot })
  writeFileSync(file, final)
  fixture()
  const first = await run('check')
  fixture([-1, -2], [101, 33])
  const second = await run('verify')
  const stillMissing = execute({ edits: [edit(5, 4)] }).missing
  assert.deepEqual(stillMissing, [6])
  return { before: first.summary.trustScore, after: second.summary.afterTrustScore,
    fileImproved: second.summary.success, stillMissing }
}

async function interrupted() {
  fixture()
  writeFileSync(file, dirty)
  const a = user()
  start(a)
  await tool(a, 'edit', edit(5, 4))
  writeFileSync(file, source(file).replace('return 33', 'return 34'))
  await tool(a, 'edit', edit(4, 8))
  end(a)
  await ctx.sessions.flush(a.session)
  const observed = (await tool(a, 'lab_turn_target', {})).value
  const viaPlugin = execute(observed)
  const viaSkill = execute({ edits: [edit(5, 4), edit(4, 8)] })
  assert.equal(viaPlugin.status, 'unknown')
  assert.deepEqual(viaSkill.target.lines, [6])
  return { plugin: compact(viaPlugin), skill: compact(viaSkill), log: compact(fromLog(a)) }
}

async function afterTurn() {
  fixture()
  writeFileSync(file, dirty)
  const a = user()
  start(a)
  await tool(a, 'edit', edit(5, 4))
  end(a)
  await ctx.sessions.flush(a.session)
  // 另一编辑器在检查前改掉目标行，同时让旧片段恰好出现在另一处。
  writeFileSync(file, source(file).replace('return 4', 'return 7').replace('return 33', 'return 4'))
  const viaPlugin = execute((await tool(a, 'lab_turn_target', {})).value)
  const viaSkill = execute({ edits: [edit(5, 4)] })
  assert.equal(viaPlugin.status, 'stale')
  assert.deepEqual(viaSkill.target.lines, [9])
  return { plugin: compact(viaPlugin), skill: compact(viaSkill), log: compact(fromLog(a)) }
}

async function outsideHunk() {
  fixture()
  writeFileSync(file, dirty)
  const a = user()
  start(a)
  await tool(a, 'edit', edit(5, 4))
  end(a)
  await ctx.sessions.flush(a.session)
  // 第 11 行在第 6 行的差异上下文之外，文件版本已变。
  writeFileSync(file, source(file).replace('return n', 'return Number(n)'))
  const plugin = compact(execute((await tool(a, 'lab_turn_target', {})).value))
  const skill = compact(execute({ edits: [edit(5, 4)] }))
  const log = compact(fromLog(a))
  assert.equal(plugin, 'stale')
  assert.deepEqual(log, { scope: [6], missing: [6] })
  return { plugin, skill, log }
}

async function partlyCovered() {
  fixture([0, 4])
  writeFileSync(file, base)
  const a = user()
  const edits = [edit(5, 4), edit(30, 33)]
  start(a)
  for (const e of edits) await tool(a, 'edit', e)
  end(a)
  await ctx.sessions.flush(a.session)
  const plugin = compact(execute((await tool(a, 'lab_turn_target', {})).value))
  const skill = compact(execute({ edits }))
  const log = compact(fromLog(a))
  for (const answer of [skill, plugin, log]) assert.deepEqual(answer, { scope: [6, 9], missing: [9] })
  return { plugin, skill, log }
}

async function identicalHunks() {
  fixture()
  // 两个函数的名称不同，差异片段范围内的七行内容完全相同。
  writeFileSync(file, final.replace('exports.cost', 'exports.other') + dirty)
  const a = user()
  start(a)
  await tool(a, 'edit', edit(5, 4))
  end(a)
  await ctx.sessions.flush(a.session)
  const plugin = compact(execute((await tool(a, 'lab_turn_target', {})).value))
  const skill = compact(execute({ edits: [edit(5, 4)] }))
  const log = compact(fromLog(a))
  assert.deepEqual(plugin, { scope: [18], missing: [18] })
  assert.equal(log, 'unknown')
  assert.equal(skill, 'unknown')
  return { plugin, skill, log }
}

try {
  process.chdir(lab)
  git('init', '-q')
  writeFileSync(file, base)
  fixture()
  writeFileSync('package.json', JSON.stringify({ scripts: { test: 'node --test suite.test.js' } }))
  git('add', '.')
  git('commit', '-qm', 'baseline')
  for (const name of ['system-prompt', 'session', 'session-persistence-jsonl', 'shell-env',
    'fs-local', 'tools', 'tool-fs', 'skill', 'skill-filesystem']) {
    const p = await load('dsh-' + name)
    const config = name === 'session-persistence-jsonl' ? { root: join(lab, 'sessions') }
      : name === 'shell-env' ? { dshHome: lab }
      : name === 'fs-local' ? { cwd: lab } : name === 'skill-filesystem'
      ? { includeDefaultRoots: false, customSkillDirs: [skills], watch: false } : {}
    await ctx.plugin(p.default ?? p, config).await()
  }
  // 无模型环境，直接使用宿主注册表加载，避开依赖 agents 服务的对话注入层。
  const skill = await ctx.skills.get('check-turn', { cwd: lab })
  assert.ok(skill?.content && skill.resourceBase.kind === 'directory', '未加载实验 Skill')
  checker = join(skill.resourceBase.path, 'scripts', 'check.mjs')
  await ctx.plugin({ name: 'lab-turn', inject: ['tools'], apply: observe }).await()
  const one = [edit(5, 4)]
  await compare('clean', base, one, [6])
  const mixed = await compare('mixed', dirty, one, [6])
  const recheck = await verify(mixed)
  await compare('prior', base, one, [6], 'prior')
  await compare('parallel', base, one, [6], 'parallel')
  await compare('failed-edit', base, one, [6], 'failed')
  await compare('two-edits', dirty, [edit(5, 8), edit(8, 4)], [6])
  await compare('duplicate', dirty, [edit(5, 33)], [6])
  await compare('lost-context', dirty, one, [6], 'lost')
  // 同样的 HEAD、最终文件和 write 调用，不同的轮前内容。答案不能由这些相同输入唯一推导。
  const write = [{ file_path: file, content: final }]
  await compare('overwrite-zero', dirty, write, [6])
  await compare('overwrite-negative', final.replace('return -2', 'return -1'), write, [3])
  const stats = {}
  for (const key of Object.keys(times)) {
    const n = durations.map(r => r[key]).sort((a, b) => a - b)
    const exact = matrix.filter(row => JSON.stringify(row[key].missing) === JSON.stringify(row.expected)).length
    stats[key] = { exact, unknown: matrix.length - times[key].length, wrong: times[key].length - exact,
      medianMs: Math.round((n[Math.floor((n.length - 1) / 2)] + n[Math.floor(n.length / 2)]) / 2) }
  }
  const external = await interrupted()
  const moved = await afterTurn()
  const outside = await outsideHunk()
  const partial = await partlyCovered()
  const repeated = await identicalHunks()
  const current = await crossCheck()
  assert.equal(durations.length, 6)
  assert.equal(stats.git.exact, 2)
  assert.equal(external.log, 'unknown')
  assert.equal(moved.log, 'unknown')
  console.log(JSON.stringify({ node: process.version, dsh: dsh.version, skill: skill.name, matrix,
    recheck, external, moved, outside, partial, repeated, current, stats, durations }))
} finally {
  process.chdir(previous)
  try { await ctx.fiber.dispose() } finally { rmSync(lab, { recursive: true, force: true }) }
}
