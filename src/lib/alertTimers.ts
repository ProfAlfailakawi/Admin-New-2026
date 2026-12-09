import crypto from "node:crypto";

// Helpers for the two event sources of the payment alerts:
//  - Cloud Tasks wake-ups booked for the exact moment an unpaid item turns 10 and 30
//    minutes old (and for a failed payment that is still inside its grace period);
//  - Firestore change events (Eventarc) that arrive within seconds of any write to an
//    invoice or order, so "paid" and "failed" alert the moment either server records them.

export type AlertItemKind = "invoice" | "order";
export type AlertTimerKind = AlertItemKind | "selftest";

export type AlertTimer = { kind: AlertTimerKind; id: string; dueAt: string };

/**
 * Wake-up times for the "not paid yet" reminders of an item born at `bornAtMs`: one per
 * stage delay, each `slackMs` after the moment the alerts check starts treating that
 * stage as due, so a Cloud Tasks clock slightly ahead of this server cannot fire it early.
 * Times that are already past (or about to be) are left out: the caller's own check
 * covers those stages.
 */
export function pendingAlertWakeTimes(
  bornAtMs: number,
  nowMs: number,
  stageDelaysMs: number[],
  slackMs = 5_000,
): number[] {
  if (!Number.isFinite(bornAtMs) || !Number.isFinite(nowMs)) return [];
  return [...new Set(stageDelaysMs)]
    .filter((delay) => Number.isFinite(delay) && delay >= 0)
    .map((delay) => bornAtMs + delay + slackMs)
    .filter((at) => at > nowMs + 1_000)
    .sort((a, b) => a - b);
}

/**
 * Cloud Tasks task id for a wake-up. Hashed, because sequential names slow a queue down,
 * and the same for two callers that book the same item within the same minute (the
 * creation call and the Firestore event both book one), so the queue keeps only one.
 */
export function alertTimerTaskId(kind: AlertTimerKind, id: string, dueAtMs: number): string {
  return crypto
    .createHash("sha256")
    .update(`${kind}|${id}|${Math.floor(dueAtMs / 60_000)}`)
    .digest("hex");
}

function canonicalTimer(timer: AlertTimer) {
  return `alert-timer|${timer.kind}|${timer.id}|${timer.dueAt}`;
}

export function signAlertTimer(secret: string, timer: AlertTimer): string {
  return crypto.createHmac("sha256", secret).update(canonicalTimer(timer)).digest("hex");
}

/** The wake-up a request carries, or null unless this server signed it. */
export function readSignedAlertTimer(secret: string, body: unknown): AlertTimer | null {
  if (!secret || !body || typeof body !== "object") return null;
  const { kind, id, dueAt, sig } = body as Record<string, unknown>;
  if (kind !== "invoice" && kind !== "order" && kind !== "selftest") return null;
  if (typeof id !== "string" || !id || id.length > 200) return null;
  if (typeof dueAt !== "string" || Number.isNaN(Date.parse(dueAt))) return null;
  if (typeof sig !== "string" || !/^[0-9a-f]{64}$/.test(sig)) return null;
  const timer: AlertTimer = { kind, id, dueAt };
  const expected = Buffer.from(signAlertTimer(secret, timer), "hex");
  return crypto.timingSafeEqual(expected, Buffer.from(sig, "hex")) ? timer : null;
}

const ALERT_COLLECTIONS: Record<string, AlertItemKind> = { invoices: "invoice", orders: "order" };
const SAFE_DOC_ID = /^[A-Za-z0-9_.@:+-]{1,200}$/;

export type AlertEventTarget = { collection: "invoices" | "orders"; kind: AlertItemKind; docId: string };

function headerText(headers: Record<string, unknown>, name: string) {
  const value = headers[name];
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return String(value[0] ?? "");
  return "";
}

/**
 * The invoice or order a Firestore change event is about, read from the CloudEvent
 * headers Eventarc sends in binary mode (`ce-document: invoices/INV-5148`, or
 * `ce-subject: documents/invoices/INV-5148`). Anything else is null.
 */
export function alertEventTarget(headers: Record<string, unknown>): AlertEventTarget | null {
  let path = headerText(headers, "ce-document");
  if (!path) {
    const subject = headerText(headers, "ce-subject");
    if (subject.startsWith("documents/")) path = subject.slice("documents/".length);
  }
  const parts = path.split("/");
  if (parts.length !== 2) return null;
  const [collection, docId] = parts;
  const kind = ALERT_COLLECTIONS[collection];
  // Invoice and order ids are plain ASCII (INV-5148, ORD-1794385001961-FQQ1). Anything
  // else is ignored here (the safety pass still sees it), so the id is safe to log.
  if (!kind || !SAFE_DOC_ID.test(docId)) return null;
  return { collection: collection as AlertEventTarget["collection"], kind, docId };
}
