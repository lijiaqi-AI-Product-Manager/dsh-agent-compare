import { describe, expect, it } from 'vitest'
import { usageHistory } from '../src/core/usage-history.ts'
import { usageReference } from '../src/client/token-budget.tsx'
import { fixtureRecord } from './record-fixture.ts'

/** One revealed comparison whose two versions reported these totals. */
const run = (createdAt: number, totals: [number, number]) => {
  const record = fixtureRecord()
  record.createdAt = createdAt; record.state = 'revealed'; record.revealedAt = createdAt
  record.candidates.forEach((candidate, index) => { candidate.usage = { kind: 'reported', totalTokens: totals[index]! } })
  return record
}

describe('usageHistory (#253)', () => {
  it('states the range and median per model once there are enough versions', () => {
    expect(usageHistory([run(1, [100, 200])])).toEqual([])
    expect(usageHistory([run(1, [100, 200]), run(2, [400, 300])])).toEqual([{ provider: 'fixture', model: 'fixture', samples: 4, low: 100, median: 250, high: 400 }])
  })
  it('never uses a comparison whose identities are still hidden', () => {
    const hidden = run(3, [9000, 9000]); hidden.state = 'judging'; delete hidden.revealedAt
    expect(usageHistory([run(1, [100, 200]), run(2, [400, 300]), hidden])[0]?.high).toBe(400)
  })
  it('leaves out failed, stopped and unreported versions', () => {
    const failed = run(3, [9000, 9000]); failed.candidates[0]!.stage = 'failed'; failed.candidates[1]!.generation = { ended: 'token-budget' }
    const unknown = run(4, [1, 1]); for (const candidate of unknown.candidates) candidate.usage = { kind: 'unknown', reason: 'not reported' }
    expect(usageHistory([run(1, [100, 200]), run(2, [400, 300]), failed, unknown])[0]).toMatchObject({ samples: 4, high: 400 })
  })
  it('keeps the latest twenty versions of a model', () => {
    const [entry] = usageHistory([run(0, [999999, 999999]), ...Array.from({ length: 10 }, (_, index) => run(index + 1, [100, 200]))])
    expect(entry).toMatchObject({ samples: 20, high: 200 })
  })
})

describe('usageReference (#253)', () => {
  const past = [{ provider: 'p', model: 'a', samples: 3, low: 10, median: 20, high: 30 }, { provider: 'p', model: 'b', samples: 3, low: 1, median: 2, high: 3 }]
  it('multiplies one shared model and adds separate ones', () => {
    expect(usageReference([{ provider: 'p', model: 'a' }], 3, past)).toEqual({ low: 30, high: 90 })
    expect(usageReference([{ provider: 'p', model: 'a' }, { provider: 'p', model: 'b' }], 2, past)).toEqual({ low: 11, high: 33 })
  })
  it('gives no total when any version has no history', () => {
    expect(usageReference([{ provider: 'p', model: 'a' }, { provider: 'p', model: 'new' }], 2, past)).toBeUndefined()
    expect(usageReference([{ provider: 'other', model: 'a' }], 2, past)).toBeUndefined()
    expect(usageReference([], 2, past)).toBeUndefined()
  })
})
