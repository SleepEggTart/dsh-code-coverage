/**
 * 测试辅助：在临时目录现场生成假的 DSH 目录结构（storages + sessions）。
 *
 * 注意：fzstd 只提供解压（decompress），没有压缩 API，
 * 因此用最小 zstd raw-block 帧编码器现场生成假 session 日志（合法 zstd 格式），
 * 绝不依赖真实 ~/.dsh。
 */
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import path from 'node:path'

/**
 * 生成最小合法 zstd 帧：raw block（不压缩，直接存原文）。
 * 帧结构：magic(4B LE) + FHD(0x00) + windowDescriptor(0x50=1MB) + N 个 block header(3B LE) + 原始数据。
 * block header: bit0=last, bits1-2=type(0=Raw), bits3-23=size
 */
export function makeRawZstdFrame(data: Uint8Array): Uint8Array {
  const maxBlock = 0x1ffff // 128KB - 1（zstd block size 上限）
  const blocks: Uint8Array[] = []
  for (let off = 0; off < data.length || blocks.length === 0; off += maxBlock) {
    const end = Math.min(off + maxBlock, data.length)
    const size = end - off
    const last = end >= data.length ? 1 : 0
    // 3 字节小端 block header：last | type(raw=0)<<1 | size<<3
    const header = Buffer.from([last | (0 << 1) | ((size << 3) & 0xff), (size >> 5) & 0xff, (size >> 13) & 0xff])
    blocks.push(new Uint8Array(Buffer.concat([header, data.slice(off, end)])))
  }
  const frameHeader = Buffer.from([0x28, 0xb5, 0x2f, 0xfd, 0x00, 0x50])
  return new Uint8Array(Buffer.concat([frameHeader, ...blocks.map((b) => Buffer.from(b))]))
}

/** 单条 session 日志事件的宽松结构 */
export interface FakeEvent {
  type: string
  time?: number
  cwd?: string
  data?: { name?: string; arguments?: unknown }
}

/** 把事件数组编码为 zstd（raw block 帧）压缩的 JSONL Buffer */
export function encodeSessionLog(events: FakeEvent[]): Buffer {
  const jsonl = events.map((e) => JSON.stringify(e)).join('\n') + '\n'
  return Buffer.from(makeRawZstdFrame(new TextEncoder().encode(jsonl)))
}

/** 便捷构造：tool/call 事件（arguments 为对象，内部转字符串） */
export function toolCall(name: string, args: Record<string, unknown>, time = 1000): FakeEvent {
  return { type: 'tool/call', time, data: { name, arguments: JSON.stringify(args) } }
}

/** 生成假 DSH 主目录；返回清理函数 */
export function makeFakeDsh(projectRoot: string, mainSessionId = 'session-fake-1'): {
  dshRoot: string
  cleanup: () => void
} {
  const dshRoot = path.join(
    process.env.TEMP ?? path.sep + 'tmp',
    `fake-dsh-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  )
  const encDir = path.join(dshRoot, 'sessions', '--fake-enc--')
  mkdirSync(encDir, { recursive: true })

  // workspace.json：项目路径 → sessionIds
  mkdirSync(path.join(dshRoot, 'storages'), { recursive: true })
  writeFileSync(
    path.join(dshRoot, 'storages', 'workspace.json'),
    JSON.stringify({
      tables: {
        workspaces: {
          'ws-1': {
            path: projectRoot,
            title: 'fake-project',
            sessionIds: [mainSessionId],
          },
        },
      },
    }),
  )

  // 主 session：write ai-a / ai-c，edit 不存在文件（越界），write 非 JS 文件
  const mainDir = path.join(encDir, mainSessionId)
  mkdirSync(mainDir, { recursive: true })
  writeFileSync(
    path.join(mainDir, 'session.jsonl.zstd'),
    encodeSessionLog([
      { type: 'session', cwd: projectRoot },
      toolCall('write', { file_path: path.join(projectRoot, 'src', 'ai-a.js'), content: '...' }, 1000),
      toolCall('write', { file_path: path.join(projectRoot, 'src', 'ai-c.js'), content: '...' }, 2000),
      toolCall('write', { file_path: path.join(projectRoot, 'README.md'), content: '...' }, 3000),
      toolCall('write', { file_path: path.join(projectRoot, '..', 'outside.js'), content: '...' }, 4000),
      // str_replace_editor 只读 view：不得归因
      toolCall('str_replace_editor', { command: 'view', path: path.join(projectRoot, 'src', 'human-a.js') }, 5000),
    ]),
  )

  // subagent 裸 UUID 目录：edit ai-b（归因必须包含 subagent）
  const subDir = path.join(encDir, '6f37782d-0000-4000-8000-000000000000')
  mkdirSync(subDir, { recursive: true })
  writeFileSync(
    path.join(subDir, 'session.jsonl.zstd'),
    encodeSessionLog([
      { type: 'session', cwd: projectRoot },
      toolCall('edit', { file_path: path.join(projectRoot, 'src', 'ai-b.js'), old_string: 'a', new_string: 'b' }, 6000),
    ]),
  )

  // 另一个 cwd 的 session：必须整体排除
  const otherDir = path.join(encDir, 'session-other-project')
  mkdirSync(otherDir, { recursive: true })
  writeFileSync(
    path.join(otherDir, 'session.jsonl.zstd'),
    encodeSessionLog([
      { type: 'session', cwd: 'D:\\some\\other\\project' },
      toolCall('write', { file_path: path.join(projectRoot, 'src', 'evil.js'), content: '...' }, 7000),
    ]),
  )

  // str_replace_editor 写子命令的 session：create 算归因
  const sreDir = path.join(encDir, 'session-sre-writer')
  mkdirSync(sreDir, { recursive: true })
  writeFileSync(
    path.join(sreDir, 'session.jsonl.zstd'),
    encodeSessionLog([
      { type: 'session', cwd: projectRoot },
      toolCall('str_replace_editor', { command: 'create', path: path.join(projectRoot, 'src', 'ai-d.js'), file_text: '...' }, 8000),
    ]),
  )

  return { dshRoot, cleanup: () => rmSync(dshRoot, { recursive: true, force: true }) }
}
