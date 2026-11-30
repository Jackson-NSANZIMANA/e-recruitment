// ══════════════════════════════════════════════════════════════════
// eligibility-service — LIVE selfcheck: the campaign policy the pre-submission NESA
// check reads (PgCampaignPolicyReader.findOpenCampaignPolicy), on the real
// schema and RLS, as usrp_system_service. Synthetic rows only; cleaned up.
//
//   • an open v2 campaign → its parsed v2 policy and age reference date (what a submission would pin);
//   • an open v1 campaign → OPEN, policy null (the engine constants govern, as after submission);
//   • the wrong category, a closed window, an unknown code → NOT_OPEN.
// ══════════════════════════════════════════════════════════════════

import postgres from 'postgres';
import { sql } from '@usrp/shared-database';
import { PgCampaignPolicyReader } from '../src/adapters/campaign-policy.pg-reader.js';

const ADMIN_URL = process.env['ADMIN_DATABASE_URL'] ?? 'postgresql://usrp_admin:usrp_dev_password@localhost:5432/usrp_db';
const admin = postgres(ADMIN_URL, { onnotice: () => {} });

const OPEN_V2 = 'c9000000-0000-4000-8000-0000000000c1';
const OPEN_V1 = 'c9000000-0000-4000-8000-0000000000c2';
const CLOSED = 'c9000000-0000-4000-8000-0000000000c3';
const CAMPAIGNS = [OPEN_V2, OPEN_V1, CLOSED];
const POLICY_V2 = 'c9000000-0000-4000-8000-0000000000d1';
const POLICY_V1 = 'c9000000-0000-4000-8000-0000000000d2';
const OFFICER = 'c9000000-0000-4000-8000-00000000ff01';
const CLEARANCE = { allowedCertificateCodes: ['NEW_CRIMINAL_RECORD_CLEARANCE_CERTIFICATE'], noRecordCertificateCodes: [], validityDays: 184 };
/** A complete, well-formed v2 category (rls/0041), as the campaign studio stores it. */
const V2 = {
  schemaVersion: 2,
  ageBands: [{ qualifications: ['A_LEVEL_A2'], minimumAge: 18, maximumAge: 25 }],
  educationAlternatives: [{ level: 'A_LEVEL_A2' }],
  minimumSciencePercent: null,
  conviction: { rule: 'NEVER_CONVICTED', notUnderProsecution: false },
  documents: [{ type: 'NATIONAL_ID', satisfaction: 'REGISTRY_VERIFIED', notarised: false }],
  clearance: CLEARANCE,
};

let failures = 0;
function check(label: string, condition: boolean, detail = ''): void {
  if (condition) console.log(`  ✓ ${label}`);
  else { failures += 1; console.error(`  ✗ ${label}${detail ? ` — ${detail}` : ''}`); }
}

async function cleanup(): Promise<void> {
  await admin.begin(async (tx) => {
    await tx`SET LOCAL session_replication_role = replica`;
    await tx`UPDATE public_core.recruitment_campaigns SET current_policy_version_id = NULL WHERE id IN ${tx(CAMPAIGNS)}`;
    await tx`DELETE FROM public_core.campaign_policy_versions WHERE id IN ${tx([POLICY_V2, POLICY_V1])}`;
    await tx`DELETE FROM public_core.recruitment_campaigns WHERE id IN ${tx(CAMPAIGNS)}`;
  });
}

async function seed(): Promise<void> {
  await admin.begin(async (tx) => {
    // Synthetic campaigns straight into REGISTRATION_OPEN (and one already closed): the lifecycle guards are
    // bypassed for this transaction only, as the other live selfchecks do.
    await tx`SET LOCAL session_replication_role = replica`;
    const rows: [string, string, string, string][] = [
      [OPEN_V2, 'PRECHECK-EDU-V2', "now() - interval '1 day'", "now() + interval '30 days'"],
      [OPEN_V1, 'PRECHECK-EDU-V1', "now() - interval '1 day'", "now() + interval '30 days'"],
      [CLOSED, 'PRECHECK-EDU-CLOSED', "now() - interval '30 days'", "now() - interval '1 day'"],
    ];
    for (const [id, code, opens, closes] of rows) {
      await tx.unsafe(
        `INSERT INTO public_core.recruitment_campaigns
           (id, public_code, campaign_label, agency, status, target_categories,
            registration_opens_at, registration_closes_at, examination_start_date, examination_end_date, examination_reporting_hour)
         VALUES ($1, $2, $3, 'RDF', 'REGISTRATION_OPEN', $4, ${opens}, ${closes}, '2026-12-01', '2026-12-10', 7)`,
        [id, code, `precheck reader ${code}`, JSON.stringify(['GENERAL_ENLISTMENT'])],
      );
    }
    const documents: [string, string, unknown][] = [
      [POLICY_V2, OPEN_V2, { GENERAL_ENLISTMENT: { requiredDocumentTypes: ['NATIONAL_ID', 'NON_CONVICTION_CERTIFICATE'], age: { referenceDate: '2026-12-31' }, v2: V2 } }],
      [POLICY_V1, OPEN_V1, { GENERAL_ENLISTMENT: { requiredDocumentTypes: ['NATIONAL_ID'] } }],
    ];
    for (const [id, campaign, document] of documents) {
      await tx`
        INSERT INTO public_core.campaign_policy_versions
          (id, campaign_id, agency, version_number, policy_document, policy_hash, hash_version, legal_basis_code, legal_basis_reference, created_by)
        VALUES (${id}, ${campaign}, 'RDF', 1, ${tx.json(document as never)}, ${'f'.repeat(64)}, 1, 'TEST', 'selfcheck', ${OFFICER})`;
      await tx`UPDATE public_core.recruitment_campaigns SET current_policy_version_id = ${id} WHERE id = ${campaign}`;
    }
  });
}

async function main(): Promise<void> {
  console.log('\n══ eligibility-service: the campaign policy the pre-submission NESA check reads (live)');
  await cleanup();
  await seed();
  const reader = new PgCampaignPolicyReader();
  try {
    const v2 = await reader.findOpenCampaignPolicy('PRECHECK-EDU-V2', 'GENERAL_ENLISTMENT');
    check('an open v2 campaign answers its parsed policy and age reference date',
      v2.kind === 'OPEN' && v2.policy !== null && v2.policy.referenceDate === '2026-12-31' && v2.policy.v2.clearance?.validityDays === 184, JSON.stringify(v2));
    const v1 = await reader.findOpenCampaignPolicy('PRECHECK-EDU-V1', 'GENERAL_ENLISTMENT');
    check('an open v1 campaign is OPEN with no policy (the engine constants govern)', v1.kind === 'OPEN' && v1.policy === null, JSON.stringify(v1));
    check('another category of the same campaign is NOT_OPEN', (await reader.findOpenCampaignPolicy('PRECHECK-EDU-V2', 'CADET_OFFICER')).kind === 'NOT_OPEN');
    check('a closed registration window is NOT_OPEN', (await reader.findOpenCampaignPolicy('PRECHECK-EDU-CLOSED', 'GENERAL_ENLISTMENT')).kind === 'NOT_OPEN');
    check('an unknown code is NOT_OPEN', (await reader.findOpenCampaignPolicy('NO-SUCH-CODE', 'GENERAL_ENLISTMENT')).kind === 'NOT_OPEN');
  } finally {
    await cleanup();
    await admin.end();
    await sql.end();
  }
  if (failures > 0) {
    console.error(`\n✗ ${String(failures)} check(s) failed`);
    process.exit(1);
  }
  console.log('\n✓ all checks passed');
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
