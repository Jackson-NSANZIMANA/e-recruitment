// ══════════════════════════════════════════════════════════════════
// edge-gateway — The APPROVED UPSTREAM CATALOGUE (domain)
//
// Every upstream route this tier may reach, transcribed from the running
// controllers. Path constants are duplicated here ON PURPOSE rather than
// imported: importing service constants would couple the edge to service
// packages, and adding a target remains a reviewable named allowlist edit. The contract
// selfcheck asserts these strings still match the controllers.
//
// An edge operation may reach NOTHING that is not in this file.
//
// This is the ONLY copy. The former src/registry/ duplicate was removed in the
// edge homogenisation (docs/architecture/EDGE-GATEWAY-ARCHITECTURE.md): two
// frozen copies of an allowlist is one allowlist too many, because a reviewer
// can approve an edit to the copy nothing reads.
// ══════════════════════════════════════════════════════════════════

/** Explicitly allowlisted upstream services; no request-derived target is possible. */
export type UpstreamService = 'iam' | 'identity' | 'application' | 'field-sync' | 'scheduling' | 'biometric';

export interface UpstreamOperation {
  readonly id: string;
  readonly service: UpstreamService;
  readonly method: 'GET' | 'POST';
  readonly path: string;
  /**
   * What credential the upstream route demands.
   *
   *   none              public upstream (OTP request/verify)
   *   officer-jwt       Ed25519 bearer minted by iam-service
   *   applicant-opaque  the revocable 32-byte DB session token (ADR-018)
   *
   * The edge holds both human credentials and forwards exactly the one the
   * target requires. It holds NO client-credentials secret of its own: every
   * route below is reachable with a credential the human already presented,
   * which is why no EDGE_CLIENT_ID/SECRET exists anywhere in this service.
   */
  readonly credential: 'none' | 'officer-jwt' | 'applicant-opaque';
}

function op(
  id: string,
  service: UpstreamService,
  method: 'GET' | 'POST',
  path: string,
  credential: UpstreamOperation['credential'],
): UpstreamOperation {
  return Object.freeze({ id, service, method, path, credential });
}

export const UPSTREAM = Object.freeze({
  // iam-service — services/iam-service/src/adapters/http/officer-login.controller.ts
  officerLogin: op('officerLogin', 'iam', 'POST', '/v1/auth/officer/login', 'none'),

  // identity-service — applicant-auth.controller.ts
  onboardingBegin: op('onboardingBegin', 'identity', 'POST', '/v1/applicants/auth/onboarding/begin', 'none'),
  otpRequest: op('otpRequest', 'identity', 'POST', '/v1/applicants/auth/otp/request', 'none'),
  otpVerify: op('otpVerify', 'identity', 'POST', '/v1/applicants/auth/otp/verify', 'none'),
  applicantLogout: op('applicantLogout', 'identity', 'POST', '/v1/applicants/auth/logout', 'applicant-opaque'),
  myApplications: op('myApplications', 'identity', 'GET', '/v1/applicants/me/applications', 'applicant-opaque'),
  // The citizen submit bridge (ADR-027): identity-service authenticates the
  // opaque session, derives the subject itself and carries the caller's
  // Idempotency-Key to application-service's front door with its OWN system
  // token. The edge forwards the session credential and the validated key —
  // nothing else of the browser's.
  mySubmit: op('mySubmit', 'identity', 'POST', '/v1/applicants/me/applications', 'applicant-opaque'),
  myWithdraw: op('myWithdraw', 'identity', 'POST', '/v1/applicants/me/applications/withdraw', 'applicant-opaque'),
  // ADR-048 §2.3: the citizen gives the number of their Irembo criminal-record certificate.
  myClearanceCertificate: op('myClearanceCertificate', 'identity', 'POST', '/v1/applicants/me/applications/clearance-certificate', 'applicant-opaque'),
  // The apply wizard's checks BEFORE submission: identity-service derives the subject and asks
  // eligibility-service (NESA) or background-vetting-service (Irembo) under its own system token.
  myPrecheckEducation: op('myPrecheckEducation', 'identity', 'POST', '/v1/applicants/me/precheck/education', 'applicant-opaque'),
  myPrecheckClearance: op('myPrecheckClearance', 'identity', 'POST', '/v1/applicants/me/precheck/clearance', 'applicant-opaque'),
  // The citizen document door (BUILD-002): identity-service authenticates the
  // opaque session, derives the subject, and forwards to document-forensics
  // under its OWN system token. The edge never talks to forensics.
  myDocumentUpload: op('myDocumentUpload', 'identity', 'POST', '/v1/applicants/me/applications/documents', 'applicant-opaque'),
  // ADR-033: the citizen's own exam QR (subject from the session).
  myExamInvitation: op('myExamInvitation', 'identity', 'GET', '/v1/applicants/me/applications/exam-invitation', 'applicant-opaque'),
  // ADR-049: the citizen's own verified identity, allowlisted (subject from the session).
  myIdentity: op('myIdentity', 'identity', 'GET', '/v1/applicants/me/identity', 'applicant-opaque'),
  // ADR-032: the citizen's own advisory document checklist (subject from the session).
  myDocumentChecklist: op('myDocumentChecklist', 'identity', 'GET', '/v1/applicants/me/applications/document-checklist', 'applicant-opaque'),
  // identity-service — erasure-request.controller.ts (session-authenticated half)
  myErasureRequestGet: op('myErasureRequestGet', 'identity', 'GET', '/v1/applicants/me/erasure-request', 'applicant-opaque'),
  myErasureRequestFile: op('myErasureRequestFile', 'identity', 'POST', '/v1/applicants/me/erasure-request', 'applicant-opaque'),

  // identity-service — verify-identity.controller.ts (service-internal, BROKERED per ADR-012 D1)
  verifyIdentity: op('verifyIdentity', 'identity', 'POST', '/v1/identities/verify', 'officer-jwt'),

  // identity-service — gate-admission.controller.ts (BUILD-003, ADR-034). The
  // gate's front door: it hashes the card's national ID (sole key holder) and
  // forwards to application-service under this same officer credential.
  admitAtGate: op('admitAtGate', 'identity', 'POST', '/v1/gate/admissions', 'officer-jwt'),

  // application-service — list-applications.controller.ts
  listApplications: op('listApplications', 'application', 'GET', '/v1/applications', 'officer-jwt'),
  amberQueue: op('amberQueue', 'application', 'GET', '/v1/applications/amber-queue', 'officer-jwt'),
  applicationById: op('applicationById', 'application', 'GET', '/v1/applications/by-id', 'officer-jwt'),
  statusHistory: op('statusHistory', 'application', 'GET', '/v1/applications/status-history', 'officer-jwt'),

  // application-service — officer-transitions.controller.ts
  medicalReview: op('medicalReview', 'application', 'POST', '/v1/applications/medical-review', 'officer-jwt'),
  finalDecision: op('finalDecision', 'application', 'POST', '/v1/applications/final-decision', 'officer-jwt'),
  accept: op('accept', 'application', 'POST', '/v1/applications/accept', 'officer-jwt'),
  adjudicate: op('adjudicate', 'application', 'POST', '/v1/applications/adjudicate', 'officer-jwt'),

  // application-service — document-checklist.controller.ts (ADR-032)
  documentChecklist: op('documentChecklist', 'application', 'GET', '/v1/applications/document-checklist', 'officer-jwt'),
  verifyDocumentAtVenue: op('verifyDocumentAtVenue', 'application', 'POST', '/v1/applications/documents/verify-at-venue', 'officer-jwt'),

  // application-service — walk-in.controller.ts
  walkInRegister: op('walkInRegister', 'application', 'POST', '/v1/applications/walk-in/register', 'officer-jwt'),
  walkInVet: op('walkInVet', 'application', 'POST', '/v1/applications/walk-in/vet', 'officer-jwt'),

  // application-service — campaign-control / public-read controllers (BUILD-001)
  campaignCreate: op('campaignCreate', 'application', 'POST', '/v1/campaigns', 'officer-jwt'),
  campaignPolicy: op('campaignPolicy', 'application', 'POST', '/v1/campaigns/policy', 'officer-jwt'),
  campaignPublish: op('campaignPublish', 'application', 'POST', '/v1/campaigns/publish', 'officer-jwt'),
  campaignRegistrationClose: op('campaignRegistrationClose', 'application', 'POST', '/v1/campaigns/registration-close', 'officer-jwt'),
  campaignComplete: op('campaignComplete', 'application', 'POST', '/v1/campaigns/complete', 'officer-jwt'),
  campaignCancel: op('campaignCancel', 'application', 'POST', '/v1/campaigns/cancel', 'officer-jwt'),
  publicCampaignList: op('publicCampaignList', 'application', 'GET', '/v1/campaigns', 'none'),
  publicCampaignDetail: op('publicCampaignDetail', 'application', 'GET', '/v1/campaigns/detail', 'none'),

  // scheduling-service — scheduling-owned session/coverage command (BUILD-001)
  campaignSession: op('campaignSession', 'scheduling', 'POST', '/v1/campaigns/session', 'officer-jwt'),

  // field-sync-service — enroll-device / sync-scores / resolve-conflict controllers
  enrollDevice: op('enrollDevice', 'field-sync', 'POST', '/v1/field-sync/devices', 'officer-jwt'),
  syncScores: op('syncScores', 'field-sync', 'POST', '/v1/field-sync/scores', 'officer-jwt'),
  resolveConflict: op('resolveConflict', 'field-sync', 'POST', '/v1/field-sync/conflicts/resolve', 'officer-jwt'),
  // S09 device fleet (field.device.manage) and the venue live-count projection.
  fleetList: op('fleetList', 'field-sync', 'GET', '/v1/field-sync/devices/fleet', 'officer-jwt'),
  fleetAssign: op('fleetAssign', 'field-sync', 'POST', '/v1/field-sync/devices/assign', 'officer-jwt'),
  fleetRevoke: op('fleetRevoke', 'field-sync', 'POST', '/v1/field-sync/devices/revoke', 'officer-jwt'),

  // application-service — operational-read.controller.ts (ADR-039). Agency-scoped
  // officer reads; read-only, run under the officer's own agency DB role.
  adminCampaignList: op('adminCampaignList', 'application', 'GET', '/v1/campaigns/admin', 'officer-jwt'),
  adminCampaignDetail: op('adminCampaignDetail', 'application', 'GET', '/v1/campaigns/admin/detail', 'officer-jwt'),
  searchApplications: op('searchApplications', 'application', 'GET', '/v1/applications/search', 'officer-jwt'),
  venueRoster: op('venueRoster', 'application', 'GET', '/v1/venue-roster', 'officer-jwt'),
  venueLiveCounts: op('venueLiveCounts', 'application', 'GET', '/v1/venue-live-counts', 'officer-jwt'),

  // identity-service — erasure-request.controller.ts / erasure.controller.ts (ADR-020,
  // ADR-015). The DPO queue, the accountable decline, and the gated execution road.
  erasureQueue: op('erasureQueue', 'identity', 'GET', '/v1/identities/erasure-requests', 'officer-jwt'),
  erasureDecline: op('erasureDecline', 'identity', 'POST', '/v1/identities/erasure-requests/decline', 'officer-jwt'),
  erasureExecute: op('erasureExecute', 'identity', 'POST', '/v1/identities/erasure', 'officer-jwt'),

  // iam-service — officer-admin.controller.ts (ADR-036). The agency
  // administrator's officer lifecycle, under the administrator's own officer
  // credential; iam-service re-checks the permission and the rls/0033
  // functions re-check the actor's live account. Activation is the one public
  // route: the one-time code is the credential.
  officerList: op('officerList', 'iam', 'GET', '/v1/officers', 'officer-jwt'),
  officerCreate: op('officerCreate', 'iam', 'POST', '/v1/officers', 'officer-jwt'),
  officerReissueActivation: op('officerReissueActivation', 'iam', 'POST', '/v1/officers/activation/reissue', 'officer-jwt'),
  officerReleaseActivation: op('officerReleaseActivation', 'iam', 'POST', '/v1/officers/activation/release', 'officer-jwt'),
  officerAssignPosts: op('officerAssignPosts', 'iam', 'POST', '/v1/officers/posts', 'officer-jwt'),
  officerDisable: op('officerDisable', 'iam', 'POST', '/v1/officers/disable', 'officer-jwt'),
  officerEnable: op('officerEnable', 'iam', 'POST', '/v1/officers/enable', 'officer-jwt'),
  officerRevokeSessions: op('officerRevokeSessions', 'iam', 'POST', '/v1/officers/sessions/revoke', 'officer-jwt'),
  officerActivate: op('officerActivate', 'iam', 'POST', '/v1/auth/officer/activate', 'none'),

  // ADR-037 — biometric identity evidence.
  // biometric-service — biometric-evidence.controller.ts
  biometricPolicy: op('biometricPolicy', 'biometric', 'GET', '/v1/biometric/policy', 'officer-jwt'),
  biometricEvidenceRecord: op('biometricEvidenceRecord', 'biometric', 'POST', '/v1/biometric/evidence', 'officer-jwt'),
  // application-service — biometric-evidence.controller.ts
  biometricEvidenceRead: op('biometricEvidenceRead', 'application', 'GET', '/v1/applications/biometric-evidence', 'officer-jwt'),
  manualIdentityConfirm: op('manualIdentityConfirm', 'application', 'POST', '/v1/applications/biometric-evidence/manual-identity', 'officer-jwt'),
} as const);

export type UpstreamOperationId = keyof typeof UPSTREAM;

/**
 * The upstream routes that are `service-internal` and are nevertheless brokered
 * to the browser. ONE entry, and it costs a reviewer's signature to add a
 * second — the same auditable-allowlist posture the frontend's BROKERED set has.
 */
export const BROKERED_SERVICE_INTERNAL: readonly UpstreamOperationId[] = Object.freeze([
  'verifyIdentity',
]);
