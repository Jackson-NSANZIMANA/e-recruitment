// ══════════════════════════════════════════════════════════════════
// eligibility-service — POST /v1/eligibility/education-precheck
//
// The NESA check the wizard runs BEFORE submission
// (precheck-nesa-education.service.ts). Service-internal: a SYSTEM token only,
// the applicant named by identity-service from the citizen's session. Records
// nothing; answers with a closed outcome code and nothing else.
// ══════════════════════════════════════════════════════════════════

import { HttpError, type HttpResult, type Route } from '@usrp/shared-http';
import { withAuth, type AuthVerifier } from '@usrp/shared-auth';
import type { ApplicationCategory } from '@usrp/shared-types';
import { ALL_CATEGORIES } from '../../domain/category-agency.js';
import { EligibilityReadError } from '../../domain/eligibility.errors.js';
import { NesaUnavailableError } from '../../domain/nesa.types.js';
import type { PrecheckNesaEducationOutcome, PrecheckNesaEducationService } from '../../application/precheck-nesa-education.service.js';

export const EDUCATION_PRECHECK_PATH = '/v1/eligibility/education-precheck';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The same shape the authoritative education-check accepts. */
const NESA_INDEX_PATTERN = /^[A-Za-z0-9/-]{4,32}$/;
/** A campaign public code (ADR-030): short, printable, no whitespace. */
const CAMPAIGN_CODE_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

interface PrecheckBody {
  readonly applicantId?: unknown;
  readonly campaignCode?: unknown;
  readonly category?: unknown;
  readonly nesaIndexNumber?: unknown;
}

export function educationPrecheckRoute(service: PrecheckNesaEducationService, verify: AuthVerifier): Route {
  return {
    method: 'POST',
    path: EDUCATION_PRECHECK_PATH,
    handler: withAuth(verify, { kind: 'system' }, async (ctx): Promise<HttpResult> => {
      const body = await ctx.json<PrecheckBody>();
      const { applicantId, campaignCode, category, nesaIndexNumber } = body;
      if (typeof applicantId !== 'string' || !UUID_PATTERN.test(applicantId)) {
        throw new HttpError(400, 'INVALID_APPLICANT_ID', 'Field "applicantId" must be a UUID.');
      }
      if (typeof campaignCode !== 'string' || !CAMPAIGN_CODE_PATTERN.test(campaignCode)) {
        throw new HttpError(400, 'INVALID_CAMPAIGN_CODE', 'Field "campaignCode" must be a campaign public code.');
      }
      if (typeof category !== 'string' || !ALL_CATEGORIES.has(category)) {
        throw new HttpError(400, 'INVALID_CATEGORY', 'Field "category" must be a known application category.');
      }
      if (typeof nesaIndexNumber !== 'string' || !NESA_INDEX_PATTERN.test(nesaIndexNumber)) {
        // The citizen can correct this; it is an answer, not a malformed call.
        return { status: 200, body: { outcome: 'NOT_MATCHED' } };
      }
      let outcome: PrecheckNesaEducationOutcome;
      try {
        outcome = await service.precheck({ applicantId, campaignCode, category: category as ApplicationCategory, nesaIndexNumber });
      } catch (err) {
        throw mapError(err);
      }
      return mapOutcome(outcome);
    }),
  };
}

/** PURE. Every answer the citizen can act on is a 200 with a closed outcome; the rest are refusals. */
export function mapOutcome(outcome: PrecheckNesaEducationOutcome): HttpResult {
  switch (outcome.kind) {
    case 'PASSED':
    case 'REVIEW_REQUIRED':
    case 'RESULTS_NOT_PUBLISHED':
    case 'NOT_MATCHED':
    case 'REQUIREMENT_NOT_MET':
      return { status: 200, body: { outcome: outcome.kind } };
    case 'NOT_APPLICABLE':
      return { status: 409, body: { status: 'NESA_NOT_APPLICABLE' } };
    case 'CAMPAIGN_NOT_OPEN':
      return { status: 409, body: { status: 'CAMPAIGN_NOT_OPEN' } };
    case 'APPLICANT_NOT_FOUND':
      return { status: 404, body: { status: 'APPLICANT_NOT_FOUND' } };
    case 'IDENTITY_NOT_VERIFIED':
      return { status: 409, body: { status: 'IDENTITY_NOT_VERIFIED' } };
  }
}

function mapError(err: unknown): HttpError {
  if (err instanceof NesaUnavailableError) {
    return new HttpError(503, 'NESA_UNAVAILABLE', 'The NESA registry is temporarily unavailable.', { cause: err });
  }
  if (err instanceof EligibilityReadError) {
    return new HttpError(503, 'ELIGIBILITY_STORE_UNAVAILABLE', 'The eligibility store is temporarily unavailable.', { cause: err });
  }
  if (err instanceof HttpError) return err;
  return new HttpError(500, 'INTERNAL_ERROR', undefined, { cause: err });
}
