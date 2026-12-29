import { t } from './i18n.js'
import type { CandidateFailureFact, CandidateFailureKind, InstallFailure } from './model.js'

/** Translate dynamic backend failure messages while preserving runtime parameters. */
export function translateFailureText(text: string): string {
  const timeout = /^已超过每版时间上限（(\d+) 分钟），本版已停止。$/.exec(text)
  if (timeout) return t('已超过每版时间上限（{0} 分钟），本版已停止。', { 0: timeout[1]! })
  const pm = /^项目包管理器未就绪：(.+)$/.exec(text)
  if (pm) return t('项目包管理器未就绪：{0}', { 0: pm[1]! })
  return t(text)
}

export interface FailureGuidance {
  readonly happened: string
  readonly nextStep: string
  readonly retention: string
  readonly kindLabel: string
  readonly code?: string
  readonly codeExplanation?: string
  readonly sharedAccountWarning?: true
  readonly technical?: string
}

/** Localized labels for structured candidate failure categories. */
export function candidateFailureKindLabel(kind: CandidateFailureKind | undefined): string {
  switch (kind) {
    case 'account-quota': return '账户额度不足'
    case 'rate-limit': return '请求频率受限'
    case 'auth': return '身份验证失败'
    case 'context-limit': return '上下文超限'
    case 'network': return '网络连接异常'
    case 'model-error': return '模型服务报错'
    case 'timeout': return '超出时间上限'
    case 'token-budget': return '达到用量阈值'
    case 'no-changes': return '未产生改动'
    case 'sealing': return '封存未完成'
    case 'sandbox': return '越界写入拦截'
    case 'install': return '依赖安装失败'
    case 'preview': return '预览启动失败'
    case 'interrupted': return '宿主中断'
    case 'unknown':
    default: return '原因待确认'
  }
}

/** Localized labels for backend-classified installation failure kinds. */
export function failureKindLabel(kind: InstallFailure['kind'] | undefined): string {
  switch (kind) {
    case 'authentication': return '包服务身份验证失败'
    case 'network': return '网络或证书连接失败'
    case 'runtime': return '运行环境不兼容'
    case 'filesystem': return '文件系统操作失败'
    case 'lockfile': return '锁文件不匹配'
    case 'timeout': return '安装超时'
    case 'cancelled': return '安装已取消'
    case 'unknown': return '原因尚未确定'
    default: return '未提供'
  }
}

const CODE_EXPLANATIONS: Readonly<Record<string, string>> = {
  ACCOUNT_QUOTA: '模型账户额度或余额不足，请求被服务拒绝。',
  HTTP_402: '服务返回 402（需要充值或可用额度不足）。',
  RATE_LIMIT: '触发了模型服务的频率或并发限制。',
  HTTP_429: '服务返回 429（请求过于频繁，触发限流）。',
  INVALID_API_KEY: '模型服务的 API 密钥无效或已失效。',
  HTTP_401: '服务返回 401（身份验证未通过）。',
  HTTP_403: '服务返回 403（当前账户无权访问该模型或资源）。',
  CONTEXT_LENGTH_EXCEEDED: '输入内容超过该模型的最大上下文窗口。',
  HTTP_502: '上游网关返回 502 错误，服务暂时不可用。',
  HTTP_503: '模型服务暂时不可用或过载。',
  HTTP_504: '上游网关响应超时。',
  E401: '包服务拒绝访问（身份验证失败）。',
  E403: '包服务拒绝访问（没有访问权限）。',
  ENEEDAUTH: '包服务要求先登录。',
  EOTP: '包服务要求额外身份验证。',
  ERR_PNPM_FETCH_401: '包服务拒绝访问（身份验证失败）。',
  ERR_PNPM_FETCH_403: '包服务拒绝访问（没有访问权限）。',
  YN0041: '包服务拒绝访问（身份验证失败）。',
  YN0033: '包服务要求额外身份验证。',
  ECONNRESET: '网络连接被重置。',
  ECONNREFUSED: '网络连接被拒绝。',
  ECONNABORTED: '网络连接被中止。',
  ETIMEDOUT: '网络连接超时。',
  EAI_AGAIN: '域名解析暂时失败。',
  ENOTFOUND: '找不到目标域名。',
  ENETUNREACH: '网络不可达。',
  EHOSTUNREACH: '目标主机不可达。',
  ERR_SOCKET_TIMEOUT: '网络套接字连接超时。',
  CERT_HAS_EXPIRED: '服务器证书已过期。',
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: '无法验证服务器证书。',
  SELF_SIGNED_CERT_IN_CHAIN: '证书链中包含自签名证书。',
  DEPTH_ZERO_SELF_SIGNED_CERT: '服务器使用自签名证书。',
  ERR_TLS_CERT_ALTNAME_INVALID: '服务器证书名称与访问地址不匹配。',
  UNABLE_TO_GET_ISSUER_CERT_LOCALLY: '本机无法取得证书颁发机构证书。',
  EBADENGINE: '依赖要求的运行环境版本不兼容。',
  EBADPLATFORM: '依赖不支持当前操作系统或平台。',
  ERR_PNPM_UNSUPPORTED_ENGINE: '依赖要求的运行环境版本不兼容。',
  WIN32_ACCESS_DENIED: 'Windows 宿主无法授予工作副本写入权限。',
  EACCES: '系统拒绝访问文件或目录。',
  EPERM: '系统不允许执行文件操作。',
  EROFS: '目标文件系统为只读状态。',
  EBUSY: '文件或目录正被其他进程占用。',
  ENOSPC: '磁盘空间不足。',
  EDQUOT: '磁盘配额不足。',
  EMFILE: '当前进程打开的文件数量已达上限。',
  ENFILE: '系统打开的文件数量已达上限。',
  ENOENT: '找不到指定文件或目录。',
  ENAMETOOLONG: '文件路径超过操作系统允许的长度上限。',
  ERR_PNPM_OUTDATED_LOCKFILE: '锁文件与依赖定义不一致。',
  ERR_PNPM_FROZEN_LOCKFILE_WITH_OUTDATED_LOCKFILE: '锁文件与依赖定义不一致。',
  ERR_PNPM_LOCKFILE_CONFIG_MISMATCH: '锁文件配置与当前项目不一致。',
  ERR_PNPM_NO_LOCKFILE: '缺少所需的锁文件。',
  ERR_PNPM_LOCKFILE_MISSING_DEPENDENCY: '锁文件缺少依赖记录。',
  YN0028: '锁文件需要更新，当前冻结安装不允许修改锁文件。',
}

/** Return a plain-language explanation for recognized error codes. */
export function failureCodeExplanation(code: string | undefined): string | undefined {
  if (!code) return undefined
  return Object.hasOwn(CODE_EXPLANATIONS, code) ? CODE_EXPLANATIONS[code] : undefined
}

/**
 * Derive dual-layer guidance (plain explanation, retention fact, next action,
 * plus optional technical details) strictly from backend-established facts.
 */
export function failureGuidance(params: {
  readonly failure?: CandidateFailureFact
  readonly installFailure?: InstallFailure
  readonly salvageable?: boolean
  readonly canRetryVerification?: boolean
  readonly hasSealedCandidate?: boolean
  readonly failureRetention?: 'unchanged' | 'sealed' | 'stop-unconfirmed'
  readonly copiesReleased?: boolean
}): FailureGuidance {
  const { failure, installFailure, salvageable, canRetryVerification, hasSealedCandidate, failureRetention, copiesReleased } = params

  const happened = failure?.summary
    ?? installFailure?.summary
    ?? (salvageable
      ? '候选版本已生成部分改动，但后续步骤未完成。'
      : canRetryVerification
        ? '候选版本已封存，但验收未能完成。'
        : '当前步骤遇到了错误，候选版本未能完成该操作。')

  // The original quota hint includes the separate shared-account warning.
  const combinedHint = failure?.sharedAccountWarning && failure.hint === '请先检查所选模型账户的余额或可用额度；若多版共用同一账户，直接重试仍可能同时失败。'
  const nextStep = combinedHint ? '请先检查所选模型账户的余额或可用额度。' : failure?.hint
    ?? (installFailure?.kind === 'lockfile' || (canRetryVerification && installFailure)
      ? installFailure.hint
      : salvageable
        ? '候选副本中已有改动，可以先验收已写入的内容，再决定是否采用。'
        : canRetryVerification
          ? '修复已识别的环境或配置问题后，可以直接重新验收，无需重新生成代码。'
          : '请展开下方技术详情确认原因，修正环境或配置后再发起新的比较。')

  const retention = failureRetention === 'stop-unconfirmed'
    ? '有任务进程尚未确认退出，请先处理进程状态。'
    : copiesReleased
      ? '副本已释放，无法重新打开。'
      : failureRetention === 'unchanged'
        ? '副本里没有改动任何文件，不会影响原项目。'
        : salvageable
          ? '候选副本中已经写入的改动仍然保留，可以继续验收。'
          : hasSealedCandidate || (hasSealedCandidate === undefined && failureRetention === 'sealed')
            ? canRetryVerification
              ? '已经封存的代码和验收依据仍然保留，可以重新验收。'
              : '已封存的候选文件和补丁记录仍然保留，清理前请先核对副本。'
            : '尚未确认是否存在可继续验收的候选文件；清理前请先检查副本。'

  const code = failure?.code ?? installFailure?.code
  const technical = failure?.technical ?? installFailure?.diagnostic

  return {
    happened,
    nextStep,
    retention,
    kindLabel: installFailure && (!failure || failure.kind === 'install')
      ? failureKindLabel(installFailure.kind)
      : candidateFailureKindLabel(failure?.kind),
    ...(code ? { code } : {}),
    ...(code && failureCodeExplanation(code) ? { codeExplanation: failureCodeExplanation(code) } : {}),
    ...(failure?.sharedAccountWarning ? { sharedAccountWarning: true } : {}),
    ...(technical ? { technical } : {}),
  }
}
