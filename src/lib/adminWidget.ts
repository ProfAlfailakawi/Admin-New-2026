/**
 * The admin widgets' reading (the shared half is widgetGlance.ts). Counts and times only: no name, number, phone, address,
 * amount or order number. The same source as the Live Activity: the stored orders (recordState) and the conversations.
 */
import { createHash } from 'node:crypto';
import { readConversations, readSiteOrders, type LiveRole } from './adminLivePush';
import { recordState } from './recordState';

export type AdminLink = 'ok' | 'scan' | 'down';

export type AdminWidgetSource = {
  /** The merged site orders, as the page holds them. */
  orders: any[];
  conversations: Array<{ id: string; [key: string]: any }>;
  /** `waBridgeStatus().reason`; anything unknown says nothing about the link. */
  bridgeReason?: string;
  /** When the newest alert was written (ms). */
  lastAlertMs?: number;
};

export type AdminWidgetReading = {
  role: LiveRole;
  /** The Kuwait day `today` counts. */
  day: string;
  pending: number;
  support?: number;
  /** The longest waits, oldest first: what kind and since when (Unix seconds; absent when unknown). */
  waiting: Array<{ kind: 'order' | 'chat'; since?: number }>;
  today: number;
  /** The same weekday in the four weeks before, oldest first. Absent until the history reaches that far. */
  past?: number[];
  usual?: number;
  link?: AdminLink;
  alertAt?: number;
};

const DAY_MS = 24 * 3600 * 1000;
export const kuwaitDay = (ms: number) => new Date(ms + 3 * 3600 * 1000).toISOString().slice(0, 10);

function timeMs(raw: any): number {
  if (!raw) return 0;
  if (typeof raw?.toDate === 'function') return raw.toDate().getTime();
  if (typeof raw?.seconds === 'number') return raw.seconds * 1000;
  if (typeof raw === 'number') return raw;
  const parsed = new Date(raw).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

/** The same weekday one to four weeks back; null while the stored orders do not reach four weeks. */
export function sameWeekdays(orders: any[], nowMs: number): number[] | null {
  const days = [4, 3, 2, 1].map((weeks) => kuwaitDay(nowMs - weeks * 7 * DAY_MS));
  const counts = new Map(days.map((d) => [d, 0]));
  let oldest = Infinity;
  for (const o of orders || []) {
    const placed = timeMs(o?.date || o?.createdAt);
    if (!placed) continue;
    oldest = Math.min(oldest, placed);
    if (recordState(o) === 'cancelled') continue;
    const day = kuwaitDay(placed);
    if (counts.has(day)) counts.set(day, counts.get(day)! + 1);
  }
  return oldest !== Infinity && kuwaitDay(oldest) <= days[0] ? days.map((d) => counts.get(d)!) : null;
}

export const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return Math.round(sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2);
};

export function linkOf(reason: string | undefined): AdminLink | undefined {
  if (reason === 'ok') return 'ok';
  if (reason === 'needs_auth') return 'scan';
  return reason && ['stale', 'reported_offline', 'never_seen', 'starting', 'queue_stuck'].includes(reason) ? 'down' : undefined;
}

/** A partner sees site orders only: no conversations, no WhatsApp link. */
export function adminWidgetReading(source: AdminWidgetSource, role: LiveRole, nowMs: number): AdminWidgetReading {
  const { waiting: orders, today } = readSiteOrders(source.orders, nowMs);
  const chats = role === 'admin' ? readConversations(source.conversations, nowMs) : [];
  const seconds = (ms: number) => Math.floor(ms / 1000);
  const waiting = [...orders.map((w) => ({ kind: 'order' as const, w })), ...chats.map((w) => ({ kind: 'chat' as const, w }))]
    .sort((a, b) => (a.w.sinceMs || Infinity) - (b.w.sinceMs || Infinity))
    .slice(0, 6)
    .map(({ kind, w }) => ({ kind, ...(w.sinceMs ? { since: seconds(w.sinceMs) } : {}) }));
  const past = sameWeekdays(source.orders, nowMs);
  const link = role === 'admin' ? linkOf(source.bridgeReason) : undefined;
  return {
    role,
    day: kuwaitDay(nowMs),
    pending: orders.length,
    ...(role === 'admin' ? { support: chats.length } : {}),
    waiting,
    today,
    ...(past ? { past, usual: median(past) } : {}),
    ...(link ? { link } : {}),
    ...(role === 'admin' && source.lastAlertMs ? { alertAt: seconds(source.lastAlertMs) } : {}),
  };
}

/** What makes a push worth sending: something entered or left a queue, or the link changed. Ages and counts of the day do not. */
export function adminWidgetMoment(source: AdminWidgetSource, nowMs: number) {
  const orders = readSiteOrders(source.orders, nowMs).waiting.map((w) => w.key);
  const chats = readConversations(source.conversations, nowMs).map((w) => w.key);
  const link = linkOf(source.bridgeReason) ?? '';
  const hash = createHash('sha256').update(JSON.stringify([orders.sort(), chats.sort(), link])).digest('hex').slice(0, 32);
  return { hash, link, keys: [...orders, ...chats] };
}
