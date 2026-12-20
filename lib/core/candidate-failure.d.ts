import type { CandidateFailureFact, CandidateFailureKind, CandidateStage, InstallFailure } from './types.ts';
export interface ProviderFailureDetail {
    readonly code?: string;
    readonly message?: string;
    readonly raw?: string;
}
export declare function redactDiagnostic(input: string, maxChars?: number): string;
export declare function isSafeBlindCode(code: string | undefined): boolean;
export declare function classifyProviderFailure(detail: ProviderFailureDetail): CandidateFailureFact;
export interface CandidateFailureInput {
    readonly stage: CandidateStage;
    readonly message: string;
    readonly kind?: CandidateFailureKind;
    readonly code?: string;
    readonly installFailure?: InstallFailure;
    readonly providerFailure?: ProviderFailureDetail;
    readonly generationEnded?: 'completed' | 'budget' | 'token-budget' | 'agent-stopped';
    readonly outsideWrites?: boolean;
    readonly interrupted?: boolean;
    readonly timeoutMinutes?: number;
}
export declare function classifyCandidateFailure(input: CandidateFailureInput): CandidateFailureFact;
