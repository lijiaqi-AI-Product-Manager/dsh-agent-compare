import { describe, expect, it } from 'vitest'
import { candidateFailureKindLabel, failureCodeExplanation, failureGuidance, translateFailureText } from '../src/client/failure-guidance.ts'
import { classifyProviderFailure } from '../src/core/candidate-failure.ts'

describe('failureGuidance dual-layer model', () => {
  it('surfaces plain-language cause, code explanation, and shared-account hint for quota errors', () => {
    const failure = classifyProviderFailure({ code: 'ACCOUNT_QUOTA', message: 'Insufficient Balance' })
    const g = failureGuidance({ failure, salvageable: false, canRetryVerification: false, failureRetention: 'unchanged' })
    expect(g.kindLabel).toBe('账户额度不足')
    expect(g.code).toBe('ACCOUNT_QUOTA')
    expect(g.codeExplanation).toContain('额度')
    expect(g.sharedAccountWarning).toBe(true)
    expect(g.retention).toContain('没有改动')
  })

  it('distinguishes salvageable, sealed-retryable, sealed-non-retryable, stop-unconfirmed, and released copies', () => {
    expect(failureGuidance({ salvageable: true }).retention).toContain('继续验收')
    expect(failureGuidance({ hasSealedCandidate: true, canRetryVerification: true }).retention).toContain('重新验收')
    expect(failureGuidance({ hasSealedCandidate: true, canRetryVerification: false }).retention).toContain('核对副本')
    expect(failureGuidance({ failureRetention: 'stop-unconfirmed' }).retention).toContain('进程')
    expect(failureGuidance({ copiesReleased: true }).retention).toContain('已释放')
  })

  it('explains recognized provider and install codes and translates dynamic timeout text', () => {
    expect(failureCodeExplanation('HTTP_402')).toContain('402')
    expect(failureCodeExplanation('HTTP_429')).toContain('429')
    expect(failureCodeExplanation('ENOSPC')).toContain('磁盘')
    expect(failureCodeExplanation('E401')).toContain('身份验证')
    expect(failureCodeExplanation('UNKNOWN_CUSTOM_CODE')).toBeUndefined()
    expect(candidateFailureKindLabel('rate-limit')).toBe('请求频率受限')
    expect(translateFailureText('已超过每版时间上限（45 分钟），本版已停止。')).toContain('45')
  })
})
