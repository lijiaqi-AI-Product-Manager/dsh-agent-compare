import React from 'react'
import { currentLocale, t } from './i18n.js'
import type { Cand, ModelItem, ModelUsage, Route } from './model.js'

const LEVELS = [5000, 10000, 25000, 50000, 100000, 250000, 500000, 1000000, 2000000]
const MIN_CUSTOM_LIMIT = 1000
const MAX_CUSTOM_LIMIT = 50_000_000
/** Approximate fixed prompt framework baseline per candidate (instructions + rules). */
const PROMPT_BASELINE_TOKENS = 650

const format = (n: number): string => n.toLocaleString(currentLocale())

/** A transparent draft-only heuristic. Never used to admit or stop a request. */
export function estimateTaskTokens(draft: string): number {
  let units = 0
  for (const character of draft.replace(/^\s*\/ab(?:\s+|$)/, '').trim()) units += character.charCodeAt(0) < 128 ? 1 : 4
  return Math.ceil(units / 4)
}

export interface UsageBreakdown {
  readonly draftTokens: number
  readonly contextTokens: number
  readonly baselineTokens: number
  readonly perVersionInputFloor: number
  readonly totalInputFloor: number
}

/** Compute an itemized input-floor estimate without fabricating output or tool-loop costs. */
export function estimateUsageBreakdown(draft: string, versions: number, contextChars = 0, contextText?: string): UsageBreakdown {
  const draftTokens = estimateTaskTokens(draft)
  const contextTokens = contextText !== undefined
    ? (contextText ? estimateTaskTokens(contextText) : 0)
    : (contextChars > 0 ? Math.ceil(contextChars / 4) : 0)
  const baselineTokens = draftTokens > 0 ? PROMPT_BASELINE_TOKENS : 0
  const perVersionInputFloor = draftTokens + contextTokens + baselineTokens
  return {
    draftTokens,
    contextTokens,
    baselineTokens,
    perVersionInputFloor,
    totalInputFloor: perVersionInputFloor * Math.max(1, versions),
  }
}

const usageOf = (slot: Route, usage: readonly ModelUsage[]): ModelUsage | undefined =>
  slot.model ? usage.find(item => item.model === slot.model && (item.provider === undefined || slot.provider === undefined || item.provider === slot.provider)) : undefined

/** The past range for all versions together, or nothing when any version's model has no history. */
export function usageReference(slots: readonly Route[], versions: number, usage: readonly ModelUsage[]): { low: number; high: number } | undefined {
  const each = slots.length === 1 ? Array.from({ length: Math.max(1, versions) }, () => slots[0]!) : slots
  if (each.length !== versions) return undefined
  let low = 0, high = 0
  for (const slot of each) {
    const past = usageOf(slot, usage)
    if (!past) return undefined
    low += past.low; high += past.high
  }
  return { low, high }
}

export function UsageEstimate({
  draft,
  versions,
  limit,
  contextChars = 0,
  contextText,
  slots = [],
  models = [],
  usage = [],
  onToggle,
}: {
  draft: string
  versions: number
  limit?: number
  contextChars?: number
  contextText?: string
  /** One route per version, or a single route that every version shares. */
  slots?: readonly Route[]
  models?: readonly ModelItem[]
  usage?: readonly ModelUsage[]
  onToggle?: (open: boolean) => void
}): React.ReactElement | null {
  const breakdown = React.useMemo(
    () => estimateUsageBreakdown(draft, versions, contextChars, contextText),
    [draft, versions, contextChars, contextText],
  )
  const past = usageReference(slots, versions, usage)
  const summaryParts = [
    breakdown.draftTokens ? t('需求约 {0} tokens/版 · 合计约 {1}', { 0: format(breakdown.draftTokens), 1: format(breakdown.draftTokens * versions) }) : '',
    breakdown.contextTokens ? t('附带上下文约 {0} tokens/版', { 0: format(breakdown.contextTokens) }) : '',
    past ? t('参考以往用量，{0} 版合计约 {1}–{2} tokens', { 0: versions, 1: format(past.low), 2: format(past.high) }) : '',
    limit ? t('每版 {0} tokens · 共 {1} 版', { 0: format(limit), 1: versions }) : '',
  ].filter(Boolean)
  if (!summaryParts.length) return null

  const findModel = (slot: Route): ModelItem | undefined =>
    slot.provider && slot.model ? models.find(m => m.provider === slot.provider && m.id === slot.model) : undefined

  return <details className="ac-budget-summary ac-meta" onToggle={event => onToggle?.(event.currentTarget.open)}>
    <summary>{summaryParts.join(' · ')}</summary>
    {breakdown.perVersionInputFloor > 0 && <p>{t('输入下限估算（每版）：需求 {0} + 上下文 {1} + 系统提示 {2} ≈ {3} tokens；{4} 版合计输入下限约 {5} tokens。', {
      0: format(breakdown.draftTokens),
      1: format(breakdown.contextTokens),
      2: format(breakdown.baselineTokens),
      3: format(breakdown.perVersionInputFloor),
      4: versions,
      5: format(breakdown.totalInputFloor),
    })}</p>}
    <p>{t('仅估算输入下限（约每 4 个 ASCII 字符或 1 个其他字符计 1 token）。模型输出、工具循环与重试另计，实际总量与费用以服务商账单为准。')}</p>
    {past && <p>{t('以往用量取自本机已完成且用量完整的版本，含缓存、输出和工具循环。任务不同会有明显差别，只作参考。')}</p>}
    {slots.some(slot => slot.model) && <ul className="ac-budget-models">
      {slots.map((slot, idx) => {
        if (!slot.model) return null
        const info = findModel(slot)
        const priceNote = info?.pricingAvailable && info.pricing?.inputPerMillion !== undefined
          ? t('输入单价 {0}/百万 tokens', { 0: `${info.pricing.currency ?? ''}${info.pricing.inputPerMillion}` })
          : models.length ? t('宿主未提供单价，无法估算费用') : ''
        const ctxNote = info?.contextWindow ? t('上下文 {0}', { 0: format(info.contextWindow) }) : ''
        const history = usageOf(slot, usage)
        const pastNote = history ? t('以往每版 {0}–{1} tokens，中位 {2}（{3} 个版本）', { 0: format(history.low), 1: format(history.high), 2: format(history.median), 3: history.samples }) : ''
        return <li key={`${slot.provider}/${slot.model}/${idx}`}>{[info?.name ?? slot.model, ctxNote, pastNote, priceNote].filter(Boolean).join(' · ')}</li>
      })}
    </ul>}
    {limit ? <p>{t('每版独立计量，累计用量含缓存。{0} 版合计上限约 {1} tokens；达到阈值后请求停止，可能超出。总量缺失时无法自动停止。', { 0: versions, 1: format(limit * versions) })}</p> : null}
  </details>
}

export function TokenBudget({ limit, versions = 2, supported, disabled, onChange }: { limit?: number; versions?: number; supported: boolean; disabled: boolean; onChange(value?: number): void }): React.ReactElement {
  const [customOpen, setCustomOpen] = React.useState(false)
  const [customText, setCustomText] = React.useState(() => limit && !LEVELS.includes(limit) ? String(limit) : '')
  const [customError, setCustomError] = React.useState<string>()
  const values = limit && !LEVELS.includes(limit) ? [...LEVELS, limit].sort((a, b) => a - b) : LEVELS

  const applyCustom = (): void => {
    const parsed = Number(customText.trim().replace(/[,\s_]/g, ''))
    if (!Number.isSafeInteger(parsed) || parsed < MIN_CUSTOM_LIMIT || parsed > MAX_CUSTOM_LIMIT) {
      setCustomError(t('请输入 {0} 到 {1} 之间的整数。', { 0: format(MIN_CUSTOM_LIMIT), 1: format(MAX_CUSTOM_LIMIT) }))
      return
    }
    setCustomError(undefined)
    onChange(parsed)
    setCustomOpen(false)
  }

  return <>
    <label className="ac-budget"><span>{t('每版 token 阈值')}</span>
      <select aria-label={t('每版 token 阈值')} value={limit ?? ''} disabled={disabled || (!supported && !limit)}
        onChange={e => {
          if (e.target.value === '__custom__') {
            setCustomText(limit ? String(limit) : '')
            setCustomError(undefined)
            setCustomOpen(true)
            return
          }
          setCustomOpen(false)
          setCustomError(undefined)
          onChange(e.target.value ? Number(e.target.value) : undefined)
        }}>
        <option value="">{t('不设阈值')}</option>
        {values.map(n => <option key={n} value={n} disabled={!supported}>{format(n)}</option>)}
        {supported && <option value="__custom__">{t('自定义阈值…')}</option>}
      </select>
    </label>
    {customOpen && <div className="ac-budget-custom">
      <input type="number" inputMode="numeric" min={MIN_CUSTOM_LIMIT} max={MAX_CUSTOM_LIMIT} step={1000}
        aria-label={t('自定义每版 token 阈值')} value={customText} placeholder={t('例如 120000')}
        onChange={e => { setCustomText(e.target.value); setCustomError(undefined) }}
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); applyCustom() } }} />
      <button type="button" className="ac-btn sm" disabled={disabled} onClick={applyCustom}>{t('应用')}</button>
      <button type="button" className="ac-text-btn" onClick={() => { setCustomOpen(false); setCustomError(undefined) }}>{t('取消')}</button>
      {customError && <span className="ac-meta ac-err" role="alert">{customError}</span>}
    </div>}
    {!!limit && <span className="ac-meta" role="status">{supported
      ? t('每版 {0} · 共 {1} 版合计最多约 {2} tokens。达到阈值后请求停止，可能超出。总量缺失时无法自动停止。', { 0: format(limit), 1: versions, 2: format(limit * versions) })
      : t('当前宿主不支持用量控制，请关闭每版 token 阈值后重试。')}</span>}
  </>
}

export function TokenNotice({ candidate, limit }: { candidate: Cand; limit?: number }): React.ReactElement | null {
  const reported = candidate.stage === 'generating'
    ? candidate.progress?.tokens
    : candidate.usage?.kind === 'reported'
      ? candidate.usage.totalTokens
      : undefined
  const ratio = limit && reported !== undefined ? Math.min(1, Math.max(0, reported / limit)) : undefined
  const message = candidate.generation?.ended === 'token-budget' ? t('已达每版 token 阈值，已请求停止。')
    : candidate.tokenStatus === 'near' ? t('已用至少 80% 的每版 token 阈值。')
    : candidate.tokenStatus === 'reached' ? t('最终用量达到或超过 token 阈值。')
    : candidate.tokenStatus === 'unknown' ? candidate.stage === 'generating' ? t('缺少完整用量，无法按 token 自动停止。') : t('已报告的用量不完整。')
    : undefined
  if (!message && ratio === undefined) return null
  const tone = candidate.generation?.ended === 'token-budget' || candidate.tokenStatus === 'reached'
    ? 'reached'
    : candidate.tokenStatus === 'near'
      ? 'near'
      : 'normal'
  return <div className={`ac-budget-alert ac-meta ${tone}`} role="status">
    {ratio !== undefined && limit !== undefined && reported !== undefined && <div className="ac-budget-meter" aria-hidden="true"><span style={{ width: `${Math.round(ratio * 100)}%` }} /></div>}
    <span>{message ?? ''}{reported !== undefined && limit !== undefined ? `${message ? ' · ' : ''}${t('已报告 {0} / {1} tokens', { 0: format(reported), 1: format(limit) })}` : ''}</span>
  </div>
}
