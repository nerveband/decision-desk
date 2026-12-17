// Staged decisions store: any Paseo thread can put a decision or a word-for-word outgoing draft here,
// whether or not the draft exists in a mailbox. The desk reads it next to decisions.json.
// Self-contained (node: imports only) so bin/desk-stage.ts can run it with plain `node`.
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const STAGED_FILE = "staged-decisions.json";
/** Resolved items keep full text this long (Undo, audit), then shrink to a small tombstone. */
const RESOLVED_FULL_MS = 7 * 86_400_000;
/** Tombstones remember what the user cleared, so an unchanged re-stage stays hidden. */
const TOMBSTONE_KEEP_MS = 90 * 86_400_000;
const MAX_TOMBSTONES = 1000;
/** A lock whose owner can't be checked (other host, no owner file) is stale after this. */
const UNVERIFIABLE_LOCK_MS = 60_000;
export const LIMITS = {
  openPerAgent: 20,
  openTotal: 200,
  title: 200,
  context: 1000,
  question: 2000,
  draft: 20_000,
  recipient: 1000,
  subject: 500,
  account: 320,
  threadId: 300,
  key: 1000,
  link: 2000,
  links: 6,
  lockWaitMs: 5000,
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
  /** Fingerprint of the approval payload, kept even after the text is dropped from a tombstone. */
  revision?: string;
  resolvedAt?: string | null;
  outcome?: string | null;
  /** "desk" when the user cleared it in Decision Desk, "agent" when the staging thread did. */
  resolvedBy?: "desk" | "agent" | null;
  /** True once a resolved item's text was dropped; it can no longer be reopened. */
  compacted?: boolean;
}

export interface StagingAgent {
  id: string | null;
  title: string | null;
}

/** Who resolves: the desk (exact id only, any owner) or an owner (its own items; null = shell items). */
export type StagedActor = { kind: "desk" } | { kind: "owner"; agentId: string | null };

export class StagedStoreError extends Error {}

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

/** One precedence for plugin and shell: DECISION_DESK_STAGED_PATH, then next to decisions.json. */
export function stagedPathFor(decisionsJsonPath: string | null | undefined, env: NodeJS.ProcessEnv = process.env): string {
  return expandHome(env.DECISION_DESK_STAGED_PATH) ?? stagedDecisionsPath(decisionsJsonPath);
}

/** Shell resolution: env override, then DECISION_DESK_DECISIONS_PATH, then the desk config file. */
export function resolveStagedPathSync(env: NodeJS.ProcessEnv = process.env): string {
  const decEnv = expandHome(env.DECISION_DESK_DECISIONS_PATH);
  if (decEnv || expandHome(env.DECISION_DESK_STAGED_PATH)) return stagedPathFor(decEnv, env);
  const cfgPath =
    expandHome(env.DECISION_DESK_CONFIG) ?? path.join(os.homedir(), ".config", "decision-desk", "config.json");
  try {
    const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
    if (cfg && typeof cfg.decisionsJsonPath === "string") return stagedDecisionsPath(cfg.decisionsJsonPath);
  } catch {}
  return stagedDecisionsPath(null);
}

/** Versions before 0b2454e kept the default store in ~/.orchestrator; copy it once to the new default. */
async function importLegacyDefault(filePath: string): Promise<void> {
  if (filePath !== stagedDecisionsPath(null) || fs.existsSync(filePath)) return;
  const legacy = path.join(os.homedir(), ".orchestrator", STAGED_FILE);
  if (!fs.existsSync(legacy)) return;
  await fsp.mkdir(path.dirname(filePath), { recursive: true });
  await fsp.copyFile(legacy, filePath, fs.constants.COPYFILE_EXCL).catch(() => {});
  await fsp.chmod(filePath, 0o600).catch(() => {});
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

/** Readable and collision-safe: agent prefix + slug + hash of the full agent id and full key. */
export function stagedId(agentId: string | null, key: string): string {
  const owner = agentId ?? "cli";
  const hash = createHash("sha256").update(`${owner}\0${key.trim().toLowerCase()}`).digest("hex").slice(0, 8);
  return `stage:${owner.slice(0, 8)}:${slug(key)}-${hash}`;
}

type RevisionFields = Pick<StagedDecision, "draft" | "question" | "channel" | "recipient" | "subject" | "account" | "threadId">;

/** Fingerprint of everything an approval acts on; any change means the user must look again. */
export function stagedRevision(rec: RevisionFields): string {
  return createHash("sha256")
    .update(JSON.stringify([rec.draft, rec.question, rec.channel, rec.recipient, rec.subject, rec.account, rec.threadId]))
    .digest("hex")
    .slice(0, 10);
}

export function revisionOf(rec: StagedDecision): string {
  return rec.revision ?? stagedRevision(rec);
}

/** Desk item ids look like `dec:stage:<owner>:<slug>-<hash>@<revision>`. */
export function parseStagedRef(ref: string | null | undefined): { id: string; revision: string | null } | null {
  const bare = (ref ?? "").trim().replace(/^dec:/, "");
  if (!bare.startsWith("stage:")) return null;
  const at = bare.lastIndexOf("@");
  return at > 0 ? { id: bare.slice(0, at), revision: bare.slice(at + 1) || null } : { id: bare, revision: null };
}

interface Envelope {
  gen: number;
  items: StagedDecision[];
}

/** Missing file = empty store. Unreadable JSON or an unexpected shape is an error, never "no decisions". */
async function readEnvelope(filePath: string): Promise<Envelope> {
  let raw: string;
  try {
    raw = await fsp.readFile(filePath, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { gen: 0, items: [] };
    throw err;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new StagedStoreError(`staged decisions file is not valid JSON: ${filePath}`);
  }
  const env = parsed as { gen?: unknown; items?: unknown };
  if (!env || typeof env !== "object" || Array.isArray(env) || !Array.isArray(env.items)) {
    throw new StagedStoreError(`staged decisions file has an unexpected shape: ${filePath}`);
  }
  const items = env.items.filter(
    (x: unknown): x is StagedDecision =>
      Boolean(x) && typeof x === "object" && typeof (x as StagedDecision).id === "string" && typeof (x as StagedDecision).key === "string",
  );
  return { gen: typeof env.gen === "number" ? env.gen : 0, items };
}

// ---- Lock: a directory with an owner file. A live owner is never broken, however long it pauses. ----

interface LockOwner {
  pid: number;
  host: string;
  token: string;
}

function readOwner(lock: string): LockOwner | null {
  try {
    const o = JSON.parse(fs.readFileSync(path.join(lock, "owner.json"), "utf8"));
    return typeof o?.token === "string" ? o : null;
  } catch {
    return null;
  }
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

function lockIsStale(lock: string, owner: LockOwner | null): boolean {
  if (owner && owner.host === os.hostname()) return !pidAlive(owner.pid);
  try {
    return Date.now() - fs.statSync(lock).mtimeMs > UNVERIFIABLE_LOCK_MS;
  } catch {
    return false;
  }
}

/**
 * Take a stale lock away. The rename is atomic, so only one waiter moves a given directory. If what moved
 * was not the stale lock we inspected (someone reclaimed it first), put it back; if that fails, its owner's
 * pre-commit check sees the lock is no longer theirs and retries instead of writing.
 */
function reclaimStaleLock(lock: string, observed: LockOwner | null): void {
  const tomb = `${lock}.stale-${process.pid}-${randomBytes(4).toString("hex")}`;
  try {
    fs.renameSync(lock, tomb);
  } catch {
    return;
  }
  const moved = readOwner(tomb);
  if ((moved?.token ?? null) !== (observed?.token ?? null)) {
    try {
      fs.renameSync(tomb, lock);
      return;
    } catch {}
  }
  fs.rmSync(tomb, { recursive: true, force: true });
}

async function acquireLock(lock: string): Promise<LockOwner> {
  const me: LockOwner = { pid: process.pid, host: os.hostname(), token: randomBytes(8).toString("hex") };
  const deadline = Date.now() + LIMITS.lockWaitMs;
  for (;;) {
    try {
      fs.mkdirSync(lock);
      fs.writeFileSync(path.join(lock, "owner.json"), JSON.stringify(me), { mode: 0o600 });
      return me;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
    const owner = readOwner(lock);
    if (lockIsStale(lock, owner)) {
      reclaimStaleLock(lock, owner);
      continue;
    }
    if (Date.now() > deadline) throw new StagedStoreError("staged decisions store is busy, try again");
    await new Promise((r) => setTimeout(r, 25 + Math.random() * 50));
  }
}

function ownsLock(lock: string, me: LockOwner): boolean {
  return readOwner(lock)?.token === me.token;
}

class LostLockError extends Error {}

/** Drop text from long-resolved items and bound how many tombstones are kept. */
function compact(items: StagedDecision[], nowMs: number): StagedDecision[] {
  const kept: StagedDecision[] = [];
  for (const x of items) {
    if (x.status !== "resolved") {
      kept.push(x);
      continue;
    }
    const age = nowMs - Date.parse(x.resolvedAt ?? x.updatedAt);
    if (age > TOMBSTONE_KEEP_MS) continue;
    if (age > RESOLVED_FULL_MS && !x.compacted) {
      kept.push({
        ...x,
        revision: revisionOf(x),
        draft: null,
        refresher: x.title,
        recipient: null,
        subject: null,
        previewUrls: [],
        compacted: true,
      });
    } else kept.push(x);
  }
  const tombs = kept.filter((x) => x.status === "resolved");
  if (tombs.length <= MAX_TOMBSTONES) return kept;
  const drop = new Set(
    tombs
      .sort((a, b) => Date.parse(a.resolvedAt ?? a.updatedAt) - Date.parse(b.resolvedAt ?? b.updatedAt))
      .slice(0, tombs.length - MAX_TOMBSTONES)
      .map((x) => x.id),
  );
  return kept.filter((x) => !drop.has(x.id));
}

/**
 * Serialize read-modify-write across threads and processes. The write commits only if this process still
 * owns the lock and nobody else wrote since the read (generation check); otherwise it retries.
 */
async function mutate<T>(filePath: string, fn: (items: StagedDecision[]) => T): Promise<T> {
  await fsp.mkdir(path.dirname(filePath), { recursive: true });
  await importLegacyDefault(filePath);
  const lock = `${filePath}.lock`;
  for (let attempt = 0; ; attempt++) {
    const me = await acquireLock(lock);
    try {
      let env: Envelope;
      try {
        env = await readEnvelope(filePath);
      } catch (err) {
        if (!(err instanceof StagedStoreError)) throw err;
        // Keep a corrupt file for inspection instead of silently overwriting it.
        await fsp.rename(filePath, `${filePath}.corrupt-${Date.now()}`);
        env = { gen: 0, items: [] };
      }
      const items = compact(env.items, Date.now());
      const result = fn(items);
      for (const x of items) if (x.status === "open") x.revision = stagedRevision(x);
      const tmp = `${filePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
      const body = `${JSON.stringify({ version: 1, gen: env.gen + 1, updatedAt: new Date().toISOString(), items }, null, 2)}\n`;
      await fsp.writeFile(tmp, body, { mode: 0o600 });
      const onDisk = await readEnvelope(filePath).catch(() => null);
      if (!ownsLock(lock, me) || (onDisk && onDisk.gen !== env.gen)) {
        await fsp.rm(tmp, { force: true });
        throw new LostLockError();
      }
      await fsp.rename(tmp, filePath);
      return result;
    } catch (err) {
      if (err instanceof LostLockError && attempt < 4) continue;
      if (err instanceof LostLockError) throw new StagedStoreError("staged decisions store is busy, try again");
      throw err;
    } finally {
      if (ownsLock(lock, me)) fs.rmSync(lock, { recursive: true, force: true });
    }
  }
}

function clamp(v: unknown, max: number): string | null {
  if (typeof v !== "string" || !v.trim()) return null;
  const t = v.trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/** Fields that get sent or decide where something goes are never shortened: too long is an error. */
function exact(v: unknown, max: number, name: string): string | null {
  if (typeof v !== "string" || !v.trim()) return null;
  const t = v.trim();
  if (t.length > max) throw new StagedStoreError(`${name} is too long (${t.length} characters, limit ${max}); shorten it or attach it as a file`);
  return t;
}

function safeLinks(links: unknown): string[] {
  if (!Array.isArray(links)) return [];
  const out: string[] = [];
  for (const u of links) {
    if (typeof u !== "string" || u.length > LIMITS.link) continue;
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
  const title = clamp(input.title, LIMITS.title);
  if (!title) throw new StagedStoreError("title is required");
  // The key is identity: keep it whole (never clamp before hashing or matching).
  const key = exact(input.key, LIMITS.key, "key") ?? exact(input.title, LIMITS.key, "title");
  if (!key) throw new StagedStoreError("title is required");
  const draft = exact(input.draft, LIMITS.draft, "draft");
  const next: RevisionFields = {
    draft,
    question:
      exact(input.question, LIMITS.question, "question") ??
      (draft ? "Approve and send this draft, edit it, or dismiss?" : "Approve, change, or dismiss?"),
    channel: exact(input.channel, 40, "channel")?.toLowerCase() ?? null,
    recipient: exact(input.recipient, LIMITS.recipient, "recipient"),
    subject: exact(input.subject, LIMITS.subject, "subject"),
    account: exact(input.account, LIMITS.account, "account"),
    threadId: exact(input.threadId, LIMITS.threadId, "threadId"),
  };
  const revision = stagedRevision(next);
  const now = new Date().toISOString();
  return mutate(filePath, (items) => {
    // Match by owner + full key so ids from older versions keep updating in place.
    const prev = items.find((x) => x.agentId === agent.id && sameKey(x.key, key)) ?? null;
    // The user already cleared this exact version in the desk: re-staging it unchanged must not bring it back.
    const keepCleared = prev?.status === "resolved" && prev.resolvedBy === "desk" && revisionOf(prev) === revision;
    if (keepCleared) return { ...prev! };
    if (!prev || prev.status === "resolved") {
      const open = items.filter((x) => x.status === "open");
      if (open.filter((x) => x.agentId === agent.id).length >= LIMITS.openPerAgent) {
        throw new StagedStoreError(`this thread already has ${LIMITS.openPerAgent} open items; resolve some first`);
      }
      if (open.length >= LIMITS.openTotal) throw new StagedStoreError("Decision Desk is full; resolve some items first");
    }
    const rec: StagedDecision = {
      id: prev?.id ?? stagedId(agent.id, key),
      key,
      status: "open",
      title,
      refresher: clamp(input.context, LIMITS.context) ?? title,
      ...next,
      client: clamp(input.client, 60)?.toLowerCase() ?? null,
      previewUrls: safeLinks(input.links),
      urgency: input.urgency ?? (draft ? "high" : "normal"),
      agentId: agent.id,
      agentTitle: agent.title,
      createdAt: prev?.createdAt ?? now,
      updatedAt: now,
      revision,
      resolvedAt: null,
      outcome: null,
      resolvedBy: null,
    };
    if (prev) items[items.indexOf(prev)] = rec;
    else items.push(rec);
    return rec;
  });
}

/**
 * The desk resolves by exact id only, any owner. An owner (a thread, or the shell with no thread id)
 * resolves only its own open items, by id, key or title.
 */
export async function resolveStagedDecision(
  filePath: string,
  idOrKey: string,
  outcome: string,
  actor: StagedActor,
): Promise<StagedDecision | null> {
  const want = parseStagedRef(idOrKey)?.id ?? idOrKey.trim();
  return mutate(filePath, (items) => {
    const open = items.filter((x) => x.status === "open");
    const hit =
      actor.kind === "desk"
        ? open.find((x) => x.id === want) ?? null
        : (() => {
            const mine = open.filter((x) => x.agentId === actor.agentId);
            return mine.find((x) => x.id === want) ?? mine.find((x) => sameKey(x.key, want)) ?? mine.find((x) => sameKey(x.title, want)) ?? null;
          })();
    if (!hit) return null;
    const now = new Date().toISOString();
    // The desk shows duplicate replies as one card, so clearing that card clears the whole group.
    const group = actor.kind === "desk" ? open.filter((o) => sameStagedDestination(hit, o)) : [];
    Object.assign(hit, { status: "resolved", outcome, resolvedAt: now, resolvedBy: actor.kind === "desk" ? "desk" : "agent", updatedAt: now });
    for (const o of group) Object.assign(o, { status: "resolved", outcome, resolvedAt: now, resolvedBy: "desk", updatedAt: now });
    return { ...hit };
  });
}

/** Undo in the desk: reopen an item the desk dismissed or cleared (not one that was approved). */
export async function reopenStagedDecision(filePath: string, ref: string): Promise<boolean> {
  const parsed = parseStagedRef(ref);
  if (!parsed) return false;
  return mutate(filePath, (items) => {
    const rec = items.find((x) => x.id === parsed.id);
    if (!rec || rec.status !== "resolved" || rec.resolvedBy !== "desk" || rec.compacted) return false;
    if (rec.outcome !== "dismissed" && rec.outcome !== "done") return false;
    if (parsed.revision && parsed.revision !== revisionOf(rec)) return false;
    const at = rec.resolvedAt;
    const reopen = { status: "open", outcome: null, resolvedAt: null, resolvedBy: null, updatedAt: new Date().toISOString() } as const;
    // Bring back the group cleared with it in the same step.
    for (const o of items) {
      if (o.id !== rec.id && o.status === "resolved" && o.resolvedBy === "desk" && !o.compacted && o.resolvedAt === at && o.outcome === rec.outcome && sameStagedDestination(rec, o)) {
        Object.assign(o, reopen);
      }
    }
    Object.assign(rec, reopen);
    return true;
  });
}

/** Throws StagedStoreError when the file can't be read, so callers can show it instead of an empty desk. */
export async function listStagedDecisions(
  filePath: string,
  opts: { agentId?: string | null; ownerOnly?: boolean; includeResolved?: boolean } = {},
): Promise<StagedDecision[]> {
  await importLegacyDefault(filePath);
  const { items } = await readEnvelope(filePath);
  return items.filter(
    (x) =>
      (opts.includeResolved || x.status === "open") &&
      (opts.ownerOnly ? x.agentId === (opts.agentId ?? null) : !opts.agentId || x.agentId === opts.agentId),
  );
}

export async function findStagedDecision(filePath: string, ref: string): Promise<StagedDecision | null> {
  const parsed = parseStagedRef(ref);
  if (!parsed) return null;
  return (await listStagedDecisions(filePath, { includeResolved: true })).find((x) => x.id === parsed.id) ?? null;
}

/** Lowercased email addresses in a recipient line, or the trimmed line itself when it has none. */
function recipientKey(r: string | null): string {
  const t = (r ?? "").toLowerCase();
  const emails = Array.from(new Set(t.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/g) ?? [])).sort();
  return emails.length ? emails.join(",") : t.replace(/\s+/g, " ").trim();
}

const emailsIn = (t: string) => new Set(t.toLowerCase().match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/g) ?? []);

/** Threads describe the sending account freely ("me@x.com (sends From info@y.com)"); any shared address counts. */
function accountsOverlap(a: string, b: string): boolean {
  const ea = emailsIn(a);
  const eb = emailsIn(b);
  if (!ea.size || !eb.size) return a.trim().toLowerCase() === b.trim().toLowerCase();
  for (const e of ea) if (eb.has(e)) return true;
  return false;
}

/**
 * Open staged drafts that would go out as replies in the same conversation to the same people.
 * Only one of them should ever be sent, whichever threads staged them.
 */
export function sameStagedDestination(a: StagedDecision, b: StagedDecision): boolean {
  if (a.id === b.id || !a.draft || !b.draft) return false;
  const ta = a.threadId?.trim().toLowerCase();
  if (!ta || ta !== b.threadId?.trim().toLowerCase()) return false;
  if ((a.channel ?? "gmail") !== (b.channel ?? "gmail")) return false;
  if (a.account && b.account && !accountsOverlap(a.account, b.account)) return false;
  const ra = recipientKey(a.recipient);
  return Boolean(ra) && ra === recipientKey(b.recipient);
}

const newestFirst = (a: StagedDecision, b: StagedDecision) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt);

/** Group open staged drafts by destination: the newest shows, the older ones ride along as `older`. */
export function groupStagedDuplicates(items: StagedDecision[]): Array<{ rec: StagedDecision; older: StagedDecision[] }> {
  const open = items.filter((x) => x.status === "open").sort(newestFirst);
  const taken = new Set<string>();
  const out: Array<{ rec: StagedDecision; older: StagedDecision[] }> = [];
  for (const rec of open) {
    if (taken.has(rec.id)) continue;
    const older = open.filter((o) => !taken.has(o.id) && sameStagedDestination(rec, o));
    for (const o of older) taken.add(o.id);
    taken.add(rec.id);
    out.push({ rec, older });
  }
  return out;
}

export type ClaimResult =
  | { ok: true; rec: StagedDecision; superseded: StagedDecision[] }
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
    if (!parsed.revision || parsed.revision !== revisionOf(rec)) return { ok: false, reason: "changed", rec };
    const now = new Date().toISOString();
    Object.assign(rec, { status: "resolved", outcome, resolvedAt: now, resolvedBy: "desk", updatedAt: now });
    // Approving one reply retires every other open draft to the same conversation and people, in the same
    // locked step, so a second email can never be approved by accident.
    const superseded: StagedDecision[] = [];
    for (const o of items) {
      if (o.status !== "open" || !sameStagedDestination(rec, o)) continue;
      Object.assign(o, { status: "resolved", outcome: "superseded", resolvedAt: now, resolvedBy: "desk", updatedAt: now });
      superseded.push({ ...o });
    }
    return { ok: true, rec: { ...rec }, superseded };
  });
}

/** Undo a claim when the relay could not be delivered, only if nothing changed meanwhile. */
export async function releaseStagedClaim(filePath: string, rec: StagedDecision, superseded: StagedDecision[] = []): Promise<void> {
  await mutate(filePath, (items) => {
    for (const r of [rec, ...superseded]) {
      const cur = items.find((x) => x.id === r.id);
      if (cur && cur.status === "resolved" && cur.resolvedAt === r.resolvedAt && revisionOf(cur) === revisionOf(r)) {
        Object.assign(cur, { status: "open", outcome: null, resolvedAt: null, resolvedBy: null });
      }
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
    decisions: groupStagedDuplicates(items).map(({ rec: x, older }) => ({
        // The revision rides in the desk id, so every action names the exact version the user saw.
        id: `${x.id}@${revisionOf(x)}`,
        client: x.client,
        title: x.title,
        refresher: older.length
          ? `${x.refresher}\n\nNewest of ${older.length + 1} drafts to this person in this conversation. Approving it retires the older ${older.length === 1 ? "one" : "ones"} from ${olderThreads(older)}.`
          : x.refresher,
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

function olderThreads(older: StagedDecision[]): string {
  const names = Array.from(new Set(older.map((o) => (o.agentTitle ? `"${o.agentTitle}"` : "another thread"))));
  return names.join(", ");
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
