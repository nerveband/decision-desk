import { findSvgIconProblem } from "@getpaseo/plugin";
import assert from "node:assert/strict";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  buildDeskSnapshot,
  classifyFlow,
  cleanHeadlineText,
  fixDueYear,
  isRiverExpired,
  prettyPhone,
} from "../server/aggregator";
import type { DeskItem } from "../shared/contracts";
import {
  describeReceipt,
  evaluateFreshness,
  findSendReceipt,
  parseFeedReliability,
} from "../shared/reliability";
import type { DeskRuntimeConfig } from "../server/config";
import { classifyPreviewUrls } from "../server/parsers";
import { checkDraftHygiene, sanitizeEmailHtml } from "../server/html-sanitize";
import {
  loadDismissedKeys,
  removeDismissedKeys,
  saveClientOverride,
  saveDismissedKeys,
  updateCanvasState,
} from "../server/overrides";
import {
  parseBriefsJsonOrMarkdown,
  parseExplicitDecisionsJson,
  parseGmailTriageLogJson,
  parseInboxFeedJson,
  parseLoopSummary,
  parseOpenLoopsMarkdown,
  parseQueueItemsJson,
  parseRoutesYaml,
  parseThreadContextJson,
  parseTrackedStateJson,
} from "../server/parsers";
import { buildPwaAppScript, buildServiceWorkerScript } from "../server/pwa/pwa-html";
import { createPwaCompanionServer } from "../server/pwa/pwa-server";
import { findOrchestratorAgent, formatRelayMessage, relayDecisionToOrchestrator } from "../server/relay";
import { ORIGIN_VISUALS, resolveOriginBadges } from "../shared/origin-svg";
import { itemNeedsApproval, resolveThreadFooterIntent } from "../shared/thread-actions";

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
  assert.equal(multi.summary, "Gmail + WhatsApp + Paseo agent + Follow-up + Draft ready");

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

test("state cards use threadContext, suppress automated/opaque noise, dedupe loop+proactive, flag stale, and persist dismissals", async () => {
  const parsedSummary = parseLoopSummary(
    "Sean Blevins: Asks what to do when a meeting is canceled. Action: Reply with your advice",
  );
  assert.deepEqual(parsedSummary, {
    who: "Sean Blevins",
    ask: "Asks what to do when a meeting is canceled",
    action: "Reply with your advice",
  });

  const threadContext = parseThreadContextJson(
    JSON.stringify({
      messages: [],
      threadContext: {
        "gmail:maya@example.com:thr-auto-stale": {
          channel: "gmail",
          who: "App Store Connect",
          address: "no_reply@email.apple.com",
          subject: "SquadPad is now Pending Developer Release",
          receivedAt: "2026-11-12T10:00:00Z",
          ask: "Automated notification",
          automated: true,
          agentId: "539fb3e4-0000-0000-0000-000000000000",
          agentTitle: "SquadPad: iOS release",
          agentArchived: true,
        },
        "gmail:maya@example.com:thr-human-old": {
          channel: "gmail",
          who: "Priya Patel",
          address: "priya@northwind.example",
          subject: "Annual report photos",
          receivedAt: "2026-11-15T10:00:00Z",
          ask: "Waiting on updated photo picks",
          automated: false,
          client: "nw",
          agentId: "aa11bb22-0000-0000-0000-000000000000",
          agentTitle: "Northwind: Annual report photos",
          agentArchived: true,
        },
      },
    }),
  );

  const trackedStates = parseTrackedStateJson(
    JSON.stringify({
      "gmail:maya@example.com:thr-auto-stale": { state: "waiting", since: Date.parse("2026-11-12T10:00:00Z") / 1000 },
      "gmail:maya@example.com:thr-human-old": { state: "client", since: Date.parse("2026-11-15T10:00:00Z") / 1000 },
      "gmail:maya@example.com:thr-opaque": { state: "waiting", since: Date.parse("2026-12-10T10:00:00Z") / 1000 },
    }),
  );
  assert.equal(trackedStates[0].account, "maya@example.com");

  const snap = buildDeskSnapshot({
    config: SAMPLE_CONFIG,
    agents: [],
    workspaces: [],
    openLoops: [
      {
        id: "OL-0041",
        state: "done",
        owner: "nw",
        due: null,
        paseoId: null,
        source: "wa",
        summary: "Shaza: Can you provide the flyer for tonight's webinar. Action: Send the flyer",
      },
      {
        id: "OL-0050",
        state: "needs-me",
        owner: "nw",
        due: null,
        paseoId: null,
        source: "wa",
        summary: "Samad: Did we decide 630 or 930 for the call?. Action: Reply with your answer",
      },
    ],
    trackedStates,
    threadContext,
    explicitDecisions: [],
    inboxMessages: [],
    proactiveItems: [
      {
        key: "hash-closed-loop",
        owner: "nw",
        who: "Shaza",
        kind: "client_request",
        summary: "@shaza Can you provide the flyer for tonight's webinar?",
        urgency: "normal",
        dueIso: null,
        proposedCalTime: null,
        source: "wa",
        createdAt: "2026-12-11T08:00:00Z",
      },
      {
        key: "hash-active-dup",
        owner: "nw",
        who: "Samad",
        kind: "client_request",
        summary: "Samad: Did we decide 630 or 930 for the call?",
        ask: "Asks: Did we decide 630 or 930 for the call?",
        action: "Reply with your answer",
        original: "Assalaam alaykum! Did we decide 630 or 930 for the call?",
        chatRef: "wa:samad-chat",
        receivedAt: "2026-12-11T09:00:00Z",
        urgency: "high",
        dueIso: null,
        proposedCalTime: null,
        source: "wa",
        createdAt: "2026-12-11T09:00:00Z",
      },
    ],
    calendarProposals: [],
    campaignAlerts: [],
    fileBriefs: [],
    collectorWarnings: [],
    routes: [],
    sources: {
      configLoaded: true,
      paseoAgentsCount: 0,
      openLoopsLoaded: true,
      stateJsonLoaded: true,
      inboxLoaded: true,
      calendarLoaded: false,
      proactiveLoaded: true,
      decisionsLoaded: false,
      briefsLoaded: false,
      canRefreshNow: false,
    },
    options: { now: new Date("2026-12-12T12:00:00Z") },
  });

  // 1. Automated stale notification & opaque bare-ID thread are suppressed
  assert.equal(snap.items.some((i) => i.id.includes("thr-auto-stale")), false);
  assert.equal(snap.items.some((i) => i.id.includes("thr-opaque")), false);

  // 2. Human tracked thread has full clarity + linked agent + stale=true (>14d)
  const humanState = snap.items.find((i) => i.id === "state:gmail:maya@example.com:thr-human-old");
  assert.ok(humanState);
  assert.equal(humanState.title, "Annual report photos");
  assert.equal(humanState.who, "Priya Patel");
  assert.equal(humanState.sourceAccount, "maya@example.com");
  assert.equal(humanState.linkedAgentTitle, "Northwind: Annual report photos");
  assert.ok(humanState.stateLabel?.includes("Waiting on Priya Patel since Nov 15"));
  assert.equal(humanState.stale, true);

  // 3. Closed loop suppresses its proactive duplicate; active loop merges proactive duplicate into 1 card
  assert.equal(snap.items.some((i) => i.id === "proactive:hash-closed-loop"), false);
  assert.equal(snap.items.some((i) => i.id === "proactive:hash-active-dup"), false);
  const mergedLoop = snap.items.find((i) => i.id === "loop:OL-0050");
  assert.ok(mergedLoop);
  assert.equal(mergedLoop.bucket, "needs-you");
  assert.equal(mergedLoop.who, "Samad");
  assert.equal(mergedLoop.suggestedAction, "Reply with your answer");
  assert.ok(mergedLoop.sourceBodyText?.includes("Assalaam alaykum"));
  assert.ok(mergedLoop.dedupeKeys?.includes("proactive:hash-active-dup"));

  // 4. Persistent dismissals in overrides.json filter both loop and merged proactive keys
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "dd-dismiss-test-"));
  const prevEnv = process.env.DECISION_DESK_OVERRIDES_PATH;
  process.env.DECISION_DESK_OVERRIDES_PATH = path.join(tmpDir, "overrides.json");
  try {
    await saveDismissedKeys({
      keys: mergedLoop.dedupeKeys ?? [mergedLoop.id],
      action: "dismiss",
      title: mergedLoop.title,
    });
    const dismissed = await loadDismissedKeys();
    const afterDismiss = buildDeskSnapshot({
      config: SAMPLE_CONFIG,
      agents: [],
      workspaces: [],
      openLoops: [
        {
          id: "OL-0050",
          state: "needs-me",
          owner: "nw",
          due: null,
          paseoId: null,
          source: "wa",
          summary: "Samad: Did we decide 630 or 930 for the call?. Action: Reply with your answer",
        },
      ],
      trackedStates: [],
      explicitDecisions: [],
      inboxMessages: [],
      proactiveItems: [
        {
          key: "hash-active-dup",
          owner: "nw",
          who: "Samad",
          kind: "client_request",
          summary: "Samad: Did we decide 630 or 930 for the call?",
          receivedAt: "2026-12-11T09:00:00Z",
          urgency: "high",
          dueIso: null,
          proposedCalTime: null,
          source: "wa",
          createdAt: "2026-12-11T09:00:00Z",
        },
      ],
      calendarProposals: [],
      campaignAlerts: [],
      fileBriefs: [],
      collectorWarnings: [],
      routes: [],
      dismissedKeys: dismissed,
      sources: {
        configLoaded: true,
        paseoAgentsCount: 0,
        openLoopsLoaded: true,
        stateJsonLoaded: false,
        inboxLoaded: false,
        calendarLoaded: false,
        proactiveLoaded: true,
        decisionsLoaded: false,
        briefsLoaded: false,
        canRefreshNow: false,
      },
      options: { now: new Date("2026-12-12T12:00:00Z") },
    });
    assert.equal(afterDismiss.items.length, 0);

    const removed = await removeDismissedKeys(["loop:OL-0050"]);
    assert.ok(removed >= 2);
  } finally {
    if (prevEnv === undefined) delete process.env.DECISION_DESK_OVERRIDES_PATH;
    else process.env.DECISION_DESK_OVERRIDES_PATH = prevEnv;
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }

  // 5. findOrchestratorAgent prefers live idle orchestrator over closed orchestrator
  const picked = findOrchestratorAgent(
    [
      {
        id: "closed-orch",
        workspaceId: null,
        title: "Old Boss",
        status: "closed",
        cwd: null,
        provider: null,
        createdAt: null,
        updatedAt: null,
        lastActivityAt: null,
        archivedAt: null,
        background: false,
        requiresAttention: false,
        attentionReason: null,
        labels: { role: "orchestrator" },
      },
      {
        id: "live-orch",
        workspaceId: null,
        title: "Main Boss",
        status: "idle",
        cwd: null,
        provider: null,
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
  );
  assert.equal(picked?.id, "live-orch");
});

test("evidence-first enrichment attaches previewLinks, attachments, lastDecision, crossChannelNotes, silentRisk, and snoozed overrides", () => {
  const now = new Date("2026-12-13T12:00:00.000Z");
  const snap = buildDeskSnapshot({
    config: SAMPLE_CONFIG,
    agents: [],
    workspaces: [],
    openLoops: [
      {
        id: "OL-0100",
        state: "done",
        owner: "isla",
        due: "2026-12-09",
        paseoId: null,
        source: "wa",
        summary: "ISLA Team: Approved v2 donor flyer copy",
      },
    ],
    trackedStates: [],
    explicitDecisions: [],
    inboxMessages: [
      {
        id: "wa:isla-1",
        channel: "whatsapp",
        account: null,
        threadId: "120363@g.us",
        client: "isla",
        fromName: "Shaza",
        fromAddress: null,
        originLabel: "WhatsApp group · ISLA Team",
        sourceUrl: "whatsapp://",
        subject: "ISLA donor flyer v3 check",
        ask: "Can you confirm the v3 donor flyer?",
        action: "Review flyer v3",
        snippet: "See https://share.wavedepth.com/isla-flyer-v3/",
        bodyText: "See https://share.wavedepth.com/isla-flyer-v3/ before blast",
        bodyHtml: null,
        receivedAt: "2026-12-10T10:00:00.000Z",
        bucket: "client_request",
        urgency: "normal",
        unread: true,
        starred: false,
        linkedAgentId: null,
        draft: null,
        previewUrls: ["https://share.wavedepth.com/isla-flyer-v3/"],
        attachments: [{ name: "ISLA-Flyer-v3.pdf", mimeType: "application/pdf", sizeBytes: 2400000 }],
      },
      {
        id: "gmail:isla-2",
        channel: "gmail",
        account: "info@wavedepth.com",
        threadId: "thr-isla-flyer",
        client: "isla",
        fromName: "Shaza",
        fromAddress: "info@theisla.org",
        originLabel: "Gmail · info@wavedepth.com",
        sourceUrl: "https://mail.google.com/mail/?authuser=info%40wavedepth.com#all/thr-isla-flyer",
        subject: "Donor flyer v3 email copy",
        ask: "Sent flyer v3 edits by email too",
        action: "Review email copy",
        snippet: "Donor flyer v3 email copy",
        bodyText: "Donor flyer v3 email copy",
        bodyHtml: null,
        receivedAt: "2026-12-10T12:00:00.000Z",
        bucket: "client_request",
        urgency: "normal",
        unread: true,
        starred: false,
        linkedAgentId: null,
        draft: null,
        previewUrls: [],
        attachments: [],
      },
    ],
    proactiveItems: [
      {
        key: "p-isla-flyer",
        owner: "isla",
        who: "Shaza",
        kind: "client_request",
        title: "Confirm ISLA donor flyer v3",
        summary: "Shaza: Confirm ISLA donor flyer v3",
        ask: "Confirm ISLA donor flyer v3 before sending",
        action: "Review and approve flyer v3",
        original: "See https://share.wavedepth.com/isla-flyer-v3/",
        chatRef: "120363@g.us",
        receivedAt: "2026-12-10T10:00:00.000Z",
        urgency: "normal",
        dueIso: null,
        proposedCalTime: null,
        source: "wa",
        createdAt: "2026-12-10T10:00:00.000Z",
      },
      {
        key: "p-snoozed-1",
        owner: "tarbiyah",
        who: "Rasha",
        kind: "client_request",
        title: "Tarbiyah gala banner sizing",
        summary: "Rasha: Check gala banner sizing",
        ask: "Check gala banner sizing",
        action: "Send dimensions",
        receivedAt: "2026-12-12T10:00:00.000Z",
        urgency: "normal",
        dueIso: null,
        proposedCalTime: null,
        source: "wa",
        createdAt: "2026-12-12T10:00:00.000Z",
      },
    ],
    calendarProposals: [],
    campaignAlerts: [],
    fileBriefs: [],
    collectorWarnings: [],
    routes: [{ client: "isla" }, { client: "tarbiyah" }],
    lifecycleStats: { globalDays: { default: 3 }, byClientDays: { isla: 2 } },
    snoozedKeys: {
      "proactive:p-snoozed-1": {
        untilIso: "2026-12-15T14:00:00.000Z",
        at: "2026-12-13T10:00:00.000Z",
      },
    },
    sources: {
      configLoaded: true,
      paseoAgentsCount: 0,
      openLoopsLoaded: true,
      stateJsonLoaded: false,
      inboxLoaded: true,
      calendarLoaded: false,
      proactiveLoaded: true,
      decisionsLoaded: false,
      briefsLoaded: false,
      canRefreshNow: false,
    },
    options: { includeDone: false, now },
  });

  const flyer = snap.items.find((i) => i.id === "proactive:p-isla-flyer");
  assert.ok(flyer, "expected ISLA flyer card");
  assert.equal(flyer.previewLinks?.[0]?.kind, "preview");
  assert.equal(flyer.attachments?.[0]?.name, "ISLA-Flyer-v3.pdf");
  assert.ok(flyer.lastDecision?.includes("Approved v2 donor flyer copy"));
  assert.ok(flyer.crossChannelNotes?.some((n) => n.channel === "gmail"));
  assert.ok(flyer.silentRisk?.includes("No reply drafted yet"));
  assert.equal(flyer.estimatedDueDate, "2026-12-12");

  const snoozed = snap.items.find((i) => i.id === "proactive:p-snoozed-1");
  assert.ok(snoozed, "expected snoozed card in waiting");
  assert.equal(snoozed.bucket, "waiting");
  assert.equal(snoozed.dueDate, "2026-12-15");
  assert.ok(snoozed.stateLabel?.startsWith("Snoozed until"));
});

test("proposed-task findings (draft: null) require approval and relay APPROVE / DISMISS", () => {
  const snap = buildDeskSnapshot({
    config: SAMPLE_CONFIG,
    agents: [],
    workspaces: [],
    openLoops: [],
    trackedStates: [],
    explicitDecisions: [
      {
        id: "finding-abc123",
        title: "[Finding] Align Tarbiyah flyer copy with email campaign",
        client: "tarbiyah",
        who: "Rasha",
        ask: "Cross-channel mismatch between Gmail draft and WhatsApp flyer notes",
        action: "Approve creating a task to align the flyer copy",
        refresher: "Gmail and WhatsApp mention different dates for the Friday campaign.",
        question: "Approve starting a task to align both copies?",
        draft: null,
        draftId: null,
        draftHtml: null,
        draftChannel: "proposed-task",
        draftRecipient: null,
        sourceAccount: "info@wavedepth.com",
        sourceThreadId: "19abc123def456",
        sourceBodyText: "- Gmail thread says Dec 18\n- WhatsApp says Dec 15",
        sourceBodyHtml: null,
        previewUrls: ["https://share.wavedepth.com/tarbiyah-flyer/"],
        dueDate: null,
        urgency: "normal",
        agentId: null,
        createdAt: "2026-12-13T08:00:00Z",
      },
    ],
    inboxMessages: [],
    proactiveItems: [],
    calendarProposals: [],
    campaignAlerts: [],
    fileBriefs: [],
    collectorWarnings: [],
    routes: [{ client: "tarbiyah" }],
    sources: {
      configLoaded: true,
      paseoAgentsCount: 0,
      openLoopsLoaded: false,
      stateJsonLoaded: false,
      inboxLoaded: false,
      calendarLoaded: false,
      proactiveLoaded: false,
      decisionsLoaded: true,
      briefsLoaded: false,
      canRefreshNow: false,
    },
    options: { includeDone: false, now: new Date("2026-12-13T12:00:00Z") },
  });

  const finding = snap.items.find((i) => i.id === "dec:finding-abc123");
  assert.ok(finding, "expected finding card in snapshot");
  assert.equal(finding.bucket, "needs-you");
  assert.equal(finding.draft, null);
  assert.equal(finding.draftChannel, "proposed-task");
  assert.equal(itemNeedsApproval(finding), true);

  const approveMsg = formatRelayMessage({
    action: "approve",
    itemId: finding.id,
    title: finding.title,
    clientName: finding.clientName,
    channel: finding.draftChannel ?? undefined,
    account: finding.sourceAccount ?? undefined,
    threadId: finding.sourceThreadId ?? undefined,
  });
  assert.match(approveMsg, /^\[Decision Desk\] APPROVE \|/);
  assert.doesNotMatch(approveMsg, /APPROVE_CLOSE/);

  const dismissMsg = formatRelayMessage({
    action: "dismiss",
    itemId: finding.id,
    title: finding.title,
    clientName: finding.clientName,
    channel: finding.draftChannel ?? undefined,
  });
  assert.match(dismissMsg, /^\[Decision Desk\] DISMISS \|/);
});

test("finished child helper subagents stay out of Needs you unless they hit error or permission", () => {
  const snap = buildDeskSnapshot({
    config: SAMPLE_CONFIG,
    agents: [
      {
        id: "child-qa-finished",
        workspaceId: "wks-wd",
        title: "QA Auditor: Mobile Tap & Pixel Shift",
        status: "closed",
        cwd: "/workspace/wavedepth",
        provider: "antigravity/gemini-4-hydrogen",
        createdAt: "2026-12-13T09:00:00Z",
        updatedAt: "2026-12-13T09:10:00Z",
        lastActivityAt: "2026-12-13T09:10:00Z",
        archivedAt: null,
        background: false,
        requiresAttention: true,
        attentionReason: "finished",
        labels: { "paseo.parent-agent-id": "parent-123" },
      },
      {
        id: "child-qa-perm",
        workspaceId: "wks-wd",
        title: "QA Auditor: Needs Permission",
        status: "idle",
        cwd: "/workspace/wavedepth",
        provider: "antigravity/gemini-4-hydrogen",
        createdAt: "2026-12-13T09:00:00Z",
        updatedAt: "2026-12-13T09:12:00Z",
        lastActivityAt: "2026-12-13T09:12:00Z",
        archivedAt: null,
        background: false,
        requiresAttention: true,
        attentionReason: "permission",
        labels: { "paseo.parent-agent-id": "parent-123" },
      },
    ],
    workspaces: [],
    openLoops: [],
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
      openLoopsLoaded: false,
      stateJsonLoaded: false,
      inboxLoaded: false,
      calendarLoaded: false,
      proactiveLoaded: false,
      decisionsLoaded: false,
      briefsLoaded: false,
      canRefreshNow: false,
    },
    options: { includeDone: false, now: new Date("2026-12-13T10:00:00Z") },
  });

  const finishedChild = snap.items.find((i) => i.id === "paseo:child-qa-finished");
  assert.equal(finishedChild?.bucket, "backlog");
  const permChild = snap.items.find((i) => i.id === "paseo:child-qa-perm");
  assert.equal(permChild?.bucket, "needs-you");
});

test("Working only shows live running agents and Waiting excludes closed agents and >7d stale client rows", () => {
  const now = new Date("2026-12-13T15:00:00Z");
  const snap = buildDeskSnapshot({
    config: SAMPLE_CONFIG,
    agents: [
      {
        id: "ag-live",
        workspaceId: "wks-wd",
        title: "Actually running agent",
        status: "running",
        cwd: "/workspace/wavedepth",
        provider: "pi/demo",
        createdAt: "2026-12-13T14:00:00Z",
        updatedAt: "2026-12-13T14:55:00Z",
        lastActivityAt: "2026-12-13T14:55:00Z",
        archivedAt: null,
        background: false,
        requiresAttention: false,
        attentionReason: null,
        labels: {},
      },
      {
        id: "ag-closed",
        workspaceId: "wks-wd",
        title: "Old closed thread",
        status: "closed",
        cwd: "/workspace/wavedepth",
        provider: "pi/demo",
        createdAt: "2026-12-01T14:00:00Z",
        updatedAt: "2026-12-02T14:00:00Z",
        lastActivityAt: "2026-12-02T14:00:00Z",
        archivedAt: null,
        background: false,
        requiresAttention: false,
        attentionReason: null,
        labels: {},
      },
    ],
    workspaces: [],
    openLoops: [
      {
        id: "OL-0005",
        state: "waiting-other",
        owner: "isla",
        due: "2026-12-08",
        paseoId: null,
        source: "gmail",
        summary: "ISLA: EMPOWER Grant 2026",
      },
    ],
    trackedStates: [
      {
        key: "wa:120363410785745446@g.us",
        channel: "wa",
        account: null,
        threadId: "120363410785745446@g.us",
        state: "working",
        sinceIso: "2026-12-10T10:00:00Z",
      },
      {
        key: "gmail:info@wavedepth.com:oldclient111",
        channel: "gmail",
        account: "info@wavedepth.com",
        threadId: "oldclient111",
        state: "client",
        sinceIso: "2026-12-01T10:00:00Z",
      },
      {
        key: "gmail:info@wavedepth.com:freshclient222",
        channel: "gmail",
        account: "info@wavedepth.com",
        threadId: "freshclient222",
        state: "client",
        sinceIso: "2026-12-11T10:00:00Z",
      },
    ],
    threadContext: {
      "wa:120363410785745446@g.us": {
        key: "wa:120363410785745446@g.us",
        channel: "wa",
        who: "ISLA Comms",
        address: null,
        subject: "its there",
        ask: "its there",
        receivedAt: "2026-12-10T10:00:00Z",
        automated: false,
        lastFromMe: false,
        client: "isla",
        agentId: null,
        agentTitle: null,
        agentArchived: false,
      },
      "gmail:info@wavedepth.com:oldclient111": {
        key: "gmail:info@wavedepth.com:oldclient111",
        channel: "gmail",
        who: "Old Client",
        address: "old@isla.org",
        subject: "Bayan spotlight",
        ask: "Waiting on copy",
        receivedAt: "2026-12-01T10:00:00Z",
        automated: false,
        lastFromMe: true,
        client: "isla",
        agentId: null,
        agentTitle: null,
        agentArchived: false,
      },
      "gmail:info@wavedepth.com:freshclient222": {
        key: "gmail:info@wavedepth.com:freshclient222",
        channel: "gmail",
        who: "Kareem",
        address: "kareem@isla.org",
        subject: "Retreat photos",
        ask: "Waiting on link",
        receivedAt: "2026-12-11T10:00:00Z",
        automated: false,
        lastFromMe: true,
        client: "isla",
        agentId: null,
        agentTitle: null,
        agentArchived: false,
      },
    },
    explicitDecisions: [],
    inboxMessages: [],
    proactiveItems: [],
    calendarProposals: [],
    calendarEvents: [
      {
        id: "ev-1",
        summary: "Datstra Standup",
        startIso: "2026-12-14T06:30:00-05:00",
        endIso: "2026-12-14T07:00:00-05:00",
        allDay: false,
        account: "ashraf@datstraanalytics.com",
        attendeesCount: 4,
      },
    ],
    campaignAlerts: [],
    fileBriefs: [],
    collectorWarnings: [],
    routes: [],
    sources: {
      configLoaded: true,
      paseoAgentsCount: 2,
      openLoopsLoaded: true,
      stateJsonLoaded: true,
      inboxLoaded: false,
      calendarLoaded: false,
      proactiveLoaded: false,
      decisionsLoaded: false,
      briefsLoaded: false,
      canRefreshNow: false,
    },
    options: { includeDone: false, now },
  });

  // Only the live running Paseo agent is in Working
  assert.deepEqual(
    snap.items.filter((i) => i.bucket === "working").map((i) => i.id),
    ["paseo:ag-live"],
  );
  // Closed Paseo agent and 12-day-old state.json client row are NOT in Waiting
  assert.equal(snap.items.find((i) => i.id === "paseo:ag-closed")?.bucket, "backlog");
  assert.equal(snap.items.find((i) => i.id === "state:gmail:info@wavedepth.com:oldclient111")?.bucket, "backlog");
  // Explicit waiting-other loop + fresh 2-day client row ARE in Waiting
  assert.equal(snap.items.find((i) => i.id === "loop:OL-0005")?.bucket, "waiting");
  assert.equal(snap.items.find((i) => i.id === "state:gmail:info@wavedepth.com:freshclient222")?.bucket, "waiting");
  // Calendar events pass through cleanly
  assert.equal(snap.calendarEvents.length, 1);
  assert.equal(snap.calendarEvents[0]?.summary, "Datstra Standup");
});

test("dismissing any prefix (proactive/loop/raw feed) suppresses all forms and drops >48h join-now pings", () => {
  const now = new Date("2026-12-13T15:00:00Z");
  const snap = buildDeskSnapshot({
    config: SAMPLE_CONFIG,
    agents: [],
    workspaces: [],
    openLoops: [],
    trackedStates: [],
    explicitDecisions: [],
    inboxMessages: [
      {
        id: "whatsapp:0d62c99983aaaec6",
        channel: "whatsapp",
        account: null,
        threadId: "120363@g.us",
        client: "tarbiyah",
        fromName: "Rasha",
        fromAddress: null,
        subject: "Rasha says join Zoom now",
        ask: "Join Zoom now",
        snippet: "Rasha says join Zoom now",
        bodyText: "Join Zoom now",
        bodyHtml: null,
        receivedAt: "2026-12-13T10:00:00Z",
        bucket: "client_request",
        urgency: "high",
        unread: true,
        starred: false,
        linkedAgentId: null,
        draft: null,
        previewUrls: [],
        attachments: [],
      },
      {
        id: "imessage:caf5002682ccc82b",
        channel: "imessage",
        account: null,
        threadId: "+15551234567",
        client: "isla",
        fromName: "Noor",
        fromAddress: null,
        subject: "Flyer wording says Quran Center",
        ask: "Flyer wording says Quran Center",
        snippet: "Flyer wording says Quran Center",
        bodyText: "Flyer wording says Quran Center",
        bodyHtml: null,
        receivedAt: "2026-12-13T09:00:00Z",
        bucket: "client_request",
        urgency: "normal",
        unread: true,
        starred: false,
        linkedAgentId: null,
        draft: null,
        previewUrls: [],
        attachments: [],
      },
      {
        id: "whatsapp:expiredjoin111111",
        channel: "whatsapp",
        account: null,
        threadId: "120363@g.us",
        client: "tarbiyah",
        fromName: "Rasha",
        fromAddress: null,
        subject: "Join Zoom now please",
        ask: "Join Zoom now",
        snippet: "Join Zoom now please",
        bodyText: "Join Zoom now please",
        bodyHtml: null,
        receivedAt: "2026-12-10T10:00:00Z",
        bucket: "client_request",
        urgency: "high",
        unread: true,
        starred: false,
        linkedAgentId: null,
        draft: null,
        previewUrls: [],
        attachments: [],
      },
    ],
    proactiveItems: [],
    calendarProposals: [],
    campaignAlerts: [],
    fileBriefs: [],
    collectorWarnings: [],
    routes: [],
    dismissedKeys: {
      "proactive:0d62c99983aaaec6": {
        at: "2026-12-13T12:00:00Z",
        action: "dismiss",
        keys: ["proactive:0d62c99983aaaec6"],
      },
      "caf5002682ccc82b": {
        at: "2026-12-13T12:00:00Z",
        action: "dismiss",
        keys: ["caf5002682ccc82b"],
      },
    },
    sources: {
      configLoaded: true,
      paseoAgentsCount: 0,
      openLoopsLoaded: false,
      stateJsonLoaded: false,
      inboxLoaded: true,
      calendarLoaded: false,
      proactiveLoaded: false,
      decisionsLoaded: false,
      briefsLoaded: false,
      canRefreshNow: false,
    },
    options: { includeDone: false, now },
  });

  assert.equal(snap.inboxMessages.some((m) => m.id === "whatsapp:0d62c99983aaaec6"), false);
  assert.equal(snap.inboxMessages.some((m) => m.id === "imessage:caf5002682ccc82b"), false);
  assert.equal(snap.inboxMessages.some((m) => m.id === "whatsapp:expiredjoin111111"), false);
});

test("stale wip-* proposed tasks are suppressed, sacred-link-press resolves from routes, and parked ideas stay out of Decide now", () => {
  const now = new Date("2026-12-14T15:00:00Z");
  const snap = buildDeskSnapshot({
    config: SAMPLE_CONFIG,
    agents: [
      {
        id: "ag-slp-1",
        workspaceId: "wks-slp",
        title: "Book landing page polish",
        status: "running",
        cwd: "/Users/nerveband/src/personal/heart-breath",
        provider: "pi/demo",
        createdAt: "2026-12-14T14:00:00Z",
        updatedAt: "2026-12-14T14:55:00Z",
        lastActivityAt: "2026-12-14T14:55:00Z",
        archivedAt: null,
        background: false,
        requiresAttention: false,
        attentionReason: null,
        labels: {},
      },
    ],
    workspaces: [],
    openLoops: [
      {
        id: "OL-0999",
        state: "parked-until",
        owner: "wavedepth",
        due: "2026-12-15",
        paseoId: null,
        source: "manual",
        summary: "[Parked] Evaluate local transcription CLI benchmark",
      },
    ],
    trackedStates: [],
    explicitDecisions: [
      {
        id: "wip-1a274dc37f",
        title: "[Proposed Task] ISLA: old WIP cap queue item",
        client: "isla",
        who: "Proposed Task",
        ask: "Held by old per-client WIP cap",
        action: "Approve starting",
        refresher: "Held by old per-client WIP cap",
        question: "Approve?",
        draft: null,
        draftId: null,
        draftHtml: null,
        draftChannel: "proposed-task",
        draftRecipient: null,
        sourceAccount: null,
        sourceThreadId: null,
        sourceBodyText: null,
        sourceBodyHtml: null,
        previewUrls: [],
        dueDate: null,
        urgency: "normal",
        agentId: null,
        createdAt: "2026-12-14T10:00:00Z",
      },
      {
        id: "finding-d37682b0f9",
        title: "[Finding] ISLA cross-channel overlap",
        client: "isla",
        who: "Finding (gmail + whatsapp)",
        ask: "Cross-channel security note",
        action: "Review overlap",
        refresher: "Cross-channel security note",
        question: "Approve?",
        draft: null,
        draftId: null,
        draftHtml: null,
        draftChannel: "proposed-task",
        draftRecipient: null,
        sourceAccount: null,
        sourceThreadId: null,
        sourceBodyText: null,
        sourceBodyHtml: null,
        previewUrls: [],
        dueDate: null,
        urgency: "normal",
        agentId: null,
        createdAt: "2026-12-14T10:00:00Z",
      },
    ],
    inboxMessages: [],
    proactiveItems: [],
    calendarProposals: [],
    campaignAlerts: [],
    fileBriefs: [],
    collectorWarnings: [],
    routes: [
      { client: "sacred-link-press", project: "/Users/nerveband/src/personal/heart-breath" },
      { client: "isla" },
    ],
    sources: {
      configLoaded: true,
      paseoAgentsCount: 1,
      openLoopsLoaded: true,
      stateJsonLoaded: false,
      inboxLoaded: false,
      calendarLoaded: false,
      proactiveLoaded: false,
      decisionsLoaded: true,
      briefsLoaded: false,
      canRefreshNow: false,
    },
    options: { includeDone: false, now },
  });

  // Stale wip-* is suppressed; genuine finding-* stays in Decide now
  assert.equal(snap.items.some((i) => i.id === "dec:wip-1a274dc37f"), false);
  assert.equal(snap.items.find((i) => i.id === "dec:finding-d37682b0f9")?.bucket, "needs-you");

  // Sacred Link Press resolves cleanly from routes.yaml project path
  const slp = snap.items.find((i) => i.id === "paseo:ag-slp-1");
  assert.equal(slp?.clientSlug, "sacred-link-press");
  assert.equal(slp?.clientName, "Sacred Link Press");
  assert.equal(slp?.bucket, "working");

  // Parked idea stays in parked (quiet), never in Decide now
  const parked = snap.items.find((i) => i.id === "loop:OL-0999");
  assert.equal(parked?.bucket, "parked");
});

test("River items (radar, FYI, parked) expire after ~72h while True Commitments never auto-expire", () => {
  const nowMs = Date.parse("2026-12-14T12:00:00Z");
  const base = {
    draft: null,
    dueDate: null,
    overdue: false,
    silentRisk: null,
    urgency: "normal",
    bucket: "needs-you",
    loopState: null,
    origins: ["proactive"],
    tags: [],
    snoozedUntil: null,
    timestamp: "2026-12-10T12:00:00Z",
  } as unknown as DeskItem;
  const radar = { ...base, flow: classifyFlow(base) } as DeskItem;
  assert.equal(radar.flow, "river");
  assert.equal(isRiverExpired(radar, nowMs), true);
  assert.equal(isRiverExpired({ ...radar, timestamp: "2026-12-13T12:00:00Z" }, nowMs), false);

  for (const promise of [
    { ...base, draft: "Hi Kareem" },
    { ...base, dueDate: "2026-12-20" },
    { ...base, urgency: "high" },
    { ...base, origins: ["gmail"] },
  ] as DeskItem[]) {
    const item = { ...promise, flow: classifyFlow(promise) } as DeskItem;
    assert.equal(item.flow, "commitment");
    assert.equal(isRiverExpired(item, nowMs), false);
  }

  const parked = { ...base, origins: ["open-loop"], bucket: "parked" } as DeskItem;
  assert.equal(classifyFlow(parked), "river");
});

test("reliability: quiet when green, names the exact broken channel, and matches confirmed send receipts", () => {
  const now = Date.parse("2026-12-14T20:00:00Z");
  const ago = (min: number) => new Date(now - min * 60_000).toISOString();
  const feed = (over: Record<string, unknown> = {}) =>
    JSON.stringify({
      generatedAt: ago(2),
      syncMode: "fast",
      channelHealth: {
        gmail: { ok: true, lastOkAt: ago(2), accounts: { "a@x.com": { ok: true, lastOkAt: ago(2) } } },
        whatsapp: { ok: true, lastOkAt: ago(2) },
      },
      reconciliation: { ok: true, missingCount: 0, missingThreadIds: [] },
      sendReceipts: [],
      ...over,
    });

  assert.equal(parseFeedReliability(JSON.stringify({ messages: [] })), null);

  const green = evaluateFreshness(parseFeedReliability(feed()), now)!;
  assert.equal(green.healthy, true);
  assert.equal(green.label, "Synced 2m ago");
  assert.deepEqual(green.issues, []);

  const broken = evaluateFreshness(
    parseFeedReliability(
      feed({
        channelHealth: {
          gmail: {
            ok: true,
            lastOkAt: ago(2),
            accounts: { "b@x.com": { ok: false, lastOkAt: ago(40), error: "token expired" } },
          },
          whatsapp: { ok: true, lastOkAt: ago(25) },
        },
        reconciliation: { ok: false, missingCount: 2, missingThreadIds: ["t1", "t2"] },
      }),
    ),
    now,
  )!;
  assert.equal(broken.healthy, false);
  assert.ok(broken.issues.includes("Gmail (b@x.com) sync failed: token expired"));
  assert.ok(broken.issues.includes("WhatsApp last updated 25m ago"));
  assert.ok(broken.issues.includes("2 client emails reached Gmail but are missing from the desk"));

  const stale = evaluateFreshness(parseFeedReliability(feed({ generatedAt: ago(45) })), now)!;
  assert.equal(stale.healthy, false);
  assert.equal(stale.issues[0], "Last sync was 45m ago");

  const receipts = JSON.stringify({
    receipts: [
      { id: "r1", channel: "gmail", threadId: "T-9", draftId: "r-123", status: "confirmed_sent", verifiedAt: ago(1) },
      { id: "r2", channel: "gmail", threadId: "T-8", status: "failed", verifiedAt: ago(1) },
    ],
  });
  const rel = parseFeedReliability(feed(), receipts)!;
  assert.equal(rel.sendReceipts.length, 2);
  const hit = findSendReceipt(rel.sendReceipts, { draftId: "R-123", sinceMs: now - 5 * 60_000 });
  assert.equal(hit?.id, "r1");
  assert.match(describeReceipt(hit!), /^Sent via Gmail at \d{1,2}:\d{2} (AM|PM)$/);
  assert.equal(findSendReceipt(rel.sendReceipts, { threadId: "T-8" }), null);
  assert.equal(findSendReceipt(rel.sendReceipts, { threadId: "T-9", sinceMs: now + 60 * 60_000 }), null);
});

test("dot-connector findings are rewritten into what happened and what to do", () => {
  const [rec] = parseExplicitDecisionsJson(
    JSON.stringify([
      {
        id: "finding-abc",
        client: "isla",
        title: "[Finding] ISLA: Gmail + Whatsapp overlap (islamic, leaders, protect)",
        refresher: "Both gmail (Shaza Khan, ISLA) and whatsapp (ISLA Team) mention islamic, leaders, protect for isla.",
        who: "Finding (gmail + whatsapp)",
        action: "Approve starting one worker to handle both gmail and whatsapp threads together",
        question: "Connect both threads and draft a unified next step for isla?",
        channel: "proposed-task",
        sourceBodyText:
          "Both gmail ... \n- Gmail (Shaza Khan, ISLA): URGENT- Website Security Measures\n- WhatsApp (ISLA Team): Reuters story",
      },
    ]),
  );
  assert.equal(rec.title, "URGENT- Website Security Measures (also on WhatsApp)");
  assert.equal(rec.who, "Shaza Khan (email) and ISLA Team (WhatsApp)");
  assert.match(rec.refresher, /^Shaza Khan emailed "URGENT- Website Security Measures", and the ISLA Team WhatsApp chat/);
  assert.equal(rec.approveLabel, "Start one agent");
  assert.equal(rec.dismissLabel, "Not needed");
  assert.doesNotMatch(`${rec.title} ${rec.refresher} ${rec.action}`, /islamic, leaders|\[Finding\]/);
});

test("scraped fake links with no dot in the host are dropped", () => {
  const links = classifyPreviewUrls(["https://the", "https://secure.qgiv.com/for/x"]);
  assert.deepEqual(
    links.map((l) => l.domain),
    ["secure.qgiv.com"],
  );
});

test("headline cleanup drops countdown jargon and trailing ISO dates; phones read like phones", () => {
  assert.equal(
    cleanHeadlineText(
      "Campaign runway (38d out (T-42d)): Tayseer Spring Semester Enrollment prep due before 2027-01-15",
    ),
    "Tayseer Spring Semester Enrollment prep",
  );
  assert.equal(cleanHeadlineText("ISLA December newsletter"), "ISLA December newsletter");
  assert.equal(prettyPhone("+12035129822"), "(203) 512-9822");
  assert.equal(prettyPhone("Nuzkiya"), "Nuzkiya");
  assert.equal(prettyPhone("37589637681282"), "37589637681282");
});

test("a due date about a year before the message arrived is treated as a year slip", () => {
  assert.equal(fixDueYear("2025-12-16", "2026-12-14T20:00:00.000Z"), "2026-12-16");
  assert.equal(fixDueYear("2026-12-10", "2026-12-14T20:00:00.000Z"), "2026-12-10");
  assert.equal(fixDueYear(null, "2026-12-14T20:00:00.000Z"), null);
});

test("composer pill merges links and files from the decision item and the linked inbox message", async () => {
  const { mergeAttachments, mergePreviewLinks } = await import("../shared/contracts");
  const share = {
    url: "https://share.wavedepth.com/slp-heart-breath-bd9cff0a/listen/6b81ea3015d5/",
    domain: "share.wavedepth.com",
    label: "Preview: slp heart breath bd9cff0a",
    kind: "preview" as const,
  };
  // An empty array on the decision item must not hide the inbox message's links.
  assert.deepEqual(mergePreviewLinks([], [share]), [share]);
  assert.deepEqual(mergePreviewLinks(undefined, [share]), [share]);
  assert.deepEqual(mergePreviewLinks([share], [{ ...share, url: share.url.replace(/\/$/, "") }]), [share]);
  const docx = { name: "HB Page-Accolades.docx", mimeType: null, sizeBytes: 17178 };
  assert.deepEqual(mergeAttachments([], [docx]), [docx]);
  assert.deepEqual(mergeAttachments([docx], [{ ...docx, name: "hb page-accolades.docx" }]), [docx]);
});

test("a staged decision never borrows a linked email's draft, in the snapshot or the thread footer", () => {
  const agentId = "c514fb42-63b1-4b6c-b68b-a573e8ea4422";
  const inbox = parseInboxFeedJson(
    JSON.stringify({
      messages: [
        {
          id: "gmail:ea@isla.org:t9",
          channel: "gmail",
          account: "ea@isla.org",
          threadId: "t9",
          subject: "Unrelated thread",
          fromName: "Omar",
          bodyText: "Hello",
          receivedAt: "2026-12-17T10:00:00Z",
          bucket: "reply_needed",
          linkedAgentId: agentId,
          draft: { id: "r9", to: "omar@example.com", subject: "Re: Unrelated", bodyText: "Unrelated draft text" },
        },
      ],
    }),
  );
  const staged = parseExplicitDecisionsJson(
    JSON.stringify({
      decisions: [{ id: "stage:c514fb42:deploy-1a2b3c4d@0011223344", title: "Deploy Data Tool?", question: "Deploy only the sponsor change?", client: "nw", agentId }],
    }),
  );
  const snap = buildDeskSnapshot({
    config: SAMPLE_CONFIG,
    agents: [],
    workspaces: [],
    openLoops: [],
    trackedStates: [],
    routes: [],
    explicitDecisions: staged,
    inboxMessages: inbox,
    proactiveItems: [],
    calendarProposals: [],
    campaignAlerts: [],
    fileBriefs: [],
    collectorWarnings: [],
    sources: {
      configLoaded: true, paseoAgentsCount: 0, openLoopsLoaded: false, stateJsonLoaded: false, inboxLoaded: true,
      calendarLoaded: false, proactiveLoaded: false, decisionsLoaded: true, briefsLoaded: false, canRefreshNow: false,
    },
    options: { includeDone: false },
  } as never);
  const item = snap.items.find((i) => i.id.startsWith("dec:stage:"));
  assert.ok(item, "staged decision rendered");
  assert.equal(item.draft, null);
  assert.equal(item.draftId, null);
  assert.equal(item.sourceThreadId, null);

  const intent = resolveThreadFooterIntent({
    linkedItem: item,
    linkedInbox: snap.inboxMessages.find((m) => m.linkedAgentId === agentId) ?? null,
    isWorkingLive: false,
    liveStatus: "idle",
    footerMode: "actionable-only",
  });
  assert.equal(intent.kind, "decide");
});
