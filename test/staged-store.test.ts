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
  assert.match(dec.id, /^stage:c514fb42:reply-to-ali-about-the-hafiz-qur-[0-9a-f]{8}$/);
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

  assert.equal(await resolveStagedDecision(store, "stage:c514fb42:pv", "sent", "other-agent"), null);
  assert.ok(await resolveStagedDecision(store, "pv", "sent", AGENT.id));
  assert.equal(await resolveStagedDecision(store, "pv", "sent", AGENT.id), null, "already resolved");
  assert.deepEqual((await listStagedDecisions(store)).map((x) => x.agentId), ["other-agent"]);
});

test("an item the user cleared in the desk stays hidden when re-staged unchanged, and returns when it changes", async () => {
  const store = await tmpStore();
  const a = await stageDecision(store, { title: "Ali reply", draft: "v1" }, AGENT);
  assert.ok(await resolveStagedDecision(store, `dec:${a.id}`, "dismissed", null, "desk"));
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
  const big = await stageDecision(store, { title: "x".repeat(500), key: "big", draft: "y".repeat(LIMITS.draft + 50) }, { id: "z", title: null });
  assert.equal(big.title.length, LIMITS.title);
  assert.equal(big.draft?.length, LIMITS.draft);
});

test("stale locks are broken, fresh locks are respected, and a corrupt store is kept aside, not wiped", async () => {
  const store = await tmpStore();
  await fsp.mkdir(`${store}.lock`, { recursive: true });
  const old = new Date(Date.now() - 60_000);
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

test("Approve on a staged draft carries the exact text, recipient and thread; a pure decision goes back to its thread", async () => {
  const store = await tmpStore();
  const d = await stageDecision(store, { title: "Ali reply", draft: "Salaam Ali, softer.", channel: "gmail", account: "ea@theisla.org", recipient: "ali@example.com", subject: "Re: Hafiz" }, AGENT);
  const rec = await findStagedDecision(store, `dec:${d.id}`);
  assert.ok(rec);
  const base = { itemId: `dec:${d.id}`, clientName: "ISLA", title: "Ali reply", agentId: AGENT.id } as const;
  const msg = formatRelayMessage({ ...base, action: "approve_wait" } as never, rec);
  assert.match(msg, /No mailbox draft exists/);
  assert.match(msg, /To: ali@example\.com/);
  assert.match(msg, /Exact text to send:\nSalaam Ali, softer\./);
  const edited = formatRelayMessage({ ...base, action: "edit", editedDraft: "Salaam Ali, edited." } as never, rec);
  assert.match(edited, /Exact text to send:\nSalaam Ali, edited\./);
  assert.doesNotMatch(formatRelayMessage({ ...base, action: "dismiss" } as never, rec), /Exact text/);

  const q = await stageDecision(store, { title: "Deploy Data Tool?", question: "Deploy only the sponsor change?" }, AGENT);
  const qmsg = formatRelayMessage({ ...base, itemId: `dec:${q.id}`, action: "approve" } as never, await findStagedDecision(store, q.id));
  assert.match(qmsg, /Deploy only the sponsor change\?/);
  assert.match(qmsg, /paseo send/);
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
