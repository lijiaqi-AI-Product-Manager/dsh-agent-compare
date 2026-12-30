import { describe, expect, it } from 'vitest'
import { usageHistory } from '../src/core/usage-history.ts'
import { budgetTokens, estimateUsageBreakdown, usageReference } from '../src/client/token-budget.tsx'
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

describe('planning a comparison (#253)', () => {
  it('does not borrow history from a different or unidentified provider', () => {
    const slot = { provider: 'one', model: 'common' }
    const unscoped = { model: slot.model, samples: 6, low: 100, median: 200, high: 300 }
    const scoped = { ...unscoped, provider: 'one', low: 10, median: 20, high: 30 }
    expect(usageReference([slot], 2, [unscoped, scoped])).toEqual({ low: 20, high: 60 })
    expect(usageReference([slot], 2, [unscoped])).toBeUndefined()
    expect(usageReference([{ model: 'common' }], 2, [scoped])).toBeUndefined()
    expect(usageReference([slot], 2, [{ ...scoped, high: 11 }])).toBeUndefined()
    expect(usageReference([slot], 2, [{ ...scoped, high: Number.MAX_SAFE_INTEGER }])).toBeUndefined()
  })

  it('treats embedded /ab as context, and counts the prompt for a context-only request', () => {
    expect(estimateUsageBreakdown('/ab test', 2, 0, '/ab test')).toMatchObject({ draftTokens: 1, contextTokens: 2 })
    expect(estimateUsageBreakdown('', 3, 0, '工作')).toMatchObject({ contextTokens: 2, totalInputFloor: 1956 })
  })

  it('shares a total without rounding up or exceeding it', () => {
    for (let versions = 2; versions <= 6; versions++) {
      expect(budgetTokens('total', '10001', versions)).toBe(Math.floor(10001 / versions))
      expect(budgetTokens('custom', '10001', versions)).toBe(10001)
    }
    expect(budgetTokens('total', '6000', 6)).toBe(1000)
    expect(budgetTokens('total', '5999', 6)).toBeUndefined()
    expect(budgetTokens('total', '300000000', 6)).toBe(50_000_000)
    expect(budgetTokens('total', '300000006', 6)).toBeUndefined()
  })

  it('converts an amount and highest unit rate to a per-version token threshold', () => {
    expect(budgetTokens('amount', '0.3', 3, '5')).toBe(20000)
    expect(budgetTokens('amount', '1', 3, '7')).toBe(47619)
    expect(budgetTokens('amount', '0.000003', 3, '0.001')).toBe(1000)
    expect(budgetTokens('amount', '0.00000299', 3, '0.001')).toBeUndefined()
    expect(budgetTokens('amount', '0.29', 2, '0.1')).toBe(1_450_000)
    expect(budgetTokens('amount', '０.３', 3, '５')).toBe(20000)
    expect(budgetTokens('amount', '٠٫٣', 3, '٥', 'ar')).toBe(20000)
    expect(budgetTokens('amount', '0,3', 3, '5', 'de')).toBe(20000)
    expect(budgetTokens('amount', '1,000', 3, '5', 'en')).toBeUndefined()
  })

  it('rejects ambiguous and out-of-range values instead of silently disabling the limit', () => {
    for (const value of ['', ' ', '0', '-3', 'NaN', '1e4', 'Infinity', '.1.1', '9'.repeat(1000), '0.00000000001', '1 000', '5_000']) {
      expect(budgetTokens('amount', value, 2, '1')).toBeUndefined()
      expect(budgetTokens('amount', '1', 2, value)).toBeUndefined()
      expect(budgetTokens('custom', value, 2)).toBeUndefined()
    }
    for (const n of [NaN, 0, 1, 2.5, 7]) expect(budgetTokens('total', '10000', n)).toBeUndefined()
    expect(budgetTokens('amount', '1', 2)).toBeUndefined()
    expect(budgetTokens('custom', '1200.5', 2)).toBeUndefined()
    expect(budgetTokens('custom', '1234', 2)).toBe(1234)
  })
})
