/**
 * The models a comparison can choose from.
 *
 * DSH has moved this list between releases: 0.2.x serves it from the session
 * controller, 0.3.0 and later from a model controller of its own. Both are
 * looked for by the method itself, since the session controller still exists
 * where its catalog no longer does. The plain LLM service is the last resort.
 */
export interface ListedModel {
  provider: string
  providerName: string
  id: string
  name: string
  contextWindow?: number
  maxOutputTokens?: number
  pricing?: { inputPerMillion?: number; outputPerMillion?: number; currency?: string }
  pricingAvailable: boolean
}

type RawModel = Record<string, unknown> & { id: string; name: string }
interface Catalog {
  groups: ReadonlyArray<{ id: string; name: string; models: readonly RawModel[] }>
  failures: ReadonlyArray<{ name: string }>
}
interface ModelLlm {
  listProviders(): Array<{ id: string; name?: string }>
  listModels(provider: string): Promise<ReadonlyArray<{ id: string; name: string }>>
  resolveModelInfo?(provider: string, model: string, signal?: AbortSignal): Promise<{ context?: { contextWindow?: unknown }; defaultMaxTokens?: unknown }>
}

/** No provider with a readable list. `providers` names the ones that failed. */
export class ModelListError extends Error {
  readonly providers: readonly string[]
  constructor(providers: readonly string[]) { super(`model list unavailable: ${providers.join(', ')}`); this.name = 'ModelListError'; this.providers = providers }
}

const positive = (value: unknown): number | undefined => typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined
const price = (value: unknown): number | undefined => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined

/** Only what the host states. Released DSH versions state no price, so none is shown for them. */
export function modelMeta(raw: Record<string, unknown>): Omit<ListedModel, 'provider' | 'providerName' | 'id' | 'name'> {
  const contextWindow = positive(raw.contextWindow ?? raw.context_window ?? raw.maxContextTokens ?? raw.max_context_tokens)
  const maxOutputTokens = positive(raw.maxOutputTokens ?? raw.max_output_tokens ?? raw.maxTokens)
  const stated = (raw.pricing ?? raw.cost) as Record<string, unknown> | undefined
  const inputPerMillion = price(stated?.inputPerMillion ?? stated?.input_per_million ?? stated?.input)
  const outputPerMillion = price(stated?.outputPerMillion ?? stated?.output_per_million ?? stated?.output)
  const currency = typeof stated?.currency === 'string' && stated.currency.trim() ? stated.currency.trim().slice(0, 12) : undefined
  const pricingAvailable = inputPerMillion !== undefined || outputPerMillion !== undefined
  return {
    ...(contextWindow === undefined ? {} : { contextWindow }),
    ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }),
    ...(pricingAvailable ? { pricing: { ...(inputPerMillion === undefined ? {} : { inputPerMillion }), ...(outputPerMillion === undefined ? {} : { outputPerMillion }), ...(currency ? { currency } : {}) } } : {}),
    pricingAvailable,
  }
}

async function catalogOf(service: (name: string) => unknown): Promise<Catalog | undefined> {
  const models = service('modelController') as { catalog?: () => Promise<Catalog> } | undefined
  if (typeof models?.catalog === 'function') return await models.catalog()
  const session = service('sessionController') as { modelCatalog?: () => Promise<Catalog> } | undefined
  return typeof session?.modelCatalog === 'function' ? await session.modelCatalog() : undefined
}

async function listed(llm: ModelLlm): Promise<Catalog> {
  const groups: Array<Catalog['groups'][number]> = [], failures: Array<{ name: string }> = []
  // One provider that cannot answer must not hide the others.
  await Promise.all(llm.listProviders().map(async (provider, index) => {
    const name = provider.name ?? provider.id
    try { groups[index] = { id: provider.id, name, models: await llm.listModels(provider.id) as unknown as RawModel[] } }
    catch { failures.push({ name }) }
  }))
  return { groups: groups.filter(Boolean), failures }
}

/** A provider may look a context size up over the network. The list does not wait longer than this for it. */
const CAPACITY_WAIT_MS = 3000

/** The catalog omits context sizes; the LLM service knows them per route. Missing details stay missing. */
async function withCapacity(model: ListedModel, llm: ModelLlm | undefined, late: AbortSignal, expired: Promise<undefined>): Promise<ListedModel> {
  if (model.contextWindow !== undefined || typeof llm?.resolveModelInfo !== 'function') return model
  try {
    const info = await Promise.race([llm.resolveModelInfo(model.provider, model.id, late), expired])
    if (!info) return model
    const contextWindow = positive(info.context?.contextWindow), maxOutputTokens = model.maxOutputTokens ?? positive(info.defaultMaxTokens)
    return { ...model, ...(contextWindow === undefined ? {} : { contextWindow }), ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }) }
  } catch { return model }
}

export async function listModels(service: (name: string) => unknown, capacityWaitMs = CAPACITY_WAIT_MS): Promise<ListedModel[]> {
  const llm = service('llm') as ModelLlm | undefined
  const catalog = await catalogOf(service) ?? (llm ? await listed(llm) : { groups: [], failures: [] })
  if (!catalog.groups.length && catalog.failures.length) throw new ModelListError(catalog.failures.map(failure => failure.name))
  const late = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const expired = new Promise<undefined>(resolve => { timer = setTimeout(() => { resolve(undefined); late.abort() }, capacityWaitMs) })
  try {
    return await Promise.all(catalog.groups.flatMap(group => group.models.map(model => withCapacity({ provider: group.id, providerName: group.name, id: model.id, name: model.name, ...modelMeta(model) }, llm, late.signal, expired))))
  } finally { clearTimeout(timer) }
}
