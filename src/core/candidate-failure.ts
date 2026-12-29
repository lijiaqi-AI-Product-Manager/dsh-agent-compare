import { diagnosticText } from './proc.ts'
import { MODEL_FAILURE } from './text.ts'
import type { CandidateFailureFact, CandidateFailureKind, CandidateStage, InstallFailure } from './types.ts'

export interface ProviderFailureDetail {
  readonly code?: string
  readonly message?: string
  readonly raw?: string
}

const SECRET_NAME = String.raw`(?:_authToken|_auth|x-api-key|api[_-]?key|access[_-]?key|access[_-]?token|refresh[_-]?token|passwd|password|token|secret)`
const SECRET_NAMED = new RegExp(String.raw`(${SECRET_NAME}\\?["']?\s*[:=]\s*)(?!\[redacted\])(?:(\\?["'])(?!\[redacted\])(?:(?!\2)[^\r\n])*\2|\\?["']?(?!\[redacted\])[^\s"'&,;)}\]\\]+)`, 'gi')
const USER_FOLDER = /([A-Za-z]:(?:\\\\|[\\/])Users(?:\\\\|[\\/])|\/(?:Users|home)\/)(?!\[user\])(?:[^\\/:*?"'<>|\r\n]+(?=[\\/])|[^\\/\s"']+)/gi

/**
 * Remove credentials (named values, bearer tokens, cookies, JWTs, known key
 * formats, URL credentials) and the user folder's name. Applying it twice
 * changes nothing. It recognises common shapes only, so a reader should still
 * look before publishing the text.
 */
export function redactDiagnostic(input: string, maxChars = 1200): string {
  return diagnosticText(
    input
      .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/?#@]+@/gi, '$1[redacted]@')
      .replace(/(authorization\\?["']?\s*[:=]\s*\\?["']?(?:Bearer|Basic)\s+)[^\s"',;\\]+/gi, '$1[redacted]')
      .replace(/\b(Bearer\s+)[^\s"',;\\]+/gi, '$1[redacted]')
      .replace(/\b((?:set-)?cookie\s*:\s*)[^\r\n]+/gi, '$1[redacted]')
      .replace(SECRET_NAMED, (_match, name: string, quote?: string) => `${name}${quote ?? ''}[redacted]${quote ?? ''}`)
      .replace(/([?&](?:api_?key|key|token|access_token)=)[^&\s"'#]+/gi, '$1[redacted]')
      .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[redacted]')
      .replace(/\b(?:sk-[a-zA-Z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|AKIA[0-9A-Z]{16}|npm_[a-zA-Z0-9]{20,}|gh[pousr]_[a-zA-Z0-9]{20,}|github_pat_[a-zA-Z0-9_]{20,}|glpat-[a-zA-Z0-9_-]{16,}|hf_[a-zA-Z0-9]{20,}|xox[abeprs]-[a-zA-Z0-9-]{10,})/g, '[redacted]')
      .replace(USER_FOLDER, '$1[user]'),
    maxChars,
  )
}
const SAFE_BLIND_CODES = new Set([
  'ACCOUNT_QUOTA',
  'INSUFFICIENT_BALANCE',
  'INSUFFICIENT_QUOTA',
  'RATE_LIMIT',
  'RATE_LIMIT_EXCEEDED',
  'INVALID_API_KEY',
  'CONTEXT_LENGTH_EXCEEDED',
  'MODEL_ERROR',
  'TIMEOUT',
  'TOKEN_BUDGET',
  'NO_CHANGES',
  'EACCES',
  'EPERM',
  'ENOENT',
  'ENOSPC',
  'EROFS',
  'EBUSY',
  'EMFILE',
  'ENFILE',
  'EDQUOT',
  'ENAMETOOLONG',
  'ENOTFOUND',
  'ECONNREFUSED',
  'ECONNRESET',
  'ECONNABORTED',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'EPROTO',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'ERR_SOCKET_TIMEOUT',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'CERT_HAS_EXPIRED',
  'ERR_PNPM_OUTDATED_LOCKFILE',
  'ERR_PNPM_FROZEN_LOCKFILE_WITH_OUTDATED_LOCKFILE',
  'ERR_PNPM_LOCKFILE_CONFIG_MISMATCH',
  'ERR_PNPM_NO_LOCKFILE',
  'ERR_PNPM_LOCKFILE_MISSING_DEPENDENCY',
  'ERR_PNPM_NO_MATCHING_VERSION',
  'ERR_PNPM_UNSUPPORTED_ENGINE',
  'EBADENGINE',
  'EBADPLATFORM',
  'ENEEDAUTH',
  'EOTP',
  'EUSAGE',
  'ETARGET',
  'E401',
  'E403',
  'E404',
  'E429',
  'E500',
  'E502',
  'E503',
  'E504',
  'WIN32_ACCESS_DENIED',
  'YN0028',
  'YN0033',
  'YN0041',
])

/** Keep only standardized non-identifying error codes safe to show before reveal. */
export function isSafeBlindCode(code: string | undefined): boolean {
  if (!code) return false
  return /^HTTP_[45]\d{2}$/.test(code) || SAFE_BLIND_CODES.has(code)
}

/** Classify a model/provider error using structured codes and canonical error shapes. */
export function classifyProviderFailure(detail: ProviderFailureDetail): CandidateFailureFact {
  const code = detail.code?.trim()
  const message = detail.message?.trim() ?? ''
  const rawSource = detail.raw ?? [code, message].filter(Boolean).join(' · ')
  const technical = rawSource ? redactDiagnostic(rawSource, 1200) : undefined
  const haystack = `${code ?? ''}\n${message}\n${detail.raw ?? ''}`

  const make = (
    kind: CandidateFailureKind,
    summary: string,
    hint: string,
    retryable: boolean,
    resolvedCode?: string,
    sharedAccountWarning?: true,
  ): CandidateFailureFact => ({
    kind,
    stage: 'generating',
    ...(resolvedCode ? { code: resolvedCode.slice(0, 120) } : code ? { code: code.slice(0, 120) } : {}),
    summary,
    hint,
    retryable,
    ...(sharedAccountWarning ? { sharedAccountWarning: true } : {}),
    ...(technical ? { technical } : {}),
  })

  if (/\b(?:ACCOUNT_QUOTA|insufficient_quota|quota_exceeded|billing_hard_limit_reached|insufficient\s+balance|credit\s+balance|payment\s+required|out\s+of\s+credits?|余额不足|额度不足)\b/i.test(haystack) || /\b(?:HTTP[\/\s]*|status[:\s]+)402\b|\b402\s+Payment/i.test(haystack)) {
    const matchedCode = /\bACCOUNT_QUOTA\b/i.test(haystack) ? 'ACCOUNT_QUOTA' : /\b402\b/.test(haystack) ? 'HTTP_402' : code
    return make(
      'account-quota',
      '所选模型账户额度或余额不足，无法继续生成。',
      '请先检查所选模型账户的余额或可用额度；若多版共用同一账户，直接重试仍可能同时失败。',
      false,
      matchedCode,
      true,
    )
  }

  if (/\b(?:RATE_LIMIT|rate_limit_exceeded|too_many_requests|throttl(?:e|ed|ing)|频率限制|请求过于频繁)\b/i.test(haystack) || /\b(?:RPM|TPM)\b(?=[\s:=_-]*(?:limit|exceeded|quota|reached|429))/i.test(haystack) || /\b(?:limit|exceeded|reached)\b.{0,20}\b(?:RPM|TPM)\b/i.test(haystack) || /\b(?:HTTP[\/\s]*|status[:\s]+)429\b|\b429\s+Too\s+Many/i.test(haystack)) {
    const matchedCode = /\bRATE_LIMIT(?:_EXCEEDED)?\b/i.test(haystack) ? 'RATE_LIMIT' : /\b(?:HTTP[\/\s]*|status[:\s]+)429\b|\b429\s+Too\s+Many/i.test(haystack) ? 'HTTP_429' : code
    return make(
      'rate-limit',
      '模型服务触发频率限制，本版请求被暂时拒绝。',
      '请稍等片刻后重试，或减少同时运行的候选版本数以降低并发请求。',
      true,
      matchedCode,
    )
  }

  if (/\b(?:INVALID_API_KEY|authentication_error|permission_denied|unauthorized|forbidden|invalid\s+api[\s_-]?key|auth\s+failed|密钥无效|认证失败|无权访问)\b/i.test(haystack) || /\b(?:HTTP[\/\s]*|status[:\s]+)(?:401|403)\b/i.test(haystack)) {
    const matchedCode = /\b401\b/.test(haystack) ? 'HTTP_401' : /\b403\b/.test(haystack) ? 'HTTP_403' : /\bINVALID_API_KEY\b/i.test(haystack) ? 'INVALID_API_KEY' : code
    return make(
      'auth',
      '模型服务身份验证失败或无权访问所选模型。',
      '请检查 DSH 中的模型密钥、登录状态与所选模型的访问权限。',
      false,
      matchedCode,
    )
  }

  if (/\b(?:context_length_exceeded|maximum\s+context\s+length|prompt\s+is\s+too\s+long|context\s+window|token\s+limit\s+exceeded|too\s+many\s+tokens|上下文.*(?:超限|过长))\b/i.test(haystack)) {
    const matchedCode = /\bcontext_length_exceeded\b/i.test(haystack) ? 'CONTEXT_LENGTH_EXCEEDED' : code
    return make(
      'context-limit',
      '输入内容超过该模型的上下文窗口上限。',
      '请精简需求描述、减少附带的对话上下文消息，或改选上下文窗口更大的模型。',
      false,
      matchedCode,
    )
  }

  const netCode = /\b(ECONNRESET|ETIMEDOUT|ENOTFOUND|ECONNREFUSED|ECONNABORTED|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|ERR_SOCKET_TIMEOUT)\b/.exec(haystack)?.[1]
  const httpNetStatus = /\b(?:HTTP[\/\s]*|status(?:Code)?[:\s=]+|code[:\s=]+)(502|503|504)\b/i.exec(haystack)?.[1]
    ?? /\b(502)\s+Bad\s+Gateway\b|\b(503)\s+Service\s+Unavailable\b|\b(504)\s+Gateway\s+Timeout\b/i.exec(haystack)?.slice(1).find(Boolean)
  if (netCode || httpNetStatus || /\b(?:fetch\s+failed|socket\s+hang\s+up|network\s+error|service_unavailable|overloaded|bad\s+gateway|gateway\s+timeout)\b/i.test(haystack)) {
    const matchedCode = netCode ?? (httpNetStatus ? `HTTP_${httpNetStatus}` : code)
    return make(
      'network',
      '连接模型服务失败或上游服务暂时不可用。',
      '请检查网络连接或代理设置，稍后重试。',
      true,
      matchedCode,
    )
  }

  return make(
    'model-error',
    MODEL_FAILURE,
    '请展开技术详情查看服务返回的错误代码与说明，修复后重新发起比较。',
    true,
    code,
  )
}

export interface CandidateFailureInput {
  readonly stage: CandidateStage
  readonly message: string
  readonly kind?: CandidateFailureKind
  readonly code?: string
  readonly installFailure?: InstallFailure
  readonly providerFailure?: ProviderFailureDetail
  readonly generationEnded?: 'completed' | 'budget' | 'token-budget' | 'agent-stopped'
  readonly outsideWrites?: boolean
  readonly interrupted?: boolean
  readonly timeoutMinutes?: number
}

/** Build a structured, stage-aware failure fact for any candidate failure. */
export function classifyCandidateFailure(input: CandidateFailureInput): CandidateFailureFact {
  const technical = input.message ? redactDiagnostic(input.message, 1200) : undefined

  if (input.providerFailure) {
    return classifyProviderFailure(input.providerFailure)
  }

  if (input.kind === 'account-quota' || input.kind === 'rate-limit' || input.kind === 'auth' || input.kind === 'context-limit' || input.kind === 'network' || input.kind === 'model-error') {
    return classifyProviderFailure({ code: input.code, message: input.message, raw: input.message })
  }

  if (input.installFailure) {
    const f = input.installFailure
    return {
      kind: 'install',
      stage: 'installing',
      ...(f.code ? { code: f.code } : {}),
      summary: f.summary,
      hint: f.hint,
      retryable: f.kind !== 'lockfile',
      ...(f.diagnostic ? { technical: redactDiagnostic(f.diagnostic, 1200) } : technical ? { technical } : {}),
    }
  }

  if (input.outsideWrites || input.kind === 'sandbox') {
    return {
      kind: 'sandbox',
      stage: input.stage,
      summary: '候选版本写入了工作副本之外的文件，已阻止采用。',
      hint: '请检查下方越界路径记录，确认其他副本或原项目未被改动后再继续。',
      retryable: false,
      ...(technical ? { technical } : {}),
    }
  }

  if (input.interrupted || input.kind === 'interrupted') {
    return {
      kind: 'interrupted',
      stage: input.stage,
      summary: '宿主在这一步进行时停止，任务已中断。',
      hint: '重启宿主后，如果候选副本中已有改动，可以先验收已写入的内容；如未改动文件，请重新发起比较。',
      retryable: true,
      ...(technical ? { technical } : {}),
    }
  }

  if ((input.stage === 'generating' && input.generationEnded === 'token-budget') || input.kind === 'token-budget') {
    return {
      kind: 'token-budget',
      stage: 'generating',
      summary: '已达到每版 token 阈值，本版已请求停止。',
      hint: '如需让模型继续完成，可以提高每版 token 阈值或缩小任务范围后重新发起比较。',
      retryable: true,
      ...(technical ? { technical } : {}),
    }
  }

  if ((input.stage === 'generating' && input.generationEnded === 'budget') || input.kind === 'timeout') {
    const mins = input.timeoutMinutes
    return {
      kind: 'timeout',
      stage: input.stage,
      ...(input.code ? { code: input.code } : {}),
      summary: mins ? `已超过每版时间上限（${mins} 分钟），本版已停止。` : '本步超过时间上限，已停止。',
      hint: '如果已有部分改动，可以先验收已写入的内容；也可以适当调大时间上限或拆分任务后再试。',
      retryable: true,
      ...(technical ? { technical } : {}),
    }
  }

  // Check if a generating-stage raw error matches known provider failure signatures.
  if (input.stage === 'generating' && input.message) {
    const provider = classifyProviderFailure({ code: input.code, message: input.message, raw: input.message })
    if (provider.kind !== 'model-error') return provider
  }

  // Filesystem / OS errors during sealing or preparing.
  const fsCode = /\b(ENOSPC|EDQUOT|EPERM|EACCES|EBUSY|EROFS|ENAMETOOLONG|ENOENT|ETIMEDOUT)\b/.exec(input.message)?.[1]
  if (input.stage === 'sealing' || input.kind === 'sealing') {
    if (fsCode === 'ENOSPC' || fsCode === 'EDQUOT' || /no space left on device/i.test(input.message)) {
      return {
        kind: 'sealing',
        stage: 'sealing',
        code: fsCode ?? 'ENOSPC',
        summary: '封存改动时磁盘空间不足。',
        hint: '请释放磁盘空间后保留副本并核对改动，再重新尝试验收或清理。',
        retryable: true,
        ...(technical ? { technical } : {}),
      }
    }
    if (fsCode === 'EPERM' || fsCode === 'EACCES' || fsCode === 'EBUSY' || fsCode === 'EROFS' || /permission denied/i.test(input.message)) {
      return {
        kind: 'sealing',
        stage: 'sealing',
        code: fsCode ?? 'EPERM',
        summary: '封存改动时无法读写副本文件（可能权限不足或被占用）。',
        hint: '请关闭占用该副本的程序并检查目录权限，保留副本确认文件后再重试。',
        retryable: true,
        ...(technical ? { technical } : {}),
      }
    }
    if (fsCode === 'ENAMETOOLONG' || /filename too long/i.test(input.message)) {
      return {
        kind: 'sealing',
        stage: 'sealing',
        code: 'ENAMETOOLONG',
        summary: '封存改动时文件路径超过系统长度限制。',
        hint: '请在设置中改用更短的副本根目录路径后重新发起比较。',
        retryable: false,
        ...(technical ? { technical } : {}),
      }
    }
    if (input.kind === 'no-changes' || /^Agent 没有改动任何文件[。.]$/.test(input.message.split('\n', 1)[0] ?? '')) {
      return {
        kind: 'no-changes',
        stage: 'sealing',
        summary: '候选版本没有改动任何文件。',
        hint: '请确认需求表述清晰且当前目录可写，或检查 Agent 过程记录后再重新发起比较。',
        retryable: true,
        ...(technical ? { technical } : {}),
      }
    }
    return {
      kind: 'sealing',
      stage: 'sealing',
      ...(fsCode ? { code: fsCode } : input.code ? { code: input.code } : {}),
      summary: '封存改动未完成，当前结果尚未冻结。',
      hint: '请先保留工作副本并核对已生成的改动，不要仅凭生成过程判断改动已安全保存。',
      retryable: false,
      ...(technical ? { technical } : {}),
    }
  }

  if (input.stage === 'previewing' || input.kind === 'preview') {
    return {
      kind: 'preview',
      stage: 'previewing',
      ...(input.code ? { code: input.code } : {}),
      summary: '预览服务未能正常启动或通过页面加载。',
      hint: '可展开技术日志查看启动错误；修复环境或配置后可直接重新验收，无需重新生成。',
      retryable: true,
      ...(technical ? { technical } : {}),
    }
  }

  if (input.stage === 'preparing') {
    return {
      kind: 'unknown',
      stage: 'preparing',
      ...(fsCode ? { code: fsCode } : input.code ? { code: input.code } : {}),
      summary: input.message.startsWith('项目包管理器未就绪：')
        ? input.message.split('\n', 1)[0]!.slice(0, 300)
        : '准备隔离副本时出现错误，本版未能开始生成。',
      hint: '请检查项目目录权限、Git 状态与包管理器环境后再重试。',
      retryable: true,
      ...(technical ? { technical } : {}),
    }
  }

  return {
    kind: input.kind ?? 'unknown',
    stage: input.stage,
    ...(fsCode ? { code: fsCode } : input.code ? { code: input.code } : {}),
    summary: '当前步骤未能完成。',
    hint: '请展开技术详情查看错误日志与代码，修正环境或任务设置后再重试。',
    retryable: true,
    ...(technical ? { technical } : {}),
  }
}
