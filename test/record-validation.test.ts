import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import * as fs from 'node:fs/promises'
import { RunStore, RecordUnavailableError, StaleRecordError } from '../src/core/run-store.ts'
import { Comparer } from '../src/core/orchestrator.ts'
import { assertRunRecord, MAX_RECORD_BYTES, RecordValidationError } from '../src/core/record-validation.ts'
import { fixtureRecord } from './record-fixture.ts'
import { tmp } from './fixture.ts'

vi.mock('node:fs/promises', { spy: true })

describe('serialized record validation', () => {
  it('validates process evidence while keeping older records readable', () => {
    const record = fixtureRecord()
    record.rev = 1
    assertRunRecord(record, record.runId)
    record.candidates[0]!.install!.runtime = { hostNode: process.version, platform: 'win32-x64', packageManager: 'npm', windowsProcessCompat: { mode: 'off', observedHooks: [] } }
    assertRunRecord(record, record.runId)
    for (const windowsProcessCompat of [{ mode: 'disabled', observedHooks: [] }, { mode: 'auto', observedHooks: ['unknown-hook'] }]) {
      const changed = structuredClone(record)
      ;(changed.candidates[0]!.install!.runtime as any).windowsProcessCompat = windowsProcessCompat
      expect(() => assertRunRecord(changed, record.runId)).toThrow(RecordValidationError)
    }
  })
  it('keeps stage errors to a stage and a message', () => {
    const record = fixtureRecord()
    record.rev = 1
    record.candidates[0]!.error = { stage: 'sealing', message: '封存未完成' }
    assertRunRecord(record, record.runId)
    for (const extra of [{ name: 'TypeError' }, { code: 'ENOENT' }]) {
      const changed = structuredClone(record)
      Object.assign(changed.candidates[0]!.error!, extra)
      expect(() => assertRunRecord(changed, record.runId)).toThrow(RecordValidationError)
    }
  })
  it('round-trips independently named local previews and rejects a forged suffix or mismatched port', async () => {
    const record = fixtureRecord(), store = new RunStore(await tmp('ac-named-preview-record'))
    record.candidates[0]!.preview = { url: `http://ac-${'a'.repeat(32)}.localhost:4321/base/`, port: 4321, pid: 999999, kind: 'build', cwd: record.candidates[0]!.dir! }
    await store.save(record)
    expect((await store.load(record.runId))?.candidates[0]?.preview).toEqual(record.candidates[0]!.preview)
    for (const url of [`http://ac-${'a'.repeat(32)}.localhost.example.test:4321/`, `http://ac-${'a'.repeat(32)}.localhost:4322/`]) {
      const changed = structuredClone(record); changed.candidates[0]!.preview!.url = url
      expect(() => assertRunRecord(changed, record.runId)).toThrow(RecordValidationError)
    }
  })
  it('records a page served by the host process itself, and nothing but true as that flag', () => {
    const record = fixtureRecord()
    record.rev = 1
    record.candidates[0]!.preview = { url: `http://ac-${'b'.repeat(32)}.localhost:4321/`, port: 4321, pid: process.pid, kind: 'static', cwd: record.candidates[0]!.dir!, inProcess: true }
    assertRunRecord(record, record.runId)
    const forged = structuredClone(record); (forged.candidates[0]!.preview as any).inProcess = false
    expect(() => assertRunRecord(forged, record.runId)).toThrow(RecordValidationError)
  })

  it('accepts complete recorded facts, including browser artifacts and adoption journals', () => {
    const record = fixtureRecord()
    record.rev = 1
    record.choice = { pick: 'A', at: 2 }
    record.adoption = { label: 'A', mode: 'worktree', state: 'reverting', startedAt: 3, preAdoptCommit: '4'.repeat(40), expectedTree: '5'.repeat(40), stagedBefore: '6'.repeat(64), writtenPaths: ['src/App.tsx'], fileTransfer: { id: '7'.repeat(32), token: '8'.repeat(32) }, transferDirection: 'undo', transferReturn: 'adopted', retainedTransfers: [{ id: '9'.repeat(32), token: 'a'.repeat(32) }] }
    const candidate = record.candidates[0]!
    candidate.preview = { url: 'http://127.0.0.1:1234/base/', port: 1234, pid: 999999, kind: 'build', cwd: candidate.dir! }
    candidate.checks!.push({ name: 'browser', outcome: 'passed', durationMs: 2, tail: '', ...{ screenshot: candidate.patchFile!.replace('.patch', '.png') } })
    expect(() => assertRunRecord(JSON.parse(JSON.stringify(record)), record.runId)).not.toThrow()
  })

  it('refuses malformed nested fields and unsafe identities before they reach actions', () => {
    const mutations: Array<(raw: any) => void> = [
      raw => { raw.runId = 'deadbeef' }, raw => { raw.rev = -1 }, raw => { raw.rev = NaN }, raw => { raw.state = 'done' },
      raw => { raw.candidates = {} }, raw => { raw.candidates.pop() }, raw => { raw.candidates[1].label = 'A' },
      raw => { raw.baseline.snapshotTree = '--option' }, raw => { raw.acceptance.checks.commands[0].argv = [] },
      raw => { raw.acceptance.checks.commands[0].argv = ['node', '\0'] }, raw => { raw.acceptance.bound = { '../outside': 'a'.repeat(40) } },
      raw => { raw.candidates[0].touchedFiles = ['../outside'] }, raw => { raw.candidates[0].dir = 'relative/path' },
      raw => { raw.candidates[0].usage = { kind: 'reported', totalTokens: -1 } }, raw => { raw.candidates[0].checks[0].durationMs = Infinity },
      raw => { raw.candidates[0].preview = { url: 'http://example.test/', port: 80, pid: 1, cwd: raw.baseline.repoRoot, kind: 'build' } },
      raw => { raw.acceptance.checks.browser = { path: '//example.test' } }, raw => { raw.candidates[0].timings.invalid = { startedAt: 1 } },
      raw => { raw.unexpected = 'not part of this format' },
    ]
    for (const change of mutations) {
      const raw = structuredClone(fixtureRecord()); raw.rev = 1; change(raw)
      expect(() => assertRunRecord(raw, '0a1b2c3d')).toThrow(RecordValidationError)
    }
    for (const raw of [null, [], 42, 'text']) expect(() => assertRunRecord(raw, '0a1b2c3d')).toThrow(RecordValidationError)
    expect(() => assertRunRecord(Object.create({ ...fixtureRecord(), rev: 1 }), '0a1b2c3d')).toThrow(RecordValidationError)
  })

  it('keeps pick reasons to known, distinct reasons for a picked version', () => {
    const record = fixtureRecord()
    record.rev = 1
    record.choice = { pick: 'A', at: 2, reasons: ['layout', 'robust'], note: '按钮更好找' }
    expect(() => assertRunRecord(structuredClone(record), record.runId)).not.toThrow()
    for (const choice of [{ pick: 'A', at: 2, reasons: ['layout', 'layout'] }, { pick: 'A', at: 2, reasons: ['prettier'] }, { pick: 'none', at: 2, reasons: ['layout'] }]) {
      const changed = structuredClone(record); (changed as any).choice = choice
      expect(() => assertRunRecord(changed, record.runId)).toThrow(RecordValidationError)
    }
  })
})

describe('reasons for a pick', () => {
  it('records, replaces and clears reasons without touching the pick', async () => {
    const store = new RunStore(await tmp('ac-pick-reasons'))
    const record = fixtureRecord()
    record.rev = 0
    record.state = 'revealed'
    record.choice = { pick: 'A', at: 2 }
    await store.save(record)
    const comparer = new Comparer({ store, runner: { isolation: 'own-root' as const, run: vi.fn(async () => { throw Error('must never generate') }) }, version: 'test' })
    const explained = await comparer.explainChoice(record.runId, ['robust', 'layout', 'robust'], '  按钮   更好找 ')
    expect(explained.choice).toEqual({ pick: 'A', at: 2, reasons: ['layout', 'robust'], note: '按钮 更好找' })
    expect((await comparer.explainChoice(record.runId, [], '')).choice).toEqual({ pick: 'A', at: 2 })
    await expect(comparer.explainChoice(record.runId, ['look'], 'x'.repeat(121))).rejects.toThrow(/120/)
    const none = fixtureRecord('0b1b2c3d'); none.rev = 0; none.state = 'revealed'; none.choice = { pick: 'none', at: 2 }
    await store.save(none)
    await expect(comparer.explainChoice(none.runId, ['look'])).rejects.toThrow(/先选出一版/)
  })
})

describe('damaged record retention', () => {
  it('validates serialized bytes before publishing a record with custom serialization', async () => {
    const store = new RunStore(await tmp('ac-record-serialization')), record = fixtureRecord()
    Object.defineProperty(record.candidates[0], 'toJSON', { value: () => ({ label: 'A' }) })
    await expect(store.save(record)).rejects.toBeInstanceOf(RecordValidationError)
    await expect(fs.stat(store.file(record.runId))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(record.rev).toBe(0)
  })

  it('retains malformed bytes, reports them read-only and recovers unrelated valid work', async () => {
    const store = new RunStore(await tmp('ac-damaged-history')), good = fixtureRecord('11111111')
    good.state = 'running'
    good.candidates.forEach(candidate => { candidate.stage = 'queued' })
    await store.save(good)
    const bad = '{"schema":"agent-compare.run/v2","runId":"0a1b2c3d","candidates":{}}'
    await fs.writeFile(store.file('0a1b2c3d'), bad)
    const runner = { isolation: 'own-root' as const, run: vi.fn(async () => { throw Error('must never generate') }) }
    const comparer = new Comparer({ store, runner, version: 'test' })
    try {
      expect(await comparer.recover()).toEqual(['11111111'])
      expect((await store.load('11111111'))?.state).toBe('interrupted')
      await expect(store.load('0a1b2c3d')).rejects.toBeInstanceOf(RecordUnavailableError)
      const all = await store.listAll()
      expect(all.current.map(record => record.runId)).toEqual(['11111111'])
      expect(all.legacy[0]).toMatchObject({ runId: '0a1b2c3d', legacy: true, unavailable: true, state: 'unavailable' })
      expect(await fs.readFile(store.file('0a1b2c3d'), 'utf8')).toBe(bad)
      expect(runner.run).not.toHaveBeenCalled()
    } finally { await comparer.dispose() }
  })

  it('refuses a stale update over damaged, incompatible or removed history without replacing it', async () => {
    const store = new RunStore(await tmp('ac-damaged-update')), record = fixtureRecord()
    await store.save(record)
    for (const bad of ['{incomplete private-content', 'null', JSON.stringify({ schema: 'future-format', runId: record.runId })]) {
      await fs.writeFile(store.file(record.runId), bad)
      await expect(store.save(record)).rejects.toBeInstanceOf(RecordUnavailableError)
      expect(await fs.readFile(store.file(record.runId), 'utf8')).toBe(bad)
      expect(record.rev).toBe(1)
      const all = await store.listAll()
      expect(all.legacy[0]?.reason).not.toContain('private-content')
    }
    await fs.rm(store.file(record.runId))
    await expect(store.save(record)).rejects.toBeInstanceOf(StaleRecordError)
    await expect(fs.stat(store.file(record.runId))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('distinguishes read failures from missing files and keeps directory failures visible', async () => {
    const store = new RunStore(await tmp('ac-history-read-error')), record = fixtureRecord()
    await store.save(record)
    const before = await fs.readFile(store.file(record.runId), 'utf8')
    const opening = vi.mocked(fs.open).mockRejectedValue(Object.assign(new Error('denied'), { code: 'EACCES' }))
    try {
      await expect(store.load(record.runId)).rejects.toBeInstanceOf(RecordUnavailableError)
      await expect(store.save(record)).rejects.toBeInstanceOf(RecordUnavailableError)
      expect((await store.listAll()).legacy[0]?.reason).toContain('EACCES')
    } finally { opening.mockReset() }
    expect(await fs.readFile(store.file(record.runId), 'utf8')).toBe(before)
    const listing = vi.mocked(fs.readdir).mockRejectedValue(Object.assign(new Error('denied'), { code: 'EACCES' }))
    try { await expect(store.listAll()).rejects.toThrow('EACCES') } finally { listing.mockReset() }
  })

  it('refuses oversized reads and writes while retaining the existing file', async () => {
    const store = new RunStore(await tmp('ac-large-record')), record = fixtureRecord()
    await store.save(record)
    const before = await fs.readFile(store.file(record.runId), 'utf8')
    const large = { ...record, acceptance: { ...record.acceptance, scripts: Object.fromEntries(Array.from({ length: 260 }, (_, index) => [String(index), 'x'.repeat(65536)])) } }
    await expect(store.save(large)).rejects.toBeInstanceOf(RecordValidationError)
    expect(await fs.readFile(store.file(record.runId), 'utf8')).toBe(before)
    const handle = await fs.open(store.file('ffffffff'), 'w')
    try { await handle.truncate(MAX_RECORD_BYTES + 1) } finally { await handle.close() }
    await expect(store.load('ffffffff')).rejects.toBeInstanceOf(RecordUnavailableError)
    expect((await store.listAll()).legacy[0]?.reason).toContain('16 MiB')
    expect((await fs.stat(store.file('ffffffff'))).size).toBe(MAX_RECORD_BYTES + 1)
  })

  it('keeps previous bytes readable until a temporarily busy record can be replaced', async () => {
    const store = new RunStore(await tmp('ac-save-contention')), record = fixtureRecord()
    await store.save(record)
    const file = store.file(record.runId)
    const native = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    const before = await fs.readFile(file, 'utf8')
    let attempts = 0
    const replace = vi.mocked(fs.rename).mockImplementation(async (from, to) => {
      if (to === file && ++attempts <= 9) {
        expect(await native.readFile(file, 'utf8')).toBe(before)
        throw Object.assign(new Error('file in use'), { code: 'EPERM' })
      }
      return native.rename(from, to)
    })
    try {
      await store.save(record)
      expect(attempts).toBe(10)
      expect(record.rev).toBe(2)
      expect((await store.load(record.runId))?.rev).toBe(2)
    } finally { replace.mockReset() }
  })

  it.each(['updated', 'removed'] as const)('checks the destination before the first rename when the record was %s while staging', async scenario => {
    const store = new RunStore(await tmp('ac-save-stage')), record = fixtureRecord()
    await store.save(record)
    const file = store.file(record.runId)
    const native = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    const updated = JSON.stringify({ ...record, rev: 4, task: 'concurrent edit' })
    const opening = vi.mocked(fs.open).mockImplementation(async (...args: any[]) => {
      if (args[1] === 'wx' && String(args[0]).startsWith(file + '.')) {
        if (scenario === 'removed') await native.unlink(file)
        else await native.writeFile(file, updated)
      }
      return (native.open as any)(...args)
    })
    try {
      await expect(store.save(record)).rejects.toBeInstanceOf(StaleRecordError)
      expect(record.rev).toBe(1)
      if (scenario === 'updated') expect(await native.readFile(file, 'utf8')).toBe(updated)
      else await expect(native.lstat(file)).rejects.toMatchObject({ code: 'ENOENT' })
      expect((await native.readdir(path.dirname(file))).filter(name => name.endsWith('.tmp'))).toEqual([])
    } finally { opening.mockReset() }
  })

  it('preserves a newer record that arrived during a retry after a sharing violation', async () => {
    const store = new RunStore(await tmp('ac-save-swap')), record = fixtureRecord()
    await store.save(record)
    const file = store.file(record.runId)
    const native = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    const newer = JSON.stringify({ ...record, rev: 3, task: 'keep the replacement' })
    const replace = vi.mocked(fs.rename).mockImplementationOnce(async (_from, to) => {
      expect(to).toBe(file)
      await native.writeFile(file + '.replacement', newer)
      await native.rename(file + '.replacement', file)
      throw Object.assign(new Error('file in use'), { code: 'EBUSY' })
    })
    try {
      await expect(store.save(record)).rejects.toBeInstanceOf(StaleRecordError)
      expect(await fs.readFile(file, 'utf8')).toBe(newer)
      expect(record.rev).toBe(1)
      expect((await fs.readdir(path.dirname(file))).filter(name => name.endsWith('.tmp'))).toEqual([])
    } finally { replace.mockReset() }
  })

  it('does not recreate a removed record or retry an unrelated write failure', async () => {
    const store = new RunStore(await tmp('ac-save-removed')), record = fixtureRecord()
    await store.save(record)
    const file = store.file(record.runId)
    const replace = vi.mocked(fs.rename).mockClear()
    try {
      replace.mockRejectedValueOnce(Object.assign(new Error('full'), { code: 'ENOSPC' }))
      await expect(store.save(record)).rejects.toMatchObject({ code: 'ENOSPC' })
      expect(replace).toHaveBeenCalledTimes(1)
      expect((await store.load(record.runId))?.rev).toBe(1)
      replace.mockImplementationOnce(async () => {
        await fs.unlink(file)
        throw Object.assign(new Error('locked'), { code: 'EACCES' })
      })
      await expect(store.save(record)).rejects.toBeInstanceOf(StaleRecordError)
      expect(record.rev).toBe(1)
      await expect(fs.lstat(file)).rejects.toMatchObject({ code: 'ENOENT' })
    } finally { replace.mockReset() }
  })

  describe.runIf(process.platform === 'win32')('Windows replacement with a retained old file', () => {
    it.each(['saved', 'other writer', 'edited in place', 'removed', 'disk full'] as const)('preserves revisions and releases its temporary link: %s', async scenario => {
      const store = new RunStore(await tmp('ac-retain-old')), record = fixtureRecord()
      await store.save(record)
      const file = store.file(record.runId)
      const native = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
      const original = await native.readFile(file, 'utf8')
      const newer = JSON.stringify({ ...record, rev: 8, task: 'independent update' })
      let retained = false
      const replace = vi.mocked(fs.rename).mockImplementation(async (from, to) => {
        expect(to).toBe(file)
        if ((await native.lstat(file)).nlink === 1) throw Object.assign(new Error('sharing violation'), { code: 'EPERM' })
        expect(await native.readFile(file, 'utf8')).toBe(original)
        if (scenario === 'disk full') throw Object.assign(new Error('disk full'), { code: 'ENOSPC' })
        await native.rename(from, to)
      })
      const hold = vi.mocked(fs.link).mockImplementationOnce(async (from, to) => {
        expect(from).toBe(file)
        await native.link(from, to)
        retained = true
        if (scenario === 'other writer') {
          await native.writeFile(file + '.replacement', newer)
          await native.rename(file + '.replacement', file)
        } else if (scenario === 'edited in place') await native.writeFile(file, newer)
        else if (scenario === 'removed') await native.unlink(file)
      })
      try {
        if (scenario === 'saved') {
          await store.save(record)
          expect(record.rev).toBe(2)
          expect((await store.load(record.runId))?.rev).toBe(2)
        } else {
          if (scenario === 'disk full') await expect(store.save(record)).rejects.toMatchObject({ code: 'ENOSPC' })
          else await expect(store.save(record)).rejects.toBeInstanceOf(StaleRecordError)
          expect(record.rev).toBe(1)
          if (scenario === 'removed') await expect(native.lstat(file)).rejects.toMatchObject({ code: 'ENOENT' })
          else expect(await native.readFile(file, 'utf8')).toBe(scenario === 'disk full' ? original : newer)
        }
        expect(retained).toBe(true)
        expect(await native.readdir(path.dirname(file))).toEqual(scenario === 'removed' ? [] : [path.basename(file)])
        if (scenario !== 'removed') expect((await native.lstat(file)).nlink).toBe(1)
      } finally { replace.mockReset(); hold.mockReset() }
    })
  })

  it('retries a record replaced atomically between inspection and opening', async () => {
    const store = new RunStore(await tmp('ac-record-read-race')), record = fixtureRecord()
    await store.save(record)
    const replacement = { ...record, rev: 2, task: 'newer retained record' }
    const native = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    const pending = `${store.file(record.runId)}.replacement`
    await fs.writeFile(pending, JSON.stringify(replacement))
    const opening = vi.mocked(fs.open).mockImplementationOnce(async (...args: any[]) => {
      await native.rename(pending, store.file(record.runId))
      return (native.open as any)(...args)
    })
    try {
      expect((await store.load(record.runId))?.task).toBe('newer retained record')
      expect((await store.listAll()).legacy).toEqual([])
      await expect(store.save(record)).rejects.toBeInstanceOf(StaleRecordError)
    } finally { opening.mockReset() }
  })

  it('guards identifiers before deriving record, artifact, copy or lock paths', async () => {
    const store = new RunStore(await tmp('ac-record-paths'))
    for (const id of ['../escape', '..\\escape', 'FFFFFFFF', '', '123456789']) {
      expect(() => store.file(id)).toThrow(RecordValidationError)
      expect(() => store.artifacts(id)).toThrow(RecordValidationError)
      expect(() => store.copies(id)).toThrow(RecordValidationError)
      expect(await store.load(id)).toBeUndefined()
    }
    const action = vi.fn(async () => {})
    await expect(store.withLock('../escape', action)).rejects.toThrow('invalid lock identifier')
    expect(action).not.toHaveBeenCalled()
    await expect(fs.stat(store.locksDir)).rejects.toMatchObject({ code: 'ENOENT' })
  })
})
