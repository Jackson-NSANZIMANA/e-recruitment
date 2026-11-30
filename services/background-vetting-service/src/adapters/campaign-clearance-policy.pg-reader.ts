// ══════════════════════════════════════════════════════════════════
// background-vetting-service — CampaignClearancePolicyReader (PostgreSQL)
//
// Read as usrp_system_service. The open-campaign rule is application-service's
// (campaign.pg-reader findOpenCampaignByCode) and the clearance block is the one
// it pins (clearance-attach.pg-repository), read here the same way, so the check
// before submitting and the verification after it judge with the same values.
// ══════════════════════════════════════════════════════════════════

import { sql } from '@usrp/shared-database';
import { CATEGORY_TO_AGENCY, REQUIRED_DOCUMENTS, type ApplicationCategory } from '@usrp/shared-types';
import type { CampaignClearancePolicyReader, CampaignClearanceValues, OpenCampaignClearance } from '../ports/campaign-clearance-policy.reader.js';

const SYSTEM_ROLE = 'usrp_system_service';

/** Thrown when the campaign store cannot be read: an infrastructure fault, never an answer about the citizen. */
export class CampaignPolicyReadError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'CampaignPolicyReadError';
  }
}

/** PURE. The clearance block of a stored v2 category, or null (no block, or not in the expected shape). */
export function readClearanceValues(block: unknown): CampaignClearanceValues | null {
  if (block === null || typeof block !== 'object') return null;
  const b = block as Record<string, unknown>;
  const strings = (v: unknown): string[] | null => (Array.isArray(v) && v.every((x) => typeof x === 'string') ? v : null);
  const allowed = strings(b['allowedCertificateCodes']);
  const noRecord = strings(b['noRecordCertificateCodes']);
  const days = b['validityDays'];
  if (allowed === null || noRecord === null || typeof days !== 'number') return null;
  return { allowedCertificateCodes: allowed, noRecordCertificateCodes: noRecord, validityDays: days };
}

const CERTIFICATE = 'NON_CONVICTION_CERTIFICATE';

/**
 * PURE. Does the category ask the citizen for a criminal-record certificate? The campaign's own list when it
 * is a JSON array of strings, else the ground-truth table: the resolution application-service's checklist
 * applies (resolveRequiredDocuments), so the wizard asks for a certificate exactly when the checklist will.
 */
export function certificateRequired(category: ApplicationCategory, policyRequired: unknown): boolean {
  const list = Array.isArray(policyRequired) && policyRequired.every((v) => typeof v === 'string')
    ? (policyRequired as readonly string[])
    : ((REQUIRED_DOCUMENTS as Readonly<Record<string, readonly string[]>>)[category] ?? []);
  return list.includes(CERTIFICATE);
}

export class PgCampaignClearancePolicyReader implements CampaignClearancePolicyReader {
  async findOpenCampaignClearance(campaignCode: string, category: ApplicationCategory): Promise<OpenCampaignClearance> {
    const agency = CATEGORY_TO_AGENCY.get(category);
    if (agency === undefined) return { kind: 'NOT_OPEN' };
    try {
      return await sql.begin(async (tx) => {
        await tx`SET LOCAL ROLE ${sql(SYSTEM_ROLE)}`;
        const rows = await tx<{ block: unknown; required: unknown }[]>`
          SELECT pv.policy_document -> ${category} -> 'v2' -> 'clearance' AS block,
                 pv.policy_document -> ${category} -> 'requiredDocumentTypes' AS required
          FROM public_core.recruitment_campaigns c
          LEFT JOIN public_core.campaign_policy_versions pv ON pv.id = c.current_policy_version_id
          WHERE c.public_code = ${campaignCode}
            AND c.agency = ${agency}::public_core.agency
            AND c.status = 'REGISTRATION_OPEN'
            AND c.registration_opens_at <= now()
            AND c.registration_closes_at > now()
            AND jsonb_exists(c.target_categories::jsonb, ${category})
          LIMIT 1
        `;
        const row = rows[0];
        if (row === undefined) return { kind: 'NOT_OPEN' };
        return { kind: 'OPEN', certificateRequired: certificateRequired(category, row.required), values: readClearanceValues(row.block) };
      });
    } catch (cause) {
      throw new CampaignPolicyReadError('Could not read the campaign clearance policy.', { cause });
    }
  }
}
