export interface ListedModel {
    provider: string;
    providerName: string;
    id: string;
    name: string;
    contextWindow?: number;
    maxOutputTokens?: number;
    pricing?: {
        inputPerMillion?: number;
        outputPerMillion?: number;
        currency?: string;
    };
    pricingAvailable: boolean;
}
export declare class ModelListError extends Error {
    readonly providers: readonly string[];
    constructor(providers: readonly string[]);
}
export declare function modelMeta(raw: Record<string, unknown>): Omit<ListedModel, 'provider' | 'providerName' | 'id' | 'name'>;
export declare function listModels(service: (name: string) => unknown, capacityWaitMs?: number): Promise<ListedModel[]>;
