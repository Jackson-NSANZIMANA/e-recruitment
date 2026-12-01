# End-to-end guide: from sign-in to a confirmed exam QR

This guide walks one applicant through the whole online phase in the sandbox:

1. Sign in.
2. Apply: the NESA index and (RDF, RCS) the Irembo certificate are checked **before** you submit. Then see the confirmation.
3. Give the documents the campaign asks for.
4. Receive the exam QR, on screen and by SMS.
5. Have the QR confirmed at the venue gate by a screening officer.

It also explains what happens behind each step, how long it takes, and how to find out why an applicant is stuck.

Everything here is the sandbox (ADR-047): production code with simulated registries, synthetic citizens and rehearsal campaigns. A campaign here is never a real recruitment.

---

## 1. What "done" looks like

| Step | Where | What you see |
|---|---|---|
| Application filed | Applicant portal, after **Submit application** | A green panel: **"Application received"**, the **application code** (e.g. `RDF-00042`), **What happens next**, and links to **Open my exam QR code** and **My documents** |
| Eligibility confirmed | Applicant portal → **My exam QR code** | **"Your exam QR code is ready"**: the QR, application code, venue, date, reporting hour, *valid until*, with **Download QR code (PNG)** and **Print** |
| Invitation sent | The applicant's phone | An SMS invitation naming the venue and the date |
| Eligibility confirmed in person | Field station → **Gate** | The screening officer scans the QR and types the ID number from the card; a green **ADMITTED** |

The QR is the proof of eligibility. It exists only when all of these are true:
- the **age**, **academic** and **criminal** checks allow it (section 6);
- the campaign has an **exam session in the applicant's home district** (section 6).

It is the signed slot invitation (ADR-009/033): it names the venue and the day, and can be admitted **once**.

---

## 2. Start the sandbox

From the backend checkout (`e-recruitment`), with the frontend checkout next to it (`e-recruitment-ui`).

**First time, or whenever the campaigns change** (after pulling a change to the rehearsal scenarios, or when the staged campaigns have expired: they are staged around the day you start, see section 8):

```bash
pnpm sandbox:full --down
```

```bash
pnpm sandbox:clean --yes
```

`sandbox:clean` keeps the agency administrators and writes a backup first.

**Then start, choosing one:**

- **Synthetic citizens only.** SMS goes to the emulator; codes land in `.sandbox/sms/inbox.jsonl`. This is the easiest start:

  ```bash
  pnpm sandbox:full
  ```

- **On your network, with real SMS to your own number** (for testing with a real, consented identity, section 4):

  ```bash
  SANDBOX_PRIVATE_PERSONA_DIR=<folder with the identity captures and consent.json> SANDBOX_LAN_APPS=all pnpm sandbox:full --lan-real-sms
  ```

  Add `SANDBOX_IREMBO_LIVE=1 SANDBOX_IREMBO_LIVE_NUMBERS=<certificate number>,…` to check those real certificates against IremboGov.

  With real SMS, **only the numbers in `TWILIO_TO`** receive messages. A synthetic citizen's phone never gets a code, so use the emulator for synthetic citizens.

When it finishes, `pnpm sandbox:full --status` should show every unit `✓ ready`, and the closing banner prints the three app addresses:

| App | Address |
|---|---|
| Applicant portal | `http://localhost:4930`, or `https://<lan-ip>:4930` |
| Officer console | `http://officer.localhost:4931` |
| Field station | `http://station.localhost:4932` |

On the network, each device trusts the sandbox CA once (`http://<lan-ip>:4930/usrp-sandbox-ca.crt`, compare the printed fingerprint).

## 2a. From a fresh machine or a complete restart

**What you need:**
- **Node 24** (both repos pin `>=24`; the frontend `<25`);
- **pnpm 9.15** (`corepack enable`; the version comes from `packageManager`);
- **Docker** with Compose v2, its daemon running;
- **git**, plus `openssl` (for `--lan`) and `jq` (for this guide's commands);
- about 8 GB of RAM.

**1. Stop the old sandbox, if one exists.** Run this in the old backend checkout, **before** deleting or moving it: the sandbox only stops processes started from its own folder.

```bash
pnpm sandbox:full --down
```

**2. Clone both repositories side by side.** `sandbox:full` finds the frontend at `../e-recruitment-ui`.

```bash
git clone https://github.com/Jackson-NSANZIMANA/e-recruitment.git
```

```bash
git clone https://github.com/Jackson-NSANZIMANA/e-recruitment-ui.git
```

Both stay on `main`. To test changes that are not merged yet, check out the same branch in **both**.

**3. Empty the old sandbox data.** Docker keeps the database across clones, and an old database keeps its old campaigns: policy versions never change once published. From `e-recruitment`, start Postgres alone:

```bash
docker compose -f infrastructure/docker/docker-compose.tier1.yml up -d --wait postgres
```

Then look at what would go, and remove it:

```bash
pnpm sandbox:clean
```

```bash
pnpm sandbox:clean --yes
```

"database usrp_sandbox does not exist" means there is nothing to clean: carry on.

**4. Start.** Section 2 has both variants. The first start installs dependencies, builds both repos and builds MinIO from source, so allow 10–20 minutes. Later starts reuse all of it.

**5. Real SMS and real people (optional, never in git):**
- `~/.config/usrp/twilio.env` (`chmod 600`) with `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` and `TWILIO_TO` (your number(s), comma-separated);
- a persona folder outside every repository, holding each person's identity capture and a `consent.json` that names them (section 4).

Check the Twilio pair before starting; `200` means it works:

```bash
( set -a; . ~/.config/usrp/twilio.env; set +a; curl -s -o /dev/null -w '%{http_code}\n' -u "$TWILIO_ACCOUNT_SID:$TWILIO_AUTH_TOKEN" "https://api.twilio.com/2010-04-01/Accounts/$TWILIO_ACCOUNT_SID.json" )
```

---

## 3. Pick a test applicant (synthetic)

`sandbox:full` writes the synthetic test applicants of each scenario to `.sandbox/personas/<scenario>.json`. Each entry has:
- `label`;
- `nationalId` and `dateOfBirth`;
- `phone`;
- `nesaIndexNumber`;
- `clearanceNumber`;
- `category`;
- `expect`, the outcome the scenario promises.

The file also gives the campaign code and the gate officer's and reviewer's logins.

The applicants expected to reach the QR and the gate (`expect.outcome: "ADMITTED"`):

| Scenario file | Label | Campaign / category | Criminal check |
|---|---|---|---|
| `rdf-2026.json` | `R1/…` | RDF, General Enlistment | certificate number, clears automatically |
| `rdf-2026.json` | `R2/…` | RDF, Reserve Force A-Level | certificate number, clears automatically |
| `rnp-basic-2025.json` | `B1/…` | RNP, Basic Police Course | none asked: the agency's own record check (section 6) |
| `rcs-junior-2025.json` | `J1/…` | RCS, General Enlistee | certificate number, clears automatically |
| `rcs-officer-2026-4y.json` | `U1/…` | RCS, Officer 4-year (UR) | certificate number, clears automatically |

Other entries rehearse refusals and holds (over age, wrong NESA record, unpublished results, and so on); their `expect` says what they should end in. `clearance-matrix.json` covers every certificate answer.

To print one applicant (for example R1):

```bash
jq '.campaignCode, (.personas[] | select(.label | startswith("R1/")))' .sandbox/personas/rdf-2026.json
```

These values are synthetic. Never use a synthetic ID number outside the sandbox.

---

## 4. Or test with a real, consented identity

A real person can apply in the sandbox when **all** of these hold:

1. **Consent.** Their Irembo identity capture (and optional NESA results capture) is in `SANDBOX_PRIVATE_PERSONA_DIR`, with an entry in `consent.json` naming the basis. Without it the simulator refuses to start. The boot line shows how many were loaded:

   ```bash
   grep -h 'sandbox_listening' .sandbox/logs/g2g-sandbox.log | tail -1
   ```

   Look for `"subjects":N`.
2. **The code reaches them.** The phone typed at sign-in is a number in `TWILIO_TO` (in `~/.config/usrp/twilio.env`).
3. **An A-level (NESA) category.** Degree categories (RDF Reserve University/Specialist, RCS Officer 1-year, RNP Cadet) are checked against the HEC mock, which has no real person's record.
4. **For RDF and RCS: a certificate in force.** That means an Irembo criminal-record certificate issued **within the last six months** and listed in `SANDBOX_IREMBO_LIVE_NUMBERS`. An older one is answered "This certificate is no longer valid. Request a new one on IremboGov."

---

## 5. The applicant journey, screen by screen

### 5.1 Sign in (portal `/login`)

1. **National ID number** and **Date of birth**, then **Continue**. The ID and date must match the registry exactly.
2. *"Your identity is confirmed. Enter the mobile number (MTN or Airtel) where we should send your code."* Type the applicant's phone, then **Send code**.

   The screen always says a code was sent: it never reveals whether a number is registered.
3. **One-time code:** enter the six digits, then **Confirm**.

**Finding the code (emulator):** the inbox masks each phone to its last two digits. For a phone ending `…45`:

```bash
jq -r 'select(.destinationMasked=="***45") | .body' .sandbox/sms/inbox.jsonl | tail -1
```

**With real SMS:** if the code does not arrive, see section 9.

### 5.2 Apply (portal `/apply`)

1. **Campaign:** press **Apply to this recruitment** on the rehearsal campaign. Its label starts `[REHEARSAL]` and its code is the persona file's `campaignCode`.
2. **Recruitment category:** pick the applicant's `category`, then **Next**.
3. **Education:** type the **NESA index number** (the persona's `nesaIndexNumber`; for a real person, their own) and press **Check my results**. NESA is asked now, before you apply (ADR-055):

   | Answer | What happens |
   |---|---|
   | "NESA confirms these are your results, and they meet what this campaign asks for." | **Next** appears |
   | "…an officer must look at them before they count" (partial name, malpractice, a division other than PASS) | **Next** appears; an officer reviews after submission |
   | "NESA has not published these results yet" | **Next** appears; checked again after submission |
   | "We could not find results for this number in your name" | **blocked**: the index is unknown or someone else's. Correct it |
   | "…they do not meet what this campaign asks for in this category" | **blocked** |
   | "We could not reach NESA right now" | **Next** appears; checked after submission |

   In the sandbox the index is answered by the SDMS simulator, or by real SDMS for the one `SANDBOX_NESA_LIVE_INDEX` (section 2). An invented index is refused here.
4. **Criminal record:** the campaign is asked whether it needs a certificate.
   - **RNP as printed:** "This category does not ask you for a criminal-record certificate…" Press **Next**.
   - **RDF and RCS:** type the certificate's **IremboGov application number** (a letter, 12 digits, then 4 letters or digits; for a synthetic applicant, `clearanceNumber`) and press **Verify with Irembo**. "Irembo confirms this certificate is yours and valid" (or, for NPPA's certificate, "…An officer will read what it says") shows **Next**. Not found, not yours, no longer valid, too old or the wrong type is **blocked**: correct the number or request a new certificate. "We could not reach Irembo right now" shows **Next**.
5. **Declaration:** read it, check the identity block (as recorded by NIDA, read-only), then **I agree**. If the block says **"You are signed in as staff in this browser"**, this browser holds an officer session: sign out of the officer console, or use another browser or a private window (the sandbox serves the officer console on `officer.localhost` so this does not happen by accident).
6. **Review your application:** it shows the NESA results and certificate as confirmed, "an officer will look at it", or "will be checked after you apply". Then **Submit application**.

**The confirmation:** a green **"Application received"** panel. For RDF and RCS it also says **"Your certificate number was sent with your application"**: the number checked in step 4 is attached to the application, which starts the verification of record. It gives *"Your application code is RDF-00042. Keep it…"* and **What happens next**: the checks, the documents or certificate number, then the QR and the SMS. Below it are **Open my exam QR code**, **My documents** and the upload panel. Submitting the same application again shows **"Application already received"**, with the same code. The application is filed; the checks now run on their own.

### 5.3 Documents and the certificate number

The documents step, and later **My applications → documents** (`/applications/<id>/documents`), list **only what this campaign asks for**.

- **RDF and RCS: criminal-record certificate.** The number checked in the wizard was already attached. This page follows its verification, and takes a new number if one is needed later (for example after a certificate lapses): type it and press **Send the number**. The states:

  | State | What it means |
  |---|---|
  | "We are checking your certificate" | waiting for Irembo |
  | "Your certificate is verified" | cleared |
  | "An officer will read your certificate. Upload the certificate PDF…" | an officer reads its content (section 7). **In the sandbox the exam still goes ahead.** |
  | A correction (not found, not yours, too old, wrong type) | type a corrected number, or request a new certificate |

- **RNP:** nothing is asked here. The police check their own records (section 6).
- **Other documents** can be uploaded, or presented at the venue. The checklist is advisory: it never blocks the QR.

### 5.4 The QR (portal → **My exam QR code**, `/applications/<id>/exam-qr`)

The page updates by itself.

| Title shown | Meaning |
|---|---|
| **"Your application is being checked"** | checks still running, or no slot yet (section 9) |
| **"Your exam QR code is ready"** | **done**: QR, venue, date, reporting hour, download and print |
| **"Your application is under review"** | a late hold; the QR is withheld |
| **"No QR code for this application"** / **"This QR code has expired"** | closed, or the exam day has passed |

The SMS invitation is sent when the slot is assigned, to the number given at sign-in (with real SMS, only to `TWILIO_TO`).

---

## 6. What happens behind the screens (and how long)

```
Submit ──► age check ─┐
       ──► NESA/HEC ──┼──► all three allow it ──► scheduling: home district → exam session
       ──► criminal ──┘    (DOCUMENT_REVIEW_GREEN)    │
                                                       ├─ session found  → slot + signed QR + SMS invitation
                                                       └─ no session/full → no slot (no QR, "being checked")
```

- **Age and academic:** seconds after submitting, from the NIDA and NESA simulators.
- **Criminal:**
  - **RDF and RCS:** answered when the applicant sends the certificate number. A certificate of the conclusive "no record" type clears automatically. NPPA's real certificate (`NEW_CRIMINAL_RECORD_CLEARANCE_CERTIFICATE`) goes to an officer to read its content. **In the sandbox that review does not hold the QR**; the officer decides later and acceptance waits for it (ADR-033 amendment, 2026-11-05).
  - **RNP** asks for no certificate. The first check result puts the criminal check in the officer queue as an **agency record check**. In the sandbox the QR follows anyway; acceptance waits for the officer (ADR-033 amendment, 2026-11-15).
  - An **identity doubt** on a certificate (name only partly matching) always waits for an officer before any QR.
- **Exam session:** every district an announcement prints has a session (one per district). The applicant's **home district comes from NIDA**, not from anything typed.

---

## 7. The officer side (officer console)

You only need this for reviews, never for the main path to a QR.

1. **Sign in** as the agency administrator (`rdf.admin`, `rnp.admin` or `rcs.admin`; password in the start banner).
2. **Give someone the adjudicator post.** The administrator runs the campaign but does not decide candidates. In **Staff**, give a staff member the **adjudicator** post (for example `reh.rdf.reviewer`).

   Four eyes apply: whoever resolves a criminal or academic hold may not also accept that applicant.
3. **Resolve the hold.** Signed in as the adjudicator, open **Officer queues** (`/adjudication`). Rows are grouped by the hold they are in:
   - **criminal:** "Criminal record needs a human reading" (RNP's agency check), or "Clearance certificate content under review" (with the uploaded PDF);
   - **academic;**
   - **document.**

   Choose **Clear hold** or **Reject**. Reject ends the application and withdraws the QR.
4. **Acceptance.** A **decision authority** gives the final decision and accepts. While a vetting hold is still open, the console says *"A vetting decision is still open"* and acceptance waits.

---

## 8. Confirm eligibility at the venue gate (field station)

1. Open the field station and sign in as the scenario's gate officer: `gateOfficer` in the persona file, for example `reh.rdf.gate.nyagatare`. Use the staff password in the start banner.
2. **Setup:** check the tablet, confirm the venue day and enrol the device (first time only).
3. **Gate:**
   1. set this gate's venue (remembered on the device);
   2. scan the QR (camera or hand-held scanner);
   3. type the **ID number from the card**.

   **Green = ADMITTED.** Anything else means do not admit, and the screen says why.

The gate checks, in this order (ADR-034):
1. a genuine ticket of this agency;
2. not already used: **a QR admits once**;
3. the application is still admissible;
4. **the right venue**;
5. **the right day**;
6. the card's ID number is this applicant's.

**The day matters in the sandbox.** Campaigns are staged with registration open from the day before to two days after the start, and exams on the start day and the next. Each printed district is mapped into that window, so **many districts sit on the second day**. A QR scanned on the wrong day answers `TOO_EARLY` or `EXPIRED`. Check the date on the QR page.

---

## 9. Why is there no QR? (troubleshooting)

**Find where each application is waiting.** Read-only; processing codes and statuses only:

```bash
docker exec -i usrp-postgres psql -U usrp_admin -d usrp_sandbox < infrastructure/sandbox/where-is-my-qr.sql
```

| `waiting_on` / symptom | Cause | What to do |
|---|---|---|
| waiting for the age check, or NESA/HEC | the check is running, or NESA answered something correctable | wait a minute; on the documents/status page, read the academic message (a different index number, results unpublished, a human review) |
| waiting for the certificate number | RDF/RCS applicant has not sent it | documents page → send the IremboGov number |
| officer review of the criminal check | content reading, agency record check, or identity doubt | in the sandbox, a content or agency check does **not** hold the QR; an identity doubt does (section 7) |
| cleared, **NO SLOT** | no exam session in the applicant's home district, or the venue is full | the campaigns must be staged with every printed district (`pnpm sandbox:clean --yes`, then start again). Sessions can only be changed while a campaign is a draft (rls/0027), so a full venue in a published campaign is not enlarged: restage, or publish a new campaign whose sessions have the capacity. Staged capacities are 100–400 per district |
| closed: no QR | rejected (age, academic, an officer) or withdrawn | expected for that applicant |
| QR issued, but the page still says "being checked" | the page has not refreshed | reload the QR page |

**Sign-in code not arriving:**

```bash
grep -h 'sms_' .sandbox/logs/*.log | tail -5
```

| Log line | Meaning |
|---|---|
| `sms_sent` | sent; with real SMS, check the provider's message log |
| `sms_destination_not_allowed` | the typed number is not in `TWILIO_TO` (real SMS) |
| `sms_send_failed` with `providerCode 20003` | Twilio rejected the account SID/token in `~/.config/usrp/twilio.env` |
| `sms_number_rate_limited` | 5 codes per number per 15 minutes |
| `sms_cost_cap_reached` | the daily cap |
| nothing | identity not confirmed at step 1, so no code was attempted |

**Everything:**
- `pnpm sandbox:full --status` shows each unit's state;
- `.sandbox/logs/<service>.log` holds each service's log.

---

## 10. Checklist for a complete end-to-end run

- [ ] `pnpm sandbox:full --status`: every unit `✓ ready`; campaigns staged today
- [ ] Persona chosen from `.sandbox/personas/` (or a consented real identity meeting section 4)
- [ ] Signed in: ID number and date of birth, phone, code
- [ ] Applied: campaign, category, NESA index **checked** ("NESA confirms…"), certificate **verified with Irembo** (RDF/RCS), declaration, **Submit application**: **"Application received"**, with the application code written down
- [ ] RDF/RCS: "Your certificate number was sent with your application"; documents page state is verified or "an officer will read"
- [ ] `where-is-my-qr.sql` shows **QR issued** for the processing code
- [ ] Portal: **"Your exam QR code is ready"**, downloaded or printed; SMS invitation received
- [ ] Field station gate on the exam day: QR scanned, card ID typed, **ADMITTED**
- [ ] Same QR scanned again: refused as already admitted
