// ══════════════════════════════════════════════════════════════════
// edge-gateway — the apply wizard's checks BEFORE submission
//
//   POST /edge/v1/me/precheck/education   { campaignCode, category, nesaIndexNumber }
//   POST /edge/v1/me/precheck/clearance   { campaignCode, category, clearanceCertificateNumber? }
//     (without the number: does this campaign ask this category for a certificate at all?)
//
// The subject is the applicant session. identity-service derives it and asks
// eligibility-service (the NESA index) or background-vetting-service (the Irembo
// certificate), which run the authoritative rules and RECORD NOTHING. Each
// answer is a closed code, re-checked here against the list for that check, so
// nothing else can reach the browser. The value typed is never echoed.
//
// Each check calls a government registry, so each session is throttled like a
// submission. Not retried by this tier: the citizen asks again.
// ══════════════════════════════════════════════════════════════════

import { HttpError, type HttpResult, type RouteHandler } from '@usrp/shared-http';
import { ALL_CATEGORIES } from '@usrp/shared-types';
import { UPSTREAM, type UpstreamOperation } from '../../domain/upstream-operations.js';
import { withApplicantSession, type EdgeDeps } from './guards.js';
import { enforceRateLimit, sessionBucketKey } from './rate-limit.js';
import { readJsonBody } from './validation.js';

export const EDUCATION_PRECHECK_OUTCOMES: readonly string[] = ['PASSED', 'REVIEW_REQUIRED', 'RESULTS_NOT_PUBLISHED', 'NOT_MATCHED', 'REQUIREMENT_NOT_MET'];
export const CLEARANCE_PRECHECK_OUTCOMES: readonly string[] = ['REQUIRED', 'NOT_REQUIRED', 'VERIFIED', 'VERIFIED_CONTENT_REVIEW', 'REVIEW_REQUIRED', 'MALFORMED', 'NOT_MATCHED', 'NOT_VALID', 'WRONG_TYPE', 'EXPIRED'];

const CAMPAIGN_CODE_RE = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_REFERENCE = 64;
const MISMATCH: HttpResult = { status: 502, body: { error: 'UPSTREAM_CONTRACT_MISMATCH' } };

/**
 * PURE. identity-service's answer to the browser's. The registry named in a 503 is the check's own,
 * so the wizard can say which one could not be asked; any other failure is the platform's.
 */
export function projectPrecheckAnswer(status: number, body: unknown, outcomes: readonly string[], registry: 'NESA' | 'IREMBO'): HttpResult {
  const b = body !== null && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  if (status === 200) {
    const outcome = b['outcome'];
    return typeof outcome === 'string' && outcomes.includes(outcome) ? { status: 200, body: { outcome } } : MISMATCH;
  }
  if (status === 409 && (b['status'] === 'CAMPAIGN_NOT_OPEN' || b['status'] === 'NOT_APPLICABLE')) {
    return { status: 409, body: { error: b['status'] } };
  }
  if (status === 503 && b['status'] === 'REGISTRY_UNAVAILABLE') return { status: 503, body: { error: `${registry}_UNAVAILABLE` } };
  if (status === 503 && b['status'] === 'PRECHECK_UNAVAILABLE') return { status: 503, body: { error: 'UPSTREAM_UNAVAILABLE' } };
  if (status === 401) return { status: 401, body: { reason: 'revoked' } };
  return MISMATCH;
}

function requireCommon(body: Record<string, unknown>): { campaignCode: string; category: string } {
  const { campaignCode, category } = body;
  if (typeof campaignCode !== 'string' || !CAMPAIGN_CODE_RE.test(campaignCode)) {
    throw new HttpError(400, 'INVALID_REQUEST', 'Field "campaignCode" must be a campaign public code.');
  }
  if (typeof category !== 'string' || !ALL_CATEGORIES.has(category)) {
    throw new HttpError(400, 'INVALID_REQUEST', 'Field "category" must be a known application category.');
  }
  return { campaignCode, category };
}

function requireReference(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > MAX_REFERENCE) {
    throw new HttpError(400, 'INVALID_REQUEST', `Field "${field}" must be a string of 1-${String(MAX_REFERENCE)} characters.`);
  }
  return value.trim();
}

function precheckHandler(
  deps: EdgeDeps,
  operationId: 'precheckMyEducation' | 'precheckMyClearance',
  operation: UpstreamOperation,
  referenceField: 'nesaIndexNumber' | 'clearanceCertificateNumber',
  outcomes: readonly string[],
  registry: 'NESA' | 'IREMBO',
): RouteHandler {
  return withApplicantSession(deps, operationId, async (ctx, session) => {
    const body = await readJsonBody(ctx);
    const { campaignCode, category } = requireCommon(body);
    // The certificate check may be asked without a number (is one required?); the index check never is.
    const optional = referenceField === 'clearanceCertificateNumber' && (body[referenceField] === undefined || body[referenceField] === null);
    const reference = optional ? null : requireReference(body[referenceField], referenceField);

    await enforceRateLimit(deps.limiter, sessionBucketKey(session.sessionId, operationId), deps.config.rateLimits.applicantSubmitPerMinute);

    const upstream = await deps.upstream.call({
      operation,
      correlationId: ctx.correlationId,
      credential: session.upstreamCredential,
      body: reference === null ? { campaignCode, category } : { campaignCode, category, [referenceField]: reference },
    });
    return projectPrecheckAnswer(upstream.status, upstream.body, outcomes, registry);
  });
}

export function precheckMyEducationHandler(deps: EdgeDeps): RouteHandler {
  return precheckHandler(deps, 'precheckMyEducation', UPSTREAM.myPrecheckEducation, 'nesaIndexNumber', EDUCATION_PRECHECK_OUTCOMES, 'NESA');
}

export function precheckMyClearanceHandler(deps: EdgeDeps): RouteHandler {
  return precheckHandler(deps, 'precheckMyClearance', UPSTREAM.myPrecheckClearance, 'clearanceCertificateNumber', CLEARANCE_PRECHECK_OUTCOMES, 'IREMBO');
}
