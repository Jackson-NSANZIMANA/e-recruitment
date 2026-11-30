// ══════════════════════════════════════════════════════════════════
// eligibility-service — Check a NESA index BEFORE the application is submitted
//
// The wizard asks for the examination index; this answers, while the citizen
// is still on that step, whether the results behind it are THEIRS and meet
// what the chosen campaign asks for. It runs the very rules the authoritative
// check runs after submission (verify-nesa-education.service.ts): the same
// registry lookup, the same binding to the NIDA identity BEFORE anything is
// evaluated (ADR-048 §2.2), the same academic rules, the same campaign policy
// (the version a submission would pin now). So the answer here and the verdict
// after submission cannot disagree, except when the registry itself changes.
//
// It DECIDES NOTHING and RECORDS NOTHING: no event, no audit entry, no row.
// The application's academic status is still written only by the check after
// submission. Closed codes only; no school, score, name or date leaves here.
//
// NOT_MATCHED covers both "no such index" and "an index whose results are
// someone else's": telling the two apart would let anyone signed in learn
// whether another person's index exists. The citizen's remedy is the same:
// check the number.
// ══════════════════════════════════════════════════════════════════

import { EDUCATION_REQUIREMENTS, type ApplicationCategory } from '@usrp/shared-types';
import type { IdentityReader } from '../ports/identity-reader.js';
import type { NesaGateway } from '../ports/nesa.gateway.js';
import type { CampaignPolicyReader } from '../ports/campaign-policy.reader.js';
import { evaluateNesaEducation } from '../domain/education-rules.js';
import { decideNesaGate } from '../domain/nesa-binding.js';
import { applyPolicyV2Education } from '../domain/policy-v2-gates.js';

export interface PrecheckNesaEducationCommand {
  readonly applicantId: string;
  /** The PUBLIC code of the campaign chosen in the wizard (ADR-030). */
  readonly campaignCode: string;
  readonly category: ApplicationCategory;
  readonly nesaIndexNumber: string;
}

export type PrecheckNesaEducationOutcome =
  /** Theirs, published, and it meets the campaign's requirements. */
  | { readonly kind: 'PASSED' }
  /** Found and not someone else's, but an officer must look before it counts (a partial name match, malpractice, a division other than PASS, an unknown level). Submission may go ahead: the check after submission puts it in the officer's queue, as it always has. */
  | { readonly kind: 'REVIEW_REQUIRED' }
  /** The results are not published yet; the check after submission repeats it. Submission may go ahead. */
  | { readonly kind: 'RESULTS_NOT_PUBLISHED' }
  /** No results under this index for this person (not found, or not theirs). The number must be corrected. */
  | { readonly kind: 'NOT_MATCHED' }
  /** Theirs, but the level or marks do not meet what this campaign (or the category) requires. */
  | { readonly kind: 'REQUIREMENT_NOT_MET' }
  /** The category is on the HEC degree path, not NESA. */
  | { readonly kind: 'NOT_APPLICABLE' }
  /** No campaign with that code is open for this category now. */
  | { readonly kind: 'CAMPAIGN_NOT_OPEN' }
  | { readonly kind: 'APPLICANT_NOT_FOUND' }
  | { readonly kind: 'IDENTITY_NOT_VERIFIED' };

export interface PrecheckNesaEducationDeps {
  readonly identityReader: IdentityReader;
  readonly nesaGateway: NesaGateway;
  readonly policyReader: CampaignPolicyReader;
  /** Injectable clock for deterministic tests; defaults to real time. */
  readonly clock?: () => Date;
}

export class PrecheckNesaEducationService {
  constructor(private readonly deps: PrecheckNesaEducationDeps) {}

  /** Business answers are return values; a registry or store fault THROWS (NesaUnavailableError, EligibilityReadError). */
  async precheck(command: PrecheckNesaEducationCommand): Promise<PrecheckNesaEducationOutcome> {
    if (!EDUCATION_REQUIREMENTS[command.category].nesaVerificationRequired) return { kind: 'NOT_APPLICABLE' };

    const applicant = await this.deps.identityReader.findBindingSubjectById(command.applicantId);
    if (applicant === null) return { kind: 'APPLICANT_NOT_FOUND' };
    if (applicant.identityStatus !== 'VERIFIED') return { kind: 'IDENTITY_NOT_VERIFIED' };

    const campaign = await this.deps.policyReader.findOpenCampaignPolicy(command.campaignCode, command.category);
    if (campaign.kind === 'NOT_OPEN') return { kind: 'CAMPAIGN_NOT_OPEN' };

    const lookup = await this.deps.nesaGateway.lookupResults(command.nesaIndexNumber);
    if (lookup.status === 'NOT_FOUND') return { kind: 'NOT_MATCHED' };

    const decision = decideNesaGate(
      { fullName: applicant.fullName, dateOfBirth: applicant.dateOfBirth, sex: applicant.sex, nationalIdHint: applicant.nationalIdHint },
      lookup.results,
    );
    switch (decision.kind) {
      case 'NOT_BOUND':
        return { kind: 'NOT_MATCHED' };
      case 'PENDING_UNPUBLISHED':
        return { kind: 'RESULTS_NOT_PUBLISHED' };
      case 'REVIEW':
        return { kind: 'REVIEW_REQUIRED' };
      case 'EVALUATE': {
        const asOf = (this.deps.clock ?? ((): Date => new Date()))();
        const evaluated = evaluateNesaEducation(command.category, decision.facts, asOf);
        const education = applyPolicyV2Education(evaluated, campaign.policy, {
          level: evaluated.evaluatedLevel,
          field: null,
          sciencePercent: decision.facts.percentageScore,
          dateOfBirth: applicant.dateOfBirth,
        });
        if (education.academicStatus === 'ELIGIBLE' && education.meetsRequirement) return { kind: 'PASSED' };
        if (education.academicStatus === 'PENDING') return { kind: 'REVIEW_REQUIRED' };
        return { kind: 'REQUIREMENT_NOT_MET' };
      }
    }
  }
}
