// The NESA check BEFORE submission: the authoritative rules (bind first, then
// publication, review, evaluation, campaign policy), recording nothing.
// Synthetic population only (the g2g-sandbox Population), no infra.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Population } from '@usrp/g2g-sandbox';
import type { ApplicationCategory } from '@usrp/shared-types';
import { mapSdmsResults } from '../src/adapters/nesa.sdms-mapping.js';
import { mapOutcome } from '../src/adapters/http/education-precheck.controller.js';
import { PrecheckNesaEducationService, type PrecheckNesaEducationOutcome } from '../src/application/precheck-nesa-education.service.js';
import { NesaUnavailableError, type NesaLookupResult } from '../src/domain/nesa.types.js';
import type { ApplicantBindingSubject, IdentityReader } from '../src/ports/identity-reader.js';
import type { CampaignPolicyReader, OpenCampaignPolicy } from '../src/ports/campaign-policy.reader.js';
import type { NesaGateway } from '../src/ports/nesa.gateway.js';

const pop = new Population({ seed: 5, size: 10, referenceDate: new Date(Date.UTC(2026, 9, 25)) });
const ASOF = new Date('2026-10-25T00:00:00Z');
const APPLICANT = '00000000-0000-4000-8000-000000000001';

function subjectOf(id: string): ApplicantBindingSubject {
  const c = pop.persona(id);
  return { identityStatus: 'VERIFIED', fullName: `${c.surname} ${c.forename}`, dateOfBirth: c.dateOfBirth, sex: c.sex, nationalIdHint: `${c.nid.slice(0, 4)}${c.nid.slice(12)}` };
}

function lookupOf(holderId: string): NesaLookupResult {
  const nesa = pop.persona(holderId).nesa;
  const mapped = mapSdmsResults(nesa, nesa?.studentIndexNumber ?? '');
  assert.ok(mapped.kind === 'FOUND');
  return { status: 'FOUND', nesaRequestId: 'req-1', results: mapped.results };
}

interface Rig {
  readonly service: PrecheckNesaEducationService;
  readonly calls: { lookups: number; policies: number };
}

function rig(opts: {
  subject?: ApplicantBindingSubject | null;
  lookup?: NesaLookupResult | Error;
  campaign?: OpenCampaignPolicy;
}): Rig {
  const calls = { lookups: 0, policies: 0 };
  const identityReader: IdentityReader = {
    findBindingSubjectById: async () => (opts.subject === undefined ? subjectOf('L-01') : opts.subject),
    findApplicantById: async () => { throw new Error('not used'); },
    findG2GSubjectById: async () => { throw new Error('not used'); },
  } as IdentityReader;
  const nesaGateway: NesaGateway = {
    lookupResults: async () => {
      calls.lookups += 1;
      const l = opts.lookup ?? lookupOf('L-01');
      if (l instanceof Error) throw l;
      return l;
    },
  };
  const policyReader: CampaignPolicyReader = {
    findPinnedPolicy: async () => { throw new Error('a precheck never reads an application'); },
    findOpenCampaignPolicy: async () => { calls.policies += 1; return opts.campaign ?? { kind: 'OPEN', policy: null }; },
  };
  return { service: new PrecheckNesaEducationService({ identityReader, nesaGateway, policyReader, clock: () => ASOF }), calls };
}

const run = (r: Rig, category: ApplicationCategory = 'GENERAL_ENLISTMENT'): Promise<PrecheckNesaEducationOutcome> =>
  r.service.precheck({ applicantId: APPLICANT, campaignCode: 'RDF-2026-A', category, nesaIndexNumber: '990301PCM0012024' });

test('own, published results that meet the requirement: PASSED', async () => {
  assert.deepEqual(await run(rig({})), { kind: 'PASSED' });
});

test('an index nobody holds and an index someone else holds give the SAME answer (no existence oracle)', async () => {
  const unknown = await run(rig({ lookup: { status: 'NOT_FOUND', nesaRequestId: 'req-2' } }));
  const someoneElses = await run(rig({ lookup: lookupOf('L-07') }));
  assert.deepEqual(unknown, { kind: 'NOT_MATCHED' });
  assert.deepEqual(someoneElses, unknown);
  assert.deepEqual(mapOutcome(unknown), mapOutcome(someoneElses));
});

test('a name or NID hint that does not match the holder is NOT_MATCHED', async () => {
  assert.deepEqual(await run(rig({ subject: subjectOf('P-NESA-NAME-MISMATCH'), lookup: lookupOf('P-NESA-NAME-MISMATCH') })), { kind: 'NOT_MATCHED' });
  assert.deepEqual(await run(rig({ subject: subjectOf('P-NESA-HINT-MISMATCH'), lookup: lookupOf('P-NESA-HINT-MISMATCH') })), { kind: 'NOT_MATCHED' });
});

test('unpublished results may go ahead; the check after submission repeats it', async () => {
  assert.deepEqual(await run(rig({ subject: subjectOf('P-NESA-UNPUBLISHED'), lookup: lookupOf('P-NESA-UNPUBLISHED') })), { kind: 'RESULTS_NOT_PUBLISHED' });
});

test('a partial name, malpractice or a non-PASS division is REVIEW_REQUIRED, never PASSED', async () => {
  assert.deepEqual(await run(rig({ subject: subjectOf('P-NESA-NAME-PARTIAL'), lookup: lookupOf('P-NESA-NAME-PARTIAL') })), { kind: 'REVIEW_REQUIRED' });
  assert.deepEqual(await run(rig({ subject: subjectOf('P-NESA-MALPRACTICE'), lookup: lookupOf('P-NESA-MALPRACTICE') })), { kind: 'REVIEW_REQUIRED' });
  const base = lookupOf('L-01');
  assert.ok(base.status === 'FOUND');
  assert.deepEqual(await run(rig({ lookup: { ...base, results: { ...base.results, division: 'FAIL' } } })), { kind: 'REVIEW_REQUIRED' });
});

test('the category rules apply: S3 meets RDF general enlistment, not the police course; the UR science bar holds', async () => {
  const s3 = { subject: subjectOf('P-S3-ONLY'), lookup: lookupOf('P-S3-ONLY') };
  assert.deepEqual(await run(rig(s3), 'GENERAL_ENLISTMENT'), { kind: 'PASSED' });
  assert.deepEqual(await run(rig(s3), 'BASIC_POLICE_COURSE'), { kind: 'REQUIREMENT_NOT_MET' });
  assert.deepEqual(await run(rig({ subject: subjectOf('P-ELIG-UR-SCI70'), lookup: lookupOf('P-ELIG-UR-SCI70') }), 'OFFICER_FOUR_YEAR_UR'), { kind: 'PASSED' });
  assert.deepEqual(await run(rig({ subject: subjectOf('P-UR-SCI-69'), lookup: lookupOf('P-UR-SCI-69') }), 'OFFICER_FOUR_YEAR_UR'), { kind: 'REQUIREMENT_NOT_MET' });
});

test('a campaign that is not open is refused before the registry is called', async () => {
  const r = rig({ campaign: { kind: 'NOT_OPEN' } });
  assert.deepEqual(await run(r), { kind: 'CAMPAIGN_NOT_OPEN' });
  assert.equal(r.calls.lookups, 0);
});

test('identity first: unknown or unverified applicants are refused before the registry is called', async () => {
  const missing = rig({ subject: null });
  assert.deepEqual(await run(missing), { kind: 'APPLICANT_NOT_FOUND' });
  const pending = rig({ subject: { ...subjectOf('L-01'), identityStatus: 'PENDING' } });
  assert.deepEqual(await run(pending), { kind: 'IDENTITY_NOT_VERIFIED' });
  assert.equal(missing.calls.lookups + pending.calls.lookups, 0);
});

test('a degree category is not on the NESA path', async () => {
  const r = rig({});
  assert.deepEqual(await run(r, 'RESERVE_FORCE_UNIVERSITY'), { kind: 'NOT_APPLICABLE' });
  assert.equal(r.calls.lookups + r.calls.policies, 0);
});

test('a registry fault is never an answer about the citizen: it throws', async () => {
  await assert.rejects(run(rig({ lookup: new NesaUnavailableError('down') })), NesaUnavailableError);
});

test('the wire: citizen answers are 200 with a closed code and nothing else', () => {
  for (const kind of ['PASSED', 'REVIEW_REQUIRED', 'RESULTS_NOT_PUBLISHED', 'NOT_MATCHED', 'REQUIREMENT_NOT_MET'] as const) {
    assert.deepEqual(mapOutcome({ kind }), { status: 200, body: { outcome: kind } });
  }
  assert.equal(mapOutcome({ kind: 'CAMPAIGN_NOT_OPEN' }).status, 409);
  assert.equal(mapOutcome({ kind: 'APPLICANT_NOT_FOUND' }).status, 404);
});
