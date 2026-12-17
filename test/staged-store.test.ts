import assert from "node:assert/strict";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { parseExplicitDecisionsJson } from "../server/parsers";
import {
  listStagedDecisions,
  resolveStagedDecision,
  stageDecision,
  mergeStagedWithSynced,
  stagedAsDecisionsJson,
  stagedDecisionsPath,
} from "../server/staged-store";
import { createStagingTools, deskStagingInstructions } from "../server/agent-tools";

const AGENT = { id: "c514fb42-63b1-4b6c-b68b-a573e8ea4422", title: "ISLA: EA inbox sweep" };

async function tmpStore() {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "desk-staged-"));
  return stagedDecisionsPath(path.join(dir, "decisions.json"));
}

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
      links: ["https://example.com/preview", "not-a-url"],
    },
    AGENT,
  );
  const [dec] = parseExplicitDecisionsJson(stagedAsDecisionsJson(await listStagedDecisions(store)));
  assert.equal(dec.id, "stage:c514fb42:reply-to-ali-about-the-hafiz-quran-swap");
  assert.equal(dec.agentId, AGENT.id);
  assert.equal(dec.client, "isla");
  assert.equal(dec.draftChannel, "gmail");
  assert.equal(dec.draftRecipient, "Ali <ali@example.com>");
  assert.match(dec.draft ?? "", /^Subject: Re: Hafiz Quran for Schools\n\nSalaam Ali/);
  assert.equal(dec.urgency, "high");
  assert.deepEqual(dec.previewUrls.slice(0, 1), ["https://example.com/preview"]);
});

test("re-staging the same key updates in place, resolve hides it, other threads stay separate", async () => {
  const store = await tmpStore();
  const a = await stageDecision(store, { title: "Pleasant View note", draft: "v1", key: "pv" }, AGENT);
  const b = await stageDecision(store, { title: "Pleasant View note", draft: "v2", key: "pv" }, AGENT);
  await stageDecision(store, { title: "Go live with the logo?", key: "pv" }, { id: "other-agent", title: null });
  assert.equal(a.id, b.id);
  assert.equal(b.createdAt, a.createdAt);
  const open = await listStagedDecisions(store);
  assert.equal(open.length, 2);
  assert.equal(open.find((x) => x.id === a.id)?.draft, "v2");

  assert.ok(await resolveStagedDecision(store, "pv", "sent", AGENT.id));
  assert.deepEqual((await listStagedDecisions(store)).map((x) => x.agentId), ["other-agent"]);
  assert.equal(parseExplicitDecisionsJson(stagedAsDecisionsJson(await listStagedDecisions(store, { includeResolved: true }))).length, 1);
});

test("parallel stages from many threads all land", async () => {
  const store = await tmpStore();
  await Promise.all(
    Array.from({ length: 12 }, (_, i) => stageDecision(store, { title: `Item ${i}` }, { id: `agent-${i}`, title: null })),
  );
  assert.equal((await listStagedDecisions(store)).length, 12);
});

test("agent tools stage under the calling thread and instructions name the tool", async () => {
  const store = await tmpStore();
  const [stage, resolve] = createStagingTools(async () => store);
  const ctx = { agent: { ...AGENT, workspaceId: null, parentAgentId: null, provider: "omp", cwd: "/", background: false, metadata: {} } } as never;
  const res = await stage.execute({ title: "Send Advanta reply", draft: "Hi Omar" }, ctx);
  assert.match(res.text ?? "", /stage:c514fb42:send-advanta-reply/);
  assert.equal((await listStagedDecisions(store, { agentId: AGENT.id })).length, 1);
  assert.equal((await resolve.execute({ id: "Send Advanta reply", outcome: "sent" }, ctx)).isError, undefined);
  assert.match(deskStagingInstructions(true), /stage_decision/);
  assert.match(deskStagingInstructions(false), /desk-stage\.ts stage/);
});

test("a staged draft that the mailbox sync also found shows once, keeping the real draft id and the thread link", async () => {
  const store = await tmpStore();
  await stageDecision(store, { title: "Pleasant View note", draft: "Salaam Lisa", channel: "gmail", account: "EA@theisla.org", threadId: "1A2855" }, AGENT);
  await stageDecision(store, { title: "Logo go-live?" }, AGENT);
  const staged = parseExplicitDecisionsJson(stagedAsDecisionsJson(await listStagedDecisions(store)));
  const synced = parseExplicitDecisionsJson(
    JSON.stringify({ decisions: [{ id: "gmail-draft-r1", title: "Pleasant View note", draft: "Salaam Lisa", draftId: "r1", account: "ea@theisla.org", threadId: "1a2855", channel: "gmail" }] }),
  );
  const merged = mergeStagedWithSynced(staged, synced);
  assert.deepEqual(merged.map((d) => d.id), ["stage:c514fb42:logo-go-live", "gmail-draft-r1"]);
  assert.equal(merged[1].agentId, AGENT.id);
  assert.equal(merged[1].draftId, "r1");
});
