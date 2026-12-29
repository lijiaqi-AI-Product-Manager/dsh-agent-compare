import React from 'react'
import { currentLocale, t } from './i18n.js'
import type { Cand, ModelItem, ModelUsage, Route } from './model.js'

const LEVELS = [5000, 10000, 25000, 50000, 100000, 250000, 500000, 1000000, 2000000]
const MIN_CUSTOM_LIMIT = 1000
const MAX_CUSTOM_LIMIT = 50_000_000
/** Approximate fixed prompt framework baseline per candidate (instructions + rules). */
const PROMPT_BASELINE_TOKENS = 650

const format = (n: number): string => n.toLocaleString(currentLocale())

type PlanMode = 'custom' | 'total' | 'amount'

// No currency, price or amount leaves the editor. Keep the division exact until
// after the split: rounding a money value to a float can move the threshold.
const digits = (text: string): string => text.trim().replace(/[０-９٠-٩]/g, d =>
  String(d.charCodeAt(0) - (d >= '０' ? 0xff10 : 0x660)))

function decimal(text: string, locale: string): bigint | undefined {
  // Accept the local decimal separator or an explicit dot, never grouping.
  const separator = new Intl.NumberFormat(locale).formatToParts(1.5).find(part => part.type === 'decimal')?.value
  let value = digits(text)
  if (separator) value = value.replace(separator, '.')
  if (locale === 'ar') value = value.replace('٫', '.')
  if (!/^\d{1,12}(?:\.\d{1,8})?$/.test(value)) return
  const [whole, fraction = ''] = value.split('.')
  return BigInt(whole + fraction.padEnd(8, '0'))
}

export function budgetTokens(mode: PlanMode, value: string, versions: number, rate = '', locale = currentLocale()): number | undefined {
  if (!Number.isInteger(versions) || versions < 2 || versions > 6 || value.length > 32 || rate.length > 32) return
  let per: number
  if (mode === 'amount') {
    const money = decimal(value, locale)
    const highestRate = decimal(rate, locale)
    if (!money || !highestRate) return
    per = Number(money * 1_000_000n / (highestRate * BigInt(versions)))
  } else {
    const units = digits(value)
    if (!/^\d{1,9}$/.test(units)) return
    per = Math.floor(Number(units) / (mode === 'total' ? versions : 1))
  }
  if (per >= MIN_CUSTOM_LIMIT && per <= MAX_CUSTOM_LIMIT) return per
}

function estimateTextTokens(text: string): number {
  let units = 0
  for (const character of text) units += character.charCodeAt(0) < 128 ? 1 : 4
  return Math.ceil(units / 4)
}

/** Strip the composer command only on the current draft, never in quoted history. */
export function estimateTaskTokens(draft: string): number {
  return estimateTextTokens(draft.replace(/^\s*\/ab(?:\s+|$)/, '').trim())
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
    ? estimateTextTokens(contextText)
    : (contextChars > 0 ? Math.ceil(contextChars / 4) : 0)
  const baselineTokens = draftTokens > 0 || contextTokens > 0 ? PROMPT_BASELINE_TOKENS : 0
  const perVersionInputFloor = draftTokens + contextTokens + baselineTokens
  return {
    draftTokens,
    contextTokens,
    baselineTokens,
    perVersionInputFloor,
    totalInputFloor: perVersionInputFloor * Math.max(1, versions),
  }
}

// A model ID can be shared by different providers. Never borrow unscoped history.
function usageOf(slot: Route, usage: readonly ModelUsage[]): ModelUsage | undefined {
  if (!slot.model || !slot.provider) return
  return usage.find(item => item?.model === slot.model && item.provider === slot.provider
    && Number.isSafeInteger(item.samples) && item.samples >= 3
    && [item.low, item.median, item.high].every(n => Number.isSafeInteger(n) && n > 0)
    && item.low <= item.median && item.median <= item.high && item.high <= Number.MAX_SAFE_INTEGER / 6)
}

/** The past range for all versions together, or nothing when any version's model has no history. */
export function usageReference(slots: readonly Route[], versions: number, usage: readonly ModelUsage[]): { low: number; high: number } | undefined {
  if (!Number.isInteger(versions) || versions < 2 || versions > 6) return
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
  onAdjust,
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
  onAdjust?: () => void
}): React.ReactElement | null {
  const breakdown = React.useMemo(
    () => estimateUsageBreakdown(draft, versions, contextChars, contextText),
    [draft, versions, contextChars, contextText],
  )
  const past = usageReference(slots, versions, usage)
  const summaryParts = [
    breakdown.perVersionInputFloor ? t('预计输入 {0} tokens/版 · 合计 {1}', { 0: format(breakdown.perVersionInputFloor), 1: format(breakdown.totalInputFloor) }) : '',
    past ? t('参考以往用量，{0} 版合计约 {1}–{2} tokens', { 0: versions, 1: format(past.low), 2: format(past.high) }) : '',
    limit ? t('每版 {0} tokens · {1} 版合计 {2}', { 0: format(limit), 1: versions, 2: format(limit * versions) }) : '',
  ].filter(Boolean)
  if (!summaryParts.length) return null

  const findModel = (slot: Route): ModelItem | undefined =>
    slot.provider && slot.model ? models.find(m => m.provider === slot.provider && m.id === slot.model) : undefined

  const tight = limit !== undefined && breakdown.perVersionInputFloor >= limit
  return <>
    {tight && <p className="ac-budget-alert near ac-meta" role="status">{t('仅预计输入就已达到每版阈值。请检查上下文或调高阈值。')}</p>}
    <details className="ac-budget-summary ac-meta" onToggle={event => onToggle?.(event.currentTarget.open)}>
      <summary>{summaryParts.join(' · ')}</summary>
      {breakdown.perVersionInputFloor > 0 && <p>{t('每版预计输入约 {3} tokens。需求 {0}，上下文 {1}，系统提示按 {2} 估算。', {
        0: format(breakdown.draftTokens),
        1: format(breakdown.contextTokens),
        2: format(breakdown.baselineTokens),
        3: format(breakdown.perVersionInputFloor),
      })}</p>}
      <p>{t('每 4 个 ASCII 字符或每个其他字符约计 1 token。输出、工具调用和重试另计。')}</p>
      {!past && <p>{t('缺少足够的同模型记录，暂时无法估计完整用量。')}</p>}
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
      {limit ? <p>{t('{0} 版阈值之和为 {1} tokens，含缓存。每版达到 80% 时提醒，达到阈值时请求停止。', { 0: versions, 1: format(limit * versions) })}</p> : null}
      {onAdjust && <button type="button" className="ac-text-btn" onClick={onAdjust}>{t('调整用量阈值')}</button>}
    </details>
  </>
}

export function TokenBudget({ limit, versions = 2, supported, disabled, onChange }: { limit?: number; versions?: number; supported: boolean; disabled: boolean; onChange(value?: number): void }): React.ReactElement {
  const [mode, setMode] = React.useState<PlanMode>()
  const [value, setValue] = React.useState('')
  const [rate, setRate] = React.useState('')
  const [invalid, setInvalid] = React.useState(false)
  const select = React.useRef<HTMLSelectElement>(null)
  const first = React.useRef<HTMLInputElement>(null)
  const help = React.useId()
  const values = limit && !LEVELS.includes(limit) ? [...LEVELS, limit].sort((a, b) => a - b) : LEVELS
  const plan = mode && budgetTokens(mode, value, versions, rate)
  const amount = mode === 'amount'
  React.useEffect(() => { if (mode) first.current?.focus() }, [mode])
  const hasPlan = plan !== undefined
  React.useEffect(() => {
    // Showing a result or error can move the buttons below a short settings panel.
    const editor = first.current?.closest('.ac-budget-custom')
    const panel = editor?.closest('.ac-composer-settings')
    if (editor && panel && editor.contains(document.activeElement) && editor.clientHeight + 24 <= panel.clientHeight) {
      editor.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
  }, [mode, hasPlan, invalid])

  const edit = (next?: PlanMode) => {
    setMode(next)
    setValue(next === 'custom' && limit ? String(limit) : '')
    setRate('')
    setInvalid(false)
    if (!next) select.current?.focus()
  }
  const apply = () => {
    if (!supported || disabled) return
    if (plan === undefined) { setInvalid(true); return }
    edit()
    onChange(plan)
  }

  return <>
    <label className="ac-budget">
      <span className="ac-meta">{t('每版 token 阈值')}</span>
      <select ref={select} aria-label={t('每版 token 阈值')} value={mode ?? limit ?? ''} disabled={disabled || (!supported && !limit)}
        onChange={e => {
          const next = e.target.value
          if (next === 'custom' || next === 'total' || next === 'amount') { edit(next); return }
          edit()
          onChange(next ? Number(next) : undefined)
        }}>
        <option value="">{t('不设阈值')}</option>
        {supported && <option value="total">{t('按总量均分…')}</option>}
        {supported && <option value="amount">{t('按金额换算…')}</option>}
        {supported && <option value="custom">{t('自定义阈值…')}</option>}
        {values.map(n => <option key={n} value={n} disabled={!supported}>{format(n)}</option>)}
      </select>
    </label>
    {mode && supported && <div className="ac-budget-custom" onKeyDown={e => {
      if (e.nativeEvent.isComposing) return
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); edit() }
      if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
        e.preventDefault(); e.stopPropagation(); apply()
      }
    }}>
      <label>{amount ? t('本次总金额') : mode === 'total' ? t('本次总 tokens') : t('自定义每版 token 阈值')}
        <input ref={first} type="text" inputMode={amount ? 'decimal' : 'numeric'} autoComplete="off" maxLength={32}
          disabled={disabled} dir="ltr" aria-describedby={help} aria-invalid={invalid}
          value={value} onChange={e => { setValue(e.target.value); setInvalid(false) }} />
      </label>
      {amount && <label>{t('最高单价 / 百万 tokens')}
        <input type="text" inputMode="decimal" autoComplete="off" maxLength={32} dir="ltr" disabled={disabled}
          aria-describedby={help} aria-invalid={invalid} value={rate} onChange={e => { setRate(e.target.value); setInvalid(false) }} />
      </label>}
      <div id={help} className="ac-meta">
        <div role="status" className="ac-budget-plan">{plan ? t('每版 {0} tokens · 合计 {1}', { 0: format(plan), 1: format(plan * versions) }) : null}</div>
        {amount && <p>{t('金额和单价用同一币种，取各模型所有计费项的最高单价。不含额外费用，无法保证账单上限。')}</p>}
        {mode !== 'custom' && <p>{t('按 {0} 版均分并向下取整。仅保存每版阈值，改版数后请重新换算。', { 0: versions })}</p>}
        {invalid && <span className="ac-err" role="alert">{t('请检查输入。每版须为 {0} 至 {1} 个 tokens，数字不加千位分隔符。', { 0: format(MIN_CUSTOM_LIMIT), 1: format(MAX_CUSTOM_LIMIT) })}</span>}
      </div>
      <button type="button" className="ac-btn primary sm" disabled={disabled} onClick={apply}>{t('应用')}</button>
      <button type="button" className="ac-text-btn" onClick={() => edit()}>{t('取消')}</button>
    </div>}
    {!!limit && <span className="ac-meta ac-budget-active" role="status">{supported
      ? t('已设每版 {0}，共 {1} 版。用量回报延迟时可能超出，缺失时无法自动停止。', { 0: format(limit), 1: versions })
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
  // An empty stopped version already explains the stop in its failure card.
  // Keep the meter after reveal and the status when there is work to review.
  const explained = candidate.stage === 'failed' && candidate.error && candidate.failure?.kind === 'token-budget'
  const message = explained ? undefined
    : candidate.generation?.ended === 'token-budget' ? t('已达每版 token 阈值，已请求停止。')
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
