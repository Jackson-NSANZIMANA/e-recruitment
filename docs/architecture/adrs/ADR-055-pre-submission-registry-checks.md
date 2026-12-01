# ADR-055 — The NESA index and the Irembo certificate are checked before submission

**Status:** Accepted, 2026-11-30 (owner direction, same day).
**Relates to:** ADR-048 identity binding and Irembo clearance (this changes *when* the citizen sees the §2.2 and §2.3 checks, not what they check), ADR-049 campaign policy v2, ADR-027 the citizen submit bridge, ADR-047 G2G sandbox.

## 1. Context

The apply wizard asked for the NESA examination index and then went straight to the declaration. The index was checked only after submission, asynchronously (`verify-nesa-education.service.ts`). Any index, even an invented one, moved the wizard on, and the citizen learned it was wrong only later. The certificate number was asked for only after submission, on the documents screen (ADR-048 §2.5, "a follow-up operation, not the submission").

The owner's direction (2026-11-30):

- The field must do what a production system needs: the system wants to know whether the person completed secondary school, passed and holds valid results.
- The criminal-record certificate number, and its real validation through the Irembo verification API, must appear in the process **before** the application is submitted.
- The sandbox is the production system's twin: it must behave the same way.

## 2. Decision

### 2.1 Two checks, run while the citizen is still in the wizard

| Check | Edge operation | Asked by identity-service of | Rules (unchanged, shared with the check after submission) |
|---|---|---|---|
| NESA index | `precheckMyEducation` `POST /edge/v1/me/precheck/education` | eligibility-service `POST /v1/eligibility/education-precheck` | lookup; **bind to the NIDA identity first** (ADR-048 §2.2); publication; review reasons; the category's academic rules; the campaign's v2 policy |
| Irembo certificate | `precheckMyClearance` `POST /edge/v1/me/precheck/clearance` | background-vetting-service `POST /v1/clearance/precheck` | shape; verified identity; registry lookup; `decideClearance` (in force, bound, accepted type, inside the validity window) with the campaign's clearance values |

- Both are **applicant-session** operations with CSRF. Each calls a government registry, so each session is throttled like a submission. Neither is retried by the edge.
- identity-service derives the subject from the session and asks with its own system token. This is the posture of the submit and document bridges (ADR-027). A body that names an applicant is refused.
- The campaign is read by its public code with **the open-campaign rule the submission applies** (`findOpenCampaignByCode`). The policy is the version a submission would pin now. The certificate's reference date is today in Kigali, the date a submission made now carries. So the answer before submitting and the verdict after it cannot disagree, unless the registry itself changes in between.

### 2.2 They decide nothing and record nothing

No event, no audit entry, no row. The academic status is still written only by the check after submission. The criminal-clearance status is still written only by the verification of record: after submission the wizard attaches the number through the existing `attachMyClearanceCertificate` (ADR-048 §2.5), which stages `CLEARANCE_CERTIFICATE_SUBMITTED` as before.

The pre-submission check is what the citizen sees. The verification after submission is the record.

### 2.3 Closed answers, and no existence oracle

Only a closed outcome code crosses each hop. The code is re-checked against that check's own list at identity-service and again at the edge. No school, mark, name, date, type or number leaves.

| NESA outcome | Meaning | Wizard |
|---|---|---|
| `PASSED` | the results are the applicant's, published, and meet the category and campaign | continue |
| `REVIEW_REQUIRED` | the applicant's, but an officer must look (a partial name match, malpractice, a division other than PASS, an unknown level) | continue, told an officer will look |
| `RESULTS_NOT_PUBLISHED` | not published yet; the check after submission repeats it | continue, told so |
| `NOT_MATCHED` | no results under this index **for this person** | **blocked**: correct the number |
| `REQUIREMENT_NOT_MET` | the applicant's, but the level or marks do not meet what this campaign asks | **blocked** |

| Certificate outcome | Meaning | Wizard |
|---|---|---|
| `VERIFIED` | in force, the applicant's, a no-record type, inside the window | continue |
| `VERIFIED_CONTENT_REVIEW` | in force, the applicant's, accepted, inside the window; an officer reads what it says (ADR-048 §4) | continue |
| `REVIEW_REQUIRED` | an officer must look before it counts (e.g. a partial name) | continue, told an officer will look |
| `MALFORMED`, `NOT_MATCHED`, `NOT_VALID`, `WRONG_TYPE`, `EXPIRED` | correctable | **blocked**: correct the number or get a new certificate |

`NOT_MATCHED` covers both "no such index or certificate" and "someone else's". Telling them apart would let anyone signed in learn whether another person's index exists. The citizen's remedy is the same: check the number.

### 2.4 Outages are never a verdict

If NESA or Irembo cannot be asked (`NESA_UNAVAILABLE`, `IREMBO_UNAVAILABLE`), or the check itself is unavailable, the wizard says so in plain words and **lets the citizen continue**. The checks after submission run as they always have and retry, so an outage never stops applications. Only a clear "no" blocks.

### 2.5 When the certificate check applies

- **Asked first, without a number:** `precheckMyClearance` without `clearanceCertificateNumber` answers only `REQUIRED` or `NOT_REQUIRED`, and Irembo is not called. The answer comes from the category's required documents, resolved as the document checklist resolves them: the campaign's `requiredDocumentTypes`, else the ground-truth table.
- **No certificate step:** if those documents do not include `NON_CONVICTION_CERTIFICATE` (RNP as printed, the agency record check of the ADR-033 amendment), the answer is `NOT_REQUIRED` and the wizard shows no certificate step. A number given for such a campaign is never sent to Irembo.
- **Not on the public page:** the public campaign summary deliberately never carries the document list (rls/0041), so the requirement is answered here, to the signed-in applicant, and not published.
- **Certificate flow off:** background-vetting-service serves `/v1/clearance/precheck` only when the Irembo certificate flow is on (`CLEARANCE_MODE=IREMBO_CERTIFICATE`). Its absence answers `NOT_APPLICABLE`, and the wizard skips the step.

### 2.6 Configuration

identity-service gains two optional URLs:

- `ELIGIBILITY_SERVICE_BASE_URL`
- `BACKGROUND_VETTING_SERVICE_BASE_URL`

Without them, the two routes answer 503 and the wizard says it could not check. In **production both are required**: a missing URL fails the boot instead of quietly switching the checks off.

background-vetting-service now verifies system tokens (`AUTH_JWT_PUBLIC_KEY_B64`, already in every deployment's shared environment) for this one route. It is the service's first business route. Its verdicts still come only off the event backbone.

## 3. Consequences

- The citizen learns, before Submit, that the index is theirs and meets the campaign, and that Irembo vouches for the certificate. A wrong or invented number no longer slips through to a later rejection.
- Each wizard check costs one registry call. Session throttling bounds it, and the sandbox's live passthroughs (`SANDBOX_NESA_LIVE`, `SANDBOX_IREMBO_LIVE`) keep their allowlists, so a live registry is still reached only for the numbers the owner allowed.
- The certificate number is sent twice: once to check, once to attach after submission. Both carry it to Irembo only; it is never stored except as the HMAC and last 4 of the verification record.
- ADR-048 §2.5 "a follow-up operation, not the submission" now reads: the number is **asked for and checked in the wizard**, and **attached** by the follow-up operation right after submission. The documents screen keeps its certificate entry for a citizen who needs to give a new number later, for example after an expired certificate.

## 4. Not decided here

- Whether a division other than PASS should **block** rather than go to an officer. The rule is ADR-048's *owner to confirm* default; the wizard mirrors it.
- HEC degree categories keep their check after submission only. The same pattern applies if the owner wants it.
