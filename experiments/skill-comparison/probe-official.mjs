// Node.js 22+、git、tar。可传入预先准备好的 .tgz 目录离线运行，否则仅下载下列 npm 发布包。
// 真实组件为 workspace-changes 与本地 Git，宿主事件、Session 和 subprocess 适配器由本脚本模拟。
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

// 固定 npm dist.integrity 的 SHA-512 摘要，不安装依赖，不执行任何包生命周期脚本。
const packages = [
  ['@deepseek-ai/dsh-workspace-changes', '0.3.0-rc.4', 'dmpzFrlSA/awsJxPmMPVKTLEMeXpuKRDZpJ/BFjd0YUzzge8eUYkNGu9FHi2LrNqQ+DHljW5MttX1qnJay8N4g=='],
  ['@deepseek-ai/schemastery', '3.20.1', 'VO/7ZNkNYFUgyZu/ncJBvBmSI6K9WIdUbPByaFxHHANPS+89XTOYBNffU3MWJv6V9ZT0LfmaQDHzW8G8zrxZOQ=='],
  ['@deepseek-ai/cosmokit', '1.10.1', 'Bt+qKeTm3T+07KAgycJ4CovtSOBeb3XVxqDGa6tKj/UR7qaw2qFeXvGEzdfziQ2pBNSEO21myoREMI6Yy4XyxA=='],
  ['@standard-schema/spec', '1.1.0', 'l2aFy5jALhniG5HgqrD6jXLi/rUWrKvqN/qJx6yoJsgKhblVd+iqqU4RCXavm/jPityDo5TCvKMnpjKnOriy0w=='],
  ['diff', '9.0.0', 'svtcdpS8CgJyqAjEQIXdb3OjhFVVYjzGAPO8WGCmRbrml64SPw/jJD4GoE98aR7r25A0XcgrK3F02yw9R/vhQw=='],
]

async function download(name, file) {
  const response = await fetch(`https://registry.npmjs.org/${name}/-/${file}`, {
    signal: AbortSignal.timeout(30_000), redirect: 'error',
  })
  if (!response.ok) throw new Error(`${file} 下载失败（HTTP ${response.status}）`)
  return Buffer.from(await response.arrayBuffer())
}

async function run(offlineDir) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-official-probe-'))
  const env = {
    PATH: process.env.PATH, ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
    HOME: root, USERPROFILE: root, TMP: root, TEMP: root, TMPDIR: root,
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
  }
  try {
    for (const [name, version, hash] of packages) {
      const file = `${name.split('/').at(-1)}-${version}.tgz`
      const bytes = offlineDir ? await readFile(join(offlineDir, file)) : await download(name, file)
      assert.equal(createHash('sha512').update(bytes).digest('base64'), hash, `${file} 完整性校验失败`)
      const dest = join(root, 'node_modules', name)
      await mkdir(dest, { recursive: true })
      execFileSync('tar', ['-xzf', '-', '--strip-components=1'], { cwd: dest, env, input: bytes })
    }
    // 只向隔离进程传递运行必需的环境，用户目录、临时目录和仓库均在实验目录内。
    execFileSync(process.execPath, [fileURLToPath(import.meta.url)], {
      cwd: root, env: { ...env, DSH_OFFICIAL_PROBE_WORKER: '1' }, stdio: 'inherit', timeout: 30_000,
    })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

async function verify() {
  const root = process.cwd()
  assert.equal(root, process.env.HOME)
  assert.equal(root, process.env.TMPDIR)
  const entry = join(root, 'node_modules', packages[0][0], 'lib/index.js')
  const { apply } = await import(pathToFileURL(entry).href)
  const cwd = join(root, 'repo')
  await mkdir(cwd)
  execFileSync('git', ['init', '-q'], { cwd })
  const file = join(cwd, 'a.js')
  await writeFile(file, 'old\nunchanged\n')
  const events = []
  const listeners = new Map()
  let service, dispose
  const session = {
    id: 'probe', header: { cwd },
    append(type, data) {
      const event = { type, data, seq: 101 + events.length }
      events.push(event)
      return event
    },
  }
  const ctx = {
    provide(name, value) { if (name === 'workspaceChanges') service = value },
    effect(register) { dispose = register() },
    on(name, handler) { listeners.set(name, handler) },
    get: () => undefined,
    logger: { warn: () => assert.fail('官方组件报告警告') },
    subprocess: {
      resolveExecutable: async () => 'git',
      spawn({ argv, cwd, env, stdio }) {
        assert.equal(argv[0], 'git')
        const { status, stdout, stderr } = spawnSync('git', argv.slice(1), {
          cwd, env: { ...process.env, ...env }, input: stdio.stdin?.data, encoding: 'utf8', timeout: 3000,
        })
        const stream = text => ({ readFrom: () => ({ text, lossy: false }) })
        return { done: Promise.resolve({ exitCode: status }), collected: { stdout: stream(stdout), stderr: stream(stderr) } }
      },
    },
  }
  apply(ctx, { timeoutMs: 3000, outputMaxBytes: 8388608, maxFiles: 500, maxFileBytes: 2097152, diffTimeoutMs: 100 })
  try {
    const emit = listeners.get('session/event')
    const agent = { session }
    const turn = 2
    emit(session, { type: 'turn/start', data: { turn } })
    await listeners.get('tools/pre-execute')({ agent }, () => {})
    await writeFile(file, 'new\nunchanged\n')
    emit(session, { type: 'tool/result', data: { turn }, seq: 99 })
    await listeners.get('agent/turn-stopping')({ agent, turn })
    emit(session, { type: 'turn/end', data: { turn } })
    assert.equal(events.length, 1)
    const [event] = events
    assert.equal(event.type, 'workspace/changes')
    assert.deepEqual(event.data, { turn })
    // 公告的 seq 和 turn 不是同一个键。文件摘要和差异需通过活跃宿主读取。
    assert.equal(service.summary(session.id, turn), undefined)
    const summary = service.summary(session.id, event.seq)
    assert.equal(summary.files.length, 1)
    assert.equal(summary.added, 1)
    assert.equal(summary.deleted, 1)
    const diff = await service.diff(session.id, event.seq, 0, AbortSignal.timeout(3000))
    assert.equal(diff.kind, 'text')
    assert.equal(diff.coarse, false)
    assert.equal(diff.hunks.length, 1)
    assert.ok(diff.hunks[0].lines.includes('+new') && diff.hunks[0].lines.includes('-old'))
  } finally {
    await dispose()
  }
  assert.equal(service.summary(session.id, events[0].seq), undefined)
  console.log(JSON.stringify({ version: packages[0][1], eventKeys: Object.keys(events[0].data), added: 1, deleted: 1, disposed: true }))
}

if (process.env.DSH_OFFICIAL_PROBE_WORKER === '1') await verify()
else await run(process.argv[2])
