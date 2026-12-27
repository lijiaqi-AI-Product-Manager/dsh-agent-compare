import { identitiesShown } from './run-view.js';
export const USAGE_HISTORY_MIN = 3;
const USAGE_HISTORY_MAX = 20;
export function usageHistory(records) {
    const groups = new Map();
    for (const record of [...records].sort((a, b) => b.createdAt - a.createdAt)) {
        if (!identitiesShown(record))
            continue;
        for (const candidate of record.candidates) {
            const total = candidate.usage?.kind === 'reported' ? candidate.usage.totalTokens : undefined;
            const { provider, model } = candidate.actualRoute ?? candidate.route;
            if (!model || !total || candidate.stage !== 'ready' || candidate.generation?.ended !== 'completed')
                continue;
            const key = JSON.stringify([provider ?? null, model]);
            const group = groups.get(key) ?? { ...(provider === undefined ? {} : { provider }), model, totals: [] };
            if (group.totals.length < USAGE_HISTORY_MAX)
                group.totals.push(total);
            groups.set(key, group);
        }
    }
    return [...groups.values()].filter(group => group.totals.length >= USAGE_HISTORY_MIN).map(({ totals, ...route }) => {
        const sorted = totals.sort((a, b) => a - b), middle = sorted.length >> 1;
        const median = sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
        return { ...route, samples: sorted.length, low: sorted[0], median, high: sorted.at(-1) };
    });
}
