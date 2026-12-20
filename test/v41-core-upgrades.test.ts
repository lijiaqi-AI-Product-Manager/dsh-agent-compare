import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { estimateUsageBreakdown } from '../src/client/token-budget.tsx'
import { staticEntry } from '../src/core/project.ts'
import { RunStore } from '../src/core/run-store.ts'
import { RUN_SCHEMA, type RunRecord } from '../src/core/types.ts'
import { startToolComparison } from '../src/host/start-tool.ts'
import { defaultPreferences, parsePreferences } from '../src/host/preferences.ts'
import { settled } from '../src/host/index.ts'

const temps: string[] = []
async function tmpDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix))
  temps.push(dir)
  return dir
}
afterEach(async () => {
  while (temps.length) await rm(temps.pop()!, { recursive: true, force: true }).catch(() => {})
})

function makeRecord(runId: string, sessionId: string, createdAt: number): RunRecord {
  return {
    schema: RUN_SCHEMA,
    producer: { name: 'dsh-agent-compare', version: '4.1.0' },
    runId,
    sessionId,
    createdAt,
    updatedAt: createdAt,
    rev: 0,
    task: `task ${runId}`,
    baseline: { repoRoot: path.resolve('/repo'), snapshotCommit: 'a'.repeat(40), snapshotTree: 'b'.repeat(40), dirty: false },
    acceptance: { checks: { commands: [] }, scripts: {}, bound: {}, runtime: { node: 'v24', packageManager: 'npm', platform: 'win32' }, source: 'defaults', sha256: 'c'.repeat(64) },
    mode: 'same-model',
    isolation: 'own-root',
    budget: { generationMs: 1_800_000 },
    state: 'judging',
    candidates: [
      { label: 'A', strategy: { id: 'conservative', title: '稳妥', instruction: '' }, route: {}, stage: 'ready', timings: {} },
      { label: 'B', strategy: { id: 'bold', title: '大胆', instruction: '' }, route: {}, stage: 'ready', timings: {} },
    ],
  }
}

describe('estimateUsageBreakdown (#253)', () => {
  it('sums draft, context, and prompt baseline across versions', () => {
    const empty = estimateUsageBreakdown('', 4, 0)
    expect(empty.perVersionInputFloor).toBe(0)
    expect(empty.totalInputFloor).toBe(0)

    const b = estimateUsageBreakdown('hello world!', 3, 400)
    expect(b.draftTokens).toBe(3)
    expect(b.contextTokens).toBe(100)
    expect(b.baselineTokens).toBe(650)
    expect(b.perVersionInputFloor).toBe(753)
    expect(b.totalInputFloor).toBe(753 * 3)

    const cjk = estimateUsageBreakdown('hello world!', 2, 4, '你好世界')
    expect(cjk.contextTokens).toBe(4)
  })
})

describe('RunStore.latestForSession O(1) index', () => {
  it('returns the newest run per session, invalidates on external writes, and recovers after deletion', async () => {
    const home = await tmpDir('ac-store-idx-')
    const store = new RunStore(home)
    await store.save(makeRecord('00000001', 's1', 100))
    await store.save(makeRecord('00000002', 's2', 200))
    await store.save(makeRecord('00000003', 's1', 300))

    expect((await store.latestForSession('s1'))?.runId).toBe('00000003')
    expect((await store.latestForSession('s2'))?.runId).toBe('00000002')
    expect(await store.latestForSession('s-missing')).toBeUndefined()

    // External writer adds a newer record directly to runsDir.
    const external = new RunStore(home)
    await external.save(makeRecord('00000004', 's1', 400))
    expect((await store.latestForSession('s1'))?.runId).toBe('00000004')

    await rm(path.join(home, 'runs', '00000004.json'))
    expect((await store.latestForSession('s1'))?.runId).toBe('00000003')
  })
})

describe('staticEntry nested disambiguation', () => {
  it('prefers unique preferred output dir when multiple nested index.html files exist', async () => {
    const root = await tmpDir('ac-static-')
    await mkdir(path.join(root, 'dist'), { recursive: true })
    await mkdir(path.join(root, 'notes'), { recursive: true })
    await writeFile(path.join(root, 'dist', 'index.html'), '<h1>dist</h1>')
    await writeFile(path.join(root, 'notes', 'index.html'), '<h1>notes</h1>')
    expect(await staticEntry(root)).toBe('dist/index.html')

    const ambig = await tmpDir('ac-static-ambig-')
    await mkdir(path.join(ambig, 'app1'), { recursive: true })
    await mkdir(path.join(ambig, 'app2'), { recursive: true })
    await writeFile(path.join(ambig, 'app1', 'index.html'), '<h1>1</h1>')
    await writeFile(path.join(ambig, 'app2', 'index.html'), '<h1>2</h1>')
    expect(await staticEntry(ambig)).toBeUndefined()

    const fakeDir = await tmpDir('ac-static-fakedir-')
    await mkdir(path.join(fakeDir, 'fake.html'), { recursive: true })
    expect(await staticEntry(fakeDir)).toBeUndefined()
  })
})

describe('settled() incremental cursor and shared onEvents', () => {
  it('forwards snapshots to onEvents and stops cleanly on turn/end', async () => {
    const events: Array<{ type: string; data?: any }> = [{ type: 'turn/start' }]
    let seenCount = 0
    const child = {
      session: { snapshotEvents: () => [...events] },
      inbox: { nextTurn: [], nextStep: [] },
      whenIdle: () => new Promise<void>(() => {}),
    }
    setTimeout(() => events.push({ type: 'turn/end', data: { reason: { kind: 'completed' } } }), 60)
    await settled(child, 0, new AbortController().signal, { poll: 20, settleMs: 25 }, undefined, evs => { seenCount = Math.max(seenCount, evs.length) })
    expect(seenCount).toBeGreaterThanOrEqual(1)
  })
})

describe('startToolComparison token_budget override', () => {
  it('forwards valid token_budget and rejects out-of-range values', async () => {
    let captured: Record<string, unknown> | undefined
    const ports = {
      preferences: async () => ({ enabled: true, mode: 'same-model' as const, versions: 2, generationMinutes: 30 }),
      currentRoute: () => ({ model: 'm1' }),
      repoFor: async () => '/repo',
      start: async (input: any) => { captured = input; return { runId: '12345678', state: 'running' } },
    }
    const exec = { agent: { session: { id: 'sess' } }, signal: new AbortController().signal }
    await startToolComparison({ task: 'test', token_budget: 120_000 }, exec, ports)
    expect(captured?.tokenBudget).toBe(120_000)

    await startToolComparison({ task: 'test', token_budget: null }, exec, ports)
    expect(captured?.tokenBudget).toBeUndefined()

    await expect(startToolComparison({ task: 'test', token_budget: 100 }, exec, ports)).rejects.toThrow(/token/)
    expect(() => parsePreferences({ ...defaultPreferences(), tokenBudget: 500 })).toThrow(/token/)
    expect(() => parsePreferences({ ...defaultPreferences(), tokenBudget: 60_000_000 })).toThrow(/token/)
    expect(parsePreferences({ ...defaultPreferences(), tokenBudget: 1000 }).tokenBudget).toBe(1000)
    expect(parsePreferences({ ...defaultPreferences(), tokenBudget: 50_000_000 }).tokenBudget).toBe(50_000_000)
  })
})
