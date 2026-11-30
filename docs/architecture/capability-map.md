# USRP capability map — the three applications

**Purpose:** the living answer to "what must exist before USRP can be
deployed", per application, with the state of each capability **as verified in
code** (not as remembered). Update it in the same commit as the code it
describes. Last verified: 2026-11-01 (defect closure, evaluation 2026-10-29 §2),
backend `arena/74feaf2b-e-recruitment` `e1c3488`, frontend `main` `bd6178b`
(pinned to backend `cd49628`; the four phase-0 front-end contracts are handed
off, not yet consumed). Previous full verification: 2026-10-26 (S00 integrity
sweep).

Counts and SHAs are not restated here. Every CI run writes them to the
**evidence bundle**: the `evidence-<sha>` artefact of the *Evidence bundle*
job, holding `evidence-<sha>.json` (operation inventory, proof and unit-test
counts with skipped checks named, lockfile hash, peer pin). Cite the bundle
for the commit you mean.

Legend: ✅ built and proven by a live selfcheck · 🟡 partial · ❌ missing ·
**(S)** built or changed in the 2026-10-13…15 session.

## 1. Applicant portal (citizen)

| Capability | State | Evidence / gap |
|---|---|---|
| Onboarding: National ID + DOB → phone → OTP | ✅ **(S)** | ADR-029; identity `applicant-auth.service.ts`; durable DOB lockout rls/0028; `verify-applicant-auth-slice.ts` §1–9 |
| Browse open campaigns, view detail | ✅ backend · 🟡 UI | public list/detail; portal campaign picker **(S)** in `apps/applicant-portal/src/routes/apply` |
| Apply to a chosen campaign (public code), idempotent | ✅ **(S)** | ADR-030; `verify-campaign-bound-submission.ts` |
| Policy version + evaluation date bound at filing | ✅ **(S)** | rls/0029 write-once; event `referenceDate`/`policyVersionId` |
| Upload documents (scanned, sealed, no verdict to citizen) | ✅ **(S)** · ✅ revisions + review lock **(D8)** · ✅ one vocabulary **(D7)** | `verify-applicant-document-door.ts` (real ClamAV, MinIO). D8 (ADR-052, rls/0044): `revision` + keyed `content_hmac` on the slot, append-only `document_revisions` per agency schema, replacement allowed only before human review (`409 DOCUMENT_REVIEW_CLOSED`, `HUMAN_REVIEWED`/`CASE_ADVANCED`); the 201 carries `revision` and nothing else. D7: `DOCUMENT_DOOR_CODES` in `@usrp/shared-types` is the only vocabulary (`verify-document-door-contract.ts`); a citizen's typo is `422 UNSUPPORTED_DOCUMENT_TYPE`, not a fabricated outage. ❌ officer `document.reopen` (ADR-052 §3.6) |
| Advisory document checklist | ✅ backend+edge **(S)** · ❌ screen | ADR-032 (RCS General Enlistee: A2 via NESA, no notarised degree); `verify-document-checklist.ts`; api-client hooks exist |
| Application list / status | 🟡 | list exists; no authoritative timeline projection (BUILD-005) |
| Exam invitation + QR in the portal (download PNG / print) | ✅ **(S)** | ADR-033; rls/0031; `verify-exam-invitation.ts`; portal `/applications/:id/exam-qr` (jsQR round-trip test) |
| Deferred scheduling retried (no venue yet / venue full) | ✅ **(S)** | application-service re-announce sweep, bounded and outbox-staged; `verify-slot-retry.ts` |
| Withdraw, erasure request | ✅ | ADR-020, ADR-015 |
| Real SMS delivery | 🟡 **S12b**: `TwilioSmsChannel` (E.164, basic auth, timeout, idempotent bounded retries, per-day cost cap, per-number limit, signed callback verifier) behind `createSmsChannel`; identity and notification boot with it in sandbox/production, `LogSmsChannel` is refused there; CI and the sandbox use the Twilio emulator only; the owner-run live SMS test is confirmed (2026-10-28). ❌ the real MTN/Airtel operator (contract); no public status-callback route yet |
| USSD / kiosk channels | ❌ | channel enum only |

## 2. Administrative officer dashboard

| Capability | State | Evidence / gap |
|---|---|---|
| Campaign create / policy / sessions / publish / close / complete / cancel | ✅ backend+edge · ❌ UI | BUILD-001: real-PostgreSQL acceptance proven in CI (§4). The 7 operations are in the frontend registry (`packages/api-client/src/paths.ts`) as **untyped IDs**: no `operations/` function or `wire.ts` type yet (S05) |
| Operation-level permissions + separation of duties | ✅ **(S)** | ADR-031; role table awaits agency ratification |
| Application queues, detail, decision trail | ✅ reads · ✅ UI **(S06)** | frontend `packages/features/adjudication` (queues), `packages/features/applications` (search, detail, action panels) |
| Medical review / final decision / accept / adjudicate | ✅ (permissioned, four-eyes) **(S)** | `verify-officer-lifecycle-slice.ts` |
| Vetting-hold resolution (criminal + NESA review) | ✅ backend+edge **(D10)** · ❌ screen | ADR-051, rls/0047: the existing `adjudicate` with `lane`; four-eyes on accept via a durable resolver set; a human decision outranks a late machine verdict |
| Officer lifecycle: create, assign posts, disable, revoke sessions | ✅ backend+edge **(S01)** · ✅ UI **(S06)** | ADR-036, rls/0033: 9 edge operations (`listOfficers`, `createOfficer`, `reissueOfficerActivation`, `releaseOfficerActivation`, `assignOfficerPosts`, `disableOfficer`, `enableOfficer`, `revokeOfficerSessions`, `activateOfficer`); one-time activation code **released once to a second administrator, never to the creator (ADR-036 Addendum A, S06)**; disable/post change ends an open browser session on the next request (`verify-officer-lifecycle.ts`); rehearsal staffs each agency through them. Screen: frontend `packages/features/identity` (`StaffPage`, `ReleaseDialog`); live staff journey `apps/officer-console/e2e/live-staff-journey.spec.ts` (`USRP_LIVE=1`) |
| Device revocation, fleet list, venue-day assignment | ✅ backend + edge **(S09)** · ❌ UI | `field.device.manage` (field_supervisor, agency_admin); closed reason, final, audited; next score sync, next biometric evidence and enrolment refused (`pnpm rehearse --fleet`). Offline window: a device that never reconnects keeps its data until wiped (S15). ADR-036 addendum |
| Venue live counts (expected, admitted, physical, medical, conflicts, asOf) | ✅ backend + edge **(S09)** · ❌ UI | `getVenueLiveCounts`; same-transaction projection (rls/0036); rehearsal asserts it equals the engine |
| Funnel metrics, exception desk, stuck applications | ❌ | BUILD-006 |
| Audit browser | ❌ | audit-service is write-only |
| Emergency campaign suspension | ❌ | BUILD-006 |
| Notification monitoring / reconciliation | ❌ | BUILD-005 |
| Erasure (DPO) queue and decision | ✅ backend + edge **(S04)** · ✅ UI **(S06)** | ADR-039: `listErasureRequests`, `decideErasureRequest` (decline needs grounds; execute composed at the edge). Screen: frontend `packages/features/compliance` (`DpoQueuePage`, `DeclineGroundsDialog`) |
| Agency-scoped admin campaign list/detail (occupancy), application search with cursor + total, venue roster | ✅ backend + edge **(S04)** · 🟡 UI: search ✅ (S06); campaign list/detail ❌ (S05), roster ❌ (S08) | ADR-039, rls/0035 (indexes only): `listAgencyCampaigns`, `getCampaignAdminDetail`, `searchApplications`, `getVenueRoster` (no names, no NIDs); `x-usrp-permission` / `x-usrp-outcomes` on every officer operation, enforced by the edge-contract selfcheck; `pnpm rehearse --roster` |

## 3. On-site officer tablet (installable PWA — decided)

| Capability | State | Evidence / gap |
|---|---|---|
| The tablet app itself | ❌ | no app in `e-recruitment-ui/apps`; `OFFLINE_CAPTURE_CAN_SYNC=false` |
| Officer login, device enrolment | ✅ backend+edge | |
| QR scan → single-use admission record | ✅ backend+edge **(S)** · ✅ console screen | BUILD-003, ADR-034: one admission per QR (DB-unique), national ID card bound, every scan logged; advances to PHYSICAL_TEST_SCHEDULED; field scores require it. Online only. |
| Biometric check-in | 🟡 evidence model live, on-device capture B2 **(B1)** | ADR-037, rls/0034: device-signed `USRP-BIO-EVIDENCE.v1` records (Ed25519, verified against `field_devices`), modes OFF/SHADOW/ADVISORY (pilot SHADOW), evidence never a verdict: `NO_MATCH`/`INCONCLUSIVE` → supervised manual identity (`confirmManualIdentity`, field supervisor), gate records `NATIONAL_ID_CARD+CARD_PORTRAIT` / `+SUPERVISOR`; `NIDA_PORTRAIT` fails closed; no image, frame or embedding accepted (`verify-biometric-evidence.ts`); edge `getBiometricPolicy`, `recordBiometricEvidence`, `getBiometricEvidence`, `confirmManualIdentity`; rehearsal records a SHADOW row for persona A. The server-side mock matcher is dev-only |
| Venue document clearing by the check-in post | ✅ backend+edge **(S)** · ❌ screen | ADR-032 `document.verify.venue` |
| Walk-in register / vet (RDF) | ✅ (permissioned) | |
| Physical test capture, signed, offline CRDT sync | ✅ service · ❌ client | field-sync-service; fixed metric schema for all agencies. **D11:** the authenticated principal is the only actor — a non-UUID `capturingOfficerId` is `400` (never a `500`), and a claim naming another officer is `REJECTED / OFFICER_MISMATCH` per record without losing the batch, audited; the stored officer is always the token's subject (`verify-actor-binding.ts`, 14). `enrollFieldDevice`, `syncFieldScores` and `resolveFieldSyncConflict` are frontend registry IDs only (untyped) |
| Medical capture on the tablet | ❌ | console only |

## 4. Platform gates before any pilot

| Gate | State |
|---|---|
| BUILD-001 real-PostgreSQL acceptance + trusted-backend review | 🟡 Real-PostgreSQL acceptance is **proven in CI** on every run (`Proofs` job): P5–P17 control plane, the populated upgrade with twice-replayed RLS bootstrap, the live edge boundary and the real IAM → Edge → PostgreSQL flow. Open: the direct first-admin provisioner-auth proof, **skipped** in CI because `FIRST_ADMIN_DATABASE_URL` comes only through an approved secret channel; and the trusted-backend review. The build-001 doc's "remains unverified" section predates CI |
| Agency ratification of roles and SoD | ❌ `docs/compliance/authorization-ratification.md` |
| Security sign-off of the anonymous surface (4 → 7) | ❌ `docs/security/anonymous-surface-review.md` |
| CAPTCHA/WAF in front of onboarding | ❌ |
| SMS cost cap | ✅ **S12b**: `SMS_DAILY_CAP` (required in production; sandbox default 50, shared counter file) and a per-number limit |
| Real G2G (NIDA/NESA/HEC/RIB) authorization | ❌ no agreements · 🟡 **production-like sandbox (S12a)**: NIDA and NESA adapters on the captured wire formats behind fenced simulators (ADR-047), NESA results bound to the applicant (ADR-048 §2.1–2.2, rls/0042); `pnpm sandbox` + `pnpm rehearse --sandbox --journey <scenario>`; HEC still on a hash-keyed mock |
| Criminal clearance by Irembo certificate | 🟡 **S12b** (ADR-048 §2.3–2.5, rls/0040): the citizen gives the Irembo application number (`attachMyClearanceCertificate`); ordered checks (authentic, allowed type, 90-day window, identity binding, content) on the real envelope; outages never a verdict; append-only verifications with no name/DOB; checklist `clearance` state and amber-queue reasons (`CLEARANCE_CONTENT_REVIEW`, `IDENTITY_NAME_PARTIAL`); `clearance-matrix` rehearsal. ✅ the officer decision on a criminal REVIEW (**D10**, ADR-051), and the NESA review beside it. ❌ real Irembo APPLICATION_CODE and G2G transport (owner/RIB), per-campaign policy (S12c), the frontend |
| Registry checks before submission | 🟡 **ADR-055**: the wizard checks the NESA index (`precheckMyEducation`: bound to the NIDA identity, published, meets the category and campaign) and the Irembo certificate (`precheckMyClearance`: in force, the applicant's, accepted type, inside the window) before Submit, with the same rules as the checks after submission; records nothing; one `NOT_MATCHED` for unknown and someone else's; a clear no blocks, an outage lets the citizen continue. ❌ HEC degree categories (still after submission only) |
| Campaign policy v2 | 🟡 **S12c** (ADR-049, rls/0041): an additive `v2` block per category (age bands by qualification, education alternatives, science bar, conviction rule + not-under-prosecution, documents with satisfaction mode and notarisation, clearance values); the v1 envelope must agree with it; the six announcements publish from their printed facts; the pinned policy governs the age gate and the NESA/HEC academic gates and the per-campaign clearance values. ❌ two-day district sittings, shared multi-district venue capacity, barred-list and dismissal registry checks, the Campaign Studio authoring UI for v2 |
| Citizen identity pre-fill | 🟡 **S12c**: `getMyIdentity` (allowlisted: names, sex, DOB, district; never photo, signature, parents' names or the NID; place of birth and nationality are not retained, so the wizard asks); SANDBOX banner in all three apps. CONTRACT-PENDING until the backend merges |
| Real biometric matcher or ratified manual-admission policy | 🟡 manual-identity policy built (ADR-037, owner decisions; DPO sign-off pending); on-device matcher B2, thresholds B3 |
| Backups/PITR, KMS keys, load and failure testing | ❌ |
| G1 supply chain: signed, scanned images with SBOMs | ✅ (S03, ADR-038 / ADR-FE-014); `v0.1.0-rc1` pre-release cut 2026-10-21 |
| Failure recovery: a transient fault ends in a result, a permanent one in a signal | ✅ backend **(D2)** · ❌ parked-topic alarm (S11a) · ❌ `fault-and-recover` journey (specified in the closure report §3; needs a fenced simulator behaviour-override, which belongs to S11a) | ADR-050, rls/0043: `public_core.event_redrive_ledger` is the schedule (unique per topic+partition+offset+group), `services/event-redrive-service` (port 4012, sandbox 4912) re-drives byte-exactly to the original topic; the pure policy is `1m/5m/15m/1h/3h/6h` then `PARKED`, `UNDECODABLE`/`NON_RETRYABLE` never re-driven, per-group breaker after 3 failures, single leader by advisory lock; parked letters emit on `events.dead-letter-parked` (`retention.ms=-1`). `verify-redrive-policy.ts` (32) |
| Exposure posture: closed by default, announced when opened | ✅ **(D9)** | ADR-053: `resolveHttpBindHost()` — loopback unless told otherwise, `HTTP_BIND_HOST` required in production, the `0.0.0.0` default in `shared-http` deleted, compose explicit; `SANDBOX_EXPOSE_LAN=1` binds the machine's LAN IPv4 (never the wildcard) for the edge only, announces itself, and is refused together with `--real-sms` (`verify-bind-exposure.ts`, 26) |

## 5. Rehearsal and evidence

| Capability | State | Evidence / gap |
|---|---|---|
| Synthetic rehearsal: `pnpm rehearse` | ✅ **(S00)** | ADR-035, `tools/rehearsal`: stages REH-RDF/RNP/RCS campaigns through the real control plane only (first-admin provisioner, then `/edge/v1/**` with CSRF and Idempotency-Key); same-day re-runs idempotent; refuses production and non-local targets. Frontend pair: rehearsal markers on campaigns and the Exam Pass, and the opt-in live journey `apps/applicant-portal/e2e/live-rehearsal.spec.ts` (`USRP_LIVE=1`) |
| CI evidence bundle | ✅ **(S00)** | `scripts/evidence-bundle.mjs`, *Evidence bundle* job; parser tests in `scripts/test/evidence-bundle.test.mjs` |
| Unit suites in CI | ✅ **(S03)** | Job `Unit tests (every package)` runs every package's `test` script and `pnpm test:scripts`; a required check on `main` |
| Tracked-secrets gate in CI | ✅ **(S00)** | `scripts/check-tracked-secrets.mjs` selftest + check, first steps of `Security Scan` (no install) |
| Deployable images (12 services) | ✅ **(S03)** | ADR-038: digest-pinned, read-only/cap-drop-ALL capable, `HEALTHCHECK`, 232–243 MB (budget 300). CI `images` job: Trivy (CRITICAL/HIGH blocking, expiring exceptions), CycloneDX SBOM; on main pushed, cosign-signed (keyless) and SBOM-attested to GHCR |
| `GET /version` on every service | ✅ **(S03)** | shared-http; edge adds contract + policy hashes; deployment-hygiene proof checks it live |
| Release evidence bundle | ✅ **(S03)** · `v0.1.0-rc1` (2026-10-21) | `scripts/release-bundle.mjs`, `release.yml` on `v*` (promotes signed digests, verifies, publishes `release-<tag>.json`); dry run on every PR |
| Platform from its images | ✅ **(S03)** | `infrastructure/images/rehearse.sh`: 12 service + 2 SPA images, `pnpm rehearse` and the live journey green (2026-10-19) |

## 6. Recommended build order from here

1. ~~**Officer lifecycle**~~ — delivered in the backend and edge (S01, ADR-036). Remaining: the staff-admin screens (S06); a token revocation list to close the one-hour residual.
2. ~~**BUILD-003 check-in & admission**~~ — single-use QR admission delivered (ADR-034). Biometric evidence and supervised manual identity delivered (B1, ADR-037). Remaining: venue document clearing inside the gate flow, on-device capture (B2), offline admission queue.
3. **Tablet PWA** on the field-sync contract.
4. **Admin dashboard** — campaign control plane (types the 7 campaign operations), queues, exception desk.
5. **BUILD-005** notification intents + citizen timeline; **BUILD-006** operations.
