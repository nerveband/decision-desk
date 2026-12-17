import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { parseExplicitDecisionsJson } from "../server/parsers";
import { formatRelayMessage } from "../server/relay";
import {
  LIMITS,
  claimStagedRevision,
  parseStagedRef,
  releaseStagedClaim,
  reopenStagedDecision,
  resolveStagedByGmailThread,
  findStagedDecision,
  listStagedDecisions,
  mergeStagedWithSynced,
  resolveStagedDecision,
  resolveStagedPathSync,
  stageDecision,
  stagedAsDecisionsJson,
  stagedDecisionsPath,
  stagedId,
} from "../server/staged-store";
import { cliCommand, createStagingTools, deskStagingInstructions, findCliPath } from "../server/agent-tools";

const AGENT = { id: "c514fb42-63b1-4b6c-b68b-a573e8ea4422", title: "ISLA: EA inbox sweep" };
const ROOT = path.resolve(__dirname, "..");

async function tmpDir() {
  return fsp.mkdtemp(path.join(os.tmpdir(), "desk-staged-"));
}
async function tmpStore() {
  return stagedDecisionsPath(path.join(await tmpDir(), "decisions.json"));
}
const decs = async (store: string) =>
  parseExplicitDecisionsJson(stagedAsDecisionsJson(await listStagedDecisions(store)));

test("a draft staged by a thread (not in any mailbox) renders as a desk decision linked to that thread", async () => {
  const store = await tmpStore();
  await stageDecision(
    store,
    {
      title: "Reply to Ali about the Hafiz Quran swap",
      draft: "Salaam Ali,\n\nThe new logo is live.",
      channel: "gmail",
      recipient: "Ali <ali@example.com>",
      subject: "Re: Hafiz Quran for Schools",
      client: "ISLA",
      links: ["https://example.com/preview", "not-a-url", "https://user:pw@evil.example.com/", "http://localhost/x"],
    },
    AGENT,
  );
  const [dec] = await decs(store);
  assert.match(dec.id, /^stage:c514fb42:reply-to-ali-about-the-hafiz-qur-[0-9a-f]{8}@[0-9a-f]{10}$/);
  assert.equal(dec.agentId, AGENT.id);
  assert.equal(dec.client, "isla");
  assert.equal(dec.draftRecipient, "Ali <ali@example.com>");
  assert.match(dec.draft ?? "", /^Subject: Re: Hafiz Quran for Schools\n\nSalaam Ali/);
  assert.equal(dec.urgency, "high");
  const stored = (await listStagedDecisions(store))[0];
  assert.deepEqual(stored.previewUrls, ["https://example.com/preview"]);
});

test("ids do not collide on long shared prefixes, non-ASCII titles, or agent ids with the same first 8 chars", () => {
  const long = "Reply to the Pleasant View School board about the renewal";
  assert.notEqual(stagedId(AGENT.id, `${long} A`), stagedId(AGENT.id, `${long} B`));
  assert.notEqual(stagedId(AGENT.id, "رد على علي"), stagedId(AGENT.id, "رسالة إلى ليزا"));
  assert.notEqual(stagedId("agent-1000", "x"), stagedId("agent-1001", "x"));
  assert.equal(stagedId(AGENT.id, "Same Key"), stagedId(AGENT.id, "same key "));
});

test("re-staging updates in place (including ids from older versions); threads cannot resolve each other's items", async () => {
  const store = await tmpStore();
  await fsp.mkdir(path.dirname(store), { recursive: true });
  const legacy = {
    id: "stage:c514fb42:pv", key: "pv", status: "open", title: "Pleasant View note", question: "q", refresher: "r",
    draft: "v0", channel: null, recipient: null, subject: null, account: null, threadId: null, client: null,
    previewUrls: [], urgency: "high", agentId: AGENT.id, agentTitle: null, createdAt: "2026-12-17T00:00:00Z",
    updatedAt: "2026-12-17T00:00:00Z",
  };
  await fsp.writeFile(store, JSON.stringify({ items: [legacy] }));
  const b = await stageDecision(store, { title: "Pleasant View note", draft: "v2", key: "pv" }, AGENT);
  assert.equal(b.id, "stage:c514fb42:pv");
  assert.equal(b.createdAt, legacy.createdAt);
  await stageDecision(store, { title: "Go live?", key: "pv" }, { id: "other-agent", title: null });
  assert.equal((await listStagedDecisions(store)).length, 2);

  assert.equal(await resolveStagedDecision(store, "stage:c514fb42:pv", "sent", { kind: "owner", agentId: "other-agent" }), null);
  assert.ok(await resolveStagedDecision(store, "pv", "sent", { kind: "owner", agentId: AGENT.id }));
  assert.equal(await resolveStagedDecision(store, "pv", "sent", { kind: "owner", agentId: AGENT.id }), null, "already resolved");
  assert.deepEqual((await listStagedDecisions(store)).map((x) => x.agentId), ["other-agent"]);
});

test("an item the user cleared in the desk stays hidden when re-staged unchanged, and returns when it changes", async () => {
  const store = await tmpStore();
  const a = await stageDecision(store, { title: "Ali reply", draft: "v1" }, AGENT);
  assert.ok(await resolveStagedDecision(store, `dec:${a.id}`, "dismissed", { kind: "desk" }));
  const again = await stageDecision(store, { title: "Ali reply", draft: "v1" }, AGENT);
  assert.equal(again.status, "resolved");
  assert.equal((await decs(store)).length, 0);
  const changed = await stageDecision(store, { title: "Ali reply", draft: "v2, softer" }, AGENT);
  assert.equal(changed.status, "open");
  assert.equal((await decs(store)).length, 1);
});

test("parallel stages from many threads all land, and caps stop a flood", async () => {
  const store = await tmpStore();
  await Promise.all(
    Array.from({ length: 12 }, (_, i) => stageDecision(store, { title: `Item ${i}` }, { id: `agent-${i}`, title: null })),
  );
  assert.equal((await listStagedDecisions(store)).length, 12);
  for (let i = 0; i < LIMITS.openPerAgent; i++) await stageDecision(store, { title: `Spam ${i}` }, AGENT);
  await assert.rejects(stageDecision(store, { title: "one too many" }, AGENT), /already has/);
  const big = await stageDecision(store, { title: "x".repeat(500), key: "big", draft: "y".repeat(LIMITS.draft) }, { id: "z", title: null });
  assert.equal(big.title.length, LIMITS.title, "display title is shortened");
  assert.equal(big.draft?.length, LIMITS.draft, "a draft at the limit is kept whole");
});

test("outgoing text and destinations are never shortened: too long is refused; long keys stay distinct", async () => {
  const store = await tmpStore();
  await assert.rejects(stageDecision(store, { title: "Huge", draft: "y".repeat(LIMITS.draft + 1) }, AGENT), /draft is too long/);
  await assert.rejects(stageDecision(store, { title: "Huge", draft: "ok", recipient: "r".repeat(LIMITS.recipient + 1) }, AGENT), /recipient is too long/);
  const prefix = "k".repeat(250);
  const a = await stageDecision(store, { title: "A", key: `${prefix}-a` }, AGENT);
  const b = await stageDecision(store, { title: "B", key: `${prefix}-b` }, AGENT);
  assert.notEqual(a.id, b.id, "keys sharing a long prefix do not collapse");
  assert.equal((await listStagedDecisions(store)).length, 2);
  const again = await stageDecision(store, { title: "A2", key: `${prefix}-a` }, AGENT);
  assert.equal(again.id, a.id, "full key still updates in place");
});

test("a cleared item stays hidden after its text is compacted, and Undo reopens only desk dismissals", async () => {
  const store = await tmpStore();
  const a = await stageDecision(store, { title: "Ali reply", draft: "v1", recipient: "ali@x.org" }, AGENT);
  const deskId = JSON.parse(stagedAsDecisionsJson(await listStagedDecisions(store))).decisions[0].id;
  assert.ok(await resolveStagedDecision(store, deskId, "dismissed", { kind: "desk" }));
  // Age the tombstone past the full-text window.
  const raw = JSON.parse(await fsp.readFile(store, "utf8"));
  raw.items[0].resolvedAt = new Date(Date.now() - 30 * 86_400_000).toISOString();
  await fsp.writeFile(store, JSON.stringify(raw));
  await stageDecision(store, { title: "Other", key: "other" }, AGENT);
  const tomb = (await listStagedDecisions(store, { includeResolved: true })).find((x) => x.id === a.id)!;
  assert.equal(tomb.compacted, true);
  assert.equal(tomb.draft, null);
  assert.equal((await stageDecision(store, { title: "Ali reply", draft: "v1", recipient: "ali@x.org" }, AGENT)).status, "resolved", "unchanged re-stage stays hidden");
  assert.equal((await stageDecision(store, { title: "Ali reply", draft: "v1", recipient: "omar@x.org" }, AGENT)).status, "open", "a new recipient is a new approval");

  const b = await stageDecision(store, { title: "Undo me", draft: "hi", key: "undo" }, AGENT);
  const bId = JSON.parse(stagedAsDecisionsJson([b])).decisions[0].id;
  await resolveStagedDecision(store, bId, "dismissed", { kind: "desk" });
  assert.equal(await reopenStagedDecision(store, bId), true);
  const claim = await claimStagedRevision(store, bId);
  assert.ok(claim.ok);
  assert.equal(await reopenStagedDecision(store, bId), false, "an approval can't be undone from the desk");
});

test("an unreadable or wrong-shaped store is an error for readers, not an empty desk", async () => {
  const store = await tmpStore();
  await fsp.writeFile(store, JSON.stringify({ decisions: [] }));
  await assert.rejects(listStagedDecisions(store), /unexpected shape/);
  await fsp.writeFile(store, "{nope");
  await assert.rejects(listStagedDecisions(store), /not valid JSON/);
});

test("a live lock owner is never broken, even when it pauses; a dead owner's lock is reclaimed", async () => {
  const store = await tmpStore();
  const lock = `${store}.lock`;
  await fsp.mkdir(lock);
  await fsp.writeFile(path.join(lock, "owner.json"), JSON.stringify({ pid: process.pid, host: os.hostname(), token: "live" }));
  const old = new Date(Date.now() - 10 * 60_000);
  fs.utimesSync(lock, old, old);
  const saved = LIMITS.lockWaitMs;
  LIMITS.lockWaitMs = 300;
  try {
    await assert.rejects(stageDecision(store, { title: "blocked" }, AGENT), /busy/);
  } finally {
    LIMITS.lockWaitMs = saved;
  }
  await fsp.writeFile(path.join(lock, "owner.json"), JSON.stringify({ pid: 999_999_99, host: os.hostname(), token: "dead" }));
  await stageDecision(store, { title: "after dead owner" }, AGENT);
  assert.equal((await listStagedDecisions(store)).length, 1);
  assert.ok(!fs.existsSync(lock));
});

test("many processes racing through stale-lock recovery lose no writes", async () => {
  const store = await tmpStore();
  const lock = `${store}.lock`;
  await fsp.mkdir(lock);
  await fsp.writeFile(path.join(lock, "owner.json"), JSON.stringify({ pid: 999_999_98, host: os.hostname(), token: "dead" }));
  const cli = path.join(ROOT, "bin", "desk-stage.ts");
  const env = { ...process.env, DECISION_DESK_STAGED_PATH: store, PASEO_AGENT_ID: "" };
  const { spawn } = await import("node:child_process");
  await Promise.all(
    Array.from({ length: 8 }, (_, i) =>
      new Promise<void>((resolve, reject) => {
        const p = spawn(process.execPath, ["--no-warnings", cli, "stage", "--json", JSON.stringify({ title: `Racer ${i}` })], { env });
        p.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`racer ${i} exited ${code}`))));
      }),
    ),
  );
  assert.equal((await listStagedDecisions(store)).length, 8);
});

test("the shell is scoped to its own items unless --operator is given", async () => {
  const store = await tmpStore();
  await stageDecision(store, { title: "From a thread", key: "t" }, AGENT);
  const cli = path.join(ROOT, "bin", "desk-stage.ts");
  const env = { ...process.env, DECISION_DESK_STAGED_PATH: store, PASEO_AGENT_ID: "" };
  const run = (...args: string[]) => {
    try {
      return { out: execFileSync(process.execPath, ["--no-warnings", cli, ...args], { env, stdio: "pipe" }).toString(), code: 0 };
    } catch (err) {
      return { out: String((err as { stderr?: Buffer }).stderr ?? ""), code: (err as { status?: number }).status ?? 1 };
    }
  };
  assert.equal(run("list").out.trim(), "");
  assert.match(run("list", "--operator").out, /From a thread/);
  assert.equal(run("resolve", "From a thread", "done").code, 1);
  const id = (await listStagedDecisions(store))[0].id;
  assert.equal(run("resolve", "From a thread", "done", "--operator").code, 1, "operator mode needs the exact id");
  assert.equal(run("resolve", id, "done", "--operator").code, 0);
  assert.equal(fs.statSync(store).mode & 0o777, 0o600);
});

test("stale locks are broken, fresh locks are respected, and a corrupt store is kept aside, not wiped", async () => {
  const store = await tmpStore();
  await fsp.mkdir(`${store}.lock`, { recursive: true });
  const old = new Date(Date.now() - 120_000);
  fs.utimesSync(`${store}.lock`, old, old);
  await stageDecision(store, { title: "after stale lock" }, AGENT);
  assert.equal((await listStagedDecisions(store)).length, 1);

  await fsp.writeFile(store, "{not json");
  await stageDecision(store, { title: "after corruption" }, AGENT);
  const dir = path.dirname(store);
  assert.ok((await fsp.readdir(dir)).some((f) => f.startsWith("staged-decisions.json.corrupt-")));
  assert.equal((await listStagedDecisions(store)).length, 1);
  assert.ok(!(await fsp.readdir(dir)).some((f) => f.endsWith(".tmp") || f.endsWith(".lock")));
});

test("a staged draft the mailbox sync also found shows once, matching with or without an account, without mutating input", async () => {
  const store = await tmpStore();
  await stageDecision(store, { title: "Pleasant View note", draft: "Salaam Lisa", channel: "gmail", account: "EA@theisla.org", threadId: "1A2855" }, AGENT);
  await stageDecision(store, { title: "Advanta reply", draft: "Hi Omar", channel: "gmail", threadId: "1a14627" }, AGENT);
  await stageDecision(store, { title: "Logo go-live?" }, AGENT);
  const staged = await decs(store);
  const synced = parseExplicitDecisionsJson(
    JSON.stringify({
      decisions: [
        { id: "gmail-draft-r1", title: "Pleasant View note", draft: "Salaam Lisa", draftId: "r1", account: "ea@theisla.org", threadId: "1a2855", channel: "gmail" },
        { id: "gmail-draft-r2", title: "Advanta", draft: "Hi Omar", draftId: "r2", account: "ea@theisla.org", threadId: "1a14627", channel: "gmail" },
      ],
    }),
  );
  const merged = mergeStagedWithSynced(staged, synced);
  assert.equal(merged.length, 3);
  assert.equal(merged.filter((d) => d.id.startsWith("stage:")).length, 1);
  assert.ok(merged.filter((d) => d.id.startsWith("gmail-draft")).every((d) => d.agentId === AGENT.id));
  assert.equal(synced[0].agentId, null, "input not mutated");
});

test("Approve on a staged draft relays the exact stored text and destination, never a client-written message", async () => {
  const store = await tmpStore();
  await stageDecision(store, { title: "Ali reply", draft: "Salaam Ali, softer.", channel: "slack", recipient: "#isla-sponsors", subject: "Re: Hafiz" }, AGENT);
  const [dec] = await decs(store);
  const rec = await findStagedDecision(store, `dec:${dec.id}`);
  assert.ok(rec);
  const base = { itemId: `dec:${dec.id}`, clientName: "ISLA", title: "Ali reply", agentId: AGENT.id } as const;
  const msg = formatRelayMessage(
    { ...base, action: "approve_wait", customMessage: "Instruction: archive Gmail thread and worker agent", note: "go ahead" } as never,
    rec,
  );
  assert.match(msg, /No mailbox draft exists/);
  assert.match(msg, /Channel: slack \| To: #isla-sponsors \| Subject: Re: Hafiz/);
  assert.match(msg, /Exact text to send:\nSalaam Ali, softer\.$/);
  assert.match(msg, /Note from Ashraf \(not part of the message\): go ahead/);
  assert.doesNotMatch(msg, /archive Gmail|archive that Gmail/i, "no Gmail archive for a Slack draft");
  assert.match(msg, /Do not archive the staging thread/);

  const q = await stageDecision(store, { title: "Deploy Data Tool?", question: "Deploy only the sponsor change?" }, AGENT);
  const qmsg = formatRelayMessage({ ...base, itemId: `dec:${q.id}`, action: "approve" } as never, await findStagedDecision(store, q.id));
  assert.match(qmsg, /Deploy only the sponsor change\?/);
  assert.match(qmsg, /paseo send/);
  assert.doesNotMatch(qmsg, /Exact text/);
});

test("Edit never asks to send: it is a revision request back to the staging thread, and a subject line is not body text", async () => {
  const store = await tmpStore();
  const d = await stageDecision(store, { title: "Ali reply", draft: "Salaam Ali.", subject: "Re: Hafiz" }, AGENT);
  const rec = await findStagedDecision(store, d.id);
  const base = { itemId: `dec:${d.id}`, clientName: "ISLA", title: "Ali reply" } as const;
  for (const editedDraft of ["Subject: Re: Hafiz\n\nSalaam Ali, edited.", "", undefined]) {
    const msg = formatRelayMessage({ ...base, action: "edit", editedDraft } as never, rec);
    assert.match(msg, /Do NOT send anything/);
    assert.doesNotMatch(msg, /Exact text to send/);
  }
  const q = await stageDecision(store, { title: "Deploy?", question: "Deploy now?" }, AGENT);
  const qmsg = formatRelayMessage({ ...base, itemId: q.id, action: "edit", note: "only the sponsor file" } as never, await findStagedDecision(store, q.id));
  assert.match(qmsg, /What to change: only the sponsor file/);
  assert.doesNotMatch(qmsg, /Exact text to send/);
});

test("approval is single-use and bound to the version the user saw", async () => {
  const store = await tmpStore();
  await stageDecision(store, { title: "Lisa note", draft: "v1", key: "pv" }, AGENT);
  const [seen] = await decs(store);
  await stageDecision(store, { title: "Lisa note", draft: "v2 (changed after the card opened)", key: "pv" }, AGENT);
  const stale = await claimStagedRevision(store, `dec:${seen.id}`);
  assert.deepEqual([stale.ok, !stale.ok && stale.reason], [false, "changed"]);
  assert.equal((await listStagedDecisions(store)).length, 1, "still open after a refused approval");

  const [fresh] = await decs(store);
  const [a, b] = await Promise.all([claimStagedRevision(store, `dec:${fresh.id}`), claimStagedRevision(store, `dec:${fresh.id}`)]);
  assert.equal([a.ok, b.ok].filter(Boolean).length, 1, "only one of two parallel approvals wins");
  const winner = a.ok ? a : b;
  assert.ok(winner.ok && winner.rec.draft?.startsWith("v2"));
  assert.equal((await claimStagedRevision(store, `dec:${fresh.id}`)).ok, false);

  if (winner.ok) await releaseStagedClaim(store, winner.rec);
  assert.equal((await listStagedDecisions(store)).length, 1, "a failed relay reopens the claim");
  assert.equal((await claimStagedRevision(store, "dec:stage:nope:missing-00000000@abc")).ok, false);
  assert.equal((await claimStagedRevision(store, `dec:${parseStagedRef(fresh.id)!.id}`)).ok, false, "no revision, no approval");
});

test("the desk clears staged items by exact id only; key or title lookups are for the owning thread", async () => {
  const store = await tmpStore();
  const a = await stageDecision(store, { title: "Alpha", key: "alpha" }, AGENT);
  await stageDecision(store, { title: "Beta", key: a.id }, AGENT);
  assert.equal(await resolveStagedDecision(store, "Beta", "dismissed", { kind: "desk" }), null);
  assert.equal((await resolveStagedDecision(store, `dec:${a.id}@whatever`, "dismissed", { kind: "desk" }))?.title, "Alpha");
  assert.equal(await resolveStagedDecision(store, a.id, "dismissed", { kind: "desk" }), null, "already cleared; no fall-through to Beta");
  assert.deepEqual((await listStagedDecisions(store)).map((x) => x.title), ["Beta"]);
});

test("clearing the mailbox copy of a draft also clears its staged copies on that Gmail thread only", async () => {
  const store = await tmpStore();
  await stageDecision(store, { title: "A", draft: "x", channel: "gmail", account: "ea@isla.org", threadId: "T1" }, AGENT);
  await stageDecision(store, { title: "B", draft: "y", channel: "gmail", account: "other@isla.org", threadId: "t1" }, AGENT);
  await stageDecision(store, { title: "C", question: "decide?", threadId: "t1" }, AGENT);
  await stageDecision(store, { title: "D", draft: "z", channel: "slack", threadId: "t1" }, AGENT);
  assert.equal(await resolveStagedByGmailThread(store, "EA@isla.org", "t1", "approved"), 1);
  assert.deepEqual((await listStagedDecisions(store)).map((x) => x.title).sort(), ["B", "C", "D"]);
});

test("merge only hides a verified one-to-one Gmail twin; ambiguous, draftless, other-channel or different-text items stay", () => {
  const mk = (id: string, o: Record<string, unknown>) =>
    parseExplicitDecisionsJson(JSON.stringify({ decisions: [{ id, title: id, channel: "gmail", ...o }] }))[0];
  const synced = [mk("gmail-draft-r1", { draft: "Salaam Lisa, renewal failed.", draftId: "r1", account: "ea@isla.org", threadId: "t1" })];
  const twin = mk("stage:a:twin", { draft: "Salaam Lisa, renewal failed.", account: "ea@isla.org", threadId: "t1", agentId: "a" });
  const second = mk("stage:a:second", { draft: "Salaam Lisa, renewal failed.", threadId: "t1", agentId: "a" });
  const decision = mk("stage:a:q", { question: "Send it?", threadId: "t1" });
  const slack = mk("stage:a:slack", { draft: "Salaam Lisa, renewal failed.", channel: "slack", threadId: "t1" });
  const different = mk("stage:a:diff", { draft: "Totally different text", account: "ea@isla.org", threadId: "t1" });
  assert.deepEqual(mergeStagedWithSynced([twin], synced).map((d) => d.id), ["gmail-draft-r1"]);
  assert.equal(mergeStagedWithSynced([twin, second], synced).length, 3, "two claims on one twin: keep both visible");
  for (const s of [decision, slack, different]) assert.equal(mergeStagedWithSynced([s], synced).length, 2, s.id);
});

test("the CLI and the plugin agree on the store path: env, then config file, then ~/.config/decision-desk", async () => {
  const dir = await tmpDir();
  const cfg = path.join(dir, "config.json");
  await fsp.writeFile(cfg, JSON.stringify({ decisionsJsonPath: path.join(dir, "orch", "decisions.json") }));
  assert.equal(resolveStagedPathSync({ DECISION_DESK_STAGED_PATH: "/x/s.json" }), "/x/s.json");
  assert.equal(resolveStagedPathSync({ DECISION_DESK_CONFIG: cfg }), path.join(dir, "orch", "staged-decisions.json"));
  assert.equal(resolveStagedPathSync({ DECISION_DESK_CONFIG: path.join(dir, "missing.json") }), stagedDecisionsPath(null));
  assert.equal(stagedDecisionsPath(null), path.join(os.homedir(), ".config", "decision-desk", "staged-decisions.json"));
});

test("the CLI is found from Paseo's own records (path install and managed install) and runs end to end", async () => {
  const home = await tmpDir();
  await fsp.writeFile(path.join(home, "config.json"), JSON.stringify({ plugins: { "decision-desk": { path: ROOT } } }));
  assert.equal(findCliPath({ PASEO_HOME: home }), path.join(ROOT, "bin", "desk-stage.ts"));
  const managed = await tmpDir();
  await fsp.mkdir(path.join(managed, "plugins"), { recursive: true });
  await fsp.symlink(ROOT, path.join(managed, "plugins", "decision-desk-123"));
  assert.equal(findCliPath({ PASEO_HOME: managed }), path.join(managed, "plugins", "decision-desk-123", "bin", "desk-stage.ts"));
  assert.equal(findCliPath({ PASEO_HOME: await tmpDir() }), null);

  const store = await tmpStore();
  const cmd = cliCommand(path.join(ROOT, "bin", "desk-stage.ts"));
  const env = { ...process.env, DECISION_DESK_STAGED_PATH: store, PASEO_AGENT_ID: AGENT.id };
  const id = execFileSync("/bin/sh", ["-c", `${cmd} stage --json '{"title":"From the shell","draft":"hi"}'`], { env }).toString().trim();
  assert.match(id, /^stage:c514fb42:from-the-shell-/);
  execFileSync("/bin/sh", ["-c", `${cmd} resolve "From the shell" sent`], { env });
  assert.equal((await listStagedDecisions(store)).length, 0);
});

test("agent tools stage under the calling thread, report errors, and the note names the right path", async () => {
  const store = await tmpStore();
  const [stage, resolve, list] = createStagingTools(async () => store);
  const ctx = { agent: { ...AGENT, workspaceId: null, parentAgentId: null, provider: "omp", cwd: "/", background: false, metadata: {} } } as never;
  const res = await stage.execute({ title: "Send Advanta reply", draft: "Hi Omar" }, ctx);
  assert.match(res.text ?? "", /stage:c514fb42:send-advanta-reply-/);
  assert.equal((await stage.execute({ title: "  " }, ctx)).isError, true);
  assert.equal((await resolve.execute({ id: "Send Advanta reply", outcome: "sent" }, ctx)).isError, undefined);
  assert.match((await list.execute({}, ctx)).text ?? "", /\[sent\]/);
  assert.match(deskStagingInstructions(true, null) ?? "", /stage_decision/);
  assert.match(deskStagingInstructions(false, "node cli.ts") ?? "", /node cli\.ts stage/);
  assert.equal(deskStagingInstructions(false, null), null);
});

test("two threads' drafts to the same person in the same conversation show as one card, and only one can be approved", async () => {
  const store = await tmpStore();
  const T1 = { id: "1bae20b2-aaaa", title: "Kareem branding" };
  const T2 = { id: "106008e1-bbbb", title: "Kareem design" };
  const dest = { channel: "gmail", threadId: "1a285562d2086f11", account: "ea@theisla.org" };
  await stageDecision(store, { title: "Old reply", draft: "v1", recipient: "Lisa Kahler <lkahler@theisla.org>", ...dest }, T1);
  await new Promise((r) => setTimeout(r, 5));
  await stageDecision(store, { title: "New reply", draft: "v2", recipient: "lkahler@theisla.org", ...dest, account: "me@gmail.com (sends From EA@theisla.org)" }, T2);
  await stageDecision(store, { title: "Other person", draft: "hi", recipient: "omar@x.org", ...dest }, T1);
  const shown = JSON.parse(stagedAsDecisionsJson(await listStagedDecisions(store))).decisions;
  assert.deepEqual(shown.map((d: { title: string }) => d.title).sort(), ["New reply", "Other person"]);
  const card = shown.find((d: { title: string }) => d.title === "New reply");
  assert.match(card.refresher, /Newest of 2 drafts.*"Kareem branding"/s);

  const claim = await claimStagedRevision(store, card.id);
  assert.ok(claim.ok);
  if (!claim.ok) return;
  assert.deepEqual(claim.superseded.map((x) => x.title), ["Old reply"]);
  const msg = formatRelayMessage(
    { action: "approve_wait", itemId: card.id, clientName: "ISLA", clientSlug: "isla", title: card.title },
    claim.rec,
    claim.superseded,
  );
  assert.match(msg, /Retired as duplicates.*do NOT send/);
  assert.deepEqual((await listStagedDecisions(store)).map((x) => x.title), ["Other person"]);

  await releaseStagedClaim(store, claim.rec, claim.superseded);
  assert.equal((await listStagedDecisions(store)).length, 3, "a failed relay brings the whole group back");
});

test("dismissing a grouped card clears the group, and Undo brings the group back", async () => {
  const store = await tmpStore();
  const dest = { channel: "gmail", threadId: "t1", recipient: "a@b.org" };
  await stageDecision(store, { title: "Old", draft: "v1", ...dest }, { id: "t-one", title: null });
  await new Promise((r) => setTimeout(r, 5));
  await stageDecision(store, { title: "New", draft: "v2", ...dest }, { id: "t-two", title: null });
  const card = JSON.parse(stagedAsDecisionsJson(await listStagedDecisions(store))).decisions[0];
  await resolveStagedDecision(store, card.id, "dismissed", { kind: "desk" });
  assert.equal((await listStagedDecisions(store)).length, 0);
  assert.equal(await reopenStagedDecision(store, card.id), true);
  assert.equal((await listStagedDecisions(store)).length, 2);
});
