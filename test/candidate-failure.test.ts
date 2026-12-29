import { describe, expect, it } from 'vitest'
import { classifyCandidateFailure, classifyProviderFailure, isSafeBlindCode, redactDiagnostic } from '../src/core/candidate-failure.ts'
import { blindFailure } from '../src/core/blind-view.ts'
import { publicView } from '../src/core/run-view.ts'
import { turnFailureDetail } from '../src/host/index.ts'
import { elapsed } from '../src/client/candidate-evidence.tsx'
import { RUN_SCHEMA, type RunRecord } from '../src/core/types.ts'

describe('classifyProviderFailure (#245)', () => {
  it('classifies ACCOUNT_QUOTA and Insufficient Balance with shared account warning', () => {
    const fact = classifyProviderFailure({ code: 'ACCOUNT_QUOTA', message: 'Insufficient Balance' })
    expect(fact.kind).toBe('account-quota')
    expect(fact.stage).toBe('generating')
    expect(fact.code).toBe('ACCOUNT_QUOTA')
    expect(fact.retryable).toBe(false)
    expect(fact.sharedAccountWarning).toBe(true)
    expect(fact.summary).toContain('额度')
  })

  it.each([
    ['HTTP 402 Payment Required', 'account-quota', 'HTTP_402'],
    ['rate_limit_exceeded: TPM limit reached', 'rate-limit', 'RATE_LIMIT'],
    ['HTTP 429 Too Many Requests', 'rate-limit', 'HTTP_429'],
    ['HTTP/1.1 429', 'rate-limit', 'HTTP_429'],
    ['{"statusCode": 403}', 'auth', 'HTTP_403'],
    ['status=402', 'account-quota', 'HTTP_402'],
    ['503 Service Unavailable', 'network', 'HTTP_503'],
    ['invalid_api_key: check key', 'auth', 'INVALID_API_KEY'],
    ['HTTP 401 unauthorized', 'auth', 'HTTP_401'],
    ['HTTP 403 forbidden', 'auth', 'HTTP_403'],
    ['context_length_exceeded: prompt too long', 'context-limit', 'CONTEXT_LENGTH_EXCEEDED'],
    ['fetch failed ECONNRESET', 'network', 'ECONNRESET'],
    ['HTTP 502 bad gateway', 'network', 'HTTP_502'],
    ['HTTP 503 service_unavailable', 'network', 'HTTP_503'],
    ['HTTP 504 gateway timeout', 'network', 'HTTP_504'],
  ])('classifies "%s" as %s (%s)', (raw, expectedKind, expectedCode) => {
    const fact = classifyProviderFailure({ message: raw, raw })
    expect(fact.kind).toBe(expectedKind)
    expect(fact.code).toBe(expectedCode)
  })

  it.each([
    ['账户余额不足，请充值。', 'account-quota'],
    ['额度不足', 'account-quota'],
    ['请求过于频繁，请稍后重试。', 'rate-limit'],
    ['已达到服务频率限制。', 'rate-limit'],
    ['认证失败，请检查设置。', 'auth'],
    ['模型密钥无效', 'auth'],
    ['无权访问此模型', 'auth'],
    ['当前会话上下文过长，请删除部分消息。', 'context-limit'],
    ['上下文长度超限。', 'context-limit'],
    ['输入超过模型上下文窗口上限', 'context-limit'],
    ['服务暂时不可用，请稍后重试。', 'network'],
    ['网络连接超时。', 'network'],
  ])('recognises provider messages without ASCII word boundaries: %s', (message, kind) => {
    const fact = classifyProviderFailure({ message })
    expect(fact.kind).toBe(kind)
    expect(fact.code).toBeUndefined()
  })

  it.each([
    ['402', 'account-quota', 'HTTP_402'],
    ['HTTP_429', 'rate-limit', 'HTTP_429'],
    ['HTTP_403', 'auth', 'HTTP_403'],
    ['401', 'auth', 'HTTP_401'],
    ['HTTP_503', 'network', 'HTTP_503'],
  ])('understands a structured HTTP status %s without error text', (code, kind, expectedCode) => {
    expect(classifyProviderFailure({ code })).toMatchObject({ kind, code: expectedCode })
  })

  it('does not invent an HTTP status from incidental numbers or cross sentence boundaries', () => {
    expect(classifyProviderFailure({ message: '认证失败，请求编号 401' }).code).toBeUndefined()
    expect(classifyProviderFailure({ message: 'Insufficient balance, request 402.' }).code).toBeUndefined()
    expect(classifyProviderFailure({ message: '上下文检查成功。稍后发现文件名过长。' }).kind).toBe('model-error')
    expect(classifyProviderFailure({ message: '已成功连接。处理数据时发生未知问题。' }).kind).toBe('model-error')
  })

  it('falls back to model-error and redacts secrets, JSON-quoted values, JWTs, query params, and user paths', () => {
    const fact = classifyProviderFailure({
      code: 'UPSTREAM_ERR',
      message: 'failed with Authorization: Bearer secret123 and sk-abcdefghijklmnopqrstuvwxyz',
    })
    expect(fact.kind).toBe('model-error')
    expect(fact.retryable).toBe(true)
    expect(fact.technical).not.toContain('secret123')
    expect(fact.technical).not.toContain('sk-abcdefghijklmnopqrstuvwxyz')
    expect(redactDiagnostic('api_key=my_secret_value')).not.toContain('my_secret_value')
    expect(redactDiagnostic('{"api_key": "json_secret_999", "token": "tok_888"}')).not.toContain('json_secret_999')
    expect(redactDiagnostic('{"api_key": "json_secret_999", "token": "tok_888"}')).not.toContain('tok_888')
    expect(redactDiagnostic('Bearer standalone_tok_123')).not.toContain('standalone_tok_123')
    expect(redactDiagnostic('https://example.test/v1?key=query_secret_abc&ok=1')).not.toContain('query_secret_abc')
    expect(redactDiagnostic('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U')).toBe('[redacted]')
    expect(redactDiagnostic('AIzaSyA1234567890abcdefghij')).toBe('[redacted]')
    expect(redactDiagnostic('AKIAIOSFODNN7EXAMPLE')).toBe('[redacted]')
    expect(redactDiagnostic('C:\\Users\\alice\\project\\secret.txt')).not.toContain('alice')
    expect(redactDiagnostic('/Users/bob/app and /home/carol/app')).not.toContain('bob')
    expect(redactDiagnostic('/Users/bob/app and /home/carol/app')).not.toContain('carol')
  })

  it('does not fabricate HTTP_502 from random request IDs or RPM false positives', () => {
    const reqId = classifyProviderFailure({ message: 'fetch failed: req_50299' })
    expect(reqId.kind).toBe('network')
    expect(reqId.code).not.toBe('HTTP_502')
    const rpmMention = classifyProviderFailure({ message: 'unexpected schema field rpm in output' })
    expect(rpmMention.kind).toBe('model-error')
  })
})

describe('classifyCandidateFailure across stages', () => {
  it('classifies sealing filesystem and no-changes failures accurately', () => {
    expect(classifyCandidateFailure({ stage: 'sealing', message: 'ENOSPC: no space left on device' })).toMatchObject({ kind: 'sealing', code: 'ENOSPC', stage: 'sealing' })
    expect(classifyCandidateFailure({ stage: 'sealing', message: 'EPERM: operation not permitted' })).toMatchObject({ kind: 'sealing', code: 'EPERM' })
    expect(classifyCandidateFailure({ stage: 'sealing', message: 'ENAMETOOLONG: filename too long' })).toMatchObject({ kind: 'sealing', code: 'ENAMETOOLONG', retryable: false })
    expect(classifyCandidateFailure({ stage: 'sealing', message: 'Agent 没有改动任何文件。' })).toMatchObject({ kind: 'no-changes' })
    expect(classifyCandidateFailure({ stage: 'sealing', message: 'unexpected git index error' })).toMatchObject({ kind: 'sealing', retryable: false })
  })

  it('classifies sandbox, timeout, token-budget, preview, interrupted, and install failures', () => {
    expect(classifyCandidateFailure({ stage: 'generating', message: 'wrote ../B/index.html', outsideWrites: true }).kind).toBe('sandbox')
    expect(classifyCandidateFailure({ stage: 'generating', message: 'limit', generationEnded: 'budget', timeoutMinutes: 30 }).summary).toContain('30')
    expect(classifyCandidateFailure({ stage: 'generating', message: 'cap', generationEnded: 'token-budget' }).kind).toBe('token-budget')
    expect(classifyCandidateFailure({ stage: 'previewing', message: 'vite exited' }).kind).toBe('preview')
    expect(classifyCandidateFailure({ stage: 'verifying', message: 'stopped', interrupted: true }).kind).toBe('interrupted')
    expect(classifyCandidateFailure({
      stage: 'installing',
      message: 'npm ci failed',
      installFailure: { kind: 'lockfile', summary: '锁文件与依赖定义不一致', hint: '先让依赖声明与锁文件保持一致', code: 'YN0028' },
    })).toMatchObject({ kind: 'install', code: 'YN0028', retryable: false })
  })
  it('does not misclassify post-generation sealing/previewing errors as timeout or token-budget', () => {
    const sealing = classifyCandidateFailure({ stage: 'sealing', message: 'ENOSPC: no space left on device', generationEnded: 'budget', timeoutMinutes: 30 })
    expect(sealing.kind).toBe('sealing')
    expect(sealing.code).toBe('ENOSPC')
    const preview = classifyCandidateFailure({ stage: 'previewing', message: 'vite exited', generationEnded: 'token-budget' })
    expect(preview.kind).toBe('preview')
    const netGen = classifyCandidateFailure({ stage: 'generating', message: 'fetch failed ECONNRESET' })
    expect(netGen.kind).toBe('network')
    expect(netGen.code).toBe('ECONNRESET')
  })
})

describe('blindFailure & publicView privacy', () => {
  const strategy = { id: 'bold-style', title: '大胆创意', instruction: 'be bold' }
  const quotaFailure = classifyProviderFailure({ code: 'ACCOUNT_QUOTA', message: 'Insufficient Balance for bold-style at https://api.vendor-x.example/v1 model=vendor-pro' })

  it('uses strict allowlist for blind codes and suppresses cross-model technical text', () => {
    expect(isSafeBlindCode('ACCOUNT_QUOTA')).toBe(true)
    expect(isSafeBlindCode('HTTP_402')).toBe(true)
    expect(isSafeBlindCode('ECONNRESET')).toBe(true)
    expect(isSafeBlindCode('custom-model-name')).toBe(false)
    expect(isSafeBlindCode('DEEPSEEK_INSUFFICIENT_BALANCE')).toBe(false)
    expect(isSafeBlindCode('VERTEX_QUOTA')).toBe(false)
    expect(isSafeBlindCode('AZURE_CONTENT_FILTER')).toBe(false)

    const partialBlind = blindFailure(quotaFailure, strategy, false)!
    expect(partialBlind.kind).toBe('account-quota')
    expect(partialBlind.code).toBe('ACCOUNT_QUOTA')
    expect(partialBlind.sharedAccountWarning).toBe(true)
    expect(partialBlind.technical).toBeUndefined()

    const allFailedBlind = blindFailure(quotaFailure, strategy, true, { mode: 'same-model', route: { provider: 'vendor-x', model: 'vendor-pro' } })!
    expect(allFailedBlind.technical).toBeDefined()
    expect(allFailedBlind.technical).not.toContain('bold-style')
    expect(allFailedBlind.technical).not.toContain('vendor-pro')
    expect(allFailedBlind.technical).not.toContain('api.vendor-x.example')
    expect(allFailedBlind.technical).toContain('[hidden]')

    const allFailedCross = blindFailure(quotaFailure, strategy, true, { mode: 'cross-model', route: { provider: 'vendor-x', model: 'vendor-pro' } })!
    expect(allFailedCross.technical).toBeUndefined()
  })

  it('exposes sanitized failure facts in publicView for blind all-failed runs', () => {
    const record: RunRecord = {
      schema: RUN_SCHEMA,
      producer: { name: 'dsh-agent-compare', version: '4.1.0' },
      runId: 'abcd1234',
      createdAt: 1000,
      updatedAt: 2000,
      rev: 1,
      task: 'Build app',
      baseline: { repoRoot: '/tmp/repo', snapshotCommit: 'a'.repeat(40), snapshotTree: 'b'.repeat(40), dirty: false },
      acceptance: { checks: { commands: [] }, scripts: {}, bound: {}, runtime: { node: 'v24', packageManager: 'npm', platform: 'win32' }, source: 'defaults', sha256: 'c'.repeat(64) },
      mode: 'same-model',
      isolation: 'own-root',
      budget: { generationMs: 1_800_000 },
      state: 'judging',
      candidates: [
        { label: 'A', strategy, route: { model: 'm1' }, stage: 'failed', timings: { generating: { startedAt: 1000, endedAt: 6000 } }, error: { stage: 'generating', message: 'ACCOUNT_QUOTA · Insufficient Balance' }, failure: quotaFailure },
        { label: 'B', strategy, route: { model: 'm1' }, stage: 'failed', timings: { generating: { startedAt: 1000, endedAt: 6000 } }, error: { stage: 'generating', message: 'ACCOUNT_QUOTA · Insufficient Balance' }, failure: quotaFailure },
      ],
    }
    const view = publicView(record)
    expect(view.candidates[0]!.failure?.kind).toBe('account-quota')
    expect(view.candidates[0]!.failure?.code).toBe('ACCOUNT_QUOTA')
    expect(view.candidates[0]!.failure?.sharedAccountWarning).toBe(true)
    expect(view.candidates[0]!.failure?.technical).toContain('ACCOUNT_QUOTA')
    expect(view.candidates[0]!.strategy).toBeUndefined()
  })
})

describe('turnFailureDetail extraction', () => {
  it('extracts nested error.error from turn/end', () => {
    const detail = turnFailureDetail([
      { type: 'turn/end', data: { reason: { kind: 'error', error: { error: { code: 'ACCOUNT_QUOTA', message: 'Insufficient Balance' } } } } },
    ])
    expect(detail).toEqual({ code: 'ACCOUNT_QUOTA', message: 'Insufficient Balance', raw: 'ACCOUNT_QUOTA · Insufficient Balance' })
  })

  it('falls back to error-bearing assistant/attempt when turn/end is missing', () => {
    const detail = turnFailureDetail([
      { type: 'turn/start' },
      { type: 'assistant/attempt', data: { error: { status: 429, message: 'Too Many Requests' } } },
    ])
    expect(detail).toEqual({ code: 'HTTP_429', message: 'Too Many Requests', raw: 'HTTP_429 · Too Many Requests' })
  })
  it('returns undefined when turn/end succeeded after an earlier retried assistant/attempt error', () => {
    const detail = turnFailureDetail([
      { type: 'turn/start' },
      { type: 'assistant/attempt', data: { error: { status: 429, message: 'Too Many Requests' } } },
      { type: 'turn/end', data: { reason: { kind: 'completed' } } },
    ])
    expect(detail).toBeUndefined()
  })
})

describe('elapsed() active-stage summation regression (263m44s bug)', () => {
  it('ignores multi-hour idle gaps between failure and later salvage', () => {
    const t0 = 1_700_000_000_000
    const fourHoursLater = t0 + 4 * 60 * 60 * 1000
    const ms = elapsed({
      label: 'B',
      stage: 'failed',
      timings: {
        generating: { startedAt: t0, endedAt: t0 + 15_000 },
        sealing: { startedAt: fourHoursLater, endedAt: fourHoursLater + 10_000 },
      },
    })
    expect(ms).toBe(25_000)
  })

  it('does not double-count unclosed earlier stages while a later stage is running', () => {
    const now = Date.now()
    const ms = elapsed({
      label: 'A',
      stage: 'verifying',
      timings: {
        generating: { startedAt: now - 60_000 },
        verifying: { startedAt: now - 5_000 },
      },
    })
    expect(ms).toBeGreaterThanOrEqual(4_500)
    expect(ms).toBeLessThan(10_000)
  })
})
