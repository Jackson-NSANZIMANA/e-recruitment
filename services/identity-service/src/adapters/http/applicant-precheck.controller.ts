// ══════════════════════════════════════════════════════════════════
// identity-service — the apply wizard's checks BEFORE submission
//
//   POST /v1/applicants/me/precheck/education   { campaignCode, category, nesaIndexNumber }
//   POST /v1/applicants/me/precheck/clearance   { campaignCode, category, clearanceCertificateNumber? }
//     (without the number: is a certificate required for this campaign and category?)
//
// SESSION-authenticated like every /me route: the subject is derived from the
// opaque session, and a body naming an applicant is refused (an ignored
// authorization field is a control the caller thinks exists). Answers:
//
//   200 { outcome }                       a closed code the citizen can act on
//   409 { status: CAMPAIGN_NOT_OPEN }     the chosen campaign is not open for the category
//   409 { status: NOT_APPLICABLE }        the check does not apply to the category
//   503 { status: REGISTRY_UNAVAILABLE }  NESA / Irembo could not be asked (never a verdict)
//   503 { status: PRECHECK_UNAVAILABLE }  not configured here, or a sibling is down
//
// Nothing is recorded and no value the citizen typed is logged or echoed.
// ══════════════════════════════════════════════════════════════════

import { HttpError, type HttpResult, type Route } from '@usrp/shared-http';
import { ALL_CATEGORIES } from '@usrp/shared-types';
import { logError } from '@usrp/shared-logging';
import type { ApplicationCategory } from '@usrp/shared-types';
import type { ApplicantAuthService } from '../../application/applicant-auth.service.js';
import { UpstreamUnavailableError } from '../../domain/identity.errors.js';
import type { PrecheckGateway, PrecheckResult } from '../../ports/precheck-gateway.js';
import { authHeader, authenticate } from './applicant-auth.controller.js';

export const ME_PRECHECK_EDUCATION_PATH = '/v1/applicants/me/precheck/education';
export const ME_PRECHECK_CLEARANCE_PATH = '/v1/applicants/me/precheck/clearance';

const CAMPAIGN_CODE_RE = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_REFERENCE = 64;

interface PrecheckBody {
  readonly applicantId?: unknown;
  readonly campaignCode?: unknown;
  readonly category?: unknown;
  readonly nesaIndexNumber?: unknown;
  readonly clearanceCertificateNumber?: unknown;
}

const UNAVAILABLE: HttpResult = { status: 503, body: { status: 'PRECHECK_UNAVAILABLE' } };

function common(body: PrecheckBody): { campaignCode: string; category: ApplicationCategory } {
  if (body.applicantId !== undefined) {
    throw new HttpError(400, 'INVALID_REQUEST', 'The applicant is the session; the body may not name one.');
  }
  const { campaignCode, category } = body;
  if (typeof campaignCode !== 'string' || !CAMPAIGN_CODE_RE.test(campaignCode)) {
    throw new HttpError(400, 'INVALID_REQUEST', 'Field "campaignCode" must be a campaign public code.');
  }
  if (typeof category !== 'string' || !ALL_CATEGORIES.has(category)) {
    throw new HttpError(400, 'INVALID_REQUEST', 'Field "category" must be a known application category.');
  }
  return { campaignCode, category: category as ApplicationCategory };
}

function reference(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > MAX_REFERENCE) {
    throw new HttpError(400, 'INVALID_REQUEST', `Field "${field}" must be a string of 1-${String(MAX_REFERENCE)} characters.`);
  }
  return value.trim();
}

/** PURE. The gateway's closed result to the wire. */
export function precheckResult(result: PrecheckResult<string>): HttpResult {
  switch (result.kind) {
    case 'ANSWER':
      return { status: 200, body: { outcome: result.outcome } };
    case 'CAMPAIGN_NOT_OPEN':
      return { status: 409, body: { status: 'CAMPAIGN_NOT_OPEN' } };
    case 'NOT_APPLICABLE':
      return { status: 409, body: { status: 'NOT_APPLICABLE' } };
    case 'REGISTRY_UNAVAILABLE':
      return { status: 503, body: { status: 'REGISTRY_UNAVAILABLE' } };
  }
}

async function guarded(check: 'education' | 'clearance', run: () => Promise<PrecheckResult<string>>): Promise<HttpResult> {
  try {
    return precheckResult(await run());
  } catch (err) {
    if (err instanceof UpstreamUnavailableError) {
      logError('applicant_precheck_unavailable', { check, reason: err.message });
      return UNAVAILABLE;
    }
    throw err;
  }
}

/** `gateway` null: the sibling URLs are not configured here, so both checks answer 503 (the wizard says so and lets the citizen go on). */
export function applicantPrecheckRoutes(service: ApplicantAuthService, gateway: PrecheckGateway | null): Route[] {
  return [
    {
      method: 'POST',
      path: ME_PRECHECK_EDUCATION_PATH,
      handler: async (ctx): Promise<HttpResult> => {
        const applicantId = await authenticate(authHeader(ctx.headers['authorization']), service);
        const body = await ctx.json<PrecheckBody>();
        const { campaignCode, category } = common(body);
        const nesaIndexNumber = reference(body.nesaIndexNumber, 'nesaIndexNumber');
        if (gateway === null) return UNAVAILABLE;
        return guarded('education', () => gateway.education({ applicantId, campaignCode, category, nesaIndexNumber }));
      },
    },
    {
      method: 'POST',
      path: ME_PRECHECK_CLEARANCE_PATH,
      handler: async (ctx): Promise<HttpResult> => {
        const applicantId = await authenticate(authHeader(ctx.headers['authorization']), service);
        const body = await ctx.json<PrecheckBody>();
        const { campaignCode, category } = common(body);
        const clearanceCertificateNumber =
          body.clearanceCertificateNumber === undefined || body.clearanceCertificateNumber === null
            ? null
            : reference(body.clearanceCertificateNumber, 'clearanceCertificateNumber');
        if (gateway === null) return UNAVAILABLE;
        return guarded('clearance', () => gateway.clearance({ applicantId, campaignCode, category, clearanceCertificateNumber }));
      },
    },
  ];
}
