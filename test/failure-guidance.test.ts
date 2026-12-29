import { describe, expect, it } from 'vitest'
import { candidateFailureKindLabel, failureCodeExplanation, failureGuidance, failureKindLabel, translateFailureText } from '../src/client/failure-guidance.ts'
import { classifyProviderFailure } from '../src/core/candidate-failure.ts'

describe('failureGuidance dual-layer model', () => {
  it('surfaces plain-language cause, code explanation, and shared-account hint for quota errors', () => {
    const failure = classifyProviderFailure({ code: 'ACCOUNT_QUOTA', message: 'Insufficient Balance' })
    const g = failureGuidance({ failure, salvageable: false, canRetryVerification: false, failureRetention: 'unchanged' })
    expect(g.kindLabel).toBe('账户额度不足')
    expect(g.code).toBe('ACCOUNT_QUOTA')
    expect(g.codeExplanation).toContain('额度')
    expect(g.sharedAccountWarning).toBe(true)
    expect(g.nextStep).toContain('余额')
    expect(g.nextStep).not.toContain('共用同一账户')
    expect(failureGuidance({ failure: { ...failure, hint: '请联系管理员。' } }).nextStep).toBe('请联系管理员。')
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

  it('separates what happened from the next step and keeps both as the host stated them', () => {
    const installFailure = { kind: 'network', summary: '包服务连接或证书检查失败', hint: '连接恢复后可重新验收原候选。', code: 'ECONNRESET' } as const
    expect(failureGuidance({ installFailure, canRetryVerification: true, hasSealedCandidate: true })).toMatchObject({
      happened: installFailure.summary, nextStep: installFailure.hint, kindLabel: '网络或证书连接失败', code: 'ECONNRESET',
    })
  })

  it('does not guess a cause, a code or retained files without facts', () => {
    const g = failureGuidance({})
    expect(g.kindLabel).toBe('原因待确认')
    expect(g).not.toHaveProperty('code')
    expect(g).not.toHaveProperty('technical')
    expect(g.nextStep).not.toMatch(/磁盘|权限|占用|重新验收/)
    expect(g.retention).toContain('尚未确认')
  })

  it('keeps the specific cause when the host also reports an install stage', () => {
    const f = { kind: 'network', summary: '包服务连接或证书检查失败', hint: '检查网络', code: 'ECONNRESET' } as const
    const failure = { ...f, stage: 'installing', kind: 'install', retryable: true } as const
    expect(failureGuidance({ failure, installFailure: f }).kindLabel).toBe('网络或证书连接失败')
  })

  it('does not describe missing files as present just because the run once sealed them', () => {
    expect(failureGuidance({ hasSealedCandidate: false, failureRetention: 'sealed' }).retention).not.toContain('仍然保留')
  })

  it.each([
    ['authentication', '包服务身份验证失败'], ['network', '网络或证书连接失败'], ['runtime', '运行环境不兼容'], ['filesystem', '文件系统操作失败'],
    ['lockfile', '锁文件不匹配'], ['timeout', '安装超时'], ['cancelled', '安装已取消'], ['unknown', '原因尚未确定'],
  ] as const)('labels the installation failure kind %s', (kind, label) => {
    expect(failureKindLabel(kind)).toBe(label)
  })
})
