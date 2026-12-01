// ══════════════════════════════════════════════════════════════════
// background-vetting-service — the clearance values of the campaign a citizen
// is about to apply to (the pre-submission check; no application exists yet).
// ══════════════════════════════════════════════════════════════════

import type { ApplicationCategory } from '@usrp/shared-types';

/** The clearance block a v2 campaign prints for a category (ADR-049): the same values a submission pins. */
export interface CampaignClearanceValues {
  readonly allowedCertificateCodes: readonly string[];
  readonly noRecordCertificateCodes: readonly string[];
  readonly validityDays: number;
}

/**
 * NOT_OPEN: no campaign with that public code is open for the category now (the submission would refuse too).
 * OPEN:
 *   • certificateRequired: the category's required documents include NON_CONVICTION_CERTIFICATE, resolved
 *     as the document checklist resolves them (the policy's list, else the ground-truth table). False is
 *     the agency's own record check (RNP as printed; ADR-033 amendment): no certificate is asked for.
 *   • values null: the campaign prints no clearance block, so the configured policy governs, as after submission.
 */
export type OpenCampaignClearance =
  | { readonly kind: 'NOT_OPEN' }
  | { readonly kind: 'OPEN'; readonly certificateRequired: boolean; readonly values: CampaignClearanceValues | null };

export interface CampaignClearancePolicyReader {
  findOpenCampaignClearance(campaignCode: string, category: ApplicationCategory): Promise<OpenCampaignClearance>;
}
