import { describe, expect, it, vi } from 'vitest'
import { listModels, ModelListError } from '../src/host/model-list.ts'

const group = { id: 'deepseek', name: 'DeepSeek', models: [{ id: 'chat', name: 'Chat' }] }
const from = (services: Record<string, unknown>) => (name: string) => services[name]
const llm = (over: object = {}) => ({ listProviders: () => [{ id: 'deepseek', name: 'DeepSeek' }, { id: 'other' }], listModels: async (id: string) => [{ id: `${id}-model`, name: id }], ...over })

describe('listModels', () => {
  it('reads the model controller of 0.3.0 and later beside a session controller without a catalog', async () => {
    const models = await listModels(from({ sessionController: { resolveAgent: () => undefined }, modelController: { catalog: async () => ({ groups: [group], failures: [] }) } }))
    expect(models).toEqual([{ provider: 'deepseek', providerName: 'DeepSeek', id: 'chat', name: 'Chat', pricingAvailable: false }])
  })
  it('keeps reading a session controller that still serves the catalog', async () => {
    const modelCatalog = vi.fn(async () => ({ groups: [group], failures: [] }))
    expect(await listModels(from({ sessionController: { modelCatalog } }))).toHaveLength(1)
    expect(modelCatalog).toHaveBeenCalledOnce()
  })
  it('calls the catalog on its own service', async () => {
    class Controller { readonly groups = [group]; async catalog() { return { groups: this.groups, failures: [] } } }
    expect(await listModels(from({ modelController: new Controller() }))).toHaveLength(1)
  })
  it('falls back to the LLM service, in provider order, without losing the readable providers', async () => {
    expect((await listModels(from({ llm: llm(), sessionController: {} }))).map(model => [model.provider, model.providerName])).toEqual([['deepseek', 'DeepSeek'], ['other', 'other']])
    const partly = llm({ listModels: async (id: string) => { if (id === 'deepseek') throw new Error('offline'); return [{ id: 'm', name: 'M' }] } })
    expect((await listModels(from({ llm: partly }))).map(model => model.provider)).toEqual(['other'])
  })
  it('names the providers when none can be read', async () => {
    const services = from({ modelController: { catalog: async () => ({ groups: [], failures: [{ name: 'DeepSeek' }] }) } })
    await expect(listModels(services)).rejects.toBeInstanceOf(ModelListError)
    await expect(listModels(services)).rejects.toMatchObject({ providers: ['DeepSeek'] })
    expect(await listModels(from({}))).toEqual([])
  })
  it('adds the context size the LLM service knows and tolerates one it does not', async () => {
    const catalog = { catalog: async () => ({ groups: [{ ...group, models: [{ id: 'chat', name: 'Chat' }, { id: 'gone', name: 'Gone' }] }], failures: [] }) }
    const resolveModelInfo = async (_provider: string, id: string) => { if (id === 'gone') throw new Error('unknown'); return { context: { contextWindow: 128000 }, defaultMaxTokens: 8192 } }
    const models = await listModels(from({ modelController: catalog, llm: llm({ resolveModelInfo }) }))
    expect(models[0]).toMatchObject({ contextWindow: 128000, maxOutputTokens: 8192 })
    expect(models[1]).not.toHaveProperty('contextWindow')
  })
  it('does not let a context size that never arrives hold back the list', async () => {
    const catalog = { catalog: async () => ({ groups: [{ ...group, models: [{ id: 'chat', name: 'Chat' }, { id: 'slow', name: 'Slow' }] }], failures: [] }) }
    let stopped: AbortSignal | undefined
    const resolveModelInfo = (_provider: string, id: string, signal?: AbortSignal) => id === 'slow' ? new Promise((_resolve, reject) => { stopped = signal; signal?.addEventListener('abort', () => reject(signal.reason)) }) : Promise.resolve({ context: { contextWindow: 128000 } })
    const models = await listModels(from({ modelController: catalog, llm: llm({ resolveModelInfo }) }), 20)
    expect(models.map(model => [model.id, model.contextWindow])).toEqual([['chat', 128000], ['slow', undefined]])
    expect(stopped?.aborted).toBe(true)
  })
})
