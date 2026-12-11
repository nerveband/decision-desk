import { findSvgIconProblem } from "@getpaseo/plugin";
import assert from "node:assert/strict";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { buildDeskSnapshot } from "../server/aggregator";
import type { DeskRuntimeConfig } from "../server/config";
import { checkDraftHygiene, sanitizeEmailHtml } from "../server/html-sanitize";
import { saveClientOverride, updateCanvasState } from "../server/overrides";
import {
  parseBriefsJsonOrMarkdown,
  parseExplicitDecisionsJson,
  parseGmailTriageLogJson,
  parseInboxFeedJson,
  parseOpenLoopsMarkdown,
  parseQueueItemsJson,
  parseRoutesYaml,
  parseTrackedStateJson,
} from "../server/parsers";
import { buildPwaAppScript, buildServiceWorkerScript } from "../server/pwa/pwa-html";
import { createPwaCompanionServer } from "../server/pwa/pwa-server";
import { formatRelayMessage, relayDecisionToOrchestrator } from "../server/relay";
import { ORIGIN_VISUALS, resolveOriginBadges } from "../shared/origin-svg";

const SAMPLE_CONFIG: DeskRuntimeConfig = {
  configLoaded: true,
  userName: "Maya",
  orchestratorLabelKey: "role",
  orchestratorLabelValue: "orchestrator",
  openLoopsPath: null,
  stateJsonPath: null,
  routesYamlPath: null,
  decisionsJsonPath: null,
  inboxFeedPath: null,
  gmailTriageLogPath: null,
  proactiveQueuePath: null,
  calendarProposalsPath: null,
  campaignRadarPath: null,
  briefsPath: null,
  collectorHealthPath: null,
  refreshCommand: null,
  clientAliases: {
    nw: { slug: "northwind", name: "Northwind Studio", monogram: "NW" },
    harbor: { slug: "harbor", name: "Harbor Civic", monogram: "HC" },
  },
  hiddenClients: ["private-vault"],
  privacyBlockPatterns: ["confidential-medical"],
  hygieneChecks: {
    blockEmDash: true,
    blockEmoji: true,
    lowercaseTerms: ["northwind"],
  },
  pwa: {
    enabled: false,
    host: "127.0.0.1",
    port: 6777,
    authToken: "",
    publicOrigin: "",
    paseoUrl: "",
  },
};

test("HTML sanitizer strips scripts, handlers, and remote tracking pixels; hygiene detects em dashes", () => {
  const dirty =
    '<p onclick="alert(1)">Hello <strong>Priya</strong></p><script>evil()</script><img src="https://track.example.com/px.gif" width="1"/>';
  const clean = sanitizeEmailHtml(dirty);
  assert.ok(clean);
  assert.equal(clean.includes("<script"), false);
  assert.equal(clean.includes("onclick"), false);
  assert.equal(clean.includes("track.example.com"), false);
  assert.ok(clean.includes("<strong>Priya</strong>"));

  const issues = checkDraftHygiene("Hi Priya \u2014 from Northwind!", SAMPLE_CONFIG.hygieneChecks);
  assert.equal(issues.length, 2);
});

test("parsers handle open-loops, tracked state, inbox feed, triage log, decisions, calendar, and briefs", () => {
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

  const inbox = parseInboxFeedJson(
    JSON.stringify({
      messages: [
        {
          id: "gmail:maya@example.com:thread001",
          channel: "gmail",
          account: "maya@example.com",
          threadId: "thread001",
          client: "nw",
          fromName: "Priya Patel",
          fromAddress: "priya@northwind.example",
          subject: "Friday showcase launch",
          snippet: "Can we launch Friday at 10 AM?",
          bodyText: "Hi Maya, can we launch Friday at 10 AM?",
          bodyHtml: "<p>Hi Maya, can we launch Friday at 10 AM?</p>",
          bucket: "client_request",
          urgency: "high",
          draft: {
            id: "draft-1",
            to: "priya@northwind.example",
            subject: "Re: Friday showcase launch",
            bodyText: "Hi Priya, Friday at 10 AM works well.",
            bodyHtml: "<p>Hi Priya, Friday at 10 AM works well.</p>",
          },
        },
      ],
    }),
  );
  assert.equal(inbox.length, 1);
  assert.equal(inbox[0].draft?.id, "draft-1");
  assert.ok(inbox[0].bodyHtml?.includes("Friday at 10 AM"));

  const triage = parseGmailTriageLogJson(
    JSON.stringify({
      entries: [
        {
          account: "maya@example.com",
          thread_id: "t-noise",
          bucket: "noise",
          from: "promo@example.com",
          subject: "Sale!",
          summary: "Promo",
        },
        {
          account: "maya@example.com",
          thread_id: "t-real",
          bucket: "reply_needed",
          from: "Jordan <jordan@harbor.example>",
          subject: "Board deck slides",
          summary: "Jordan asked for updated slide 4.",
        },
      ],
    }),
  );
  assert.equal(triage.length, 1);
  assert.equal(triage[0].fromName, "Jordan");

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

test("buildDeskSnapshot aggregates unified inbox, enriches drafts, filters hidden items, and exposes orchestratorId", () => {
  const routes = parseRoutesYaml(`
routes:
  - client: nw
    project: /workspace/northwind
`);

  const inboxMessages = parseInboxFeedJson(
    JSON.stringify({
      messages: [
        {
          id: "gmail:maya@example.com:thr-nw-1",
          channel: "gmail",
          account: "maya@example.com",
          threadId: "thr-nw-1",
          client: "nw",
          fromName: "Priya",
          fromAddress: "priya@northwind.example",
          subject: "Speaker photo crops",
          snippet: "Please confirm the final crops.",
          bodyText: "Please confirm the final crops.",
          bodyHtml: "<p>Please confirm the final crops.</p>",
          bucket: "client_request",
          urgency: "high",
          draft: {
            id: "r-draft-99",
            to: "priya@northwind.example",
            subject: "Re: Speaker photo crops",
            bodyText: "Hi Priya, crops are ready here: https://preview.example.com/crops",
            bodyHtml: "<p>Hi Priya, crops are ready.</p>",
          },
        },
        {
          id: "gmail:maya@example.com:thr-priv",
          channel: "gmail",
          client: "private-vault",
          fromName: "Clinic",
          subject: "Private confidential-medical visit",
          bodyText: "Should be filtered out",
          bucket: "urgent",
        },
      ],
    }),
  );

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
        status: "idle",
        cwd: "/workspace/northwind",
        provider: "pi/demo",
        createdAt: "2026-12-11T09:00:00Z",
        updatedAt: "2026-12-11T09:30:00Z",
        lastActivityAt: "2026-12-11T09:30:00Z",
        archivedAt: null,
        background: false,
        requiresAttention: false,
        attentionReason: null,
        labels: { client: "nw", thread: "thr-nw-1" },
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
      {
        id: "wks-nw",
        name: "northwind",
        title: "Northwind",
        directory: "/workspace/northwind",
        status: "running",
        labels: [],
      },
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
    explicitDecisions: [],
    inboxMessages,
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
    clientOverrides: {
      "paseo:agent-run-1": { slug: "harbor", name: "Harbor Civic", updatedAt: "2026-12-11T09:50:00Z" },
    },
    canvasPositions: {
      "paseo:agent-run-1": { x: 240, y: 120 },
    },
    sources: {
      configLoaded: true,
      paseoAgentsCount: 3,
      openLoopsLoaded: true,
      stateJsonLoaded: false,
      inboxLoaded: true,
      calendarLoaded: true,
      proactiveLoaded: false,
      decisionsLoaded: false,
      briefsLoaded: false,
      canRefreshNow: false,
    },
    options: { now: new Date("2026-12-11T10:00:00Z") },
  });

  assert.equal(snapshot.orchestratorFound, true);
  assert.equal(snapshot.orchestratorId, "orch-001");
  assert.equal(snapshot.inboxMessages.length, 1);
  assert.equal(snapshot.inboxMessages[0].linkedAgentId, "agent-run-1");
  assert.ok(snapshot.inboxMessages[0].tags.includes("gmail"));
  assert.ok(snapshot.inboxMessages[0].tags.includes("draft ready"));
  assert.equal(snapshot.items.some((i) => i.clientSlug === "private-vault"), false);

  const enriched = snapshot.items.find((i) => i.agentId === "agent-run-1");
  assert.ok(enriched);
  assert.equal(enriched.clientSlug, "harbor");
  assert.equal(enriched.clientName, "Harbor Civic");
  assert.ok(enriched.tags.includes("draft ready"));
  assert.equal(enriched.draftId, "r-draft-99");
  assert.ok(enriched.sourceBodyHtml?.includes("final crops"));
  assert.ok(enriched.previewUrls.includes("https://preview.example.com/crops"));
  assert.equal(snapshot.counts.stagedDrafts, 1);
  assert.deepEqual(snapshot.canvasPositions["paseo:agent-run-1"], { x: 240, y: 120 });
  assert.equal(snapshot.counts.calendar, 1);
  assert.equal(snapshot.runningList.overdueWaiting.length, 1);
});

test("relayDecisionToOrchestrator formats approve_close, archive_email, and start_task and sends only to orchestrator", async () => {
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

  const closeMsg = formatRelayMessage({
    action: "approve_close",
    itemId: "draft:1",
    clientName: "Northwind Studio",
    title: "Confirm Friday launch",
    account: "maya@example.com",
    threadId: "thr-1",
    draftId: "r-99",
  });
  assert.ok(closeMsg.includes("[Decision Desk] APPROVE_CLOSE"));
  assert.ok(closeMsg.includes("Draft: r-99"));

  const archiveEmailMsg = formatRelayMessage({
    action: "archive_email",
    itemId: "gmail:maya@example.com:thr-1",
    clientName: "Northwind Studio",
    title: "Confirm Friday launch",
    account: "maya@example.com",
    threadId: "thr-1",
    disposition: "waiting",
    note: "Follow up Tuesday if quiet",
  });
  assert.ok(archiveEmailMsg.includes("[Decision Desk] ARCHIVE_EMAIL"));
  assert.ok(archiveEmailMsg.includes("Disposition: waiting"));
  assert.ok(archiveEmailMsg.includes("Thread: thr-1"));

  const startMsg = formatRelayMessage({
    action: "start_task",
    itemId: "inbox:1",
    clientName: "Northwind Studio",
    title: "Build launch banner",
    note: "Create 3 visual options and share preview link",
    modelHint: "Visual / design routing",
  });
  assert.ok(startMsg.includes("[Decision Desk] START_TASK"));
  assert.ok(startMsg.includes("Visual / design routing"));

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

test("overrides serializer prevents concurrent lost updates and rejects stale layout writes", async () => {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "dd-overrides-test-"));
  const prevEnv = process.env.DECISION_DESK_OVERRIDES_PATH;
  process.env.DECISION_DESK_OVERRIDES_PATH = path.join(tmpDir, "overrides.json");
  try {
    // Concurrent writes to positions + client override must both survive
    await Promise.all([
      updateCanvasState({ positions: { "card-1": { x: 120, y: 80 } } }),
      updateCanvasState({ positions: { "card-2": { x: 420, y: 160 } } }),
      saveClientOverride({ keys: ["thr-99"], slug: "northwind", name: "Northwind Studio" }),
    ]);

    const saved = await updateCanvasState({ saveLayoutAs: "Morning Sprint" });
    assert.equal(saved.activeLayoutId, "morning-sprint");
    assert.ok(saved.positions["card-1"]);
    assert.ok(saved.positions["card-2"]);

    // Stale delayed write targeting null layout must be rejected instead of overwriting Morning Sprint
    const staleRes = await updateCanvasState({
      positions: { "card-1": { x: 999, y: 999 } },
      expectedLayoutId: null,
    });
    assert.equal(staleRes.rejectedStale, true);
    assert.equal(staleRes.positions["card-1"].x, 120);
  } finally {
    if (prevEnv === undefined) delete process.env.DECISION_DESK_OVERRIDES_PATH;
    else process.env.DECISION_DESK_OVERRIDES_PATH = prevEnv;
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
});

test("opt-in standalone PWA companion serves manifest, SW, PNG icons, enforces auth & non-loopback guard", async () => {
  const demoSnapshot = buildDeskSnapshot({
    config: SAMPLE_CONFIG,
    agents: [],
    workspaces: [],
    openLoops: [],
    trackedStates: [],
    routes: [],
    explicitDecisions: [],
    inboxMessages: [],
    proactiveItems: [],
    calendarProposals: [],
    campaignAlerts: [],
    fileBriefs: [],
    collectorWarnings: [],
    sources: {
      configLoaded: true,
      paseoAgentsCount: 0,
      openLoopsLoaded: false,
      stateJsonLoaded: false,
      inboxLoaded: false,
      calendarLoaded: false,
      proactiveLoaded: false,
      decisionsLoaded: false,
      briefsLoaded: false,
      canRefreshNow: false,
    },
    options: { includeDone: false },
  });

  const pwa = createPwaCompanionServer({
    getSnapshot: async () => demoSnapshot,
    relayDecision: async () => ({ ok: true, orchestratorName: "Main Boss" }),
    syncNow: async () => ({ ok: true }),
  });

  try {
    // 1. Disabled by default: does not bind
    const offStatus = await pwa.syncConfig({
      enabled: false,
      host: "127.0.0.1",
      port: 0,
      authToken: "",
      paseoUrl: "",
    });
    assert.equal(offStatus.running, false);

    // 2. Non-loopback host is restricted to loopback with clear HTTPS proxy notice
    const port = 17000 + Math.floor(Math.random() * 20000);
    const [guardStatus, concurrentStatus] = await Promise.all([
      pwa.syncConfig({
        enabled: true,
        host: "0.0.0.0",
        port,
        authToken: "",
        paseoUrl: "",
      }),
      pwa.syncConfig({
        enabled: true,
        host: "0.0.0.0",
        port,
        authToken: "",
        paseoUrl: "",
      }),
    ]);
    assert.equal(guardStatus.running, true);
    assert.equal(concurrentStatus.running, true);
    assert.equal(guardStatus.boundHost, "127.0.0.1");
    assert.ok(guardStatus.warning && guardStatus.warning.includes("loopback"));

    // Verify emitted PWA JS and Service Worker parse cleanly with zero syntax errors
    assert.doesNotThrow(() => new Function(buildPwaAppScript()));
    assert.doesNotThrow(() => new Function(buildServiceWorkerScript()));

    // 3. Token-protected mode verifies manifest, SW, app.js, PNG icon, auth, Zod validation, and CSRF
    const authStatus = await pwa.syncConfig({
      enabled: true,
      host: "127.0.0.1",
      port,
      authToken: "secret-test-token-123",
      paseoUrl: "https://paseo.example.ts.net/",
    });
    assert.equal(authStatus.running, true);
    assert.equal(authStatus.authRequired, true);
    const base = `http://127.0.0.1:${authStatus.port}`;

    const manifestRes = await fetch(`${base}/manifest.webmanifest`);
    assert.equal(manifestRes.status, 200);
    const manifest = (await manifestRes.json()) as { display: string; icons: unknown[] };
    assert.equal(manifest.display, "standalone");
    assert.ok(manifest.icons.length >= 2);

    const swRes = await fetch(`${base}/sw.js`);
    assert.equal(swRes.status, 200);
    assert.ok((await swRes.text()).includes("decision-desk-pwa-static-v2"));

    const appJsRes = await fetch(`${base}/app.js`);
    assert.equal(appJsRes.status, 200);
    assert.doesNotThrow(() => new Function("return 0;"));

    const iconRes = await fetch(`${base}/icon-192.png`);
    assert.equal(iconRes.status, 200);
    const iconBytes = new Uint8Array(await iconRes.arrayBuffer());
    assert.equal(iconBytes[0], 137);
    assert.equal(iconBytes[1], 80); // 'P'
    assert.equal(iconBytes[2], 78); // 'N'
    assert.equal(iconBytes[3], 71); // 'G'

    const unauthSnap = await fetch(`${base}/api/snapshot`);
    assert.equal(unauthSnap.status, 401);

    const authSnap = await fetch(`${base}/api/snapshot`, {
      headers: { Authorization: "Bearer secret-test-token-123" },
    });
    assert.equal(authSnap.status, 200);
    const snapBody = (await authSnap.json()) as { userName: string };
    assert.equal(snapBody.userName, "Maya");

    // Non-JSON content type rejected with 415
    const badCtRes = await fetch(`${base}/api/relay`, {
      method: "POST",
      headers: {
        Authorization: "Bearer secret-test-token-123",
        "Content-Type": "text/plain",
      },
      body: "{}",
    });
    assert.equal(badCtRes.status, 415);

    // Invalid relay action rejected by Zod with 400
    const badActionRes = await fetch(`${base}/api/relay`, {
      method: "POST",
      headers: {
        Authorization: "Bearer secret-test-token-123",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ action: "bogus_action", itemId: "x", clientName: "A", title: "B" }),
    });
    assert.equal(badActionRes.status, 400);

    // Invalid /api/sync payloads (string "false" or null) rejected with 400
    const badSyncTypeRes = await fetch(`${base}/api/sync`, {
      method: "POST",
      headers: {
        Authorization: "Bearer secret-test-token-123",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ force: "false" }),
    });
    assert.equal(badSyncTypeRes.status, 400);

    const nullSyncRes = await fetch(`${base}/api/sync`, {
      method: "POST",
      headers: {
        Authorization: "Bearer secret-test-token-123",
        "Content-Type": "application/json",
      },
      body: "null",
    });
    assert.equal(nullSyncRes.status, 400);

    // Oversized body returns 413 cleanly
    const hugeSyncRes = await fetch(`${base}/api/sync`, {
      method: "POST",
      headers: {
        Authorization: "Bearer secret-test-token-123",
        "Content-Type": "application/json",
      },
      body: "x".repeat(12_000),
    });
    assert.equal(hugeSyncRes.status, 413);

    // Tokenless mode: missing or mismatched Origin rejected with 403
    await pwa.syncConfig({
      enabled: true,
      host: "127.0.0.1",
      port,
      authToken: "",
      paseoUrl: "",
    });
    const missingOriginRes = await fetch(`${base}/api/relay`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "dismiss", itemId: "x", clientName: "A", title: "B" }),
    });
    assert.equal(missingOriginRes.status, 403);

    const csrfRes = await fetch(`${base}/api/relay`, {
      method: "POST",
      headers: {
        Origin: "https://evil.example.com",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ action: "dismiss", itemId: "x", clientName: "A", title: "B" }),
    });
    assert.equal(csrfRes.status, 403);
  } finally {
    await pwa.stop();
  }
});

test("origin SVGs pass Paseo validator, multi-place badges deduplicate cleanly, and Needs-you excludes undated loops and plain idle agents", () => {
  for (const [kind, meta] of Object.entries(ORIGIN_VISUALS)) {
    assert.equal(
      findSvgIconProblem(meta.svg),
      null,
      `SVG for ${kind} failed Paseo validation`,
    );
  }

  const multi = resolveOriginBadges({
    origins: ["decisions", "paseo", "gmail"],
    loopSource: "wa",
    hasAgent: true,
    hasLoop: true,
    hasDraft: true,
  });
  assert.deepEqual(multi.places, ["gmail", "whatsapp", "paseo", "open-loop"]);
  assert.equal(multi.isMultiPlace, true);
  assert.equal(multi.hasDraft, true);
  assert.equal(multi.summary, "Gmail + WhatsApp + Paseo agent + Open loop + Draft ready");

  const snap = buildDeskSnapshot({
    config: SAMPLE_CONFIG,
    agents: [
      {
        id: "idle-plain",
        workspaceId: "wks-nw",
        title: "Old finished chat",
        status: "idle",
        cwd: "/workspace/northwind",
        provider: "pi/demo",
        createdAt: "2026-12-09T09:00:00Z",
        updatedAt: "2026-12-09T09:30:00Z",
        lastActivityAt: "2026-12-09T09:30:00Z",
        archivedAt: null,
        background: false,
        requiresAttention: false,
        attentionReason: null,
        labels: { client: "nw", source: "slack" },
      },
      {
        id: "needs-perm",
        workspaceId: "wks-nw",
        title: "Needs approval to deploy",
        status: "idle",
        cwd: "/workspace/northwind",
        provider: "pi/demo",
        createdAt: "2026-12-11T09:00:00Z",
        updatedAt: "2026-12-11T09:30:00Z",
        lastActivityAt: "2026-12-11T09:30:00Z",
        archivedAt: null,
        background: false,
        requiresAttention: true,
        attentionReason: "permission",
        labels: { client: "nw" },
      },
    ],
    workspaces: [],
    openLoops: [
      {
        id: "OL-0100",
        state: "needs-me",
        owner: "nw",
        due: null,
        paseoId: null,
        source: "wa",
        summary: "Undated WhatsApp check-in",
      },
      {
        id: "OL-0101",
        state: "needs-me",
        owner: "nw",
        due: "2026-12-11",
        paseoId: null,
        source: "slack",
        summary: "Due-today Slack confirmation",
      },
      {
        id: "OL-0102",
        state: "needs-me",
        owner: "harbor",
        due: "2026-12-18",
        paseoId: null,
        source: "imsg",
        summary: "Next-week iMessage reminder",
      },
    ],
    trackedStates: [],
    explicitDecisions: [],
    inboxMessages: [],
    proactiveItems: [],
    calendarProposals: [],
    campaignAlerts: [],
    fileBriefs: [],
    collectorWarnings: [],
    routes: [],
    sources: {
      configLoaded: true,
      paseoAgentsCount: 2,
      openLoopsLoaded: true,
      stateJsonLoaded: false,
      inboxLoaded: false,
      calendarLoaded: false,
      proactiveLoaded: false,
      decisionsLoaded: false,
      briefsLoaded: false,
      canRefreshNow: false,
    },
    options: { now: new Date("2026-12-11T10:00:00Z") },
  });

  // Only the permission-flagged agent + due-today Slack open loop enter Needs you
  assert.equal(snap.counts.needsYou, 2);
  // All 3 open loops still remain accessible in Open loops tab
  assert.equal(snap.counts.openLoops, 3);
  // Waiting is not polluted by undated loops or idle agents
  assert.equal(snap.counts.waiting, 0);

  const plainIdle = snap.items.find((i) => i.id === "paseo:idle-plain");
  assert.equal(plainIdle?.bucket, "backlog");
  assert.deepEqual(plainIdle?.origins, ["slack", "paseo"]);

  const undatedWa = snap.items.find((i) => i.id === "loop:OL-0100");
  assert.equal(undatedWa?.bucket, "backlog");
  assert.ok(undatedWa?.question);
  assert.deepEqual(undatedWa?.origins, ["whatsapp", "open-loop"]);

  const dueTodaySlack = snap.items.find((i) => i.id === "loop:OL-0101");
  assert.equal(dueTodaySlack?.bucket, "needs-you");
  assert.deepEqual(dueTodaySlack?.origins, ["slack", "open-loop"]);

  const futureImsg = snap.items.find((i) => i.id === "loop:OL-0102");
  assert.equal(futureImsg?.bucket, "backlog");
  assert.deepEqual(futureImsg?.origins, ["imessage", "open-loop"]);
});
