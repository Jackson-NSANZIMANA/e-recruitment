// ══════════════════════════════════════════════════════════════════
// background-vetting-service — Check an Irembo criminal-record certificate
// BEFORE the application is submitted
//
// The wizard asks for the IremboGov application number of the certificate and
// shows, before Submit, whether Irembo vouches for it and whether it is the
// applicant's. Asked without a number, it says only whether the campaign asks
// this category for a certificate at all (the agency record check asks none). The checks are the authoritative ones
// (verify-clearance-certificate.service.ts): shape, the verified identity, the
// registry lookup, then decideClearance (in force, bound to the applicant,
// accepted type, issued within the validity window), with the clearance values
// the chosen campaign prints for the category, or the configured policy when it
// prints none, exactly as after submission. The reference date is today in
// Kigali, which is the date a submission made now would carry.
//
// It DECIDES NOTHING and RECORDS NOTHING: no verification row, no event, no
// audit entry. After submission the number is attached through the existing
// operation and verified again, which is the record (ADR-048 §2.3). Closed codes
// only: no name, date, type or number leaves here.
//
// NOT_MATCHED covers both "Irembo has no such certificate" and "it is someone
// else's": one answer, so the check cannot tell a signed-in person whether
// another person's certificate exists. The remedy is the same: check the number.
// ══════════════════════════════════════════════════════════════════

import type { ApplicationCategory } from '@usrp/shared-types';
import type { ClearancePolicy } from '../domain/clearance.types.js';
import { parseClearanceNumber } from '../domain/clearance-number.js';
import { decideClearance } from '../domain/clearance-rules.js';
import type { ApplicantIdentityReader } from '../ports/applicant-identity.reader.js';
import type { CampaignClearancePolicyReader } from '../ports/campaign-clearance-policy.reader.js';
import type { ClearanceCertificateGateway } from '../ports/clearance-certificate.gateway.js';

export interface PrecheckClearanceCommand {
  readonly applicantId: string;
  /** The PUBLIC code of the campaign chosen in the wizard (ADR-030). */
  readonly campaignCode: string;
  readonly category: ApplicationCategory;
  /**
   * As typed by the citizen; normalised and shape-checked here. null asks only whether a certificate is
   * required for this campaign and category (REQUIRED / NOT_REQUIRED): the wizard asks that first, so it
   * shows the step only when the checklist will ask for the certificate. Irembo is not called then.
   */
  readonly clearanceCertificateNumber: string | null;
}

export type PrecheckClearanceOutcome =
  /** Asked without a number: this campaign asks this category for a criminal-record certificate. */
  | { readonly kind: 'REQUIRED' }
  /** This campaign asks this category for NO certificate (the agency checks its own records): nothing to give. */
  | { readonly kind: 'NOT_REQUIRED' }
  /** Irembo vouches for it, it is theirs, of a no-record type, in the window: nothing for an officer to read. */
  | { readonly kind: 'VERIFIED' }
  /** Authentic, theirs, accepted, in the window; its type can carry convictions, so an officer reads it (ADR-048 §4). */
  | { readonly kind: 'VERIFIED_CONTENT_REVIEW' }
  /** Found and not refused, but an officer must look before it counts (e.g. a partial name match). */
  | { readonly kind: 'REVIEW_REQUIRED' }
  /** Not in the shape of an IremboGov application number. */
  | { readonly kind: 'MALFORMED' }
  /** Irembo has no such certificate for this person (not found, or someone else's). */
  | { readonly kind: 'NOT_MATCHED' }
  /** Irembo says the certificate is no longer in force. */
  | { readonly kind: 'NOT_VALID' }
  /** Not a type this campaign accepts as a criminal-record certificate. */
  | { readonly kind: 'WRONG_TYPE' }
  /** Issued longer ago than the campaign's validity window. */
  | { readonly kind: 'EXPIRED' }
  | { readonly kind: 'CAMPAIGN_NOT_OPEN' }
  | { readonly kind: 'APPLICANT_NOT_FOUND' }
  | { readonly kind: 'IDENTITY_NOT_VERIFIED' };

export interface PrecheckClearanceDeps {
  readonly gateway: ClearanceCertificateGateway;
  readonly identityReader: ApplicantIdentityReader;
  readonly campaignReader: CampaignClearancePolicyReader;
  /** The configured policy (CLEARANCE_* env): what governs when the campaign prints no clearance block. */
  readonly policy: ClearancePolicy;
  readonly clock?: () => Date;
}

const CONTENT_REVIEW = 'CLEARANCE_CONTENT_REVIEW';

/** The calendar day (YYYY-MM-DD) it is in Kigali at `now`: the date a submission made now carries. */
export function kigaliToday(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kigali', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export class PrecheckClearanceCertificateService {
  constructor(private readonly deps: PrecheckClearanceDeps) {}

  /** Business answers are return values; a registry or store fault THROWS (ClearanceRegistryUnavailableError, read errors). */
  async precheck(command: PrecheckClearanceCommand): Promise<PrecheckClearanceOutcome> {
    const applicant = await this.deps.identityReader.findBindingSubjectById(command.applicantId);
    if (applicant === null) return { kind: 'APPLICANT_NOT_FOUND' };
    if (applicant.identityStatus !== 'VERIFIED') return { kind: 'IDENTITY_NOT_VERIFIED' };

    const campaign = await this.deps.campaignReader.findOpenCampaignClearance(command.campaignCode, command.category);
    if (campaign.kind === 'NOT_OPEN') return { kind: 'CAMPAIGN_NOT_OPEN' };
    // A certificate this campaign does not ask for is never sent to Irembo, whatever was typed.
    if (!campaign.certificateRequired) return { kind: 'NOT_REQUIRED' };
    if (command.clearanceCertificateNumber === null) return { kind: 'REQUIRED' };

    const number = parseClearanceNumber(command.clearanceCertificateNumber);
    if (number === null) return { kind: 'MALFORMED' };
    const policy: ClearancePolicy =
      campaign.values === null
        ? this.deps.policy
        : {
            allowedTypes: new Set(campaign.values.allowedCertificateCodes),
            noRecordTypes: new Set(campaign.values.noRecordCertificateCodes),
            validityDays: campaign.values.validityDays,
          };

    const lookup = await this.deps.gateway.verify(number);
    const decision = decideClearance(
      lookup,
      { fullName: applicant.fullName, dateOfBirth: applicant.dateOfBirth, sex: applicant.sex, nationalIdHint: applicant.nationalIdHint },
      policy,
      kigaliToday((this.deps.clock ?? ((): Date => new Date()))()),
    );
    switch (decision.kind) {
      case 'CLEARED':
        return { kind: 'VERIFIED' };
      case 'REVIEW':
        return decision.reasons.length === 1 && decision.reasons[0] === CONTENT_REVIEW
          ? { kind: 'VERIFIED_CONTENT_REVIEW' }
          : { kind: 'REVIEW_REQUIRED' };
      case 'CORRECTION_NEEDED':
        switch (decision.code) {
          case 'CERTIFICATE_NUMBER_MALFORMED':
            return { kind: 'MALFORMED' };
          case 'CERTIFICATE_NOT_FOUND':
          case 'CERTIFICATE_NOT_BOUND':
            return { kind: 'NOT_MATCHED' };
          case 'CERTIFICATE_NOT_VALID':
            return { kind: 'NOT_VALID' };
          case 'CERTIFICATE_WRONG_TYPE':
            return { kind: 'WRONG_TYPE' };
          case 'CERTIFICATE_EXPIRED':
            return { kind: 'EXPIRED' };
        }
    }
  }
}
