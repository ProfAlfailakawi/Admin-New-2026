// Confirms a "paid" notice with UPayments before anything is marked paid.
//
// A payment is never refused here. The gateway's own answer decides which invoice a payment
// settles; when that answer is missing (timeout, rate limit, no matching record) the notice
// is kept and asked about again, and the invoice stays as it was in the meantime.

export type GatewayState = "paid" | "failed" | "unknown";

export type LookupAttempt = {
  ok: boolean;
  data: any;
  rateLimited?: boolean;
  endpoint?: string;
  status?: number;
};

export type ClaimVerdict =
  | {
      state: "paid";
      /** Invoice/order ids this payment settles, as the gateway (or our own link record) names them. */
      ownerIds: string[];
      merchantRef: string;
      trackId: string;
      paymentId: string;
      amount: number | null;
      rawResult: string;
      data: any;
    }
  | { state: "failed" | "unknown"; reason: string };

const GATEWAY_SUFFIX = /_\d{10,}$/;
const BUSINESS_ID = /(?:INV|ORD)-[A-Za-z0-9-]+/i;

function text(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
}

/** "INV-5148_1765212060000" (the reference a link is created with) -> "INV-5148". */
export function businessIdFromReference(value: unknown): string {
  const raw = text(value).split(/[?#]/)[0].trim();
  if (!raw) return "";
  const embedded = raw.match(BUSINESS_ID);
  return (embedded ? embedded[0] : raw.replace(GATEWAY_SUFFIX, "")).trim();
}

/**
 * The reference this shop gave the gateway when the payment link was created.
 * `order_id` and `reference` are also used for the gateway's own ids, so those count only
 * when they carry one of ours.
 */
export function merchantReferenceOf(tx: any): string {
  if (!tx || typeof tx !== "object") return "";
  const merchantRefs = [
    tx.merchant_requested_order_id, tx.merchantRequestedOrderId, tx.requested_order_id,
    tx.requestedOrderId, tx.merchant_order_id, tx.merchantOrderId,
  ].map(text).filter(Boolean);
  const sharedRefs = [tx.reference?.id, tx.reference, tx.order?.reference, tx.order?.id, tx.order_id, tx.orderId].map(text);
  // The customer site's links carry a random "O-..." order id and put the invoice number in
  // `reference`, so a field that names one of our invoices or orders comes first.
  return [...merchantRefs, ...sharedRefs].find((ref) => BUSINESS_ID.test(ref))
    || merchantRefs[0]
    || sharedRefs.find((ref) => GATEWAY_SUFFIX.test(ref))
    || "";
}

/** The amount the gateway collected, or null when it does not say. */
export function gatewayAmountOf(tx: any): number | null {
  for (const value of [tx?.total_price, tx?.total_paid_non_kwd, tx?.amount, tx?.total]) {
    const n = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
    if (Number.isFinite(n) && n > 0) return n;
  }
  return null;
}

export function sameId(a: unknown, b: unknown): boolean {
  return Boolean(text(a)) && text(a).toUpperCase() === text(b).toUpperCase();
}

export type ClaimConfirmerDeps = {
  lookup: (id: string) => Promise<LookupAttempt>;
  read: (data: any) => { state: GatewayState; tx: any; trackId: string; paymentId: string; rawResult: string };
  /** Invoice/order ids of the payment link this server created with that gateway id. */
  ownersFromLinkRecord: (gatewayId: string) => Promise<string[]>;
  cooldownRemainingMs: () => number;
  noteRateLimited: () => void;
  now?: () => number;
  maxLookups?: number;
  maxChecksPerMinute?: number;
};

export function createPaidClaimConfirmer(deps: ClaimConfirmerDeps) {
  const now = deps.now ?? Date.now;
  const maxLookups = deps.maxLookups ?? 3;
  const maxChecksPerMinute = deps.maxChecksPerMinute ?? 40;
  const inFlight = new Map<string, Promise<ClaimVerdict>>();
  let recentChecks: number[] = [];

  async function run(ids: string[]): Promise<ClaimVerdict> {
    let last: ClaimVerdict = { state: "unknown", reason: "no-gateway-record" };
    for (const id of ids) {
      if (deps.cooldownRemainingMs() > 0) return { state: "unknown", reason: "gateway-cooldown" };
      let attempt: LookupAttempt;
      try {
        attempt = await deps.lookup(id);
      } catch {
        last = { state: "unknown", reason: "gateway-unreachable" };
        continue;
      }
      if (attempt.rateLimited) {
        deps.noteRateLimited();
        return { state: "unknown", reason: "gateway-rate-limited" };
      }
      if (!attempt.ok || !attempt.data || typeof attempt.data !== "object") continue;

      const answer = deps.read(attempt.data);
      if (answer.state === "failed") {
        last = { state: "failed", reason: "gateway-says-not-captured" };
        continue;
      }
      if (answer.state !== "paid") {
        last = { state: "unknown", reason: "gateway-not-final" };
        continue;
      }
      const merchantRef = merchantReferenceOf(answer.tx);
      const ownerIds = merchantRef
        ? [businessIdFromReference(merchantRef)].filter(Boolean)
        : await deps.ownersFromLinkRecord(answer.trackId || id);
      if (!ownerIds.length) {
        last = { state: "unknown", reason: "gateway-answer-names-no-invoice" };
        continue;
      }
      return {
        state: "paid",
        ownerIds,
        merchantRef,
        trackId: answer.trackId || id,
        paymentId: answer.paymentId || answer.trackId || id,
        amount: gatewayAmountOf(answer.tx),
        rawResult: answer.rawResult,
        data: attempt.data,
      };
    }
    return last;
  }

  /** `gatewayIds` in order of preference: the notice's track id first. */
  return function confirm(gatewayIds: unknown[]): Promise<ClaimVerdict> {
    const ids = [...new Set(gatewayIds.map(text).filter((id) => /^[A-Za-z0-9_.:-]{1,100}$/.test(id)))].slice(0, maxLookups);
    if (!ids.length) return Promise.resolve({ state: "unknown", reason: "no-gateway-id" });
    // The customer's return and the webhook arrive together: one question answers both.
    const running = inFlight.get(ids[0]);
    if (running) return running;
    const t = now();
    recentChecks = recentChecks.filter((at) => t - at < 60_000);
    if (recentChecks.length >= maxChecksPerMinute) return Promise.resolve({ state: "unknown", reason: "too-many-checks" });
    recentChecks.push(t);
    const job = run(ids).finally(() => inFlight.delete(ids[0]));
    inFlight.set(ids[0], job);
    return job;
  };
}

/** When to ask again about a notice the gateway could not confirm yet. */
export const CLAIM_RECHECK_DELAYS_MS = [70_000, 4 * 60_000, 12 * 60_000];
/** After this the notice is no longer asked about. */
export const CLAIM_MAX_AGE_MS = 48 * 60 * 60_000;
