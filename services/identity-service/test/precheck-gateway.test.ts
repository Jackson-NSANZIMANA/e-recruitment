// The apply wizard's checks before submission, at the identity-service hop: the
// sibling answer is matched against a closed list and rebuilt; anything else is
// an outage, never a verdict; the subject is the session, never the body.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HttpPrecheckGateway, readPrecheckAnswer } from '../src/adapters/precheck.http-gateway.js';
import { precheckResult } from '../src/adapters/http/applicant-precheck.controller.js';
import { loadPrecheckConfig } from '../src/config.js';
import { UpstreamUnavailableError } from '../src/domain/identity.errors.js';
import { CLEARANCE_PRECHECK_OUTCOMES, EDUCATION_PRECHECK_OUTCOMES } from '../src/ports/precheck-gateway.js';

const APPLICANT_ID = '11111111-1111-4111-8111-111111111111';

interface Seen { url: string; auth: string | null; body: Record<string, unknown> }

function gatewayFor(status: number, body: unknown, seen: Seen[] = []): HttpPrecheckGateway {
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith('/v1/auth/service/token')) {
      return new Response(JSON.stringify({ token: 'test-system-token', expiresAt: new Date(Date.now() + 3_600_000).toISOString() }), { status: 200 });
    }
    seen.push({ url, auth: new Headers(init?.headers).get('authorization'), body: JSON.parse(String(init?.body)) as Record<string, unknown> });
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  };
  return new HttpPrecheckGateway({ iamBaseUrl: 'http://iam.test', eligibilityBaseUrl: 'http://elig.test', vettingBaseUrl: 'http://vet.test', clientId: 'identity-test', clientSecret: 'secret', fetchImpl });
}

const EDU = { applicantId: APPLICANT_ID, campaignCode: 'RDF-2026-A', category: 'GENERAL_ENLISTMENT' as const, nesaIndexNumber: '990301PCM0012024' };
const CLR = { applicantId: APPLICANT_ID, campaignCode: 'RDF-2026-A', category: 'GENERAL_ENLISTMENT' as const, clearanceCertificateNumber: 'S9900000000013ZZL' };

test('each check goes to its own sibling under the system token, with exactly the allowlisted fields', async () => {
  const seen: Seen[] = [];
  assert.deepEqual(await gatewayFor(200, { outcome: 'PASSED' }, seen).education(EDU), { kind: 'ANSWER', outcome: 'PASSED' });
  assert.deepEqual(await gatewayFor(200, { outcome: 'VERIFIED' }, seen).clearance(CLR), { kind: 'ANSWER', outcome: 'VERIFIED' });
  assert.equal(seen[0]?.url, 'http://elig.test/v1/eligibility/education-precheck');
  assert.equal(seen[1]?.url, 'http://vet.test/v1/clearance/precheck');
  assert.ok(seen.every((s) => s.auth === 'Bearer test-system-token'));
  assert.deepEqual(seen[0]?.body, EDU);
  assert.deepEqual(seen[1]?.body, CLR);
});

test('asked without a number, the number is absent on the wire and the requirement answer crosses', async () => {
  const seen: Seen[] = [];
  assert.deepEqual(await gatewayFor(200, { outcome: 'NOT_REQUIRED' }, seen).clearance({ ...CLR, clearanceCertificateNumber: null }), { kind: 'ANSWER', outcome: 'NOT_REQUIRED' });
  assert.equal('clearanceCertificateNumber' in (seen[0]?.body ?? {}), false);
});

test('an outcome outside the closed list, or extra fields, never reach the citizen', async () => {
  await assert.rejects(gatewayFor(200, { outcome: 'SCHOOL_NAME_IS_X' }).education(EDU), UpstreamUnavailableError);
  // A check's codes are not the other check's.
  await assert.rejects(gatewayFor(200, { outcome: 'VERIFIED' }).education(EDU), UpstreamUnavailableError);
  assert.deepEqual(await gatewayFor(200, { outcome: 'NOT_MATCHED', holderName: 'leak' }).clearance(CLR), { kind: 'ANSWER', outcome: 'NOT_MATCHED' });
});

test('a registry outage is REGISTRY_UNAVAILABLE; any other failure is an outage of the hop, never a verdict', async () => {
  assert.deepEqual(await gatewayFor(503, { error: 'NESA_UNAVAILABLE' }).education(EDU), { kind: 'REGISTRY_UNAVAILABLE' });
  assert.deepEqual(await gatewayFor(503, { error: 'IREMBO_UNAVAILABLE' }).clearance(CLR), { kind: 'REGISTRY_UNAVAILABLE' });
  for (const [status, body] of [[503, { error: 'ELIGIBILITY_STORE_UNAVAILABLE' }], [500, {}], [404, { status: 'APPLICANT_NOT_FOUND' }], [401, {}]] as const) {
    await assert.rejects(gatewayFor(status, body).education(EDU), UpstreamUnavailableError, String(status));
  }
});

test('the closed refusals: campaign not open, not applicable', () => {
  assert.deepEqual(readPrecheckAnswer(409, { status: 'CAMPAIGN_NOT_OPEN' }, EDUCATION_PRECHECK_OUTCOMES), { kind: 'CAMPAIGN_NOT_OPEN' });
  assert.deepEqual(readPrecheckAnswer(409, { status: 'NESA_NOT_APPLICABLE' }, EDUCATION_PRECHECK_OUTCOMES), { kind: 'NOT_APPLICABLE' });
  assert.equal(readPrecheckAnswer(409, { status: 'IDENTITY_NOT_VERIFIED' }, CLEARANCE_PRECHECK_OUTCOMES), null);
  // The certificate flow is off (RIB-hash mode): the vetting service has no such route.
  assert.deepEqual(readPrecheckAnswer(404, { error: 'NOT_FOUND', detail: 'No route' }, CLEARANCE_PRECHECK_OUTCOMES), { kind: 'NOT_APPLICABLE' });
  assert.equal(readPrecheckAnswer(404, { status: 'APPLICANT_NOT_FOUND' }, CLEARANCE_PRECHECK_OUTCOMES), null);
});

test('the wire: one closed shape per result', () => {
  assert.deepEqual(precheckResult({ kind: 'ANSWER', outcome: 'PASSED' }), { status: 200, body: { outcome: 'PASSED' } });
  assert.deepEqual(precheckResult({ kind: 'CAMPAIGN_NOT_OPEN' }), { status: 409, body: { status: 'CAMPAIGN_NOT_OPEN' } });
  assert.deepEqual(precheckResult({ kind: 'REGISTRY_UNAVAILABLE' }), { status: 503, body: { status: 'REGISTRY_UNAVAILABLE' } });
});

test('config: optional in development, required in production', () => {
  assert.deepEqual(loadPrecheckConfig({}), { eligibilityBaseUrl: null, vettingBaseUrl: null });
  assert.throws(() => loadPrecheckConfig({ NODE_ENV: 'production', ELIGIBILITY_SERVICE_BASE_URL: 'http://e.test' }), /required in production/);
  assert.deepEqual(
    loadPrecheckConfig({ NODE_ENV: 'production', ELIGIBILITY_SERVICE_BASE_URL: 'http://e.test', BACKGROUND_VETTING_SERVICE_BASE_URL: 'http://v.test' }),
    { eligibilityBaseUrl: 'http://e.test', vettingBaseUrl: 'http://v.test' },
  );
});
