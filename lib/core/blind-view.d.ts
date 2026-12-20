import type { AgentRoute, Candidate, CandidateFailureFact, RunRecord, StageError } from './types.ts';
export declare function noChangeMessage(error: StageError | undefined): string | undefined;
export declare function blindFailure(failure: CandidateFailureFact | undefined, strategy: Candidate['strategy'], allFailed: boolean, options?: {
    mode?: RunRecord['mode'];
    route?: AgentRoute;
    actualRoute?: AgentRoute;
}): CandidateFailureFact | undefined;
export declare function blindEvidence(candidate: Candidate, allFailed?: boolean, mode?: RunRecord['mode']): Pick<Candidate, 'install' | 'checks' | 'error' | 'failure' | 'verificationHistory' | 'progress' | 'generation' | 'verdict'>;
