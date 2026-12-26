export class ModelListError extends Error {
    providers;
    constructor(providers) { super(`model list unavailable: ${providers.join(', ')}`); this.name = 'ModelListError'; this.providers = providers; }
}
const positive = (value) => typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined;
const price = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
export function modelMeta(raw) {
    const contextWindow = positive(raw.contextWindow ?? raw.context_window ?? raw.maxContextTokens ?? raw.max_context_tokens);
    const maxOutputTokens = positive(raw.maxOutputTokens ?? raw.max_output_tokens ?? raw.maxTokens);
    const stated = (raw.pricing ?? raw.cost);
    const inputPerMillion = price(stated?.inputPerMillion ?? stated?.input_per_million ?? stated?.input);
    const outputPerMillion = price(stated?.outputPerMillion ?? stated?.output_per_million ?? stated?.output);
    const currency = typeof stated?.currency === 'string' && stated.currency.trim() ? stated.currency.trim().slice(0, 12) : undefined;
    const pricingAvailable = inputPerMillion !== undefined || outputPerMillion !== undefined;
    return {
        ...(contextWindow === undefined ? {} : { contextWindow }),
        ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }),
        ...(pricingAvailable ? { pricing: { ...(inputPerMillion === undefined ? {} : { inputPerMillion }), ...(outputPerMillion === undefined ? {} : { outputPerMillion }), ...(currency ? { currency } : {}) } } : {}),
        pricingAvailable,
    };
}
async function catalogOf(service) {
    const models = service('modelController');
    if (typeof models?.catalog === 'function')
        return await models.catalog();
    const session = service('sessionController');
    return typeof session?.modelCatalog === 'function' ? await session.modelCatalog() : undefined;
}
async function listed(llm) {
    const groups = [], failures = [];
    await Promise.all(llm.listProviders().map(async (provider, index) => {
        const name = provider.name ?? provider.id;
        try {
            groups[index] = { id: provider.id, name, models: await llm.listModels(provider.id) };
        }
        catch {
            failures.push({ name });
        }
    }));
    return { groups: groups.filter(Boolean), failures };
}
const CAPACITY_WAIT_MS = 3000;
async function withCapacity(model, llm, late, expired) {
    if (model.contextWindow !== undefined || typeof llm?.resolveModelInfo !== 'function')
        return model;
    try {
        const info = await Promise.race([llm.resolveModelInfo(model.provider, model.id, late), expired]);
        if (!info)
            return model;
        const contextWindow = positive(info.context?.contextWindow), maxOutputTokens = model.maxOutputTokens ?? positive(info.defaultMaxTokens);
        return { ...model, ...(contextWindow === undefined ? {} : { contextWindow }), ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }) };
    }
    catch {
        return model;
    }
}
export async function listModels(service, capacityWaitMs = CAPACITY_WAIT_MS) {
    const llm = service('llm');
    const catalog = await catalogOf(service) ?? (llm ? await listed(llm) : { groups: [], failures: [] });
    if (!catalog.groups.length && catalog.failures.length)
        throw new ModelListError(catalog.failures.map(failure => failure.name));
    const late = new AbortController();
    let timer;
    const expired = new Promise(resolve => { timer = setTimeout(() => { resolve(undefined); late.abort(); }, capacityWaitMs); });
    try {
        return await Promise.all(catalog.groups.flatMap(group => group.models.map(model => withCapacity({ provider: group.id, providerName: group.name, id: model.id, name: model.name, ...modelMeta(model) }, llm, late.signal, expired))));
    }
    finally {
        clearTimeout(timer);
    }
}
