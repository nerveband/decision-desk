import type { DeskReliability, SendReceipt } from "./contracts";

/** Older than this, a sync or channel counts as stale and gets an honest warning. */
export const FRESHNESS_LIMIT_MS = 10 * 60_000;

const CHANNEL_LABELS: Record<string, string> = {
  gmail: "Gmail",
  whatsapp: "WhatsApp",
  slack: "Slack",
  imessage: "iMessage",
  calendar: "Calendar",
};

type RawHealth = { ok?: unknown; lastOkAt?: unknown; error?: unknown };

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v : null;
}

/** Parse the trust fields decision-desk-sync writes into inbox-feed.json. Null when absent. */
export function parseFeedReliability(feedText: string, receiptsText?: string | null): DeskReliability | null {
  let feed: Record<string, unknown>;
  try {
    const parsed = JSON.parse(feedText);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    feed = parsed as Record<string, unknown>;
  } catch {
    return null;
  }
  const rawHealth = feed.channelHealth;
  if (!rawHealth || typeof rawHealth !== "object") return null;

  const channels: DeskReliability["channels"] = [];
  for (const [id, raw] of Object.entries(rawHealth as Record<string, RawHealth & { accounts?: unknown }>)) {
    if (!raw || typeof raw !== "object") continue;
    const label = CHANNEL_LABELS[id] ?? id;
    channels.push({ id, label, ok: raw.ok === true, lastOkAt: str(raw.lastOkAt), error: str(raw.error) });
    // Per-account Gmail health: surface a single broken inbox by name
    if (raw.accounts && typeof raw.accounts === "object") {
      for (const [acct, a] of Object.entries(raw.accounts as Record<string, RawHealth>)) {
        if (!a || typeof a !== "object" || a.ok === true) continue;
        channels.push({
          id: `${id}:${acct}`,
          label: `${label} (${acct})`,
          ok: false,
          lastOkAt: str(a.lastOkAt),
          error: str(a.error),
        });
      }
    }
  }

  const rec = feed.reconciliation as Record<string, unknown> | undefined;
  const reconciliation =
    rec && typeof rec === "object"
      ? {
          ok: rec.ok === true,
          checkedAt: str(rec.checkedAt),
          missingCount: typeof rec.missingCount === "number" ? rec.missingCount : 0,
          missingThreadIds: Array.isArray(rec.missingThreadIds)
            ? rec.missingThreadIds.filter((t): t is string => typeof t === "string")
            : [],
        }
      : null;

  return {
    syncedAt: str(feed.generatedAt),
    syncMode: str(feed.syncMode),
    syncDurationMs: typeof feed.syncDurationMs === "number" ? feed.syncDurationMs : null,
    channels,
    reconciliation,
    sendReceipts: mergeReceipts(feed.sendReceipts, receiptsText),
  };
}

function toReceipt(raw: unknown): SendReceipt | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = str(r.id);
  const verifiedAt = str(r.verifiedAt);
  const channel = str(r.channel);
  if (!id || !verifiedAt || !channel) return null;
  return {
    id,
    channel,
    account: str(r.account),
    to: str(r.to),
    threadId: str(r.threadId),
    draftId: str(r.draftId),
    status: str(r.status) ?? "unknown",
    verifiedAt,
    detail: str(r.detail),
  };
}

/** Feed receipts plus the live send-receipts.json (written the moment a send is verified). */
function mergeReceipts(feedReceipts: unknown, receiptsText?: string | null): SendReceipt[] {
  const byId = new Map<string, SendReceipt>();
  const add = (list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const raw of list) {
      const r = toReceipt(raw);
      if (r) byId.set(r.id, r);
    }
  };
  add(feedReceipts);
  if (receiptsText) {
    try {
      const parsed = JSON.parse(receiptsText) as { receipts?: unknown };
      add(parsed?.receipts);
    } catch {
      // Ignore a partially written receipts file; the feed copy still applies
    }
  }
  return Array.from(byId.values())
    .sort((a, b) => Date.parse(b.verifiedAt) - Date.parse(a.verifiedAt))
    .slice(0, 25);
}

function ageLabel(ms: number): string {
  const mins = Math.max(0, Math.round(ms / 60_000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  return hrs < 24 ? `${hrs}h ago` : `${Math.round(hrs / 24)}d ago`;
}

export interface FreshnessState {
  healthy: boolean;
  /** Calm one-liner shown when healthy, e.g. "Synced 2m ago". */
  label: string;
  /** Specific, honest problems shown in amber only when something is broken or stale. */
  issues: string[];
}

export function evaluateFreshness(rel: DeskReliability | null | undefined, nowMs: number): FreshnessState | null {
  if (!rel) return null;
  const issues: string[] = [];
  const syncedMs = rel.syncedAt ? Date.parse(rel.syncedAt) : NaN;
  const syncAge = Number.isFinite(syncedMs) ? nowMs - syncedMs : Infinity;
  if (syncAge > FRESHNESS_LIMIT_MS) {
    issues.push(Number.isFinite(syncAge) ? `Last sync was ${ageLabel(syncAge)}` : "No sync time recorded");
  }
  for (const ch of rel.channels) {
    if (!ch.ok) {
      issues.push(`${ch.label} sync failed${ch.error ? `: ${ch.error}` : ""}`);
      continue;
    }
    const okMs = ch.lastOkAt ? Date.parse(ch.lastOkAt) : NaN;
    if (Number.isFinite(okMs) && nowMs - okMs > FRESHNESS_LIMIT_MS && syncAge <= FRESHNESS_LIMIT_MS) {
      issues.push(`${ch.label} last updated ${ageLabel(nowMs - okMs)}`);
    }
  }
  const missing = rel.reconciliation?.missingCount ?? 0;
  if (missing > 0) {
    issues.push(
      missing === 1
        ? "1 client email reached Gmail but is missing from the desk"
        : `${missing} client emails reached Gmail but are missing from the desk`,
    );
  }
  return {
    healthy: issues.length === 0,
    label: Number.isFinite(syncAge) ? `Synced ${ageLabel(syncAge)}` : "Not synced yet",
    issues,
  };
}

/** Confirmed-sent receipt for a relayed draft or thread, if decision-desk-sync has verified one. */
export function findSendReceipt(
  receipts: readonly SendReceipt[] | null | undefined,
  match: { draftId?: string | null; threadId?: string | null; sinceMs?: number },
): SendReceipt | null {
  if (!receipts) return null;
  const did = match.draftId?.toLowerCase() ?? "";
  const tid = match.threadId?.toLowerCase() ?? "";
  if (!did && !tid) return null;
  for (const r of receipts) {
    if (r.status !== "confirmed_sent") continue;
    if (match.sinceMs && Date.parse(r.verifiedAt) < match.sinceMs - 60_000) continue;
    if ((did && r.draftId?.toLowerCase() === did) || (tid && r.threadId?.toLowerCase() === tid)) return r;
  }
  return null;
}

export function describeReceipt(r: SendReceipt): string {
  const label = CHANNEL_LABELS[r.channel] ?? r.channel;
  const d = new Date(r.verifiedAt);
  const time = Number.isFinite(d.getTime())
    ? d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
    : "";
  return time ? `Sent via ${label} at ${time}` : `Sent via ${label}`;
}
