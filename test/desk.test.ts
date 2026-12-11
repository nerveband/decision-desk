import assert from "node:assert/strict";
import test from "node:test";
import { buildDeskSnapshot } from "../server/aggregator";
import type { DeskRuntimeConfig } from "../server/config";
import {
  parseBriefsJsonOrMarkdown,
  parseExplicitDecisionsJson,
  parseOpenLoopsMarkdown,
  parseQueueItemsJson,
  parseRoutesYaml,
  parseTrackedStateJson,
} from "../server/parsers";
import { formatRelayMessage, relayDecisionToOrchestrator } from "../server/relay";

const SAMPLE_CONFIG: DeskRuntimeConfig = {
  configLoaded: true,
  userName: "Maya",
  orchestratorLabelKey: "role",
  orchestratorLabelValue: "orchestrator",
  openLoopsPath: null,
  stateJsonPath: null,
  routesYamlPath: null,
  decisionsJsonPath: null,
  proactiveQueuePath: null,
  calendarProposalsPath: null,
  campaignRadarPath: null,
  briefsPath: null,
  collectorHealthPath: null,
  clientAliases: {
    nw: { slug: "northwind", name: "Northwind Studio", monogram: "NW" },
    harbor: { slug: "harbor", name: "Harbor Civic", monogram: "HC" },
  },
  hiddenClients: ["private-vault"],
  privacyBlockPatterns: ["confidential-medical"],
};

test("parsers handle open-loops, tracked state, explicit decisions, calendar proposals, and briefs", () => {
  const loops = parseOpenLoopsMarkdown(
    [
      "| ID | State | Owner | Due | Paseo ID | Source | Summary |",
      "|---|---|---|---|---|---|---|",
      "| OL-0001 | needs-me | nw | 2026-12-10 | abc1234 | email | Confirm Friday launch timing |",
      "| OL-0002 | waiting-other | harbor | 2026-12-08 | - | chat | Waiting on board headshots |",
      "| OL-0003 | parked-until | kestrel | 2026-12-20 | - | schedule | DNS cutover review |",
    ].join("\n"),
  );
  assert.equal(loops.length, 3);
  assert.equal(loops[0].paseoId, "abc1234");
  assert.equal(loops[1].due, "2026-12-08");

  const states = parseTrackedStateJson(
    JSON.stringify({
      "gmail:maya@example.com:thread001": { state: "waiting", since: 1796668401 },
      "wa:120363000000000000@group": { state: "working", since: 1796669000 },
    }),
  );
  assert.equal(states.length, 2);
  assert.equal(states[0].channel, "gmail");

  const decisions = parseExplicitDecisionsJson(
    JSON.stringify({
      decisions: [
        {
          id: "d1",
          client: "nw",
          title: "Confirm Friday launch",
          refresher: "Priya asked about launching Friday at 10 AM.",
          question: "Approve sending the Friday confirmation?",
          draft: "Hi Priya, Friday at 10 AM works well.",
          channel: "Email",
          recipient: "Priya",
          urgency: "high",
        },
      ],
    }),
  );
  assert.equal(decisions.length, 1);
  assert.equal(decisions[0].draft, "Hi Priya, Friday at 10 AM works well.");

  const cal = parseQueueItemsJson(
    JSON.stringify({
      proposals: [
        {
          dedupe_key: "cal-1",
          owner: "nw",
          who: "Priya",
          kind: "calendar",
          summary: "Pre-launch walkthrough hold",
          proposed_cal_time: "Thu 2:00 PM",
          due_iso: "2026-12-12",
          source: "email",
          urgency: "high",
        },
      ],
    }),
    "proposals",
  );
  assert.equal(cal.length, 1);
  assert.equal(cal[0].proposedCalTime, "Thu 2:00 PM");

  const briefs = parseBriefsJsonOrMarkdown("# Morning Brief\n- Three decisions ready\n- Two running");
  assert.equal(briefs.length, 1);
  assert.equal(briefs[0].period, "morning");
  assert.equal(briefs[0].bullets.length, 2);
});

test("buildDeskSnapshot aggregates decisions, calendar holds, briefs, filters hidden items, and finds orchestrator", () => {
  const routes = parseRoutesYaml(`
routes:
  - client: nw
    project: /workspace/northwind
`);

  const snapshot = buildDeskSnapshot({
    config: SAMPLE_CONFIG,
    agents: [
      {
        id: "orch-001",
        workspaceId: "wks-orch",
        title: "Main Orchestrator",
        status: "idle",
        cwd: "/workspace/orchestrator",
        provider: "pi/demo",
        createdAt: "2026-12-10T08:00:00Z",
        updatedAt: "2026-12-11T08:00:00Z",
        lastActivityAt: "2026-12-11T08:00:00Z",
        archivedAt: null,
        background: false,
        requiresAttention: false,
        attentionReason: null,
        labels: { role: "orchestrator" },
      },
      {
        id: "agent-run-1",
        workspaceId: "wks-nw",
        title: "Northwind: speaker photo crops",
        status: "running",
        cwd: "/workspace/northwind",
        provider: "pi/demo",
        createdAt: "2026-12-11T09:00:00Z",
        updatedAt: "2026-12-11T09:30:00Z",
        lastActivityAt: "2026-12-11T09:30:00Z",
        archivedAt: null,
        background: false,
        requiresAttention: false,
        attentionReason: null,
        labels: { client: "nw" },
      },
      {
        id: "agent-hidden",
        workspaceId: "wks-priv",
        title: "Private check",
        status: "idle",
        cwd: "/workspace/private",
        provider: "pi/demo",
        createdAt: "2026-12-11T09:00:00Z",
        updatedAt: "2026-12-11T09:00:00Z",
        lastActivityAt: "2026-12-11T09:00:00Z",
        archivedAt: null,
        background: false,
        requiresAttention: true,
        attentionReason: null,
        labels: { client: "private-vault" },
      },
    ],
    workspaces: [
      { id: "wks-nw", name: "northwind", title: "Northwind", directory: "/workspace/northwind", status: "running", labels: [] },
    ],
    openLoops: [
      {
        id: "OL-0002",
        state: "waiting-other",
        owner: "harbor",
        due: "2026-12-08",
        paseoId: null,
        source: "chat",
        summary: "Board headshots follow-up",
      },
    ],
    trackedStates: [],
    explicitDecisions: [
      {
        id: "d1",
        client: "nw",
        title: "Confirm Friday launch",
        refresher: "Priya asked about Friday launch.",
        question: "Send Friday launch confirmation?",
        draft: "Hi Priya, Friday at 10 AM works well.",
        draftChannel: "Email",
        draftRecipient: "Priya",
        dueDate: "2026-12-11",
        urgency: "high",
        agentId: null,
        createdAt: "2026-12-11T09:00:00Z",
      },
    ],
    proactiveItems: [],
    calendarProposals: [
      {
        key: "cal-1",
        owner: "nw",
        who: "Priya",
        kind: "calendar",
        summary: "Pre-launch walkthrough",
        urgency: "high",
        dueIso: "2026-12-12",
        proposedCalTime: "Thu 2:00 PM",
        source: "email",
        createdAt: "2026-12-11T08:00:00Z",
      },
    ],
    campaignAlerts: [],
    fileBriefs: [],
    collectorWarnings: [],
    routes,
    sources: {
      configLoaded: true,
      paseoAgentsCount: 3,
      openLoopsLoaded: true,
      stateJsonLoaded: false,
      calendarLoaded: true,
      proactiveLoaded: false,
      decisionsLoaded: true,
      briefsLoaded: false,
    },
    options: { now: new Date("2026-12-11T10:00:00Z") },
  });

  assert.equal(snapshot.orchestratorFound, true);
  assert.equal(snapshot.orchestratorName, "Main Orchestrator");
  assert.equal(snapshot.items.some((i) => i.clientSlug === "private-vault"), false);
  assert.equal(snapshot.counts.needsYou, 1);
  assert.equal(snapshot.counts.working, 1);
  assert.equal(snapshot.counts.waiting, 1);
  assert.equal(snapshot.counts.calendar, 1);
  assert.equal(snapshot.briefs[0].period, "morning");
  assert.equal(snapshot.runningList.overdueWaiting.length, 1);
});

test("relayDecisionToOrchestrator sends only to the orchestrator agent via queue mode", async () => {
  const sent: { id: string; text: string; options: unknown }[] = [];
  const fakePaseo = {
    agents: {
      ref(id: string) {
        return {
          async send(text: string, options?: unknown) {
            sent.push({ id, text, options });
          },
        };
      },
    },
  } as unknown as Parameters<typeof relayDecisionToOrchestrator>[3];

  const msg = formatRelayMessage({
    action: "approve",
    itemId: "dec:d1",
    clientName: "Northwind Studio",
    title: "Confirm Friday launch",
  });
  assert.ok(msg.includes("[Decision Desk] APPROVE"));

  const res = await relayDecisionToOrchestrator(
    {
      action: "edit",
      itemId: "dec:d1",
      clientName: "Northwind Studio",
      title: "Confirm Friday launch",
      editedDraft: "Hi Priya, Friday at 11 AM works even better.",
    },
    [
      {
        id: "orch-999",
        workspaceId: "wks-orch",
        title: "Main Boss",
        status: "idle",
        cwd: "/workspace/orchestrator",
        provider: "pi/demo",
        createdAt: null,
        updatedAt: null,
        lastActivityAt: null,
        archivedAt: null,
        background: false,
        requiresAttention: false,
        attentionReason: null,
        labels: { role: "orchestrator" },
      },
    ],
    SAMPLE_CONFIG,
    fakePaseo,
  );

  assert.equal(res.ok, true);
  assert.equal(res.orchestratorId, "orch-999");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].id, "orch-999");
  assert.deepEqual(sent[0].options, { activeTurnBehavior: "queue" });
  assert.ok(sent[0].text.includes("Friday at 11 AM"));
});
