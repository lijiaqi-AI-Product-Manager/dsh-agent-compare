import { link, lstat, mkdir, open, readdir, rename, rm, stat, type FileHandle } from 'node:fs/promises'
import { createHash, randomBytes } from 'node:crypto'
import { realpathSync, type Stats } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { LEGACY_SCHEMAS, RUN_SCHEMA, type RunRecord } from './types.ts'
import { assertRunRecord, isRunId, MAX_RECORD_BYTES, RecordValidationError } from './record-validation.ts'
import { BusyError, tryFileLease, type FileLease } from './file-lock.ts'
export { BusyError } from './file-lock.ts'

/** Short root: Windows paths stay well under MAX_PATH even inside deep copies. */
export function defaultHome(): string {
  return process.env.AGENT_COMPARE_HOME ?? path.join(os.homedir(), '.dsh', 'agent-compare')
}

export function newRunId(): string {
  return randomBytes(4).toString('hex')
}

/** Read-only history: an older format or an entry that cannot safely be loaded. */
export interface LegacySummary {
  readonly runId: string
  readonly schema: string
  readonly task: string
  readonly createdAt: number
  readonly state: string
  readonly legacy: true
  readonly unavailable?: true
  readonly reason?: string
}

type Entry = { kind: 'missing' } | { kind: 'current'; record: RunRecord; stamp: string } | { kind: 'legacy' | 'unavailable'; summary: LegacySummary }

export class RecordUnavailableError extends Error {
  constructor(runId: string, reason: string) {
    super(`记录 ${runId} 无法安全载入：${reason}。原始记录未被覆盖，请查看历史记录中的说明。`)
    this.name = 'RecordUnavailableError'
  }
}

export class StaleRecordError extends Error {
  constructor(runId: string) {
    super(`run ${runId} was changed by another operation; reload and try again`)
    this.name = 'StaleRecordError'
  }
}

/** Stable key for "the same repository", whatever spelling or symlink reached it. */
export function repoKey(repo: string): string {
  let real = repo
  try { real = realpathSync.native(repo) } catch { /* keep as given */ }
  if (process.platform === 'win32') real = real.toLowerCase()
  return createHash('sha256').update(path.resolve(real)).digest('hex').slice(0, 16)
}

export class RunStore {
  // History is a read optimization only. load/save and revision checks always
  // read authoritative bytes. Refuse new cache entries when full to avoid a
  // complete-history scan thrashing a bounded cache on every pass.
  private readonly historyCache = new Map<string, { stamp: string; bytes: number; entry: Entry }>()
  private historyCacheBytes = 0
  private readonly sessionLatest = new Map<string, { runId: string; createdAt: number }>()
  private sessionIndexReady = false
  private dirSig = ''
  private saveSeq = 0
  readonly runsDir: string
  readonly worktreesDir: string
  readonly artifactsDir: string
  readonly locksDir: string
  readonly examplesDir: string
  readonly home: string

  constructor(home: string = defaultHome()) {
    this.home = home = path.resolve(home)
    this.runsDir = path.join(home, 'runs')
    this.worktreesDir = path.join(home, 'w')
    this.artifactsDir = path.join(home, 'a')
    this.locksDir = path.join(home, 'locks')
    this.examplesDir = path.join(home, 'examples')
  }

  file(runId: string): string {
    requireRunId(runId)
    return path.join(this.runsDir, `${runId}.json`)
  }

  artifacts(runId: string): string {
    requireRunId(runId)
    return path.join(this.artifactsDir, runId)
  }

  /** Where `own-root` copies of one run live. */
  copies(runId: string): string {
    requireRunId(runId)
    return path.join(this.worktreesDir, runId)
  }

  /** Dependencies installed for a run while its versions generate; removed when verification ends. */
  warmDeps(runId: string): string {
    requireRunId(runId)
    return path.join(this.home, 'd', runId)
  }

  /** The private repository of a run that started from a folder outside Git. */
  workspace(runId: string): string {
    requireRunId(runId)
    return path.join(this.home, 'ws', runId)
  }

  /**
   * Atomically write `record`, refusing when the stored copy has moved on
   * since `record` was read (another process or a concurrent operation saved
   * in between). On success `record.rev` is the new revision.
   */
  async save(record: RunRecord): Promise<void> {
    if (!record || typeof record !== 'object') throw new RecordValidationError('record')
    assertRunRecord(record, record.runId, true)
    if (record.rev === Number.MAX_SAFE_INTEGER) throw new RecordValidationError('rev（已达上限）')
    await this.withLock(`save-${record.runId}`, async () => {
      const stored = await this.readEntry(record.runId)
      if (record.rev === 0) {
        if (stored.kind !== 'missing') throw new StaleRecordError(record.runId)
      } else {
        if (stored.kind === 'unavailable') throw new RecordUnavailableError(record.runId, stored.summary.reason!)
        if (stored.kind !== 'current' || stored.record.rev !== record.rev) throw new StaleRecordError(record.runId)
      }
      const next = { ...record, rev: record.rev + 1, updatedAt: Date.now() }
      const serialized = JSON.stringify(next, null, 2)
      if (Buffer.byteLength(serialized, 'utf8') > MAX_RECORD_BYTES) throw new RecordValidationError('记录超过 16 MiB')
      // Validate the bytes to be published, including custom serialization.
      assertRunRecord(JSON.parse(serialized), record.runId)
      await mkdir(this.runsDir, { recursive: true })
      const target = this.file(record.runId)
      const tmp = `${target}.${process.pid}.${randomBytes(8).toString('hex')}.tmp`
      const handle = await open(tmp, 'wx')
      let published: FileHandle | undefined
      try {
        try { await handle.writeFile(serialized, 'utf8'); await handle.sync() } finally { await handle.close() }
        if (stored.kind === 'current') {
          await renameWithRetry(tmp, target, record.runId, stored, () => this.readEntry(record.runId))
        } else {
          // A complete, NEW filename; never replace an existing record.
          try { await link(tmp, target) }
          catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new StaleRecordError(record.runId)
            throw error
          }
          // Keep the published name open while retiring the staging name. On
          // Windows, immediately unlinking the latter can strand the new file
          // in a state where a later atomic replacement returns EPERM.
          if (process.platform === 'win32') published = await open(target, 'r').catch(() => undefined)
        }
      } finally {
        await rm(tmp, { force: true }).catch(() => {})
        await published?.close().catch(() => {})
      }
      record.rev = next.rev
      record.updatedAt = next.updatedAt
      this.forgetHistory(record.runId)
      this.saveSeq++
      if (record.sessionId) {
        const existing = this.sessionLatest.get(record.sessionId)
        if (!existing || record.createdAt >= existing.createdAt) {
          this.sessionLatest.set(record.sessionId, { runId: record.runId, createdAt: record.createdAt })
        }
      }
      this.dirSig = await this.runsDirSig()
    }, { waitMs: 5_000 })
  }

  private async readEntry(runId: string, retries = 2): Promise<Entry> {
    if (!isRunId(runId)) return { kind: 'missing' }
    let raw: unknown, stamp: string
    try {
      const file = this.file(runId), before = await lstat(file)
      if (!before.isFile() || before.isSymbolicLink()) return unavailable(runId, '记录不是普通文件')
      const handle = await open(file, 'r')
      let contents: string
      try {
        const observed = await handle.stat()
        if (observed.ino !== before.ino || observed.dev !== before.dev) return retries > 0 ? this.readEntry(runId, retries - 1) : unavailable(runId, '读取期间记录发生变化，请重试')
        if (observed.size > MAX_RECORD_BYTES) return unavailable(runId, '记录超过 16 MiB 读取上限')
        const chunks: Buffer[] = []
        let size = 0
        for (;;) {
          const chunk = Buffer.allocUnsafe(65536)
          const { bytesRead } = await handle.read(chunk, 0, chunk.length, null)
          if (!bytesRead) break
          size += bytesRead
          if (size > MAX_RECORD_BYTES) return unavailable(runId, '记录超过 16 MiB 读取上限')
          chunks.push(chunk.subarray(0, bytesRead))
        }
        const after = await handle.stat()
        if (after.size !== observed.size || after.mtimeMs !== observed.mtimeMs || after.ctimeMs !== observed.ctimeMs) return retries > 0 ? this.readEntry(runId, retries - 1) : unavailable(runId, '读取期间记录发生变化，请重试')
        stamp = fileStamp(after)
        try { contents = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size)) }
        catch { return unavailable(runId, '记录不是有效的 UTF-8 文本') }
      } finally { await handle.close() }
      try { raw = JSON.parse(contents) } catch { return unavailable(runId, 'JSON 内容不完整或格式错误') }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'ENOENT') return { kind: 'missing' }
      return unavailable(runId, `记录读取失败（${code ?? '未知错误'}）`)
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return unavailable(runId, '记录内容必须是对象')
    const object = raw as Record<string, unknown>
    if (object.schema === RUN_SCHEMA) {
      try { assertRunRecord(raw, runId); return { kind: 'current', record: raw, stamp } }
      catch (error) { return unavailable(runId, error instanceof RecordValidationError ? error.message : '记录结构无法校验', object) }
    }
    if (typeof object.schema === 'string' && LEGACY_SCHEMAS.includes(object.schema)) {
      if (object.runId !== runId) return unavailable(runId, '记录编号与文件名不一致', object)
      return { kind: 'legacy', summary: legacySummary(object, runId) }
    }
    return unavailable(runId, '当前版本不支持此记录格式', object)
  }

  async load(runId: string): Promise<RunRecord | undefined> {
    const entry = await this.readEntry(runId)
    if (entry.kind === 'unavailable') throw new RecordUnavailableError(runId, entry.summary.reason!)
    return entry.kind === 'current' ? entry.record : undefined
  }

  async loadLegacy(runId: string): Promise<LegacySummary | undefined> {
    const entry = await this.readEntry(runId)
    return entry.kind === 'legacy' ? entry.summary : undefined
  }

  /** Current records, newest first. */
  async list(): Promise<RunRecord[]> {
    return (await this.listAll()).current
  }

  private async runsDirSig(): Promise<string> {
    try {
      const info = await stat(this.runsDir, { bigint: true })
      return `${info.dev}:${info.ino}:${info.mtimeNs}:${info.ctimeNs}:${info.size}`
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'ENOENT'
      return ''
    }
  }

  /** Find the newest record for one session using an in-memory index maintained on save/list. */
  async latestForSession(sessionId: string): Promise<RunRecord | undefined> {
    const sig = await this.runsDirSig()
    if (!this.sessionIndexReady || !sig || sig !== this.dirSig) {
      await this.listAll()
    }
    const entry = this.sessionLatest.get(sessionId)
    if (!entry) return undefined
    try {
      const record = await this.load(entry.runId)
      if (record && record.sessionId === sessionId) return record
    } catch {
      // Fall back to rebuilding the index if the indexed record was removed or became unavailable.
    }
    this.sessionIndexReady = false
    const { current } = await this.listAll()
    return current.find(record => record.sessionId === sessionId)
  }

  async listAll(): Promise<{ current: RunRecord[]; legacy: LegacySummary[] }> {
    const seq = this.saveSeq
    const sigBefore = await this.runsDirSig()
    let names: string[] = []
    try { names = await readdir(this.runsDir) } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        this.historyCache.clear()
        this.historyCacheBytes = 0
        if (this.saveSeq === seq) {
          this.sessionLatest.clear()
          this.dirSig = 'ENOENT'
          this.sessionIndexReady = true
        } else {
          this.sessionIndexReady = false
        }
        return { current: [], legacy: [] }
      }
      throw new Error(`无法读取比较记录目录（${(error as NodeJS.ErrnoException).code ?? '未知错误'}）`)
    }
    const current: RunRecord[] = []
    const legacy: LegacySummary[] = []
    const ids = names.filter(name => /^[0-9a-f]{8}\.json$/.test(name)).map(name => name.slice(0, -5))
    const present = new Set(ids)
    for (const id of this.historyCache.keys()) if (!present.has(id)) this.forgetHistory(id)
    const BATCH = 8
    for (let i = 0; i < ids.length; i += BATCH) {
      const slice = ids.slice(i, i + BATCH)
      const entries = await Promise.all(slice.map(id => this.historyEntry(id)))
      for (const entry of entries) {
        if (entry.kind === 'current') current.push(entry.record)
        else if (entry.kind === 'legacy' || entry.kind === 'unavailable') legacy.push(entry.summary)
      }
    }
    current.sort((a, b) => b.createdAt - a.createdAt)
    legacy.sort((a, b) => b.createdAt - a.createdAt)
    if (this.saveSeq === seq) {
      this.sessionLatest.clear()
      for (const rec of current) {
        if (rec.sessionId && !this.sessionLatest.has(rec.sessionId)) {
          this.sessionLatest.set(rec.sessionId, { runId: rec.runId, createdAt: rec.createdAt })
        }
      }
      this.dirSig = sigBefore
      this.sessionIndexReady = Boolean(sigBefore)
    } else {
      this.sessionIndexReady = false
    }
    return { current, legacy }
  }

  private forgetHistory(runId: string): void {
    const previous = this.historyCache.get(runId)
    if (previous) { this.historyCacheBytes -= previous.bytes; this.historyCache.delete(runId) }
  }

  private async historyStamp(runId: string): Promise<{ stamp: string; bytes: number } | undefined> {
    try {
      const info = await lstat(this.file(runId), { bigint: true })
      if (!info.isFile() || info.isSymbolicLink() || info.size > BigInt(MAX_RECORD_BYTES)) return undefined
      return { stamp: [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs, info.mode, info.nlink].join(':'), bytes: Number(info.size) + 1024 }
    } catch { return undefined }
  }

  private async historyEntry(runId: string): Promise<Entry> {
    const before = await this.historyStamp(runId), cached = this.historyCache.get(runId)
    if (before && cached?.stamp === before.stamp) return structuredClone(cached.entry)
    this.forgetHistory(runId)
    const entry = await this.readEntry(runId), after = await this.historyStamp(runId)
    if (entry.kind !== 'missing' && before && after?.stamp === before.stamp && this.historyCache.size < 2048 && this.historyCacheBytes + after.bytes <= 32 * 1024 * 1024) {
      this.historyCache.set(runId, { ...after, entry: structuredClone(entry) })
      this.historyCacheBytes += after.bytes
    }
    return entry
  }

  /** Cross-process lock. Its persistent SQLite guard is never removed. */
  async withLock<T>(key: string, fn: () => Promise<T>, opts: { waitMs?: number; busyMessage?: string } = {}): Promise<T> {
    const lease = await this.acquireLock(key, opts)
    try { return await fn() } finally { lease.release() }
  }

  /** Hold across asynchronous work, including the lifetime of a live run. */
  async acquireLock(key: string, opts: { waitMs?: number; busyMessage?: string } = {}): Promise<FileLease> {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(key)) throw new Error('invalid lock identifier')
    if (!Number.isSafeInteger(opts.waitMs ?? 0) || (opts.waitMs ?? 0) < 0) throw new Error('invalid lock wait')
    const until = performance.now() + (opts.waitMs ?? 0)
    for (;;) {
      // A PID does not prove an older instance has finished with this path.
      // Retain old directory locks for inspection instead of deleting them.
      try {
        await lstat(path.join(this.locksDir, `${key}.lock`))
        throw new BusyError('发现旧版本留下的操作锁；请关闭旧实例并检查锁目录后再试')
      } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
      const lease = await tryFileLease(path.join(this.locksDir, `${key}.sqlite`))
      if (lease) return lease
      if (performance.now() >= until) throw new BusyError(opts.busyMessage ?? `${key} is busy (another operation is in progress)`)
      await new Promise((r) => setTimeout(r, 40))
    }
  }
}

function requireRunId(value: string): void { if (!isRunId(value)) throw new RecordValidationError('runId') }

function legacySummary(raw: Record<string, unknown>, runId: string): LegacySummary {
  return {
    runId,
    schema: typeof raw.schema === 'string' ? raw.schema.slice(0, 128) : 'unknown',
    task: typeof raw.task === 'string' ? raw.task.slice(0, 1000) : '无法载入的比较记录',
    createdAt: typeof raw.createdAt === 'number' && Number.isSafeInteger(raw.createdAt) && raw.createdAt >= 0 ? raw.createdAt : 0,
    state: typeof raw.state === 'string' ? raw.state.slice(0, 100) : 'unknown',
    legacy: true,
  }
}

function unavailable(runId: string, reason: string, raw: Record<string, unknown> = {}): Entry {
  return { kind: 'unavailable', summary: { ...legacySummary(raw, runId), state: 'unavailable', unavailable: true, reason } }
}

function fileStamp(info: Stats): string {
  return [info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs, info.mode, info.nlink].join(':')
}

type CurrentEntry = Extract<Entry, { kind: 'current' }>

async function renameWithRetry(from: string, to: string, runId: string, stored: CurrentEntry, reload: () => Promise<Entry>): Promise<void> {
  // A Windows reader may briefly block replacement. Keep the original readable
  // and stay within the save lock's five-second wait budget (3.9 s of backoff).
  const deadline = performance.now() + 4000
  for (let i = 0; ; i++) {
    try {
      // Staging and syncing a large record can take long enough for an
      // external edit, even before the first rename.
      const current = await lstat(to)
      if (!current.isFile() || current.isSymbolicLink() || fileStamp(current) !== stored.stamp) throw new StaleRecordError(runId)
      await rename(from, to)
      return
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'ENOENT') throw new StaleRecordError(runId)
      if (!['EPERM', 'EACCES', 'EBUSY'].includes(code ?? '')) throw error
      const delay = Math.min(50 * (i + 1), deadline - performance.now())
      if (i >= 12 || delay <= 0) {
        if (process.platform !== 'win32' || code !== 'EPERM') throw error
        return replaceWhileRetained(from, to, runId, stored, reload, error)
      }
      await new Promise(resolve => setTimeout(resolve, delay))
    }
  }
}

// Windows may refuse to replace the last name of an otherwise writable file.
// Retain the old revision under a private sibling name for one more atomic
// rename. Never unlink the destination or write through it in place.
async function replaceWhileRetained(
  from: string, to: string, runId: string, stored: CurrentEntry, reload: () => Promise<Entry>, originalError: unknown,
): Promise<void> {
  const previous = from + '.previous.tmp'
  const before = await lstat(to).catch(error => {
    if (error.code === 'ENOENT') throw new StaleRecordError(runId)
    throw error
  })
  if (!before.isFile() || fileStamp(before) !== stored.stamp) throw new StaleRecordError(runId)
  if (before.nlink !== 1 || !(before.mode & 0o200)) throw originalError
  let retained = false
  try {
    await link(to, previous)
    retained = true
    // Creating the extra name changes nlink and ctime. Revalidate the
    // original file, its contents, and the name that will be replaced.
    const current = await reload()
    if (current.kind !== 'current' || JSON.stringify(current.record) !== JSON.stringify(stored.record)) throw new StaleRecordError(runId)
    const held = await lstat(previous)
    const target = await lstat(to)
    if (held.dev !== before.dev || held.ino !== before.ino
      || !held.isFile() || !target.isFile() || held.nlink !== 2 || held.mode !== before.mode
      || held.mtimeMs !== before.mtimeMs || held.size !== before.size
      || fileStamp(held) !== current.stamp || fileStamp(target) !== current.stamp) throw new StaleRecordError(runId)
    await rename(from, to)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new StaleRecordError(runId)
    throw error
  } finally {
    if (retained) {
      const held = await lstat(previous).catch(() => undefined)
      if (held?.isFile() && held.dev === before.dev && held.ino === before.ino) await rm(previous, { force: true }).catch(() => {})
    }
  }
}
