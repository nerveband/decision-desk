import { defineRpc, defineSettings, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

export const DeskBucketSchema = z.enum(["needs-you", "working", "waiting", "parked", "done"]);
export type DeskBucket = z.infer<typeof DeskBucketSchema>;

export const DeskSectionSchema = z.enum([
  "needs-you",
  "working",
  "waiting",
  "briefs",
  "calendar",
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
  "calendar",
]);
export type DeskOrigin = z.infer<typeof DeskOriginSchema>;

export const DeskItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  /** One-line refresher (who, what project, what just happened). */
  refresher: z.string(),
  /** Clear decision prompt for Needs-you items. */
  question: z.string().nullable(),
  /** Optional word-for-word outgoing draft prepared for approval. */
  draft: z.string().nullable(),
  draftChannel: z.string().nullable(),
  draftRecipient: z.string().nullable(),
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
  source: z.enum(["file", "synthesized"]),
});

export type BriefCard = z.infer<typeof BriefCardSchema>;

export const ClientSummarySchema = z.object({
  slug: z.string(),
  name: z.string(),
  monogram: z.string(),
  needsYouCount: z.number(),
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
  orchestratorName: z.string().nullable(),
  counts: z.object({
    needsYou: z.number(),
    working: z.number(),
    waiting: z.number(),
    parked: z.number(),
    openLoops: z.number(),
    calendar: z.number(),
    briefs: z.number(),
    clients: z.number(),
  }),
  items: z.array(DeskItemSchema),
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
      clientName: z.string(),
    }),
  ),
  sources: z.object({
    configLoaded: z.boolean(),
    paseoAgentsCount: z.number(),
    openLoopsLoaded: z.boolean(),
    stateJsonLoaded: z.boolean(),
    calendarLoaded: z.boolean(),
    proactiveLoaded: z.boolean(),
    decisionsLoaded: z.boolean(),
    briefsLoaded: z.boolean(),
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

export const RelayActionSchema = z.enum(["approve", "edit", "dismiss"]);
export type RelayAction = z.infer<typeof RelayActionSchema>;

export const deskRelayDecisionRpc = defineRpc({
  name: "desk.relay",
  input: z.object({
    action: RelayActionSchema,
    itemId: z.string(),
    clientName: z.string(),
    title: z.string(),
    note: z.string().optional(),
    editedDraft: z.string().optional(),
    reason: z.string().optional(),
    customMessage: z.string().optional(),
  }),
  output: z.object({
    ok: z.boolean(),
    orchestratorId: z.string().nullable(),
    orchestratorName: z.string().nullable(),
    relayedAt: z.string(),
    messageSent: z.string(),
    error: z.string().optional(),
  }),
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

export const deskDeviceSettings = defineSettings({
  id: "preferences",
  scope: "device",
  version: 1,
  schema: z.object({
    defaultSection: DeskSectionSchema.default("needs-you"),
    showDoneLoops: z.boolean().default(false),
  }),
});

export type DeskDeviceSettingsValues = z.output<typeof deskDeviceSettings.schema>;

export const deskHostSettings = defineSettings({
  id: "sources",
  scope: "host",
  version: 1,
  schema: z.object({
    configPath: z.string().default(""),
    userName: z.string().default(""),
    orchestratorLabel: z.string().default("role=orchestrator"),
    openLoopsPath: z.string().default(""),
    stateJsonPath: z.string().default(""),
    routesYamlPath: z.string().default(""),
    decisionsJsonPath: z.string().default(""),
    proactiveQueuePath: z.string().default(""),
    calendarProposalsPath: z.string().default(""),
    campaignRadarPath: z.string().default(""),
    briefsPath: z.string().default(""),
    collectorHealthPath: z.string().default(""),
  }),
});

export type DeskHostSettingsValues = z.output<typeof deskHostSettings.schema>;

export const deskTimelineSchema = z.object({
  title: z.string(),
  needsYou: z.number(),
  working: z.number(),
  waiting: z.number(),
  calendar: z.number(),
});
