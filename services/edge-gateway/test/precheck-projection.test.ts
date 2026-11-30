// The wizard's checks before submission, at the browser boundary: only a closed
// code for THAT check crosses; an outage names the registry; nothing else leaks.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CLEARANCE_PRECHECK_OUTCOMES, EDUCATION_PRECHECK_OUTCOMES, projectPrecheckAnswer } from '../src/adapters/http/precheck.controller.js';
import { edgeOperation } from '../src/index.js';

test('a closed outcome crosses alone; extra fields are dropped', () => {
  assert.deepEqual(projectPrecheckAnswer(200, { outcome: 'PASSED', school: 'X' }, EDUCATION_PRECHECK_OUTCOMES, 'NESA'), { status: 200, body: { outcome: 'PASSED' } });
  assert.deepEqual(projectPrecheckAnswer(200, { outcome: 'VERIFIED_CONTENT_REVIEW' }, CLEARANCE_PRECHECK_OUTCOMES, 'IREMBO'), { status: 200, body: { outcome: 'VERIFIED_CONTENT_REVIEW' } });
});

test('an outcome that is not this check\'s, or no outcome, is a contract break, never relayed', () => {
  for (const body of [{ outcome: 'VERIFIED' }, { outcome: 'passed' }, {}, null, 'PASSED']) {
    assert.deepEqual(projectPrecheckAnswer(200, body, EDUCATION_PRECHECK_OUTCOMES, 'NESA'), { status: 502, body: { error: 'UPSTREAM_CONTRACT_MISMATCH' } });
  }
});

test('refusals and outages keep their meaning; the registry is named by the check', () => {
  assert.deepEqual(projectPrecheckAnswer(409, { status: 'CAMPAIGN_NOT_OPEN' }, EDUCATION_PRECHECK_OUTCOMES, 'NESA'), { status: 409, body: { error: 'CAMPAIGN_NOT_OPEN' } });
  assert.deepEqual(projectPrecheckAnswer(409, { status: 'NOT_APPLICABLE' }, EDUCATION_PRECHECK_OUTCOMES, 'NESA'), { status: 409, body: { error: 'NOT_APPLICABLE' } });
  assert.deepEqual(projectPrecheckAnswer(503, { status: 'REGISTRY_UNAVAILABLE' }, EDUCATION_PRECHECK_OUTCOMES, 'NESA'), { status: 503, body: { error: 'NESA_UNAVAILABLE' } });
  assert.deepEqual(projectPrecheckAnswer(503, { status: 'REGISTRY_UNAVAILABLE' }, CLEARANCE_PRECHECK_OUTCOMES, 'IREMBO'), { status: 503, body: { error: 'IREMBO_UNAVAILABLE' } });
  assert.deepEqual(projectPrecheckAnswer(503, { status: 'PRECHECK_UNAVAILABLE' }, CLEARANCE_PRECHECK_OUTCOMES, 'IREMBO'), { status: 503, body: { error: 'UPSTREAM_UNAVAILABLE' } });
  assert.deepEqual(projectPrecheckAnswer(401, {}, CLEARANCE_PRECHECK_OUTCOMES, 'IREMBO'), { status: 401, body: { reason: 'revoked' } });
  assert.equal(projectPrecheckAnswer(409, { status: 'IDENTITY_NOT_VERIFIED' }, CLEARANCE_PRECHECK_OUTCOMES, 'IREMBO').status, 502);
});

test('both are applicant-session, CSRF-protected, and never retried by the edge', () => {
  for (const id of ['precheckMyEducation', 'precheckMyClearance'] as const) {
    const op = edgeOperation(id);
    assert.equal(op.session, 'applicant');
    assert.equal(op.csrf, true);
    assert.equal(op.retryOnG2G, false);
    assert.equal(op.publicAllowlist, false);
  }
});
