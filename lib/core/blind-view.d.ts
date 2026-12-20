import type { Candidate, CandidateFailureFact, StageError } from './types.ts';
export declare function noChangeMessage(error: StageError | undefined): string | undefined;
export declare function blindFailure(failure: CandidateFailureFact | undefined, strategy: Candidate['strategy'], allFailed: boolean): CandidateFailureFact | undefined;
export declare function blindEvidence(candidate: Candidate, allFailed?: boolean): Pick<Candidate, 'install' | 'checks' | 'error' | 'failure' | 'verificationHistory' | 'progress' | 'generation' | 'verdict'>;
