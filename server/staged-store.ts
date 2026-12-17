// Staged decisions store: any Paseo thread can put a decision or a word-for-word outgoing draft here,
// whether or not the draft exists in a mailbox. The desk reads it next to decisions.json.
// Self-contained (node: imports only) so bin/desk-stage.ts can run it with plain `node`.
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const STAGED_FILE = "staged-decisions.json";
const RESOLVED_KEEP_MS = 7 * 86_400_000;
const STALE_LOCK_MS = 15_000;
export const LIMITS = {
  openPerAgent: 20,
  openTotal: 200,
  title: 200,
  short: 1000,
  draft: 20_000,
  links: 6,
};

export interface StageDecisionInput {
  title: string;
  question?: string;
  draft?: string;
  channel?: string;
  recipient?: string;
  subject?: string;
  account?: string;
  threadId?: string;
  client?: string;
  context?: string;
  links?: string[];
  urgency?: "high" | "normal" | "low";
  key?: string;
}

export interface StagedDecision {
  id: string;
  key: string;
  status: "open" | "resolved";
  title: string;
  question: string;
  refresher: string;
  draft: string | null;
  channel: string | null;
  recipient: string | null;
  subject: string | null;
  account: string | null;
  threadId: string | null;
  client: string | null;
  previewUrls: string[];
  urgency: "high" | "normal" | "low";
  agentId: string | null;
  agentTitle: string | null;
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string | null;
  outcome?: string | null;
  /** "desk" when the user cleared it in Decision Desk, "agent" when the staging thread did. */
  resolvedBy?: "desk" | "agent" | null;
}

export interface StagingAgent {
  id: string | null;
  title: string | null;
}

function expandHome(p: string | null | undefined): string | null {
  if (!p || !p.trim()) return null;
  const t = p.trim();
  return t === "~" ? os.homedir() : t.startsWith("~/") ? path.join(os.homedir(), t.slice(2)) : t;
}

/** Store lives next to decisions.json when one is configured, otherwise in ~/.config/decision-desk. */
export function stagedDecisionsPath(decisionsJsonPath: string | null | undefined): string {
  const dec = expandHome(decisionsJsonPath);
  const dir = dec ? path.dirname(dec) : path.join(os.homedir(), ".config", "decision-desk");
  return path.join(dir, STAGED_FILE);
}

/** Same resolution as the plugin for shells: env override, then the desk config file, then the default. */
export function resolveStagedPathSync(env: NodeJS.ProcessEnv = process.env): string {
  const direct = expandHome(env.DECISION_DESK_STAGED_PATH);
  if (direct) return direct;
  const decEnv = expandHome(env.DECISION_DESK_DECISIONS_PATH);
  if (decEnv) return stagedDecisionsPath(decEnv);
  const cfgPath =
    expandHome(env.DECISION_DESK_CONFIG) ?? path.join(os.homedir(), ".config", "decision-desk", "config.json");
  try {
    const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
    if (cfg && typeof cfg.decisionsJsonPath === "string") return stagedDecisionsPath(cfg.decisionsJsonPath);
  } catch {}
  return stagedDecisionsPath(null);
}

function slug(text: string): string {
  return (
    text
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32)
      .replace(/-+$/g, "") || "item"
  );
}

/** Readable and collision-safe: agent prefix + slug + hash of the full agent id and key. */
export function stagedId(agentId: string | null, key: string): string {
  const owner = agentId ?? "cli";
  const hash = createHash("sha256").update(`${owner}\0${key.trim().toLowerCase()}`).digest("hex").slice(0, 8);
  return `stage:${owner.slice(0, 8)}:${slug(key)}-${hash}`;
}

/** Fingerprint of everything an approval acts on; any change means the user must look again. */
export function stagedRevision(rec: Pick<StagedDecision, "draft" | "question" | "channel" | "recipient" | "subject" | "account" | "threadId">): string {
  return createHash("sha256")
    .update(JSON.stringify([rec.draft, rec.question, rec.channel, rec.recipient, rec.subject, rec.account, rec.threadId]))
    .digest("hex")
    .slice(0, 10);
}

/** Desk item ids look like `dec:stage:<owner>:<slug>-<hash>@<revision>`. */
export function parseStagedRef(ref: string | null | undefined): { id: string; revision: string | null } | null {
  const bare = (ref ?? "").trim().replace(/^dec:/, "");
  if (!bare.startsWith("stage:")) return null;
  const at = bare.lastIndexOf("@");
  return at > 0 ? { id: bare.slice(0, at), revision: bare.slice(at + 1) || null } : { id: bare, revision: null };
}

async function readItems(filePath: string): Promise<StagedDecision[]> {
  let raw: string;
  try {
    raw = await fsp.readFile(filePath, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
  const parsed = JSON.parse(raw);
  const list = Array.isArray(parsed?.items) ? parsed.items : [];
  return list.filter((x: unknown) => x && typeof x === "object" && typeof (x as StagedDecision).id === "string");
}

async function acquireLock(lock: string): Promise<void> {
  const deadline = Date.now() + 5000;
  for (;;) {
    try {
      fs.mkdirSync(lock);
      return;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
    try {
      if (Date.now() - fs.statSync(lock).mtimeMs > STALE_LOCK_MS) {
        // Rename first so only one waiter can claim the stale lock; a fresh lock is never removed.
        const tomb = `${lock}.stale-${process.pid}-${randomBytes(4).toString("hex")}`;
        fs.renameSync(lock, tomb);
        fs.rmSync(tomb, { recursive: true, force: true });
        continue;
      }
    } catch {}
    if (Date.now() > deadline) throw new Error("staged decisions store is busy, try again");
    await new Promise((r) => setTimeout(r, 50));
  }
}

/** Serialize read-modify-write across agents and processes, then write atomically. */
async function mutate<T>(filePath: string, fn: (items: StagedDecision[]) => T): Promise<T> {
  await fsp.mkdir(path.dirname(filePath), { recursive: true });
  const lock = `${filePath}.lock`;
  await acquireLock(lock);
  try {
    let current: StagedDecision[];
    try {
      current = await readItems(filePath);
    } catch (err) {
      if (!(err instanceof SyntaxError)) throw err;
      // Keep a corrupt file for inspection instead of silently overwriting it.
      await fsp.rename(filePath, `${filePath}.corrupt-${Date.now()}`);
      current = [];
    }
    const nowMs = Date.now();
    const items = current.filter(
      (x) => x.status !== "resolved" || nowMs - Date.parse(x.resolvedAt ?? x.updatedAt) < RESOLVED_KEEP_MS,
    );
    const result = fn(items);
    const tmp = `${filePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
    await fsp.writeFile(tmp, `${JSON.stringify({ updatedAt: new Date().toISOString(), items }, null, 2)}\n`);
    await fsp.rename(tmp, filePath);
    return result;
  } finally {
    fs.rmSync(lock, { recursive: true, force: true });
  }
}

function clean(v: unknown, max: number): string | null {
  if (typeof v !== "string" || !v.trim()) return null;
  const t = v.trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

function safeLinks(links: unknown): string[] {
  if (!Array.isArray(links)) return [];
  const out: string[] = [];
  for (const u of links) {
    if (typeof u !== "string") continue;
    try {
      const url = new URL(u.trim());
      if ((url.protocol === "https:" || url.protocol === "http:") && url.hostname.includes(".") && !url.username && !url.password) {
        out.push(url.toString());
      }
    } catch {}
  }
  return Array.from(new Set(out)).slice(0, LIMITS.links);
}

const sameKey = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export async function stageDecision(
  filePath: string,
  input: StageDecisionInput,
  agent: StagingAgent,
): Promise<StagedDecision> {
  const title = clean(input.title, LIMITS.title);
  if (!title) throw new Error("title is required");
  const key = clean(input.key, LIMITS.title) ?? title;
  const now = new Date().toISOString();
  return mutate(filePath, (items) => {
    // Match by owner + key so ids from older versions keep updating in place.
    const prev = items.find((x) => x.agentId === agent.id && sameKey(x.key, key)) ?? null;
    const draft = clean(input.draft, LIMITS.draft);
    const question =
      clean(input.question, LIMITS.short) ??
      (draft ? "Approve and send this draft, edit it, or dismiss?" : "Approve, change, or dismiss?");
    if (!prev || prev.status === "resolved") {
      const open = items.filter((x) => x.status === "open");
      if (open.filter((x) => x.agentId === agent.id).length >= LIMITS.openPerAgent) {
        throw new Error(`this thread already has ${LIMITS.openPerAgent} open items; resolve some first`);
      }
      if (open.length >= LIMITS.openTotal) throw new Error("Decision Desk is full; resolve some items first");
    }
    // The user already cleared this exact item in the desk: re-staging it unchanged must not bring it back.
    const next = {
      draft,
      question,
      channel: clean(input.channel, 40)?.toLowerCase() ?? null,
      recipient: clean(input.recipient, LIMITS.short),
      subject: clean(input.subject, LIMITS.title),
      account: clean(input.account, LIMITS.title),
      threadId: clean(input.threadId, LIMITS.title),
    };
    const unchangedAfterDeskClear =
      prev?.status === "resolved" && prev.resolvedBy === "desk" && stagedRevision(prev) === stagedRevision(next);
    const rec: StagedDecision = {
      id: prev?.id ?? stagedId(agent.id, key),
      key,
      status: unchangedAfterDeskClear ? "resolved" : "open",
      title,
      refresher: clean(input.context, LIMITS.short) ?? title,
      ...next,
      client: clean(input.client, 60)?.toLowerCase() ?? null,
      previewUrls: safeLinks(input.links),
      urgency: input.urgency ?? (draft ? "high" : "normal"),
      agentId: agent.id,
      agentTitle: agent.title,
      createdAt: prev?.createdAt ?? now,
      updatedAt: unchangedAfterDeskClear ? prev!.updatedAt : now,
      resolvedAt: unchangedAfterDeskClear ? prev!.resolvedAt : null,
      outcome: unchangedAfterDeskClear ? prev!.outcome : null,
      resolvedBy: unchangedAfterDeskClear ? "desk" : null,
    };
    if (prev) items[items.indexOf(prev)] = rec;
    else items.push(rec);
    return rec;
  });
}

/**
 * Resolve by id, key or title. A thread (agentId set) can only resolve its own open items;
 * the desk and the CLI without PASEO_AGENT_ID (agentId null) can resolve any.
 */
export async function resolveStagedDecision(
  filePath: string,
  idOrKey: string,
  outcome: string,
  agentId: string | null,
  by: "desk" | "agent" = agentId ? "agent" : "desk",
): Promise<StagedDecision | null> {
  const want = parseStagedRef(idOrKey)?.id ?? idOrKey.trim();
  return mutate(filePath, (items) => {
    const mine = items.filter((x) => x.status === "open" && (!agentId || x.agentId === agentId));
    // The desk acts on exact ids only; key and title matching is for the owning thread's own commands.
    const hit =
      mine.find((x) => x.id === want) ??
      (by === "agent" || agentId ? mine.find((x) => sameKey(x.key, want)) ?? mine.find((x) => sameKey(x.title, want)) : undefined) ??
      null;
    if (!hit) return null;
    const now = new Date().toISOString();
    hit.status = "resolved";
    hit.outcome = outcome;
    hit.resolvedAt = now;
    hit.resolvedBy = by;
    hit.updatedAt = now;
    return hit;
  });
}

export async function listStagedDecisions(
  filePath: string,
  opts: { agentId?: string | null; includeResolved?: boolean } = {},
): Promise<StagedDecision[]> {
  let items: StagedDecision[];
  try {
    items = await readItems(filePath);
  } catch {
    return [];
  }
  return items.filter(
    (x) => (opts.includeResolved || x.status === "open") && (!opts.agentId || x.agentId === opts.agentId),
  );
}

export async function findStagedDecision(filePath: string, ref: string): Promise<StagedDecision | null> {
  const parsed = parseStagedRef(ref);
  if (!parsed) return null;
  return (await listStagedDecisions(filePath, { includeResolved: true })).find((x) => x.id === parsed.id) ?? null;
}

export type ClaimResult =
  | { ok: true; rec: StagedDecision }
  | { ok: false; reason: "missing" | "cleared" | "changed"; rec: StagedDecision | null };

/**
 * Single-use approval: atomically move the exact revision the user saw from open to approved.
 * A second approval, a cleared item, or a draft that changed since the card was opened is refused.
 */
export async function claimStagedRevision(filePath: string, ref: string, outcome = "approved"): Promise<ClaimResult> {
  const parsed = parseStagedRef(ref);
  if (!parsed) return { ok: false, reason: "missing", rec: null };
  return mutate(filePath, (items): ClaimResult => {
    const rec = items.find((x) => x.id === parsed.id) ?? null;
    if (!rec) return { ok: false, reason: "missing", rec: null };
    if (rec.status !== "open") return { ok: false, reason: "cleared", rec };
    if (!parsed.revision || parsed.revision !== stagedRevision(rec)) return { ok: false, reason: "changed", rec };
    const now = new Date().toISOString();
    Object.assign(rec, { status: "resolved", outcome, resolvedAt: now, resolvedBy: "desk", updatedAt: now });
    return { ok: true, rec: { ...rec } };
  });
}

/** Undo a claim when the relay could not be delivered, only if nothing changed meanwhile. */
export async function releaseStagedClaim(filePath: string, rec: StagedDecision): Promise<void> {
  await mutate(filePath, (items) => {
    const cur = items.find((x) => x.id === rec.id);
    if (cur && cur.status === "resolved" && cur.resolvedAt === rec.resolvedAt && stagedRevision(cur) === stagedRevision(rec)) {
      Object.assign(cur, { status: "open", outcome: null, resolvedAt: null, resolvedBy: null });
    }
  });
}

/** When the user clears the mailbox copy of a draft, clear the matching staged drafts too. */
export async function resolveStagedByGmailThread(
  filePath: string,
  account: string | null | undefined,
  threadId: string | null | undefined,
  outcome: string,
): Promise<number> {
  const tid = threadId?.trim().toLowerCase();
  if (!tid) return 0;
  const acct = account?.trim().toLowerCase() || null;
  return mutate(filePath, (items) => {
    const now = new Date().toISOString();
    let n = 0;
    for (const x of items) {
      if (x.status !== "open" || !x.draft || (x.channel ?? "gmail") !== "gmail") continue;
      if (x.threadId?.trim().toLowerCase() !== tid) continue;
      if (acct && x.account && x.account.trim().toLowerCase() !== acct) continue;
      Object.assign(x, { status: "resolved", outcome, resolvedAt: now, resolvedBy: "desk", updatedAt: now });
      n++;
    }
    return n;
  });
}

/** Open staged items in decisions.json shape, so the desk's explicit-decision parser renders them. */
export function stagedAsDecisionsJson(items: StagedDecision[]): string {
  return JSON.stringify({
    decisions: items
      .filter((x) => x.status === "open")
      .map((x) => ({
        // The revision rides in the desk id, so every action names the exact version the user saw.
        id: `${x.id}@${stagedRevision(x)}`,
        client: x.client,
        title: x.title,
        refresher: x.refresher,
        question: x.question,
        draft: x.subject && x.draft ? `Subject: ${x.subject}\n\n${x.draft}` : x.draft,
        channel: x.channel,
        recipient: x.recipient,
        who: x.recipient,
        account: x.account,
        threadId: x.threadId,
        previewUrls: x.previewUrls,
        urgency: x.urgency,
        agentId: x.agentId,
        createdAt: x.updatedAt,
      })),
  });
}

interface MergeableDecision {
  id: string;
  sourceThreadId: string | null;
  sourceAccount: string | null;
  agentId: string | null;
  draft: string | null;
  draftChannel: string | null;
}

const norm = (t: string | null | undefined) =>
  (t ?? "")
    .replace(/^Subject:[^\n]*\n+/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

/** Same text: the staged body's opening appears in the mailbox draft, or the other way round. */
function sameDraftText(a: string | null, b: string | null): boolean {
  const x = norm(a);
  const y = norm(b);
  if (!x || !y) return false;
  const probe = (s: string) => s.slice(0, 160);
  return y.includes(probe(x)) || x.includes(probe(y));
}

/**
 * A thread that stages a draft which also lives in a mailbox would show twice. Only a verified one-to-one
 * twin is merged: both are Gmail drafts on the same thread, the accounts agree (or the staged one has none),
 * and the text matches. The synced record is kept (it has the real draft id); anything ambiguous stays visible.
 */
export function mergeStagedWithSynced<T extends MergeableDecision>(staged: T[], synced: T[]): T[] {
  const tid = (d: T) => d.sourceThreadId?.trim().toLowerCase() || null;
  const acct = (d: T) => d.sourceAccount?.trim().toLowerCase() || null;
  const isGmailDraft = (d: T) => Boolean(d.draft?.trim()) && (d.draftChannel ?? "gmail").toLowerCase() === "gmail";
  const candidates = (s: T) =>
    synced
      .map((d, i) => ({ d, i }))
      .filter(
        ({ d }) =>
          isGmailDraft(s) &&
          isGmailDraft(d) &&
          tid(s) !== null &&
          tid(d) === tid(s) &&
          (!acct(s) || acct(d) === acct(s)) &&
          sameDraftText(s.draft, d.draft),
      );
  const claims = new Map<number, number>();
  staged.forEach((s) => {
    const c = candidates(s);
    if (c.length === 1) claims.set(c[0].i, (claims.get(c[0].i) ?? 0) + 1);
  });
  const out = synced.slice();
  const kept: T[] = [];
  for (const s of staged) {
    const c = candidates(s);
    const twin = c.length === 1 && claims.get(c[0].i) === 1 ? c[0].i : -1;
    if (twin < 0) {
      kept.push(s);
      continue;
    }
    if (!out[twin].agentId && s.agentId) out[twin] = { ...out[twin], agentId: s.agentId };
  }
  return [...kept, ...out];
}
