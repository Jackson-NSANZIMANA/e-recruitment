import type { ApplicationCategory } from '@usrp/shared-types';
import type { PinnedPolicy } from '../domain/policy-v2-gates.js';

/**
 * The campaign a citizen is about to apply to, before any application exists (the pre-submission check).
 * NOT_OPEN: no campaign with that public code is open for this category now (the submission would refuse too).
 * OPEN with policy null: a v1 campaign, so the engine constants govern, exactly as after submission.
 */
export type OpenCampaignPolicy =
  | { readonly kind: 'NOT_OPEN' }
  | { readonly kind: 'OPEN'; readonly policy: PinnedPolicy | null };

export interface CampaignPolicyReader {
  /** Reads the policy version an application is pinned to (ADR-030). null: no v2 block, or no such application. */
  findPinnedPolicy(applicationId: string, category: ApplicationCategory): Promise<PinnedPolicy | null>;
  /**
   * The policy a submission to this campaign would pin NOW (its current policy version), read with the same
   * open-campaign rule the submission applies, so the check before submitting and the one after judge alike.
   */
  findOpenCampaignPolicy(campaignCode: string, category: ApplicationCategory): Promise<OpenCampaignPolicy>;
}
