import path from 'node:path'
import os from 'node:os'
import { mkdtemp, rm } from 'node:fs/promises'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { git, gitFailure, gitTry, GitMissingError, GIT_MISSING } from '../src/core/git.ts'
import { resolveGit, type GitLookup } from '../src/core/proc.ts'

const system = (files: string[], over: Partial<GitLookup> = {}): GitLookup => ({ platform: 'win32', env: {}, home: 'C:\\Users\\me', onPath: () => undefined, exists: file => files.includes(file), recorded: () => undefined, ...over })

describe('finding Git (#264)', () => {
  it('prefers PATH, then the places Windows installers use', () => {
    const installed = 'C:\\Program Files\\Git\\cmd\\git.exe', env = { ProgramFiles: 'C:\\Program Files' }
    expect(resolveGit(system([installed], { env, onPath: () => 'D:\\tools\\git.exe' }))).toBe('D:\\tools\\git.exe')
    expect(resolveGit(system([installed], { env }))).toBe(installed)
    const own = 'C:\\Users\\me\\AppData\\Local\\Programs\\Git\\cmd\\git.exe'
    expect(resolveGit(system([own], { env: { LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' } }))).toBe(own)
    expect(resolveGit(system(['C:\\Users\\me\\scoop\\shims\\git.exe']))).toBe('C:\\Users\\me\\scoop\\shims\\git.exe')
    expect(resolveGit(system(['E:\\Apps\\Git\\cmd\\git.exe'], { env, recorded: () => 'E:\\Apps\\Git' }))).toBe('E:\\Apps\\Git\\cmd\\git.exe')
    expect(resolveGit(system([], { env, recorded: () => 'E:\\Removed' }))).toBeUndefined()
    expect(resolveGit(system([], { env }))).toBeUndefined()
  })
  it('passes over the macOS placeholder only when a real Git exists', () => {
    const mac = (files: string[], found?: string) => resolveGit(system(files, { platform: 'darwin', onPath: () => found }))
    expect(mac(['/opt/homebrew/bin/git'], '/usr/bin/git')).toBe('/opt/homebrew/bin/git')
    expect(mac(['/opt/homebrew/bin/git', '/Library/Developer/CommandLineTools/usr/bin/git'], '/usr/bin/git')).toBe('/usr/bin/git')
    expect(mac(['/usr/local/bin/git'])).toBe('/usr/local/bin/git')
    expect(mac([], '/usr/bin/git')).toBe('/usr/bin/git')
  })
  it('leaves other systems to PATH', () => {
    expect(resolveGit(system(['/opt/homebrew/bin/git'], { platform: 'linux' }))).toBeUndefined()
  })
})

describe('explaining a Git that cannot start (#264)', () => {
  afterEach(() => { vi.unstubAllEnvs() })
  const enoent = Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT', syscall: 'spawn git' })
  it('separates a missing Git from a missing folder', () => {
    expect(gitFailure(enoent, os.tmpdir())).toBeInstanceOf(GitMissingError)
    const folder = path.join(os.tmpdir(), 'ac-no-such-folder')
    expect(gitFailure(enoent, folder)).not.toBeInstanceOf(GitMissingError)
    expect(gitFailure(enoent, folder).message).toContain(folder)
    const other = new Error('fatal: not a git repository')
    expect(gitFailure(other, os.tmpdir())).toBe(other)
  })
  it.skipIf(process.platform === 'darwin')('reports it from a real launch without Git', async () => {
    const empty = await mkdtemp(path.join(os.tmpdir(), 'ac-no-git-'))
    try {
      for (const name of Object.keys(process.env).filter(key => key.toUpperCase() === 'PATH')) vi.stubEnv(name, empty)
      for (const name of ['ProgramFiles', 'ProgramW6432', 'ProgramFiles(x86)', 'LOCALAPPDATA', 'USERPROFILE', 'SystemRoot']) vi.stubEnv(name, empty)
      await expect(git(empty, ['--version'])).rejects.toThrow(GIT_MISSING)
      await expect(gitTry(empty, ['--version'])).rejects.toBeInstanceOf(GitMissingError)
    } finally { await rm(empty, { recursive: true, force: true }) }
  })
})
