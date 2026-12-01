// The Irembo certificate check BEFORE submission: the irembo-certificates
// simulator in-process, the authoritative ordered checks, the campaign's clearance
// values, and nothing recorded. Synthetic population only, no infra.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSandboxServer, DEFAULT_PROFILES, Population, silentLog, DEV_G2G_CLIENT_TOKEN } from '@usrp/g2g-sandbox';
import {
  ClearanceRegistryUnavailableError,
  HttpIremboCertificateTransport,
  IremboCertificateGateway,
  PrecheckClearanceCertificateService,
  kigaliToday,
  mapIremboCertificate,
  mapPrecheckOutcome,
  readClearanceValues,
  certificateRequired,
  type ApplicantIdentityReader,
  type CampaignClearancePolicyReader,
  type ClearancePolicy,
  type OpenCampaignClearance,
  type PrecheckClearanceOutcome,
} from '../src/index.js';

const REFERENCE = new Date(Date.UTC(2026, 9, 25, 10));
const pop = new Population({ seed: 5, size: 10, referenceDate: new Date(Date.UTC(2026, 9, 25)) });
const GENEROUS = Object.fromEntries(Object.entries(DEFAULT_PROFILES).map(([k, v]) => [k, { ...v, bucketCapacity: 10_000 }])) as typeof DEFAULT_PROFILES;
const NO_RECORD = 'SANDBOX_PLACEHOLDER_CRIMINAL_NO_RECORD';
const EXTRACT = 'SANDBOX_PLACEHOLDER_CRIMINAL_RECORD_EXTRACT';
const CONFIGURED: ClearancePolicy = { allowedTypes: new Set([NO_RECORD, EXTRACT]), noRecordTypes: new Set([NO_RECORD]), validityDays: 90 };
const APPLICANT = '00000000-0000-4000-8000-000000000002';

const readerFor = (persona: string | null, status: 'VERIFIED' | 'PENDING' = 'VERIFIED'): ApplicantIdentityReader => ({
  findBindingSubjectById: async () => {
    if (persona === null) return null;
    const c = pop.persona(persona);
    return { identityStatus: status, fullName: `${c.surname} ${c.forename}`, dateOfBirth: c.dateOfBirth, sex: c.sex, nationalIdHint: `${c.nid.slice(0, 4)}${c.nid.slice(12)}` };
  },
});
const numberOf = (persona: string): string => pop.persona(persona).certificates[0]?.applicationNumber ?? '';

interface Calls { campaign: number }

async function withService(
  run: (check: (persona: string | null, number: string | null, opts?: { campaign?: OpenCampaignClearance; status?: 'VERIFIED' | 'PENDING' }) => Promise<PrecheckClearanceOutcome>, calls: Calls) => Promise<void>,
): Promise<void> {
  const server = await createSandboxServer({
    world: { population: pop, overlay: null, overlays: new Map(), live: null, now: () => new Date(), log: silentLog, clientTokens: new Set([DEV_G2G_CLIENT_TOKEN]) },
    environment: 'development', port: 0, host: '127.0.0.1', latencyScale: 0, timeoutHoldMs: 100, profiles: GENEROUS,
  });
  const calls: Calls = { campaign: 0 };
  try {
    const gateway = new IremboCertificateGateway({ transport: new HttpIremboCertificateTransport({ baseUrl: server.url, clientToken: DEV_G2G_CLIENT_TOKEN, timeoutMs: 2_000 }), env: { NODE_ENV: 'development' } });
    await run(async (persona, number, opts = {}) => {
      const campaignReader: CampaignClearancePolicyReader = {
        findOpenCampaignClearance: async () => { calls.campaign += 1; return opts.campaign ?? { kind: 'OPEN', certificateRequired: true, values: null }; },
      };
      const service = new PrecheckClearanceCertificateService({ gateway, identityReader: readerFor(persona, opts.status), campaignReader, policy: CONFIGURED, clock: () => REFERENCE });
      return service.precheck({ applicantId: APPLICANT, campaignCode: 'RDF-2026-A', category: 'GENERAL_ENLISTMENT', clearanceCertificateNumber: number });
    }, calls);
  } finally {
    await server.stop();
  }
}

test('the authoritative outcomes, as the citizen sees them before submitting', async () => {
  await withService(async (check) => {
    assert.deepEqual(await check('P-CLEARANCE-VALID', numberOf('P-CLEARANCE-VALID')), { kind: 'VERIFIED' });
    // Spaces, hyphens and case are forgiven, as after submission.
    assert.deepEqual(await check('P-CLEARANCE-VALID', ` ${numberOf('P-CLEARANCE-VALID').toLowerCase()} `), { kind: 'VERIFIED' });
    assert.deepEqual(await check('P-CLEARANCE-CONVICTION', numberOf('P-CLEARANCE-CONVICTION')), { kind: 'VERIFIED_CONTENT_REVIEW' });
    assert.deepEqual(await check('P-CLEARANCE-WRONG-TYPE', numberOf('P-CLEARANCE-WRONG-TYPE')), { kind: 'WRONG_TYPE' });
    assert.deepEqual(await check('P-CLEARANCE-EXPIRED', numberOf('P-CLEARANCE-EXPIRED')), { kind: 'EXPIRED' });
    assert.deepEqual(await check('P-CLEARANCE-NAME-PARTIAL', numberOf('P-CLEARANCE-NAME-PARTIAL')), { kind: 'REVIEW_REQUIRED' });
  });
});

test('no such certificate and someone else\'s certificate give the SAME answer (no existence oracle)', async () => {
  await withService(async (check) => {
    const missing = await check('P-CLEARANCE-VALID', 'S990000000000ZZZZ');
    assert.deepEqual(missing, { kind: 'NOT_MATCHED' });
    for (const other of ['P-CLEARANCE-WRONG-TYPE', 'P-CLEARANCE-EXPIRED', 'P-CLEARANCE-CONVICTION']) {
      assert.deepEqual(await check('P-CLEARANCE-VALID', numberOf(other)), missing, other);
    }
    for (const p of ['P-CLEARANCE-NAME-MISMATCH', 'P-CLEARANCE-DOB-MISMATCH']) assert.deepEqual(await check(p, numberOf(p)), missing, p);
  });
});

test('the campaign\'s printed clearance values govern, as they do after submission', async () => {
  await withService(async (check) => {
    // A campaign whose policy has no distinct no-record type: an officer reads every certificate.
    const everyoneRead: OpenCampaignClearance = { kind: 'OPEN', certificateRequired: true, values: { allowedCertificateCodes: [NO_RECORD, EXTRACT], noRecordCertificateCodes: [], validityDays: 90 } };
    assert.deepEqual(await check('P-CLEARANCE-VALID', numberOf('P-CLEARANCE-VALID'), { campaign: everyoneRead }), { kind: 'VERIFIED_CONTENT_REVIEW' });
    // A campaign that accepts only the no-record type refuses an extract.
    const noRecordOnly: OpenCampaignClearance = { kind: 'OPEN', certificateRequired: true, values: { allowedCertificateCodes: [NO_RECORD], noRecordCertificateCodes: [NO_RECORD], validityDays: 90 } };
    assert.deepEqual(await check('P-CLEARANCE-CONVICTION', numberOf('P-CLEARANCE-CONVICTION'), { campaign: noRecordOnly }), { kind: 'WRONG_TYPE' });
  });
});

test('refusals come before the registry: unknown or unverified applicant, closed campaign, malformed number', async () => {
  await withService(async (check, calls) => {
    assert.deepEqual(await check(null, numberOf('P-CLEARANCE-VALID')), { kind: 'APPLICANT_NOT_FOUND' });
    assert.deepEqual(await check('P-CLEARANCE-VALID', numberOf('P-CLEARANCE-VALID'), { status: 'PENDING' }), { kind: 'IDENTITY_NOT_VERIFIED' });
    assert.equal(calls.campaign, 0);
    assert.deepEqual(await check('P-CLEARANCE-VALID', numberOf('P-CLEARANCE-VALID'), { campaign: { kind: 'NOT_OPEN' } }), { kind: 'CAMPAIGN_NOT_OPEN' });
    assert.deepEqual(await check('P-CLEARANCE-VALID', 'not a number'), { kind: 'MALFORMED' });
  });
});

test('asked without a number: only whether this campaign asks this category for a certificate', async () => {
  await withService(async (check) => {
    assert.deepEqual(await check('P-CLEARANCE-VALID', null), { kind: 'REQUIRED' });
    const agencyCheck: OpenCampaignClearance = { kind: 'OPEN', certificateRequired: false, values: null };
    assert.deepEqual(await check('P-CLEARANCE-VALID', null, { campaign: agencyCheck }), { kind: 'NOT_REQUIRED' });
    // A number for a campaign that asks none is never sent to Irembo: an outage persona would otherwise throw.
    assert.deepEqual(await check('P-CLEARANCE-503', numberOf('P-CLEARANCE-503'), { campaign: agencyCheck }), { kind: 'NOT_REQUIRED' });
  });
});

test('certificate required: the campaign list when it is one, else the ground-truth table (as the checklist resolves it)', () => {
  assert.equal(certificateRequired('BASIC_POLICE_COURSE', ['NATIONAL_ID', 'GOOD_CONDUCT_CERTIFICATE']), false);
  assert.equal(certificateRequired('GENERAL_ENLISTMENT', ['NATIONAL_ID', 'NON_CONVICTION_CERTIFICATE']), true);
  // Not a list of strings: the policy says nothing, the table governs.
  assert.equal(certificateRequired('GENERAL_ENLISTMENT', 'NON_CONVICTION_CERTIFICATE'), certificateRequired('GENERAL_ENLISTMENT', undefined));
  assert.equal(certificateRequired('GENERAL_ENLISTMENT', [1, 2]), certificateRequired('GENERAL_ENLISTMENT', null));
});

test('a registry outage is never an answer about the citizen: it throws', async () => {
  await withService(async (check) => {
    for (const p of ['P-CLEARANCE-429', 'P-CLEARANCE-503', 'P-CLEARANCE-STATUS-FALSE']) {
      await assert.rejects(check(p, numberOf(p)), ClearanceRegistryUnavailableError, p);
    }
  });
});

test('a certificate Irembo says is no longer in force is NOT_VALID, and nothing else about it is read', async () => {
  // Irembo's answer for a lapsed certificate (ADR-048 §2.3 amendment): STATUS false, no holder details.
  const lapsed = mapIremboCertificate({ status: true, data: { STATUS: false, APPLICATION_CODE: NO_RECORD }, responseCode: '3104', message: 'Dosiye yabonetse', responseEncrypted: false, traceId: 't' });
  assert.ok(lapsed.kind === 'FOUND');
  const service = new PrecheckClearanceCertificateService({
    gateway: { verify: async () => ({ status: 'FOUND', requestId: 'r', certificate: lapsed.certificate }) },
    identityReader: readerFor('P-CLEARANCE-VALID'),
    campaignReader: { findOpenCampaignClearance: async () => ({ kind: 'OPEN', certificateRequired: true, values: null }) },
    policy: CONFIGURED,
    clock: () => REFERENCE,
  });
  assert.deepEqual(
    await service.precheck({ applicantId: APPLICANT, campaignCode: 'RDF-2026-A', category: 'GENERAL_ENLISTMENT', clearanceCertificateNumber: numberOf('P-CLEARANCE-VALID') }),
    { kind: 'NOT_VALID' },
  );
});

test('the reference date is today in Kigali (UTC+2), the date a submission made now carries', () => {
  assert.equal(kigaliToday(new Date('2026-10-25T21:59:59Z')), '2026-10-25');
  assert.equal(kigaliToday(new Date('2026-10-25T22:00:00Z')), '2026-10-26');
});

test('the campaign clearance block is read only in its exact shape', () => {
  assert.deepEqual(readClearanceValues({ allowedCertificateCodes: ['A'], noRecordCertificateCodes: [], validityDays: 184 }), { allowedCertificateCodes: ['A'], noRecordCertificateCodes: [], validityDays: 184 });
  for (const bad of [null, 'x', {}, { allowedCertificateCodes: ['A'], noRecordCertificateCodes: [1], validityDays: 1 }, { allowedCertificateCodes: ['A'], noRecordCertificateCodes: [], validityDays: '184' }]) {
    assert.equal(readClearanceValues(bad), null);
  }
});

test('the wire: citizen answers are 200 with a closed code and nothing else', () => {
  for (const kind of ['REQUIRED', 'NOT_REQUIRED', 'VERIFIED', 'VERIFIED_CONTENT_REVIEW', 'REVIEW_REQUIRED', 'MALFORMED', 'NOT_MATCHED', 'NOT_VALID', 'WRONG_TYPE', 'EXPIRED'] as const) {
    assert.deepEqual(mapPrecheckOutcome({ kind }), { status: 200, body: { outcome: kind } });
  }
  assert.equal(mapPrecheckOutcome({ kind: 'CAMPAIGN_NOT_OPEN' }).status, 409);
  assert.equal(mapPrecheckOutcome({ kind: 'APPLICANT_NOT_FOUND' }).status, 404);
});
