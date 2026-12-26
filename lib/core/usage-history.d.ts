import type { RunRecord } from './types.ts';
export interface ModelUsageHistory {
    readonly provider?: string;
    readonly model: string;
    readonly samples: number;
    readonly low: number;
    readonly median: number;
    readonly high: number;
}
export declare const USAGE_HISTORY_MIN = 3;
export declare function usageHistory(records: readonly RunRecord[]): ModelUsageHistory[];
