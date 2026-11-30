// ══════════════════════════════════════════════════════════════════
// background-vetting-service — POST /v1/clearance/precheck
//
// The Irembo certificate check the wizard runs BEFORE submission
// (precheck-clearance-certificate.service.ts). Service-internal: a SYSTEM token
// only, the applicant named by identity-service from the citizen's session.
// Records nothing; answers with a closed outcome code and nothing else. The
// number is never logged or echoed.
//
// This is the service's first business route. The verification of record still
// runs only off clearance.submitted after submission; this one decides nothing.
// ══════════════════════════════════════════════════════════════════

import { HttpError, type HttpResult, type Route } from '@usrp/shared-http';
import { withAuth, type AuthVerifier } from '@usrp/shared-auth';
import { CATEGORY_TO_AGENCY, type ApplicationCategory } from '@usrp/shared-types';
import { ClearanceRegistryUnavailableError } from '../../domain/clearance.types.js';
import { CampaignPolicyReadError } from '../campaign-clearance-policy.pg-reader.js';
import { IdentityReadError } from '../applicant-identity.pg-reader.js';
import type { PrecheckClearanceCertificateService, PrecheckClearanceOutcome } from '../../application/precheck-clearance-certificate.service.js';

export const CLEARANCE_PRECHECK_PATH = '/v1/clearance/precheck';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CAMPAIGN_CODE_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

interface PrecheckBody {
  readonly applicantId?: unknown;
  readonly campaignCode?: unknown;
  readonly category?: unknown;
  readonly clearanceCertificateNumber?: unknown;
}

export function clearancePrecheckRoute(service: PrecheckClearanceCertificateService, verify: AuthVerifier): Route {
  return {
    method: 'POST',
    path: CLEARANCE_PRECHECK_PATH,
    handler: withAuth(verify, { kind: 'system' }, async (ctx): Promise<HttpResult> => {
      const body = await ctx.json<PrecheckBody>();
      const { applicantId, campaignCode, category, clearanceCertificateNumber } = body;
      if (typeof applicantId !== 'string' || !UUID_PATTERN.test(applicantId)) {
        throw new HttpError(400, 'INVALID_APPLICANT_ID', 'Field "applicantId" must be a UUID.');
      }
      if (typeof campaignCode !== 'string' || !CAMPAIGN_CODE_PATTERN.test(campaignCode)) {
        throw new HttpError(400, 'INVALID_CAMPAIGN_CODE', 'Field "campaignCode" must be a campaign public code.');
      }
      if (typeof category !== 'string' || !CATEGORY_TO_AGENCY.has(category)) {
        throw new HttpError(400, 'INVALID_CATEGORY', 'Field "category" must be a known application category.');
      }
      // Absent or null: the citizen asks only whether a certificate is required here.
      const number = clearanceCertificateNumber === undefined || clearanceCertificateNumber === null ? null : clearanceCertificateNumber;
      if (number !== null && (typeof number !== 'string' || number.length === 0 || number.length > 64)) {
        throw new HttpError(400, 'INVALID_REQUEST', 'Field "clearanceCertificateNumber" must be a string of 1-64 characters, or absent.');
      }
      let outcome: PrecheckClearanceOutcome;
      try {
        outcome = await service.precheck({ applicantId, campaignCode, category: category as ApplicationCategory, clearanceCertificateNumber: number });
      } catch (err) {
        if (err instanceof ClearanceRegistryUnavailableError) {
          throw new HttpError(503, 'IREMBO_UNAVAILABLE', 'The Irembo certificate registry is temporarily unavailable.', { cause: err });
        }
        if (err instanceof CampaignPolicyReadError || err instanceof IdentityReadError) {
          throw new HttpError(503, 'VETTING_STORE_UNAVAILABLE', 'The vetting store is temporarily unavailable.', { cause: err });
        }
        throw err;
      }
      return mapPrecheckOutcome(outcome);
    }),
  };
}

/** PURE. Every answer the citizen can act on is a 200 with a closed outcome; the rest are refusals. */
export function mapPrecheckOutcome(outcome: PrecheckClearanceOutcome): HttpResult {
  switch (outcome.kind) {
    case 'REQUIRED':
    case 'NOT_REQUIRED':
    case 'VERIFIED':
    case 'VERIFIED_CONTENT_REVIEW':
    case 'REVIEW_REQUIRED':
    case 'MALFORMED':
    case 'NOT_MATCHED':
    case 'NOT_VALID':
    case 'WRONG_TYPE':
    case 'EXPIRED':
      return { status: 200, body: { outcome: outcome.kind } };
    case 'CAMPAIGN_NOT_OPEN':
      return { status: 409, body: { status: 'CAMPAIGN_NOT_OPEN' } };
    case 'APPLICANT_NOT_FOUND':
      return { status: 404, body: { status: 'APPLICANT_NOT_FOUND' } };
    case 'IDENTITY_NOT_VERIFIED':
      return { status: 409, body: { status: 'IDENTITY_NOT_VERIFIED' } };
  }
}
