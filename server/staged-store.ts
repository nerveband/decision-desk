// Staged decisions store: any Paseo thread can put a decision or a word-for-word outgoing draft here,
// whether or not the draft exists in a mailbox. The desk reads it next to decisions.json.
// Self-contained (node: imports only) so bin/desk-stage.ts can run it with plain `node`.
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const STAGED_FILE = "staged-decisions.json";
const RESOLVED_KEEP_MS = 7 * 86_400_000;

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
}

export interface StagingAgent {
  id: string | null;
  title: string | null;
}

export function stagedDecisionsPath(decisionsJsonPath: string | null | undefined): string {
  const dir = decisionsJsonPath ? path.dirname(decisionsJsonPath) : path.join(os.homedir(), ".orchestrator");
  return path.join(dir, STAGED_FILE);
}

function slug(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "item"
  );
}

export function stagedId(agentId: string | null, key: string): string {
  return `stage:${(agentId ?? "cli").slice(0, 8)}:${slug(key)}`;
}

async function readItems(filePath: string): Promise<StagedDecision[]> {
  try {
    const parsed = JSON.parse(await fsp.readFile(filePath, "utf8"));
    const list = Array.isArray(parsed?.items) ? parsed.items : [];
    return list.filter((x: unknown) => x && typeof x === "object" && typeof (x as StagedDecision).id === "string");
  } catch {
    return [];
  }
}

/** Serialize read-modify-write across agents with a lock directory, then write atomically. */
async function mutate<T>(filePath: string, fn: (items: StagedDecision[]) => T): Promise<T> {
  await fsp.mkdir(path.dirname(filePath), { recursive: true });
  const lock = `${filePath}.lock`;
  const deadline = Date.now() + 5000;
  for (;;) {
    try {
      fs.mkdirSync(lock);
      break;
    } catch {
      try {
        if (Date.now() - fs.statSync(lock).mtimeMs > 15_000) fs.rmSync(lock, { recursive: true, force: true });
      } catch {}
      if (Date.now() > deadline) throw new Error("staged decisions store is busy, try again");
      await new Promise((r) => setTimeout(r, 50));
    }
  }
  try {
    const nowMs = Date.now();
    const items = (await readItems(filePath)).filter(
      (x) => x.status !== "resolved" || nowMs - Date.parse(x.resolvedAt ?? x.updatedAt) < RESOLVED_KEEP_MS,
    );
    const result = fn(items);
    const tmp = `${filePath}.${process.pid}.tmp`;
    await fsp.writeFile(tmp, `${JSON.stringify({ updatedAt: new Date().toISOString(), items }, null, 2)}\n`);
    await fsp.rename(tmp, filePath);
    return result;
  } finally {
    fs.rmSync(lock, { recursive: true, force: true });
  }
}

const clean = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

export async function stageDecision(
  filePath: string,
  input: StageDecisionInput,
  agent: StagingAgent,
): Promise<StagedDecision> {
  const title = clean(input.title);
  if (!title) throw new Error("title is required");
  const key = clean(input.key) ?? title;
  const id = stagedId(agent.id, key);
  const now = new Date().toISOString();
  return mutate(filePath, (items) => {
    const prev = items.find((x) => x.id === id);
    const draft = clean(input.draft);
    const rec: StagedDecision = {
      id,
      key,
      status: "open",
      title,
      question:
        clean(input.question) ?? (draft ? "Approve and send this draft, edit it, or dismiss?" : "Approve, change, or dismiss?"),
      refresher: clean(input.context) ?? title,
      draft,
      channel: clean(input.channel)?.toLowerCase() ?? null,
      recipient: clean(input.recipient),
      subject: clean(input.subject),
      account: clean(input.account),
      threadId: clean(input.threadId),
      client: clean(input.client)?.toLowerCase() ?? null,
      previewUrls: (input.links ?? []).filter((u) => typeof u === "string" && /^https?:\/\//i.test(u)).slice(0, 6),
      urgency: input.urgency ?? (draft ? "high" : "normal"),
      agentId: agent.id,
      agentTitle: agent.title,
      createdAt: prev?.createdAt ?? now,
      updatedAt: now,
      resolvedAt: null,
      outcome: null,
    };
    if (prev) items[items.indexOf(prev)] = rec;
    else items.push(rec);
    return rec;
  });
}

export async function resolveStagedDecision(
  filePath: string,
  idOrKey: string,
  outcome: string,
  agentId: string | null,
): Promise<StagedDecision | null> {
  const want = idOrKey.trim();
  return mutate(filePath, (items) => {
    const hit =
      items.find((x) => x.id === want) ?? items.find((x) => x.id === stagedId(agentId, want)) ?? null;
    if (!hit) return null;
    const now = new Date().toISOString();
    hit.status = "resolved";
    hit.outcome = outcome;
    hit.resolvedAt = now;
    hit.updatedAt = now;
    return hit;
  });
}

export async function listStagedDecisions(
  filePath: string,
  opts: { agentId?: string | null; includeResolved?: boolean } = {},
): Promise<StagedDecision[]> {
  return (await readItems(filePath)).filter(
    (x) => (opts.includeResolved || x.status === "open") && (!opts.agentId || x.agentId === opts.agentId),
  );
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
 */
export function mergeStagedWithSynced<T extends MergeableDecision>(staged: T[], synced: T[]): T[] {
  const key = (d: T) =>
    d.sourceThreadId ? `${(d.sourceAccount ?? "").toLowerCase()}|${d.sourceThreadId.toLowerCase()}` : null;
  const syncedByKey = new Map<string, T>();
  for (const d of synced) {
    const k = key(d);
    if (k) syncedByKey.set(k, d);
  }
  const kept: T[] = [];
  for (const s of staged) {
    const k = key(s);
    const twin = k ? syncedByKey.get(k) : undefined;
    if (!twin) {
      kept.push(s);
      continue;
    }
    if (!twin.agentId && s.agentId) twin.agentId = s.agentId;
  }
  return [...kept, ...synced];
}
