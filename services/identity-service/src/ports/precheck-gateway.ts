// ══════════════════════════════════════════════════════════════════
// identity-service — PrecheckGateway port (the wizard's checks BEFORE submission)
//
// The NESA index check (eligibility-service) and the Irembo certificate check
// (background-vetting-service) take a SYSTEM token and trust the applicantId
// they are handed, so the browser never reaches them: identity-service
// authenticates the opaque session, derives the subject itself and asks on the
// citizen's behalf, the posture of the submit and document bridges (ADR-027).
//
// Only closed outcome codes cross this port. Both checks record nothing.
// ══════════════════════════════════════════════════════════════════

import type { ApplicationCategory } from '@usrp/shared-types';

/** What the NESA check can answer the citizen (eligibility-service precheck-nesa-education). */
export const EDUCATION_PRECHECK_OUTCOMES = ['PASSED', 'REVIEW_REQUIRED', 'RESULTS_NOT_PUBLISHED', 'NOT_MATCHED', 'REQUIREMENT_NOT_MET'] as const;
export type EducationPrecheckOutcome = (typeof EDUCATION_PRECHECK_OUTCOMES)[number];

/** What the Irembo check can answer the citizen (background-vetting-service precheck-clearance-certificate). */
export const CLEARANCE_PRECHECK_OUTCOMES = ['REQUIRED', 'NOT_REQUIRED', 'VERIFIED', 'VERIFIED_CONTENT_REVIEW', 'REVIEW_REQUIRED', 'MALFORMED', 'NOT_MATCHED', 'NOT_VALID', 'WRONG_TYPE', 'EXPIRED'] as const;
export type ClearancePrecheckOutcome = (typeof CLEARANCE_PRECHECK_OUTCOMES)[number];

export type PrecheckResult<O extends string> =
  | { readonly kind: 'ANSWER'; readonly outcome: O }
  /** No campaign with that code is open for the category now. */
  | { readonly kind: 'CAMPAIGN_NOT_OPEN' }
  /** The check does not apply (a degree category on the NESA path; the certificate flow is off). */
  | { readonly kind: 'NOT_APPLICABLE' }
  /** The registry (NESA or Irembo) could not be asked: never an answer about the citizen. */
  | { readonly kind: 'REGISTRY_UNAVAILABLE' };

export interface PrecheckInput {
  readonly applicantId: string;
  readonly campaignCode: string;
  readonly category: ApplicationCategory;
}

export interface PrecheckGateway {
  /** Infrastructure faults (unreachable service, token failure, contract break) THROW UpstreamUnavailableError. */
  education(input: PrecheckInput & { readonly nesaIndexNumber: string }): Promise<PrecheckResult<EducationPrecheckOutcome>>;
  /** clearanceCertificateNumber null: asks only whether a certificate is required (REQUIRED / NOT_REQUIRED). */
  clearance(input: PrecheckInput & { readonly clearanceCertificateNumber: string | null }): Promise<PrecheckResult<ClearancePrecheckOutcome>>;
}
