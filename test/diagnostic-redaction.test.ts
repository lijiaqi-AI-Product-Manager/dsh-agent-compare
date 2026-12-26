import { describe, expect, it } from 'vitest'
import { redactDiagnostic } from '../src/core/candidate-failure.ts'
import { publicView } from '../src/core/run-view.ts'
import { fixtureRecord } from './record-fixture.ts'

describe('redactDiagnostic', () => {
  it.each([
    ['C:\\Users\\Li Jia\\project\\a.ts', 'C:\\Users\\[user]\\project\\a.ts'],
    ['C:/Users/someone/project', 'C:/Users/[user]/project'],
    ['"C:\\\\Users\\\\Li Jia\\\\project"', '"C:\\\\Users\\\\[user]\\\\project"'],
    ['/home/dev/app and /Users/dev/app', '/home/[user]/app and /Users/[user]/app'],
    ["ENOENT: open 'C:\\Users\\someone'", "ENOENT: open 'C:\\Users\\[user]'"],
  ])('hides the user folder in %s', (input, expected) => { expect(redactDiagnostic(input)).toBe(expected) })
  // Assembled here so that no complete key shape is ever committed.
  it.each([['glpat-', 20], ['hf_', 24], ['xoxb-', 20], ['npm_', 26], ['github_pat_', 24]])('hides a key that starts with %s', (prefix, length) => {
    expect(redactDiagnostic(`request with ${prefix}${'a1'.repeat(length / 2)} failed`)).toBe('request with [redacted] failed')
  })
  it.each([
    ['Cookie: session=canary; other=canary', /canary/],
    ['password: "canary with spaces"', /canary|spaces/],
    ['//registry.npmjs.org/:_authToken=canary', /canary/],
    ['https://me:canary@example.com/a', /canary/],
    ['{\\"api_key\\":\\"canary\\"}', /canary/],
  ])('hides the value in %s', (input, secret) => { expect(redactDiagnostic(input)).not.toMatch(secret) })
  it('keeps ordinary diagnostics and changes nothing the second time', () => {
    const plain = 'src/App.tsx(3,1): error TS1005: token expected.\n  at build (node_modules/vite/dist/node.js:12:3)\nUsed 1200 tokens of 5000'
    expect(redactDiagnostic(plain)).toBe(plain)
    const once = redactDiagnostic('token=canary C:\\Users\\Li Jia\\a Authorization: Bearer abc password: "x y" Cookie: a=b')
    expect(redactDiagnostic(once)).toBe(once)
  })
})

describe('failure text leaving the record', () => {
  it('is redacted after the reveal while the local record stays as written', () => {
    const record = fixtureRecord(), candidate = record.candidates[0]!, raw = 'npm error at C:\\Users\\Li Jia\\app with token=canary'
    record.state = 'revealed'; record.revealedAt = 2
    candidate.stage = 'failed'; candidate.error = { stage: 'verifying', message: raw }
    candidate.checks = [{ name: 'build', outcome: 'failed', durationMs: 1, tail: raw, reason: raw, steps: [{ label: 'open', ok: false, detail: raw }] }]
    candidate.verificationHistory = [{ recordedAt: 1, checks: candidate.checks, error: candidate.error }]
    const before = structuredClone(record), view = JSON.stringify(publicView(record).candidates[0])
    expect(view).not.toMatch(/canary|Li Jia/)
    expect(view).toContain('npm error at')
    expect(record).toEqual(before)
  })
})
