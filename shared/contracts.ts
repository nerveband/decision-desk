import { defineAttachmentSource, defineRpc, defineSettings, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

export const DeskBucketSchema = z.enum([
  "needs-you",
  "working",
  "waiting",
  "parked",
  "backlog",
  "done",
]);
export type DeskBucket = z.infer<typeof DeskBucketSchema>;

export const DeskSectionSchema = z.enum([
  "needs-you",
  "inbox",
  "working",
  "waiting",
  "calendar",
  "briefs",
  "open-loops",
]);
export type DeskSection = z.infer<typeof DeskSectionSchema>;

export const DeskOriginSchema = z.enum([
  "paseo",
  "decisions",
  "proactive",
  "open-loop",
  "gmail",
  "whatsapp",
  "slack",
  "imessage",
  "calendar",
]);
export type DeskOrigin = z.infer<typeof DeskOriginSchema>;

export const InboxChannelSchema = z.enum(["gmail", "whatsapp", "slack", "imessage"]);
export type InboxChannel = z.infer<typeof InboxChannelSchema>;

export const InboxBucketSchema = z.enum([
  "urgent",
  "client_request",
  "reply_needed",
  "campaign_update",
  "appointment",
  "fyi",
]);
export type InboxBucket = z.infer<typeof InboxBucketSchema>;

export const InboxAttachmentSchema = z.object({
  name: z.string(),
  mimeType: z.string().nullable().optional(),
  sizeBytes: z.number().nullable().optional(),
});
export type InboxAttachment = z.infer<typeof InboxAttachmentSchema>;

export const InboxDraftSchema = z.object({
  id: z.string(),
  to: z.string().nullable(),
  subject: z.string().nullable(),
  bodyText: z.string(),
  bodyHtml: z.string().nullable(),
  updatedAt: z.string().nullable(),
});
export type InboxDraft = z.infer<typeof InboxDraftSchema>;

export const InboxMessageSchema = z.object({
  id: z.string(),
  channel: InboxChannelSchema,
  account: z.string().nullable(),
  threadId: z.string().nullable(),
  clientSlug: z.string(),
  clientName: z.string(),
  clientMonogram: z.string(),
  fromName: z.string(),
  fromAddress: z.string().nullable(),
  subject: z.string(),
  snippet: z.string(),
  bodyText: z.string(),
  bodyHtml: z.string().nullable(),
  receivedAt: z.string().nullable(),
  bucket: InboxBucketSchema,
  urgency: z.enum(["high", "normal", "low"]),
  unread: z.boolean(),
  starred: z.boolean(),
  linkedAgentId: z.string().nullable(),
  draft: InboxDraftSchema.nullable(),
  previewUrls: z.array(z.string()),
  attachments: z.array(InboxAttachmentSchema),
  hygieneIssues: z.array(z.string()),
  tags: z.array(z.string()),
});
export type InboxMessage = z.infer<typeof InboxMessageSchema>;

export const DeskItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  /** One-line refresher (who, what project, what just happened). */
  refresher: z.string(),
  /** Clear decision prompt for Needs-you items. */
  question: z.string().nullable(),
  /** Optional word-for-word outgoing draft prepared for approval. */
  draft: z.string().nullable(),
  draftId: z.string().nullable(),
  draftHtml: z.string().nullable(),
  draftChannel: z.string().nullable(),
  draftRecipient: z.string().nullable(),
  sourceBodyText: z.string().nullable(),
  sourceBodyHtml: z.string().nullable(),
  sourceAccount: z.string().nullable(),
  sourceThreadId: z.string().nullable(),
  previewUrls: z.array(z.string()),
  hygieneIssues: z.array(z.string()),
  tags: z.array(z.string()),
  bucket: DeskBucketSchema,
  clientSlug: z.string(),
  clientName: z.string(),
  clientMonogram: z.string(),
  origins: z.array(DeskOriginSchema),
  urgency: z.enum(["high", "normal", "low"]),
  timestamp: z.string().nullable(),
  dueDate: z.string().nullable(),
  overdue: z.boolean(),
  overdueDays: z.number(),
  agentId: z.string().nullable(),
  agentShortId: z.string().nullable(),
  agentStatus: z.enum(["initializing", "idle", "running", "error", "closed"]).nullable(),
  agentArchived: z.boolean(),
  requiresAttention: z.boolean(),
  attentionReason: z.string().nullable(),
  workspaceId: z.string().nullable(),
  workspaceName: z.string().nullable(),
  provider: z.string().nullable(),
  loopId: z.string().nullable(),
  loopState: z.enum(["needs-me", "waiting-other", "parked-until", "done"]).nullable(),
  loopSource: z.string().nullable(),
  trackedChannel: z.enum(["gmail", "wa"]).nullable(),
  trackedKey: z.string().nullable(),
  trackedState: z.string().nullable(),
  canWake: z.boolean(),
  canOpenThread: z.boolean(),
});

export type DeskItem = z.infer<typeof DeskItemSchema>;

export const CalendarProposalSchema = z.object({
  id: z.string(),
  title: z.string(),
  summary: z.string(),
  proposedTime: z.string().nullable(),
  dueDate: z.string().nullable(),
  who: z.string().nullable(),
  clientSlug: z.string(),
  clientName: z.string(),
  clientMonogram: z.string(),
  source: z.string(),
  urgency: z.enum(["high", "normal", "low"]),
  createdAt: z.string().nullable(),
});

export type CalendarProposal = z.infer<typeof CalendarProposalSchema>;

export const BriefCardSchema = z.object({
  id: z.string(),
  period: z.enum(["morning", "afternoon", "weekend", "live"]),
  title: z.string(),
  generatedAt: z.string(),
  headline: z.string(),
  bullets: z.array(z.string()),
  bodyHtml: z.string().nullable().optional(),
  source: z.enum(["file", "synthesized"]),
});

export type BriefCard = z.infer<typeof BriefCardSchema>;

export const ClientSummarySchema = z.object({
  slug: z.string(),
  name: z.string(),
  monogram: z.string(),
  needsYouCount: z.number(),
  inboxCount: z.number(),
  workingCount: z.number(),
  waitingCount: z.number(),
  parkedCount: z.number(),
  calendarCount: z.number(),
  totalActiveCount: z.number(),
  latestActivityAt: z.string().nullable(),
  latestAgentId: z.string().nullable(),
  latestSummary: z.string().nullable(),
});

export type ClientSummary = z.infer<typeof ClientSummarySchema>;

export const RunningListSchema = z.object({
  needsYou: z.array(
    z.object({
      rank: z.number(),
      itemId: z.string(),
      clientName: z.string(),
      line: z.string(),
      agentId: z.string().nullable(),
      dueDate: z.string().nullable(),
    }),
  ),
  working: z.array(
    z.object({
      itemId: z.string(),
      clientName: z.string(),
      line: z.string(),
      agentId: z.string().nullable(),
    }),
  ),
  waitingCount: z.number(),
  overdueWaiting: z.array(
    z.object({
      itemId: z.string(),
      clientName: z.string(),
      line: z.string(),
      dueDate: z.string().nullable(),
    }),
  ),
  closingPrompt: z.string(),
  plainText: z.string(),
});

export const DeskSnapshotSchema = z.object({
  generatedAt: z.string(),
  userName: z.string(),
  orchestratorFound: z.boolean(),
  orchestratorId: z.string().nullable(),
  orchestratorName: z.string().nullable(),
  counts: z.object({
    needsYou: z.number(),
    stagedDrafts: z.number(),
    inbox: z.number(),
    inboxActionable: z.number(),
    working: z.number(),
    waiting: z.number(),
    parked: z.number(),
    openLoops: z.number(),
    calendar: z.number(),
    briefs: z.number(),
    clients: z.number(),
  }),
  items: z.array(DeskItemSchema),
  inboxMessages: z.array(InboxMessageSchema),
  calendarProposals: z.array(CalendarProposalSchema),
  briefs: z.array(BriefCardSchema),
  clients: z.array(ClientSummarySchema),
  runningList: RunningListSchema,
  workspaceBadges: z.record(
    z.string(),
    z.object({
      needsYou: z.number(),
      working: z.number(),
      waiting: z.number(),
      inbox: z.number(),
      drafts: z.number().default(0),
      overdue: z.number().default(0),
      decisions: z.number().default(0),
      clientSlug: z.string(),
      clientName: z.string(),
    }),
  ),
  stale: z.boolean().default(false),
  staleReason: z.string().nullable().default(null),
  canvasPositions: z
    .record(
      z.string(),
      z.object({
        x: z.number(),
        y: z.number(),
      }),
    )
    .default({}),
  canvas: z
    .object({
      activeLayoutId: z.string().nullable().default(null),
      activeLayoutName: z.string().default("Workspace"),
      revision: z.number().default(0),
      positions: z
        .record(
          z.string(),
          z.object({
            x: z.number(),
            y: z.number(),
          }),
        )
        .default({}),
      notes: z
        .array(
          z.object({
            id: z.string(),
            text: z.string(),
            x: z.number(),
            y: z.number(),
            color: z.enum(["sand", "sage", "amber", "sky"]).default("sand"),
            width: z.number().default(240),
            updatedAt: z.string(),
          }),
        )
        .default([]),
      savedLayouts: z
        .array(
          z.object({
            id: z.string(),
            name: z.string(),
            updatedAt: z.string(),
            cardCount: z.number(),
            noteCount: z.number(),
          }),
        )
        .default([]),
    })
    .optional(),
  sources: z.object({
    configLoaded: z.boolean(),
    paseoAgentsCount: z.number(),
    openLoopsLoaded: z.boolean(),
    stateJsonLoaded: z.boolean(),
    inboxLoaded: z.boolean(),
    calendarLoaded: z.boolean(),
    proactiveLoaded: z.boolean(),
    decisionsLoaded: z.boolean(),
    briefsLoaded: z.boolean(),
    canRefreshNow: z.boolean(),
  }),
});

export type DeskSnapshot = z.infer<typeof DeskSnapshotSchema>;

export const deskSnapshotRpc = defineRpc({
  name: "desk.snapshot",
  input: z.object({
    includeDone: z.boolean().optional(),
  }),
  output: DeskSnapshotSchema,
});

export const RelayActionSchema = z.enum([
  "approve",
  "approve_close",
  "approve_wait",
  "edit",
  "dismiss",
  "start_task",
  "draft_reply",
  "archive_email",
]);
export type RelayAction = z.infer<typeof RelayActionSchema>;

export const ArchiveDispositionSchema = z.enum(["done", "waiting", "dismiss"]);
export type ArchiveDisposition = z.infer<typeof ArchiveDispositionSchema>;

export const DeskRelayDecisionInputSchema = z.object({
  action: RelayActionSchema,
  itemId: z.string().min(1),
  clientName: z.string().min(1),
  clientSlug: z.string().optional(),
  title: z.string().min(1),
  note: z.string().optional(),
  editedDraft: z.string().optional(),
  reason: z.string().optional(),
  customMessage: z.string().optional(),
  account: z.string().optional(),
  threadId: z.string().optional(),
  draftId: z.string().optional(),
  agentId: z.string().optional(),
  channel: z.string().optional(),
  modelHint: z.string().optional(),
  disposition: ArchiveDispositionSchema.optional(),
});

export const deskRelayDecisionRpc = defineRpc({
  name: "desk.relay",
  input: DeskRelayDecisionInputSchema,
  output: z.object({
    ok: z.boolean(),
    orchestratorId: z.string().nullable(),
    orchestratorName: z.string().nullable(),
    relayedAt: z.string(),
    messageSent: z.string(),
    error: z.string().optional(),
  }),
});

export const deskRetagRpc = defineRpc({
  name: "desk.retag",
  input: z.object({
    itemId: z.string(),
    agentId: z.string().optional(),
    threadId: z.string().optional(),
    clientSlug: z.string(),
    clientName: z.string().optional(),
  }),
  output: z.object({
    ok: z.boolean(),
    clientSlug: z.string(),
    clientName: z.string(),
    updatedAgentLabel: z.boolean(),
    error: z.string().optional(),
  }),
});

export const CanvasNoteColorSchema = z.enum(["sand", "sage", "amber", "sky"]);
export type CanvasNoteColor = z.infer<typeof CanvasNoteColorSchema>;

export const CanvasNoteSchema = z.object({
  id: z.string(),
  text: z.string(),
  x: z.number(),
  y: z.number(),
  color: CanvasNoteColorSchema.default("sand"),
  width: z.number().default(240),
  updatedAt: z.string(),
});
export type CanvasNote = z.infer<typeof CanvasNoteSchema>;

export const deskSaveCanvasRpc = defineRpc({
  name: "desk.canvas",
  input: z.object({
    positions: z
      .record(
        z.string(),
        z.object({
          x: z.number(),
          y: z.number(),
        }),
      )
      .optional(),
    notes: z.array(CanvasNoteSchema).optional(),
    reset: z.boolean().optional(),
    saveLayoutAs: z.string().optional(),
    loadLayoutId: z.string().optional(),
    deleteLayoutId: z.string().optional(),
    expectedLayoutId: z.string().nullable().optional(),
    expectedRevision: z.number().optional(),
  }),
  output: z.object({
    ok: z.boolean(),
    count: z.number(),
    rejectedStale: z.boolean().optional(),
    revision: z.number().optional(),
    activeLayoutId: z.string().nullable().optional(),
    activeLayoutName: z.string().optional(),
    positions: z
      .record(
        z.string(),
        z.object({
          x: z.number(),
          y: z.number(),
        }),
      )
      .optional(),
    notes: z.array(CanvasNoteSchema).optional(),
    savedLayouts: z
      .array(
        z.object({
          id: z.string(),
          name: z.string(),
          updatedAt: z.string(),
          cardCount: z.number(),
          noteCount: z.number(),
        }),
      )
      .optional(),
  }),
});

export const deskSyncRpc = defineRpc({
  name: "desk.sync",
  input: z.object({
    force: z.boolean().optional(),
  }),
  output: z.object({
    ok: z.boolean(),
    ran: z.boolean(),
    syncedAt: z.string(),
    message: z.string(),
  }),
});

export const deskPwaStatusRpc = defineRpc({
  name: "desk.pwa_status",
  input: z.object({
    sync: z.boolean().optional(),
  }),
  output: z.object({
    enabled: z.boolean(),
    running: z.boolean(),
    boundHost: z.string().nullable(),
    port: z.number(),
    url: z.string().nullable(),
    authRequired: z.boolean(),
    warning: z.string().nullable(),
    error: z.string().nullable(),
    paseoUrl: z.string(),
  }),
});

export const deskSearchRpc = defineRpc({
  name: "desk.search",
  input: z.object({
    query: z.string(),
  }),
  output: z.object({
    items: z.array(
      z.object({
        id: z.string(),
        identifier: z.string(),
        title: z.string(),
        subtitle: z.string().optional(),
        url: z.string().url(),
        text: z.string(),
        resourceType: z.string(),
      }),
    ),
  }),
});

export const deskAttachmentSource = defineAttachmentSource({
  id: "desk-inbox",
  title: "Inbox & Decisions",
  icon: "Inbox",
  pickerTitle: "Attach email or decision",
  searchPlaceholder: "Search emails, drafts, decisions, open loops",
  search: deskSearchRpc,
});

export const deskWatchSub = defineSubscription({
  name: "desk.watch",
  input: z.object({}),
  event: z.object({
    type: z.literal("changed"),
    source: z.string(),
    at: z.string(),
  }),
});

export const SidebarBadgeModeSchema = z.enum([
  "needs-you",
  "drafts-only",
  "needs-and-inbox",
  "off",
]);
export type SidebarBadgeMode = z.infer<typeof SidebarBadgeModeSchema>;

export const DefaultChatModeSchema = z.enum(["closed", "peek", "live"]);
export type DefaultChatMode = z.infer<typeof DefaultChatModeSchema>;

export const DeskViewModeSchema = z.enum(["split", "deck", "kanban", "grid", "canvas"]);
export type DeskViewMode = z.infer<typeof DeskViewModeSchema>;

export const ChatPlacementSchema = z.enum(["inline", "modal", "column"]);
export type ChatPlacement = z.infer<typeof ChatPlacementSchema>;

export const GridGroupBySchema = z.enum(["client", "bucket", "none"]);
export type GridGroupBy = z.infer<typeof GridGroupBySchema>;

export const ChatFooterModeSchema = z.enum(["actionable-only", "off", "all"]);
export type ChatFooterMode = z.infer<typeof ChatFooterModeSchema>;

export const WorkspaceBadgeModeSchema = z.enum(["actionable-only", "off", "all"]);
export type WorkspaceBadgeMode = z.infer<typeof WorkspaceBadgeModeSchema>;

export const deskDeviceSettings = defineSettings({
  id: "preferences",
  scope: "device",
  version: 8,
  migrate: (prev) => (prev && typeof prev === "object" && !Array.isArray(prev) ? prev : {}),
  schema: z.object({
    defaultSection: DeskSectionSchema.default("needs-you"),
    viewMode: DeskViewModeSchema.default("split"),
    chatPlacement: ChatPlacementSchema.default("inline"),
    chatModalWide: z.boolean().default(true),
    enableKeyboardShortcuts: z.boolean().default(true),
    queuePaneWidth: z.number().min(220).max(560).default(340),
    chatPaneWidth: z.number().min(280).max(600).default(380),
    gridGroupBy: GridGroupBySchema.default("client"),
    showMediumSidebar: z.boolean().default(false),
    sidebarBadgeMode: SidebarBadgeModeSchema.default("needs-you"),
    workspaceBadgeMode: WorkspaceBadgeModeSchema.default("actionable-only"),
    chatFooterMode: ChatFooterModeSchema.default("actionable-only"),
    showInboxSidebarRow: z.boolean().default(false),
    showListTimes: z.boolean().default(true),
    showListTags: z.boolean().default(false),
    showListOriginIcons: z.boolean().default(true),
    showListClientName: z.boolean().default(true),
    showThreadTags: z.boolean().default(true),
    showRefresher: z.boolean().default(true),
    showDraftInline: z.boolean().default(true),
    showPreviewLinks: z.boolean().default(true),
    autoShowHtml: z.boolean().default(true),
    showSourceDetailsByDefault: z.boolean().default(false),
    defaultChatMode: DefaultChatModeSchema.default("closed"),
    hideFyiInbox: z.boolean().default(true),
    showDoneLoops: z.boolean().default(false),
  }),
});

export type DeskDeviceSettingsValues = z.output<typeof deskDeviceSettings.schema>;

export const deskHostSettings = defineSettings({
  id: "sources",
  scope: "host",
  version: 3,
  migrate: (prev) => (prev && typeof prev === "object" && !Array.isArray(prev) ? prev : {}),
  schema: z.object({
    configPath: z.string().default(""),
    userName: z.string().default(""),
    orchestratorLabel: z.string().default("role=orchestrator"),
    openLoopsPath: z.string().default(""),
    stateJsonPath: z.string().default(""),
    routesYamlPath: z.string().default(""),
    decisionsJsonPath: z.string().default(""),
    inboxFeedPath: z.string().default(""),
    gmailTriageLogPath: z.string().default(""),
    proactiveQueuePath: z.string().default(""),
    calendarProposalsPath: z.string().default(""),
    campaignRadarPath: z.string().default(""),
    briefsPath: z.string().default(""),
    collectorHealthPath: z.string().default(""),
    refreshCommand: z.string().default(""),
    pwaEnabled: z.boolean().default(false),
    pwaHost: z.string().default("127.0.0.1"),
    pwaPort: z.number().int().min(1024).max(65535).default(6777),
    pwaAuthToken: z.string().default(""),
    pwaPublicOrigin: z.string().default(""),
    pwaPaseoUrl: z.string().default(""),
  }),
});

export type DeskHostSettingsValues = z.output<typeof deskHostSettings.schema>;

export const deskTimelineSchema = z.object({
  title: z.string(),
  needsYou: z.number(),
  inbox: z.number().optional(),
  working: z.number(),
  waiting: z.number(),
  calendar: z.number(),
});
