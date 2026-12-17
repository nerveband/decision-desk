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
    const unchangedAfterDeskClear =
      prev?.status === "resolved" && prev.resolvedBy === "desk" && prev.draft === draft && prev.question === question;
    const rec: StagedDecision = {
      id: prev?.id ?? stagedId(agent.id, key),
      key,
      status: unchangedAfterDeskClear ? "resolved" : "open",
      title,
      question,
      refresher: clean(input.context, LIMITS.short) ?? title,
      draft,
      channel: clean(input.channel, 40)?.toLowerCase() ?? null,
      recipient: clean(input.recipient, LIMITS.short),
      subject: clean(input.subject, LIMITS.title),
      account: clean(input.account, LIMITS.title),
      threadId: clean(input.threadId, LIMITS.title),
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
  const want = idOrKey.trim().replace(/^dec:/, "");
  return mutate(filePath, (items) => {
    const mine = items.filter((x) => x.status === "open" && (!agentId || x.agentId === agentId));
    const hit =
      mine.find((x) => x.id === want) ??
      mine.find((x) => sameKey(x.key, want)) ??
      mine.find((x) => sameKey(x.title, want)) ??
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

export async function findStagedDecision(filePath: string, id: string): Promise<StagedDecision | null> {
  const want = id.trim().replace(/^dec:/, "");
  if (!want.startsWith("stage:")) return null;
  return (await listStagedDecisions(filePath, { includeResolved: true })).find((x) => x.id === want) ?? null;
}

/** Open staged items in decisions.json shape, so the desk's explicit-decision parser renders them. */
export function stagedAsDecisionsJson(items: StagedDecision[]): string {
  return JSON.stringify({
    decisions: items
      .filter((x) => x.status === "open")
      .map((x) => ({
        id: x.id,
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
  sourceThreadId: string | null;
  sourceAccount: string | null;
  agentId: string | null;
}

/**
 * A thread that stages a draft which also lives in a mailbox would show twice. Keep the synced record
 * (it carries the real draft id for sending), give it the staging thread's link, and drop the copy.
 * Matches on account + thread id, or on thread id alone when one side has no account and the match is unique.
 */
export function mergeStagedWithSynced<T extends MergeableDecision>(staged: T[], synced: T[]): T[] {
  const tid = (d: T) => d.sourceThreadId?.trim().toLowerCase() || null;
  const acct = (d: T) => d.sourceAccount?.trim().toLowerCase() || null;
  const out = synced.slice();
  const kept: T[] = [];
  for (const s of staged) {
    const t = tid(s);
    let idx = -1;
    if (t) {
      const sameThread = out.map((d, i) => ({ d, i })).filter(({ d }) => tid(d) === t);
      const exact = sameThread.filter(({ d }) => acct(s) && acct(d) === acct(s));
      const loose = sameThread.filter(({ d }) => !acct(s) || !acct(d));
      idx = exact.length === 1 ? exact[0].i : exact.length === 0 && loose.length === 1 ? loose[0].i : -1;
    }
    if (idx < 0) {
      kept.push(s);
      continue;
    }
    if (!out[idx].agentId && s.agentId) out[idx] = { ...out[idx], agentId: s.agentId };
  }
  return [...kept, ...out];
}
