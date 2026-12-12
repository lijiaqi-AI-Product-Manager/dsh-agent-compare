import { afterEach, describe, expect, it } from 'vitest'
import os from 'node:os'
import path from 'node:path'
import { RunStore } from '../src/core/index.ts'
import { storeHome } from '../src/host/index.ts'

// The panel shows the root the store actually uses. These checks pin the
// documented order: profile `home`, then AGENT_COMPARE_HOME, then the default.
const original = process.env.AGENT_COMPARE_HOME
afterEach(() => {
  if (original === undefined) delete process.env.AGENT_COMPARE_HOME
  else process.env.AGENT_COMPARE_HOME = original
})

describe('the copy root the panel reports', () => {
  it('prefers the configured home over the environment and the default', () => {
    const configured = path.join(os.tmpdir(), 'compare-configured')
    process.env.AGENT_COMPARE_HOME = path.join(os.tmpdir(), 'compare-from-env')
    expect(storeHome({ home: configured })).toBe(configured)
    expect(storeHome({})).toBe(process.env.AGENT_COMPARE_HOME)
    delete process.env.AGENT_COMPARE_HOME
    expect(storeHome({})).toBe(path.join(os.homedir(), '.dsh', 'agent-compare'))
  })

  it('resolves the reported home the same way the store does', () => {
    const configured = path.join(os.tmpdir(), 'compare-root')
    const store = new RunStore(storeHome({ home: configured }))
    expect(store.home).toBe(path.resolve(configured))
    // Copies live under the reported root, not under a default that ignores it.
    expect(store.copies('0badf00d')).toBe(path.join(store.home, 'w', '0badf00d'))
  })
})
