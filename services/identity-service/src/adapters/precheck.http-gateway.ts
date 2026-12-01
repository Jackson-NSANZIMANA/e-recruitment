// ══════════════════════════════════════════════════════════════════
// identity-service — PrecheckGateway adapter (HTTP, SYSTEM token)
//
// POST eligibility-service /v1/eligibility/education-precheck
// POST background-vetting-service /v1/clearance/precheck
//
// Each answer is matched against the closed outcome list for that check and
// rebuilt: nothing else a sibling adds can reach the citizen. Anything outside
// the pinned contract is an infrastructure fault (UpstreamUnavailableError),
// with the body discarded.
// ══════════════════════════════════════════════════════════════════

import { UpstreamUnavailableError } from '../domain/identity.errors.js';
import {
  CLEARANCE_PRECHECK_OUTCOMES,
  EDUCATION_PRECHECK_OUTCOMES,
  type ClearancePrecheckOutcome,
  type EducationPrecheckOutcome,
  type PrecheckGateway,
  type PrecheckInput,
  type PrecheckResult,
} from '../ports/precheck-gateway.js';

export interface HttpPrecheckGatewayOptions {
  readonly iamBaseUrl: string;
  readonly eligibilityBaseUrl: string;
  readonly vettingBaseUrl: string;
  readonly clientId: string;
  readonly clientSecret: string;
  /** The registries are slower than a sibling read: NESA and Irembo each answer within their own timeouts. */
  readonly timeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
}

const TOKEN_REFRESH_MARGIN_MS = 60_000;
const DEFAULT_TIMEOUT_MS = 12_000;

/** The 503 codes a sibling answers when ITS registry is down (an outage, never a verdict). */
const REGISTRY_DOWN: ReadonlySet<string> = new Set(['NESA_UNAVAILABLE', 'IREMBO_UNAVAILABLE']);

/** PURE. A sibling's answer to the closed result, or null when it is outside the pinned contract. */
export function readPrecheckAnswer<O extends string>(status: number, body: unknown, outcomes: readonly O[]): PrecheckResult<O> | null {
  const b = body !== null && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  if (status === 200) {
    const outcome = b['outcome'];
    return typeof outcome === 'string' && (outcomes as readonly string[]).includes(outcome) ? { kind: 'ANSWER', outcome: outcome as O } : null;
  }
  if (status === 409 && b['status'] === 'CAMPAIGN_NOT_OPEN') return { kind: 'CAMPAIGN_NOT_OPEN' };
  if (status === 409 && b['status'] === 'NESA_NOT_APPLICABLE') return { kind: 'NOT_APPLICABLE' };
  // background-vetting-service serves the certificate check only when the Irembo certificate flow is on
  // (CLEARANCE_MODE=IREMBO_CERTIFICATE). The transport's own "no such route" means the flow is off here,
  // so no certificate is asked for: not applicable, not an outage. (An unknown APPLICANT is a different body.)
  if (status === 404 && b['error'] === 'NOT_FOUND') return { kind: 'NOT_APPLICABLE' };
  // shared-http renders an HttpError as { error: CODE, ... }.
  if (status === 503 && typeof b['error'] === 'string' && REGISTRY_DOWN.has(b['error'])) return { kind: 'REGISTRY_UNAVAILABLE' };
  return null;
}

interface CachedToken {
  readonly token: string;
  readonly expiresAtMs: number;
}

export class HttpPrecheckGateway implements PrecheckGateway {
  readonly #opts: HttpPrecheckGatewayOptions;
  readonly #fetch: typeof fetch;
  readonly #timeoutMs: number;
  #cached: CachedToken | null = null;

  constructor(options: HttpPrecheckGatewayOptions) {
    this.#opts = options;
    this.#fetch = options.fetchImpl ?? fetch;
    this.#timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  education(input: PrecheckInput & { readonly nesaIndexNumber: string }): Promise<PrecheckResult<EducationPrecheckOutcome>> {
    return this.#post(`${this.#opts.eligibilityBaseUrl}/v1/eligibility/education-precheck`, 'eligibility-service', {
      applicantId: input.applicantId,
      campaignCode: input.campaignCode,
      category: input.category,
      nesaIndexNumber: input.nesaIndexNumber,
    }, EDUCATION_PRECHECK_OUTCOMES);
  }

  clearance(input: PrecheckInput & { readonly clearanceCertificateNumber: string | null }): Promise<PrecheckResult<ClearancePrecheckOutcome>> {
    return this.#post(`${this.#opts.vettingBaseUrl}/v1/clearance/precheck`, 'background-vetting-service', {
      applicantId: input.applicantId,
      campaignCode: input.campaignCode,
      category: input.category,
      // Absent, not null, on the wire when the citizen asks only whether a certificate is required.
      ...(input.clearanceCertificateNumber === null ? {} : { clearanceCertificateNumber: input.clearanceCertificateNumber }),
    }, CLEARANCE_PRECHECK_OUTCOMES);
  }

  async #post<O extends string>(url: string, sibling: string, body: Record<string, string>, outcomes: readonly O[]): Promise<PrecheckResult<O>> {
    const token = await this.#systemToken();
    let res: Response;
    try {
      res = await this.#fetch(url, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
    } catch (cause) {
      throw new UpstreamUnavailableError(`${sibling} unreachable`, { cause });
    }
    if (res.status === 401) this.#cached = null; // expired between the cache check and use: the next call mints fresh
    const answer = readPrecheckAnswer(res.status, await res.json().catch(() => null), outcomes);
    if (answer === null) throw new UpstreamUnavailableError(`${sibling} precheck responded ${String(res.status)} outside its contract`);
    return answer;
  }

  async #systemToken(): Promise<string> {
    const now = Date.now();
    if (this.#cached && this.#cached.expiresAtMs - now > TOKEN_REFRESH_MARGIN_MS) return this.#cached.token;
    let res: Response;
    try {
      res = await this.#fetch(`${this.#opts.iamBaseUrl}/v1/auth/service/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ clientId: this.#opts.clientId, clientSecret: this.#opts.clientSecret }),
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
    } catch (cause) {
      throw new UpstreamUnavailableError('iam-service unreachable', { cause });
    }
    if (res.status !== 200) throw new UpstreamUnavailableError(`iam-service token request responded ${String(res.status)}`);
    const body = (await res.json()) as { token?: string; expiresAt?: string };
    if (typeof body.token !== 'string' || typeof body.expiresAt !== 'string') throw new UpstreamUnavailableError('iam-service token response malformed');
    this.#cached = { token: body.token, expiresAtMs: Date.parse(body.expiresAt) };
    return body.token;
  }
}
