import {
  useActionHandler,
  useActionScope,
  type PluginScreenProps,
} from "@getpaseo/plugin/client";
import { Icon, Modal, ScrollView, TextInput, copyText, useToast } from "@getpaseo/plugin/client/ui";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import {
  Platform,
  Pressable,
  Text,
  View,
  useWindowDimensions,
  type ScrollView as NativeScrollView,
  type TextInput as NativeTextInput,
} from "react-native";
import type {
  ChatPlacement,
  DeskItem,
  DeskSection,
  DeskViewMode,
  InboxChannel,
  InboxMessage,
} from "../shared/contracts";
import { describeReceipt, evaluateFreshness, findSendReceipt } from "../shared/reliability";
import { itemNeedsApproval } from "../shared/thread-actions";
import { relayDoneToast, useDropStaleStagedTarget } from "./stale-target";
import {
  ArchiveConfirmModal,
  BriefSummaryCard,
  CalendarProposalCard,
  ClientMonogram,
  DayForecastCard,
  DecisionCard,
  DeskButton,
  QueueRow,
  RelaySheetModal,
  StartTaskModal,
  type RelayTarget,
  type StartTaskSeed,
} from "./components";
import {
  bucketColor,
  useDeskActions,
  useDeskPreferencesControl,
  useDeskSnapshot,
  useLiveAgentStatus,
  type RelayPayload,
} from "./data";
import { InboxMessageCard, InboxQueueRow } from "./inbox-components";
import {
  DetailFocusModal,
  DockedChatColumn,
  ItemActionMenuModal,
  ResizableSplitter,
  ShortcutsHelpModal,
  ThreadChatModal,
  type ChatModalTarget,
  type ContextMenuTarget,
} from "./layout-primitives";
import {
  ArchiveEmailModal,
  ClientFilterModal,
  CustomizeViewModal,
  ParkIdeaModal,
  RetagClientModal,
  type ArchiveEmailTarget,
  type RetagTarget,
} from "./modals";
import { ContextTriggerBox, RevealOnMount, WorkingPulseIndicator } from "./motion";
import { CommitmentCalendarView } from "./views/calendar-view";
import { SpatialCanvasView, type CanvasCardEntry } from "./views/canvas-view";
import { BentoGridView, type GridCardEntry } from "./views/grid-view";
import { KanbanBoardView } from "./views/kanban-view";
import {
  TriageDeckView,
  buildEntryVoiceContext,
  type DeckCardEntry,
} from "./views/triage-deck";

const MAX_DEFAULT_ROWS = 12;
/** Decide now shows a small, bounded cup of top decisions instead of the whole backlog. */
const DECIDE_NOW_CUP = 6;

function getNextDecisionWindow(now = new Date()): {
  shortLabel: string;
  fullLabel: string;
  untilIso: string;
} {
  const hour = now.getHours();
  if (hour < 16) {
    const target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 16, 0, 0, 0);
    return {
      shortLabel: "4 PM",
      fullLabel: "4:00 PM",
      untilIso: target.toISOString(),
    };
  }
  const target = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9, 0, 0, 0);
  return {
    shortLabel: "Tom AM",
    fullLabel: "tomorrow at 9:00 AM",
    untilIso: target.toISOString(),
  };
}

function todayHeading(): string {
  return new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
}

/**
 * Quiet when green: one muted line ("Synced 2m ago"). Loud only when broken:
 * an amber row that names the exact channel or gap, with a one-tap Retry.
 */
function FreshnessLine({
  freshness,
  syncing,
  onRetry,
  theme,
}: {
  freshness: ReturnType<typeof evaluateFreshness>;
  syncing: boolean;
  onRetry: () => void;
  theme: PluginScreenProps["theme"];
}) {
  if (!freshness) return null;
  if (freshness.healthy || syncing) {
    return (
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>
        {syncing ? "Syncing" : freshness.label}
      </Text>
    );
  }
  return (
    <View
      accessibilityRole="alert"
      style={{
        paddingLeft: 12,
        paddingRight: 6,
        paddingVertical: 6,
        borderRadius: 10,
        backgroundColor: theme.colors.surface2,
        borderWidth: 1,
        borderColor: theme.colors.statusWarning,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        alignSelf: "stretch",
      }}
    >
      <Icon name="AlertTriangle" size={15} color={theme.colors.statusWarning} />
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        {freshness.issues.map((issue) => (
          <Text key={issue} style={{ color: theme.colors.foreground, fontSize: 14, lineHeight: 19 }}>
            {issue}
          </Text>
        ))}
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Retry sync"
        onPress={onRetry}
        style={({ pressed }) => ({
          minHeight: 44,
          paddingHorizontal: 12,
          justifyContent: "center",
          opacity: pressed ? 0.7 : 1,
          transform: [{ scale: pressed ? 0.97 : 1 }],
        })}
      >
        <Text style={{ color: theme.colors.statusWarning, fontSize: 14, fontWeight: "600" }}>Retry</Text>
      </Pressable>
    </View>
  );
}

const SUPPORTS_ACTION_HOOKS =
  typeof useActionScope === "function" && typeof useActionHandler === "function";

function DeskKeyboardShortcuts({
  enabled,
  chatOverlayOpen,
  onNext,
  onPrev,
  onApprove,
  onArchive,
  onToggleChat,
  onToggleMinimizeChat,
  onEdit,
  onRetag,
  onOpenMenu,
  onStartTask,
  onFocusSearch,
  onOpenClients,
  onSwitchView,
  onOpenShortcuts,
}: {
  enabled: boolean;
  chatOverlayOpen: boolean;
  onNext: () => void;
  onPrev: () => void;
  onApprove: () => void;
  onArchive: () => void;
  onToggleChat: () => void;
  onToggleMinimizeChat: () => void;
  onEdit: () => void;
  onRetag: () => void;
  onOpenMenu: () => void;
  onStartTask: () => void;
  onFocusSearch: () => void;
  onOpenClients: () => void;
  onSwitchView: (mode: DeskViewMode) => void;
  onOpenShortcuts: () => void;
}) {
  const deskScope = useActionScope("decision-desk", { active: enabled });
  const chatOverlayScope = useActionScope("decision-desk-chat", { active: chatOverlayOpen });
  useActionHandler("item.next", onNext, { scope: deskScope });
  useActionHandler("item.prev", onPrev, { scope: deskScope });
  useActionHandler("item.approve", onApprove, { scope: deskScope });
  useActionHandler("item.archive", onArchive, { scope: deskScope });
  useActionHandler("item.chat", onToggleChat, { scope: deskScope });
  useActionHandler("item.chat.minimize", onToggleMinimizeChat, { scope: deskScope });
  useActionHandler("item.chat.minimize", onToggleMinimizeChat, { scope: chatOverlayScope });
  useActionHandler("item.edit", onEdit, { scope: deskScope });
  useActionHandler("item.retag", onRetag, { scope: deskScope });
  useActionHandler("item.menu", onOpenMenu, { scope: deskScope });
  useActionHandler("task.start", onStartTask, { scope: deskScope });
  useActionHandler("desk.search", onFocusSearch, { scope: deskScope });
  useActionHandler("desk.clients", onOpenClients, { scope: deskScope });
  useActionHandler("view.split", () => onSwitchView("split"), { scope: deskScope });
  useActionHandler("view.deck", () => onSwitchView("deck"), { scope: deskScope });
  useActionHandler("view.kanban", () => onSwitchView("kanban"), { scope: deskScope });
  useActionHandler("view.grid", () => onSwitchView("grid"), { scope: deskScope });
  useActionHandler("view.canvas", () => onSwitchView("canvas"), { scope: deskScope });
  useActionHandler("desk.shortcuts", onOpenShortcuts, { scope: deskScope });
  return null;
}

function itemMatchesQuery(item: DeskItem, q: string): boolean {
  if (!q) return true;
  const hay = [
    item.title,
    item.clientName,
    item.clientSlug,
    item.refresher,
    item.question,
    item.draft,
    item.draftRecipient,
    item.sourceBodyText,
    item.sourceAccount,
    item.loopId,
    item.trackedChannel,
    ...item.tags,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return hay.includes(q);
}

function inboxMatchesQuery(msg: InboxMessage, q: string): boolean {
  if (!q) return true;
  const hay = [
    msg.subject,
    msg.clientName,
    msg.clientSlug,
    msg.fromName,
    msg.fromAddress,
    msg.snippet,
    msg.bodyText,
    msg.draft?.bodyText,
    msg.channel,
    ...msg.tags,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return hay.includes(q);
}

function MediumQueueChip({
  label,
  sublabel,
  selected,
  working,
  dotColor,
  theme,
  onPress,
  onOpenContextMenu,
}: {
  label: string;
  sublabel: string;
  selected: boolean;
  working: boolean;
  dotColor: string;
  theme: PluginScreenProps["theme"];
  onPress: () => void;
  onOpenContextMenu?: () => void;
}) {
  return (
    <ContextTriggerBox onOpenMenu={onOpenContextMenu}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${sublabel}: ${label}`}
        onPress={onPress}
        onLongPress={onOpenContextMenu}
        style={({ pressed }) => ({
          maxWidth: 230,
          minHeight: 48,
          paddingHorizontal: 12,
          paddingVertical: 7,
          borderRadius: 12,
          backgroundColor: selected ? theme.colors.surface2 : theme.colors.surface1,
          borderWidth: 1,
          borderColor: selected ? theme.colors.accent : theme.colors.border,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          opacity: pressed ? 0.85 : 1,
        })}
      >
        {working ? (
          <WorkingPulseIndicator color={dotColor} size={14} />
        ) : (
          <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: dotColor }} />
        )}
        <View style={{ flexShrink: 1, minWidth: 0 }}>
          <Text
            numberOfLines={1}
            style={{
              color: theme.colors.foreground,
              fontSize: 13,
              fontWeight: "600",
            }}
          >
            {label}
          </Text>
          <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
            {sublabel}
          </Text>
        </View>
      </Pressable>
    </ContextTriggerBox>
  );
}

function MediumQueueItemChip({
  item,
  hostId,
  selected,
  theme,
  onPress,
  onOpenContextMenu,
}: {
  item: DeskItem;
  hostId: string;
  selected: boolean;
  theme: PluginScreenProps["theme"];
  onPress: () => void;
  onOpenContextMenu?: () => void;
}) {
  const liveStatus = useLiveAgentStatus(item.agentId, hostId, item.agentStatus);
  const working =
    liveStatus === "running" ||
    liveStatus === "initializing" ||
    (!item.agentId && item.bucket === "working");
  return (
    <MediumQueueChip
      label={item.title}
      sublabel={item.clientName}
      selected={selected}
      working={working}
      dotColor={bucketColor(working ? "working" : item.bucket, item.overdue, theme)}
      theme={theme}
      onPress={onPress}
      onOpenContextMenu={onOpenContextMenu}
    />
  );
}

const VIEW_MODES: { id: DeskViewMode; label: string; icon: string }[] = [
  { id: "split", label: "Split", icon: "Columns2" },
  { id: "deck", label: "Deck", icon: "Layers" },
  { id: "kanban", label: "Kanban", icon: "Columns3" },
  { id: "grid", label: "Grid", icon: "LayoutGrid" },
  { id: "canvas", label: "Canvas", icon: "Move" },
];

const CHAT_PLACEMENTS: { id: ChatPlacement; label: string }[] = [
  { id: "inline", label: "Inline" },
  { id: "modal", label: "Modal" },
  { id: "column", label: "3-Col" },
];

interface DeskSessionMemory {
  section: DeskSection;
  selectedBySection: Record<string, string>;
  selectedInboxId: string | null;
  expandedMobileBySection: Record<string, string | null>;
  deckSkippedBySection: Record<string, string[]>;
  clientFilter: string;
  inboxChannelFilter: "all" | "drafts" | InboxChannel;
  oldExpanded: boolean;
  briefCardExpanded: boolean;
  briefDetailsOpen: boolean;
  mediumListOpen: boolean;
  showAllRows: boolean;
  movingQuietlyExpanded: boolean;
  collapsedBursts: Record<string, boolean>;
}

const deskSessionMemory = new Map<string, DeskSessionMemory>();

/** Flat collapsible drawer for low-pressure lists (no nested boxes, no counts). */
function QuietDrawer({
  title,
  hint,
  dotColor,
  expanded,
  onToggle,
  rows,
  theme,
}: {
  title: string;
  hint: string;
  dotColor: string;
  expanded: boolean;
  onToggle: () => void;
  rows: { id: string; title: string; meta: string; tag: string; tagColor: string; onPress: () => void }[];
  theme: PluginScreenProps["theme"];
}) {
  return (
    <View style={{ marginTop: 10 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${expanded ? "Collapse" : "Expand"} ${title}`}
        onPress={onToggle}
        style={({ pressed }) => ({
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          minHeight: 44,
          paddingHorizontal: 4,
          borderTopWidth: 1,
          borderColor: theme.colors.border,
          opacity: pressed ? 0.7 : 1,
        })}
      >
        <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: dotColor, flexShrink: 0 }} />
        <Text numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: 13.5, fontWeight: "600" }}>
          {title}
        </Text>
        <Text
          numberOfLines={1}
          style={{ color: theme.colors.foregroundMuted, fontSize: 12.5, flex: 1, minWidth: 0 }}
        >
          {hint}
        </Text>
        <Icon name={expanded ? "ChevronUp" : "ChevronDown"} size={15} color={theme.colors.foregroundMuted} />
      </Pressable>
      {expanded ? (
        <RevealOnMount>
          {rows.map((row) => (
            <Pressable
              key={row.id}
              accessibilityRole="button"
              onPress={row.onPress}
              style={({ pressed }) => ({
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
                minHeight: 44,
                paddingLeft: 19,
                paddingRight: 4,
                paddingVertical: 6,
                opacity: pressed ? 0.6 : 1,
              })}
            >
              <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                <Text numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: 13.5 }}>
                  {row.title}
                </Text>
                <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
                  {row.meta}
                </Text>
              </View>
              <Text style={{ color: row.tagColor, fontSize: 12, fontWeight: "600", flexShrink: 0 }}>
                {row.tag}
              </Text>
            </Pressable>
          ))}
        </RevealOnMount>
      ) : null}
    </View>
  );
}

export function DeskHomeScreen({
  theme,
  host,
  layout,
  params,
  openScreen,
  navigation,
}: PluginScreenProps) {
  const toast = useToast();
  const { data, isLoading, isStaleOffline, staleReason, error, prefs, refresh } =
    useDeskSnapshot(host.id);
  const { patchPrefs } = useDeskPreferencesControl();
  const {
    relayDecision,
    undismissItems,
    snoozeItems,
    parkIdea,
    retagClient,
    saveCanvasLayout,
    syncFeeds,
    wakeAgent,
    archiveAgentConfirmed,
  } = useDeskActions();

  const savedMem = deskSessionMemory.get(host.id);
  const initialSection =
    (params.section as DeskSection | undefined) ??
    savedMem?.section ??
    prefs.lastSection ??
    prefs.defaultSection;
  const [section, setSection] = useState<DeskSection>(initialSection);
  const [viewMode, setViewMode] = useState<DeskViewMode>(prefs.viewMode);
  const [chatPlacement, setChatPlacement] = useState<ChatPlacement>(prefs.chatPlacement);
  const [queueWidth, setQueueWidth] = useState<number>(prefs.queuePaneWidth);
  const [chatWidth, setChatWidth] = useState<number>(prefs.chatPaneWidth);
  const [showMediumSidebar, setShowMediumSidebar] = useState<boolean>(prefs.showMediumSidebar);

  const [clientFilter, setClientFilter] = useState<string>(
    savedMem?.clientFilter ?? prefs.lastClientFilter ?? "all",
  );
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [inboxChannelFilter, setInboxChannelFilter] = useState<"all" | "drafts" | InboxChannel>(
    savedMem?.inboxChannelFilter ?? "all",
  );
  const [showFyi, setShowFyi] = useState<boolean>(!prefs.hideFyiInbox);
  const [selectedBySection, setSelectedBySection] = useState<Record<string, string>>(
    () => savedMem?.selectedBySection ?? prefs.lastSelectedBySection ?? {},
  );
  const [selectedInboxId, setSelectedInboxId] = useState<string | null>(
    savedMem?.selectedInboxId ?? prefs.lastSelectedInboxId ?? null,
  );
  // Mobile accordion starts collapsed by default unless user left a row expanded and navigated back
  const [expandedMobileBySection, setExpandedMobileBySection] = useState<Record<string, string | null>>(
    () => savedMem?.expandedMobileBySection ?? prefs.lastExpandedBySection ?? {},
  );
  const [showAllRows, setShowAllRows] = useState<boolean>(
    savedMem?.showAllRows ?? prefs.lastShowAllRows ?? false,
  );
  const [oldExpanded, setOldExpanded] = useState<boolean>(
    savedMem?.oldExpanded ?? prefs.lastOldExpanded ?? false,
  );
  const [mediumListOpen, setMediumListOpen] = useState<boolean>(
    savedMem?.mediumListOpen ?? prefs.lastMediumListOpen ?? false,
  );
  const { width: windowWidth } = useWindowDimensions();
  const [containerWidth, setContainerWidth] = useState(
    () => (windowWidth > 0 ? Math.round(windowWidth) : 0),
  );
  const [viewPickerOpen, setViewPickerOpen] = useState(false);
  const [definitionsOpen, setDefinitionsOpen] = useState(false);
  const [focusThree, setFocusThree] = useState(false);
  const [briefCardExpanded, setBriefCardExpanded] = useState<boolean>(
    savedMem?.briefCardExpanded ?? prefs.lastBriefExpanded ?? true,
  );
  const [briefDetailsOpen, setBriefDetailsOpen] = useState<boolean>(
    savedMem?.briefDetailsOpen ?? prefs.lastBriefDetailsOpen ?? false,
  );
  const [movingQuietlyExpanded, setMovingQuietlyExpanded] = useState<boolean>(
    savedMem?.movingQuietlyExpanded ?? prefs.lastMovingQuietlyExpanded ?? false,
  );
  const [collapsedBursts, setCollapsedBursts] = useState<Record<string, boolean>>(
    () => savedMem?.collapsedBursts ?? prefs.lastCollapsedBursts ?? {},
  );
  const [parkOpen, setParkOpen] = useState(false);
  const [parkingIdea, setParkingIdea] = useState(false);
  const [calendarGroupMode, setCalendarGroupMode] = useState<"due" | "arrived">(
    prefs.lastCalendarGroupMode ?? "due",
  );
  const [selectionMode, setSelectionMode] = useState(false);
  const [checkedIds, setCheckedIds] = useState<Record<string, true>>({});
  const [bulkBusy, setBulkBusy] = useState(false);
  const rowYMapRef = useRef<Record<string, number>>({});
  const listContainerYRef = useRef<number>(0);
  const [dismissBanner, setDismissBanner] = useState<{
    label: string;
    keys: string[];
    count: number;
  } | null>(null);
  const dismissBannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const persistSessionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hydratedPrefsRef = useRef<boolean>(Boolean(savedMem));

  const selectedId = selectedBySection[section] ?? null;
  const setSelectedId = (id: string | null) => {
    setSelectedBySection((prev) => {
      if (!id) {
        if (!(section in prev)) return prev;
        const next = { ...prev };
        delete next[section];
        return next;
      }
      if (prev[section] === id) return prev;
      return { ...prev, [section]: id };
    });
  };
  const expandedMobileId = expandedMobileBySection[section] ?? null;
  const setExpandedMobileId = (id: string | null) => {
    setExpandedMobileBySection((prev) => ({ ...prev, [section]: id }));
  };
  const toggleMobileAccordionRow = (id: string) => {
    const next = expandedMobileId === id ? null : id;
    setExpandedMobileId(next);
    if (next) {
      // Read measured row Y AFTER React commits collapse/expand so upper-card collapse never shifts the target
      setTimeout(() => {
        const rowY = rowYMapRef.current[id];
        const containerY = listContainerYRef.current;
        if (typeof rowY === "number" && containerY >= 0) {
          outerScrollRef.current?.scrollTo?.({ y: Math.max(0, containerY + rowY - 10), animated: true });
        }
      }, 75);
    }
  };

  const [relayTarget, setRelayTarget] = useState<RelayTarget | null>(null);
  const [archiveEmailTarget, setArchiveEmailTarget] = useState<ArchiveEmailTarget | null>(null);
  const [retagTarget, setRetagTarget] = useState<RetagTarget | null>(null);
  const [chatModalTarget, setChatModalTarget] = useState<ChatModalTarget | null>(null);
  const [chatMinimized, setChatMinimized] = useState(false);
  const [contextTarget, setContextTarget] = useState<ContextMenuTarget | null>(null);
  const [detailModalTarget, setDetailModalTarget] = useState<ContextMenuTarget | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [activeDeckEntry, setActiveDeckEntry] = useState<DeckCardEntry | null>(null);
  const [deckSkippedBySection, setDeckSkippedBySection] = useState<Record<string, string[]>>(
    () => savedMem?.deckSkippedBySection ?? prefs.lastDeckSkippedBySection ?? {},
  );
  const deckSkippedIds = deckSkippedBySection[section] ?? [];
  const setDeckSkippedIds = (updater: string[] | ((prev: string[]) => string[])) => {
    setDeckSkippedBySection((prev) => {
      const curr = prev[section] ?? [];
      const nextArr = typeof updater === "function" ? updater(curr) : updater;
      return { ...prev, [section]: nextArr };
    });
  };
  const [isTypingInInput, setIsTypingInInput] = useState(false);
  const [gestureLocked, setGestureLocked] = useState(false);
  const [mobileDeckFiltersOpen, setMobileDeckFiltersOpen] = useState(false);
  const outerScrollRef = useRef<NativeScrollView | null>(null);

  const [clientsModalOpen, setClientsModalOpen] = useState(false);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [relaying, setRelaying] = useState(false);
  useDropStaleStagedTarget(relayTarget, setRelayTarget, data?.items, toast, relaying);
  const [retagging, setRetagging] = useState(false);
  const [handedOff, setHandedOff] = useState<Record<string, string>>({});
  const [clearedKeys, setClearedKeys] = useState<Record<string, true>>({});
  const [showHandled, setShowHandled] = useState(false);
  const inFlightDismissRef = useRef<Set<string>>(new Set());
  const refreshTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const searchInputRef = useRef<NativeTextInput | null>(null);

  const openFloatingChat = (target: ChatModalTarget) => {
    setChatModalTarget(target);
    setChatMinimized(false);
  };

  const [startSeed, setStartSeed] = useState<StartTaskSeed | null>(null);
  const [syncing, setSyncing] = useState(false);
  // Re-render the freshness line as it ages, without refetching
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  // Relayed sends waiting for a confirmed_sent receipt from decision-desk-sync
  const [pendingSends, setPendingSends] = useState<
    { itemId: string; draftId: string | null; threadId: string | null; sinceMs: number }[]
  >([]);

  const [archiveTarget, setArchiveTarget] = useState<DeskItem | null>(null);
  const [archiving, setArchiving] = useState(false);
  const [wakingId, setWakingId] = useState<string | null>(null);

  // Sync device preference changes made in Customize/Settings
  useEffect(() => {
    setViewMode(prefs.viewMode);
  }, [prefs.viewMode]);
  useEffect(() => {
    setChatPlacement(prefs.chatPlacement);
  }, [prefs.chatPlacement]);
  useEffect(() => {
    setQueueWidth(prefs.queuePaneWidth);
  }, [prefs.queuePaneWidth]);
  useEffect(() => {
    setChatWidth(prefs.chatPaneWidth);
  }, [prefs.chatPaneWidth]);
  useEffect(() => {
    setShowMediumSidebar(prefs.showMediumSidebar);
  }, [prefs.showMediumSidebar]);

  useEffect(() => {
    return () => {
      for (const t of refreshTimersRef.current) clearTimeout(t);
      if (dismissBannerTimerRef.current) clearTimeout(dismissBannerTimerRef.current);
      if (persistSessionTimerRef.current) clearTimeout(persistSessionTimerRef.current);
    };
  }, []);

  // Hydrate persisted selection, collapse/expand states & Deck stack once prefs load after a full app restart
  useEffect(() => {
    if (hydratedPrefsRef.current) return;
    if (
      prefs.lastSection ||
      Object.keys(prefs.lastSelectedBySection ?? {}).length > 0 ||
      Object.keys(prefs.lastExpandedBySection ?? {}).length > 0 ||
      prefs.lastSelectedInboxId ||
      Object.keys(prefs.lastDeckSkippedBySection ?? {}).length > 0 ||
      prefs.lastBriefExpanded === false ||
      prefs.lastBriefDetailsOpen === true ||
      prefs.lastOldExpanded === true ||
      prefs.lastMediumListOpen === true ||
      prefs.lastShowAllRows === true ||
      prefs.lastMovingQuietlyExpanded === true ||
      Object.keys(prefs.lastCollapsedBursts ?? {}).length > 0
    ) {
      hydratedPrefsRef.current = true;
      if (!params.section && prefs.lastSection) setSection(prefs.lastSection);
      if (prefs.lastSelectedBySection) setSelectedBySection(prefs.lastSelectedBySection);
      if (prefs.lastExpandedBySection) setExpandedMobileBySection(prefs.lastExpandedBySection);
      if (prefs.lastSelectedInboxId) setSelectedInboxId(prefs.lastSelectedInboxId);
      if (prefs.lastDeckSkippedBySection) setDeckSkippedBySection(prefs.lastDeckSkippedBySection);
      if (prefs.lastClientFilter) setClientFilter(prefs.lastClientFilter);
      if (prefs.lastCalendarGroupMode) setCalendarGroupMode(prefs.lastCalendarGroupMode);
      setBriefCardExpanded(prefs.lastBriefExpanded ?? true);
      setBriefDetailsOpen(prefs.lastBriefDetailsOpen ?? false);
      setOldExpanded(prefs.lastOldExpanded ?? false);
      setMediumListOpen(prefs.lastMediumListOpen ?? false);
      setShowAllRows(prefs.lastShowAllRows ?? false);
      setMovingQuietlyExpanded(prefs.lastMovingQuietlyExpanded ?? false);
      if (prefs.lastCollapsedBursts) setCollapsedBursts(prefs.lastCollapsedBursts);
    }
  }, [
    params.section,
    prefs.lastSection,
    prefs.lastSelectedBySection,
    prefs.lastExpandedBySection,
    prefs.lastSelectedInboxId,
    prefs.lastDeckSkippedBySection,
    prefs.lastClientFilter,
    prefs.lastCalendarGroupMode,
    prefs.lastBriefExpanded,
    prefs.lastBriefDetailsOpen,
    prefs.lastOldExpanded,
    prefs.lastMediumListOpen,
    prefs.lastShowAllRows,
    prefs.lastMovingQuietlyExpanded,
    prefs.lastCollapsedBursts,
  ]);

  // Synchronously persist in-memory session state + debounced device settings so returning
  // to Decision Desk always restores exact collapse/expand states, card, section, and Deck stack.
  useEffect(() => {
    deskSessionMemory.set(host.id, {
      section,
      selectedBySection,
      selectedInboxId,
      expandedMobileBySection,
      deckSkippedBySection,
      clientFilter,
      inboxChannelFilter,
      oldExpanded,
      briefCardExpanded,
      briefDetailsOpen,
      mediumListOpen,
      showAllRows,
      movingQuietlyExpanded,
      collapsedBursts,
    });
    if (persistSessionTimerRef.current) clearTimeout(persistSessionTimerRef.current);
    persistSessionTimerRef.current = setTimeout(() => {
      void patchPrefs({
        lastSection: section,
        lastSelectedBySection: selectedBySection,
        lastExpandedBySection: expandedMobileBySection,
        lastSelectedInboxId: selectedInboxId,
        lastDeckSkippedBySection: deckSkippedBySection,
        lastClientFilter: clientFilter,
        lastCalendarGroupMode: calendarGroupMode,
        lastBriefExpanded: briefCardExpanded,
        lastBriefDetailsOpen: briefDetailsOpen,
        lastOldExpanded: oldExpanded,
        lastMediumListOpen: mediumListOpen,
        lastShowAllRows: showAllRows,
        lastMovingQuietlyExpanded: movingQuietlyExpanded,
        lastCollapsedBursts: collapsedBursts,
      });
    }, 250);
  }, [
    host.id,
    section,
    selectedBySection,
    selectedInboxId,
    expandedMobileBySection,
    deckSkippedBySection,
    clientFilter,
    inboxChannelFilter,
    oldExpanded,
    calendarGroupMode,
    briefCardExpanded,
    briefDetailsOpen,
    mediumListOpen,
    showAllRows,
    movingQuietlyExpanded,
    collapsedBursts,
  ]);

  useEffect(() => {
    if (params.section) {
      setSection(params.section as DeskSection);
    }
  }, [params.section]);

  useEffect(() => {
    if (params.startTask === "1") {
      setStartSeed({ title: params.taskTitle ?? "" });
    }
  }, [params.startTask, params.taskTitle]);

  useEffect(() => {
    setShowAllRows(false);
    setSelectionMode(false);
    setCheckedIds({});
  }, [section, clientFilter, inboxChannelFilter, searchQuery, viewMode]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const isItemCleared = (i: DeskItem): boolean => {
    if (showHandled) return false;
    if (
      clearedKeys[i.id.toLowerCase()] ||
      (i.sourceThreadId && clearedKeys[i.sourceThreadId.toLowerCase()]) ||
      (i.draftId && clearedKeys[i.draftId.toLowerCase()]) ||
      (i.loopId && (clearedKeys[i.loopId.toLowerCase()] || clearedKeys[`loop:${i.loopId.toLowerCase()}`])) ||
      (i.trackedKey &&
        (clearedKeys[i.trackedKey.toLowerCase()] || clearedKeys[`state:${i.trackedKey.toLowerCase()}`]))
    ) {
      return true;
    }
    if (i.dedupeKeys && i.dedupeKeys.length > 0) {
      for (const dk of i.dedupeKeys) {
        if (clearedKeys[dk.toLowerCase()]) return true;
      }
    }
    return false;
  };

  const isInboxCleared = (m: InboxMessage): boolean => {
    if (showHandled) return false;
    return Boolean(
      clearedKeys[m.id.toLowerCase()] ||
        (m.threadId && clearedKeys[m.threadId.toLowerCase()]) ||
        (m.draft?.id && clearedKeys[m.draft.id.toLowerCase()]),
    );
  };

  const allScopedItems = useMemo(() => {
    const items = (data?.items ?? []).filter((i) => !isItemCleared(i));
    const byClient =
      clientFilter === "all" ? items : items.filter((i) => i.clientSlug === clientFilter);
    return normalizedQuery
      ? byClient.filter((i) => itemMatchesQuery(i, normalizedQuery))
      : byClient;
  }, [data, clientFilter, normalizedQuery, clearedKeys, showHandled]);

  const filteredItems = useMemo(() => {
    switch (section) {
      case "needs-you":
        return allScopedItems.filter((i) => i.bucket === "needs-you");
      case "working":
        return allScopedItems.filter((i) => i.bucket === "working");
      case "waiting":
        return allScopedItems.filter((i) => i.bucket === "waiting" || i.bucket === "parked");
      case "open-loops":
        return allScopedItems.filter((i) => Boolean(i.loopId));
      default:
        return [];
    }
  }, [allScopedItems, section]);

  const filteredInbox = useMemo(() => {
    const all = (data?.inboxMessages ?? []).filter((m) => !isInboxCleared(m));
    return all.filter((m) => {
      if (clientFilter !== "all" && m.clientSlug !== clientFilter) return false;
      if (!showFyi && m.bucket === "fyi" && !m.draft) return false;
      if (inboxChannelFilter === "drafts" && !m.draft) return false;
      if (
        inboxChannelFilter !== "all" &&
        inboxChannelFilter !== "drafts" &&
        m.channel !== inboxChannelFilter
      ) {
        return false;
      }
      if (normalizedQuery && !inboxMatchesQuery(m, normalizedQuery)) return false;
      return true;
    });
  }, [data, clientFilter, showFyi, inboxChannelFilter, normalizedQuery, clearedKeys, showHandled]);

  const filteredCalendar = useMemo(() => {
    const all = (data?.calendarProposals ?? []).filter(
      (c) => showHandled || !clearedKeys[c.id.toLowerCase()],
    );
    return all.filter((c) => {
      if (clientFilter !== "all" && c.clientSlug !== clientFilter) return false;
      if (!normalizedQuery) return true;
      const hay = [c.summary, c.clientName, c.who, c.proposedTime]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(normalizedQuery);
    });
  }, [data, clientFilter, normalizedQuery, clearedKeys, showHandled]);

  const filteredBriefs = useMemo(() => {
    const all = data?.briefs ?? [];
    if (!normalizedQuery) return all;
    return all.filter((b) =>
      [b.title, b.headline, ...b.bullets].join(" ").toLowerCase().includes(normalizedQuery),
    );
  }, [data, normalizedQuery]);

  const supportsOldCollapse =
    !normalizedQuery && (section === "needs-you" || section === "waiting" || section === "open-loops");

  // Decide now only holds True Commitments; River items (radar, FYI, parked ideas) flow by in a quiet drawer.
  const splitsRiver = section === "needs-you" && !normalizedQuery;
  const freshItems = useMemo(
    () =>
      filteredItems.filter(
        (i) => !(supportsOldCollapse && i.stale) && !(splitsRiver && i.flow === "river"),
      ),
    [filteredItems, supportsOldCollapse, splitsRiver],
  );
  const riverItems = useMemo(
    () => (splitsRiver ? filteredItems.filter((i) => i.flow === "river" && !i.stale) : []),
    [filteredItems, splitsRiver],
  );
  const [riverExpanded, setRiverExpanded] = useState(false);
  const staleItems = useMemo(
    () =>
      supportsOldCollapse
        ? filteredItems.filter((i) => Boolean(i.stale) && !(splitsRiver && i.flow === "river"))
        : [],
    [filteredItems, supportsOldCollapse, splitsRiver],
  );
  const nextDecisionWindow = useMemo(() => getNextDecisionWindow(), [data?.generatedAt]);

  // Threads moving quietly in the background (running + waiting), tucked under a collapsed drawer on Decide now
  const movingQuietlyWorking = useMemo(
    () => (data?.items ?? []).filter((i) => i.bucket === "working" && !isItemCleared(i)),
    [data, clearedKeys, showHandled],
  );
  const movingQuietlyWaiting = useMemo(
    () =>
      (data?.items ?? []).filter(
        (i) => (i.bucket === "waiting" || i.bucket === "parked") && !i.stale && !isItemCleared(i),
      ),
    [data, clearedKeys, showHandled],
  );
  const movingQuietlyTotal = movingQuietlyWorking.length + movingQuietlyWaiting.length;

  // Client burst clustering on Decide now: any client with 3+ items clusters cleanly so one meeting burst
  // (e.g. ISLA) never buries Datstra, Tarbiyah, or Sacred Link Press.
  const decideNowSegments = useMemo(() => {
    if (section !== "needs-you" || clientFilter !== "all" || focusThree || normalizedQuery) {
      return null;
    }
    const counts = new Map<string, number>();
    for (const it of freshItems) {
      counts.set(it.clientSlug, (counts.get(it.clientSlug) ?? 0) + 1);
    }
    const hasBurst = Array.from(counts.values()).some((c) => c >= 3);
    if (!hasBurst) return null;

    const singles: DeskItem[] = [];
    const burstMap = new Map<string, DeskItem[]>();
    for (const it of freshItems) {
      if ((counts.get(it.clientSlug) ?? 0) >= 3) {
        const list = burstMap.get(it.clientSlug) ?? [];
        list.push(it);
        burstMap.set(it.clientSlug, list);
      } else {
        singles.push(it);
      }
    }
    // Put ready drafts and urgent singletons first, then client burst clusters, then remaining singletons
    const prioritySingles = singles.filter((i) => Boolean(i.draft) || i.urgency === "high" || i.overdue);
    const otherSingles = singles.filter((i) => !Boolean(i.draft) && i.urgency !== "high" && !i.overdue);
    const bursts = Array.from(burstMap.entries()).map(([slug, items]) => ({
      slug,
      clientName: items[0]!.clientName,
      clientMonogram: items[0]!.clientMonogram,
      items,
    }));
    return { prioritySingles, bursts, otherSingles };
  }, [section, clientFilter, focusThree, normalizedQuery, freshItems]);

  // Unified entries feed for Deck / Grid / Canvas views based on active section
  const boardEntries = useMemo<(DeckCardEntry & GridCardEntry & CanvasCardEntry)[]>(() => {
    if (section === "inbox") {
      return filteredInbox.map((message) => ({ kind: "inbox", id: message.id, message }));
    }
    const sourceList = oldExpanded || freshItems.length === 0 ? filteredItems : freshItems;
    return sourceList.map((item) => ({ kind: "item", id: item.id, item }));
  }, [section, filteredInbox, filteredItems, freshItems, oldExpanded]);

  const selectedItem = useMemo(() => {
    if (filteredItems.length === 0) return null;
    return (
      filteredItems.find((i) => i.id === selectedId) ??
      freshItems[0] ??
      filteredItems[0]
    );
  }, [filteredItems, freshItems, selectedId]);

  const selectedInbox = useMemo(() => {
    if (filteredInbox.length === 0) return null;
    return filteredInbox.find((m) => m.id === selectedInboxId) ?? filteredInbox[0];
  }, [filteredInbox, selectedInboxId]);

  const selectedItemLiveStatus = useLiveAgentStatus(
    selectedItem?.agentId,
    host.id,
    selectedItem?.agentStatus ?? null,
  );
  const selectedItemWorking = Boolean(
    selectedItem &&
      (wakingId === selectedItem.id ||
        selectedItemLiveStatus === "running" ||
        selectedItemLiveStatus === "initializing" ||
        (!selectedItem.agentId && selectedItem.bucket === "working")),
  );

  const selectedInboxLiveStatus = useLiveAgentStatus(selectedInbox?.linkedAgentId, host.id, null);
  const selectedInboxWorking =
    selectedInboxLiveStatus === "running" || selectedInboxLiveStatus === "initializing";

  const cupSize = section === "needs-you" ? DECIDE_NOW_CUP : MAX_DEFAULT_ROWS;
  const baseVisibleRows = showAllRows ? freshItems : freshItems.slice(0, cupSize);
  const baseVisibleInboxRows = showAllRows ? filteredInbox : filteredInbox.slice(0, MAX_DEFAULT_ROWS);
  const visibleRows = focusThree ? baseVisibleRows.slice(0, 3) : baseVisibleRows;
  const visibleInboxRows = focusThree ? baseVisibleInboxRows.slice(0, 3) : baseVisibleInboxRows;

  function switchViewMode(next: DeskViewMode) {
    setViewMode(next);
    void patchPrefs({ viewMode: next });
  }

  function switchChatPlacement(next: ChatPlacement) {
    setChatPlacement(next);
    void patchPrefs({ chatPlacement: next });
  }

  function selectNextItem() {
    if (section === "inbox") {
      if (filteredInbox.length === 0) return;
      const idx = filteredInbox.findIndex((m) => m.id === selectedInbox?.id);
      const next = filteredInbox[(idx + 1) % filteredInbox.length];
      if (next) setSelectedInboxId(next.id);
      return;
    }
    if (filteredItems.length === 0) return;
    const idx = filteredItems.findIndex((i) => i.id === selectedItem?.id);
    const next = filteredItems[(idx + 1) % filteredItems.length];
    if (next) setSelectedId(next.id);
  }

  function selectPrevItem() {
    if (section === "inbox") {
      if (filteredInbox.length === 0) return;
      const idx = filteredInbox.findIndex((m) => m.id === selectedInbox?.id);
      const prev = filteredInbox[(idx - 1 + filteredInbox.length) % filteredInbox.length];
      if (prev) setSelectedInboxId(prev.id);
      return;
    }
    if (filteredItems.length === 0) return;
    const idx = filteredItems.findIndex((i) => i.id === selectedItem?.id);
    const prev = filteredItems[(idx - 1 + filteredItems.length) % filteredItems.length];
    if (prev) setSelectedId(prev.id);
  }

  function collectPayloadClearKeys(payload: {
    itemId: string;
    threadId?: string | null;
    draftId?: string | null;
    loopId?: string | null;
    trackedKey?: string | null;
    relatedIds?: string[];
  }): string[] {
    const out: string[] = [];
    const push = (v?: string | null) => {
      const s = (v ?? "").trim().toLowerCase();
      if (s && !out.includes(s)) out.push(s);
    };
    push(payload.itemId);
    // A staged item is cleared by its own id only; its thread may hold other staged items.
    if (payload.itemId.startsWith("dec:stage:")) return out;
    push(payload.threadId);
    push(payload.draftId);
    if (payload.loopId) {
      push(payload.loopId);
      push(`loop:${payload.loopId}`);
    }
    if (payload.trackedKey) {
      push(payload.trackedKey);
      push(`state:${payload.trackedKey}`);
    }
    for (const rel of payload.relatedIds ?? []) push(rel);
    return out;
  }

  function advanceSelectionPast(itemId: string) {
    if (section === "inbox") {
      const idx = filteredInbox.findIndex((m) => m.id === itemId);
      if (idx >= 0) {
        const next = filteredInbox[idx + 1] ?? filteredInbox[idx - 1] ?? null;
        if (next) setSelectedInboxId(next.id);
      }
      return;
    }
    const list = freshItems.some((i) => i.id === itemId) ? freshItems : filteredItems;
    const idx = list.findIndex((i) => i.id === itemId);
    if (idx >= 0) {
      const next = list[idx + 1] ?? list[idx - 1] ?? null;
      if (next) setSelectedId(next.id);
    }
  }

  function showDismissFeedback(label: string, keys: string[], count = 1) {
    if (dismissBannerTimerRef.current) clearTimeout(dismissBannerTimerRef.current);
    setDismissBanner({ label, keys, count });
    dismissBannerTimerRef.current = setTimeout(() => {
      setDismissBanner(null);
    }, 6500);
  }

  async function handleUndoDismiss() {
    if (!dismissBanner) return;
    const { keys, count } = dismissBanner;
    setDismissBanner(null);
    setClearedKeys((prev) => {
      const next = { ...prev };
      for (const k of keys) delete next[k];
      return next;
    });
    try {
      const res = await undismissItems(keys);
      if (!res.ok) {
        toast.error("Could not restore: it was already approved or changed.");
        await refresh();
        return;
      }
      toast.show(count > 1 ? `Restored ${count} items` : "Restored item", { variant: "success" });
      await refresh();
    } catch {
      toast.error("Could not restore dismissed item.");
    }
  }

  function toggleCheckedId(id: string) {
    setCheckedIds((prev) => {
      if (prev[id]) {
        const next = { ...prev };
        delete next[id];
        return next;
      }
      return { ...prev, [id]: true };
    });
  }

  async function handleBulkDismissSelected() {
    const ids = Object.keys(checkedIds);
    if (ids.length === 0 || bulkBusy || isStaleOffline) return;
    setBulkBusy(true);
    const targets: RelayTarget[] = [];
    if (section === "inbox") {
      for (const m of filteredInbox) {
        if (!checkedIds[m.id]) continue;
        targets.push({
          action: "dismiss",
          itemId: m.id,
          clientName: m.clientName,
          clientSlug: m.clientSlug,
          title: m.subject,
          draft: null,
          account: m.account,
          threadId: m.threadId,
          agentId: m.linkedAgentId,
          channel: m.channel,
        });
      }
    } else {
      for (const it of filteredItems) {
        if (!checkedIds[it.id]) continue;
        targets.push({
          action: "dismiss",
          itemId: it.id,
          clientName: it.clientName,
          clientSlug: it.clientSlug,
          title: it.title,
          draft: null,
          account: it.sourceAccount,
          threadId: it.sourceThreadId,
          draftId: it.draftId,
          agentId: it.agentId,
          channel: it.draftChannel ?? it.trackedChannel,
          relatedIds: it.dedupeKeys,
          loopId: it.loopId,
          trackedKey: it.trackedKey,
        });
      }
    }

    const allKeys: string[] = [];
    for (const t of targets) {
      for (const k of collectPayloadClearKeys(t)) {
        if (!allKeys.includes(k)) allKeys.push(k);
      }
    }

    setClearedKeys((prev) => {
      const next = { ...prev };
      for (const k of allKeys) next[k] = true;
      return next;
    });
    setCheckedIds({});
    setSelectionMode(false);
    setExpandedMobileId(null);

    try {
      let okCount = 0;
      for (const t of targets) {
        const res = await relayDecision({
          action: "dismiss",
          itemId: t.itemId,
          clientName: t.clientName,
          clientSlug: t.clientSlug,
          title: t.title,
          reason: "Bulk dismissed via Decision Desk triage.",
          account: t.account ?? undefined,
          threadId: t.threadId ?? undefined,
          draftId: t.draftId ?? undefined,
          agentId: t.agentId ?? undefined,
          channel: t.channel ?? undefined,
          relatedIds: t.relatedIds,
          loopId: t.loopId ?? undefined,
          trackedKey: t.trackedKey ?? undefined,
        });
        if (res.ok) okCount += 1;
      }
      showDismissFeedback(
        `Dismissed ${okCount} ${okCount === 1 ? "item" : "items"}`,
        allKeys,
        okCount,
      );
      toast.show(`Dismissed ${okCount} items`, { variant: "success" });
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Bulk dismiss failed.");
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleQuickSnoozeItem(item: DeskItem, days = 1) {
    if (isStaleOffline) {
      toast.error("Reconnecting to Paseo host.");
      return;
    }
    const until = new Date(Date.now() + days * 86_400_000);
    until.setHours(9, 0, 0, 0);
    const untilIso = until.toISOString();
    const keys = collectPayloadClearKeys({
      itemId: item.id,
      threadId: item.sourceThreadId,
      draftId: item.draftId,
      loopId: item.loopId,
      trackedKey: item.trackedKey,
      relatedIds: item.dedupeKeys,
    });
    if (expandedMobileId === item.id) setExpandedMobileId(null);
    try {
      await snoozeItems({ keys, untilIso, title: item.title });
      toast.show(`Snoozed +${days}d to Waiting`, { variant: "success" });
      await refresh();
    } catch {
      toast.error("Could not snooze item.");
    }
  }

  async function handleQuickSnoozeInbox(msg: InboxMessage, days = 1) {
    if (isStaleOffline) return;
    const until = new Date(Date.now() + days * 86_400_000);
    until.setHours(9, 0, 0, 0);
    const keys = collectPayloadClearKeys({
      itemId: msg.id,
      threadId: msg.threadId,
      draftId: msg.draft?.id,
    });
    if (expandedMobileId === msg.id) setExpandedMobileId(null);
    try {
      await snoozeItems({ keys, untilIso: until.toISOString(), title: msg.subject });
      toast.show(`Snoozed +${days}d`, { variant: "success" });
      await refresh();
    } catch {
      toast.error("Could not snooze message.");
    }
  }

  async function handleSnoozeItemsToWindow(
    itemsToSnooze: readonly DeskItem[],
    untilIso: string,
    windowLabel: string,
  ) {
    if (itemsToSnooze.length === 0 || bulkBusy || isStaleOffline) return;
    setBulkBusy(true);
    const keys: string[] = [];
    for (const it of itemsToSnooze) {
      keys.push(
        ...collectPayloadClearKeys({
          itemId: it.id,
          threadId: it.sourceThreadId,
          draftId: it.draftId,
          loopId: it.loopId,
          trackedKey: it.trackedKey,
          relatedIds: it.dedupeKeys,
        }),
      );
    }
    setCheckedIds({});
    setSelectionMode(false);
    try {
      await snoozeItems({
        keys,
        untilIso,
        title: itemsToSnooze.length === 1 ? itemsToSnooze[0]!.title : `${itemsToSnooze.length} items`,
      });
      toast.show(`Snoozed ${itemsToSnooze.length} item${itemsToSnooze.length === 1 ? "" : "s"} until ${windowLabel}`, {
        variant: "success",
      });
      await refresh();
    } catch {
      toast.error("Could not snooze items.");
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleBulkApproveSelected() {
    const ids = Object.keys(checkedIds);
    if (ids.length === 0 || bulkBusy || isStaleOffline || section === "inbox") return;
    const chosen = filteredItems.filter((i) => Boolean(checkedIds[i.id]));
    const safeToBatch = chosen.filter((i) => !i.draft);
    if (safeToBatch.length === 0) {
      toast.show("Open items with outgoing drafts individually to review before sending.");
      return;
    }
    setBulkBusy(true);
    const allKeys: string[] = [];
    let okCount = 0;
    try {
      for (const it of safeToBatch) {
        const res = await relayDecision({
          action: "approve",
          itemId: it.id,
          clientName: it.clientName,
          clientSlug: it.clientSlug,
          title: it.title,
          account: it.sourceAccount ?? undefined,
          threadId: it.sourceThreadId ?? undefined,
          agentId: it.agentId ?? undefined,
          channel: it.draftChannel ?? it.trackedChannel ?? undefined,
          relatedIds: it.dedupeKeys,
          loopId: it.loopId ?? undefined,
          trackedKey: it.trackedKey ?? undefined,
        });
        if (res.ok) {
          okCount += 1;
          allKeys.push(
            ...collectPayloadClearKeys({
              itemId: it.id,
              threadId: it.sourceThreadId,
              draftId: it.draftId,
              loopId: it.loopId,
              trackedKey: it.trackedKey,
              relatedIds: it.dedupeKeys,
            }),
          );
        }
      }
      setClearedKeys((prev) => {
        const next = { ...prev };
        for (const k of allKeys) next[k] = true;
        return next;
      });
      setCheckedIds({});
      setSelectionMode(false);
      toast.show(
        safeToBatch.length < chosen.length
          ? `Approved ${okCount} items (${chosen.length - safeToBatch.length} with drafts skipped for review)`
          : `Approved ${okCount} item${okCount === 1 ? "" : "s"}`,
        { variant: "success" },
      );
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Bulk approve failed.");
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleParkIdeaSubmit(input: {
    summary: string;
    owner: string;
    dueDate: string;
    windowLabel: string;
  }) {
    setParkingIdea(true);
    try {
      const res = await parkIdea(input);
      if (!res.ok) {
        toast.error(res.message || "Could not park idea.");
        return;
      }
      setParkOpen(false);
      toast.show(res.message, { variant: "success" });
      void refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not park idea.");
    } finally {
      setParkingIdea(false);
    }
  }

  async function handleBulkSnoozeSelected(days = 1) {
    const ids = Object.keys(checkedIds);
    if (ids.length === 0 || bulkBusy || isStaleOffline) return;
    setBulkBusy(true);
    const until = new Date(Date.now() + days * 86_400_000);
    until.setHours(9, 0, 0, 0);
    const untilIso = until.toISOString();
    const keys: string[] = [];
    if (section === "inbox") {
      for (const m of filteredInbox) {
        if (!checkedIds[m.id]) continue;
        keys.push(...collectPayloadClearKeys({ itemId: m.id, threadId: m.threadId, draftId: m.draft?.id }));
      }
    } else {
      for (const it of filteredItems) {
        if (!checkedIds[it.id]) continue;
        keys.push(
          ...collectPayloadClearKeys({
            itemId: it.id,
            threadId: it.sourceThreadId,
            draftId: it.draftId,
            loopId: it.loopId,
            trackedKey: it.trackedKey,
            relatedIds: it.dedupeKeys,
          }),
        );
      }
    }
    setCheckedIds({});
    setSelectionMode(false);
    try {
      await snoozeItems({ keys, untilIso, title: `${ids.length} items` });
      toast.show(`Snoozed ${ids.length} items +${days}d`, { variant: "success" });
      await refresh();
    } catch {
      toast.error("Could not snooze selected items.");
    } finally {
      setBulkBusy(false);
    }
  }

  function handleBulkSendToBoss() {
    const ids = Object.keys(checkedIds);
    if (ids.length === 0 || !data?.orchestratorId) return;
    const titles =
      section === "inbox"
        ? filteredInbox.filter((m) => checkedIds[m.id]).map((m) => `- ${m.clientName}: ${m.subject}`)
        : filteredItems.filter((i) => checkedIds[i.id]).map((i) => `- ${i.clientName}: ${i.title}`);
    setSelectionMode(false);
    setCheckedIds({});
    openFloatingChat({
      agentId: data.orchestratorId,
      title: data.orchestratorName ?? "Orchestrator",
      clientName: `${ids.length} selected items`,
      fallbackStatus: null,
      contextLabel: `${ids.length} selected Decision Desk items`,
      contextPrompt: `Please review and handle these ${ids.length} Decision Desk items (draft only, no external sends without OK):\n${titles.join("\n")}`,
    });
  }

  async function handleQuickDismiss(target: RelayTarget) {
    if (isStaleOffline) {
      toast.error("Reconnecting to Paseo host. Try again in a moment.");
      return;
    }
    const idKey = target.itemId.toLowerCase();
    if (inFlightDismissRef.current.has(idKey)) return;
    inFlightDismissRef.current.add(idKey);

    const keys = collectPayloadClearKeys(target);
    advanceSelectionPast(target.itemId);
    if (expandedMobileId === target.itemId) setExpandedMobileId(null);
    setClearedKeys((prev) => {
      const next = { ...prev };
      for (const k of keys) next[k] = true;
      return next;
    });
    setHandedOff((prev) => ({ ...prev, [target.itemId]: "Dismissed" }));
    if (detailModalTarget) setDetailModalTarget(null);
    const shortTitle = target.title.length > 44 ? `${target.title.slice(0, 42)}...` : target.title;
    showDismissFeedback(`Dismissed "${shortTitle}"`, keys, 1);

    try {
      const res = await relayDecision({
        action: "dismiss",
        itemId: target.itemId,
        clientName: target.clientName,
        clientSlug: target.clientSlug,
        title: target.title,
        reason: "Not needed / already handled.",
        account: target.account ?? undefined,
        threadId: target.threadId ?? undefined,
        draftId: target.draftId ?? undefined,
        agentId: target.agentId ?? undefined,
        channel: target.channel ?? undefined,
        relatedIds: target.relatedIds,
        loopId: target.loopId ?? undefined,
        trackedKey: target.trackedKey ?? undefined,
      });
      if (!res.ok) {
        setDismissBanner(null);
        setClearedKeys((prev) => {
          const next = { ...prev };
          for (const k of keys) delete next[k];
          return next;
        });
        toast.error(res.error ?? "Could not reach orchestrator agent.");
        return;
      }
      toast.show(`Dismissed "${shortTitle}"`, { variant: "success" });
      await refresh();
      for (const delay of [3000, 10000]) {
        const t = setTimeout(() => {
          void refresh();
        }, delay);
        refreshTimersRef.current.push(t);
      }
    } catch (err) {
      setDismissBanner(null);
      setClearedKeys((prev) => {
        const next = { ...prev };
        for (const k of keys) delete next[k];
        return next;
      });
      toast.error(err instanceof Error ? err.message : "Failed to dismiss item.");
    } finally {
      inFlightDismissRef.current.delete(idKey);
    }
  }

  function handleSmartRelay(target: RelayTarget) {
    // Dismiss NEVER pops up the Main Boss instruction modal; always 1-tap instant with Undo.
    if (target.action === "dismiss") {
      void handleQuickDismiss(target);
      return;
    }
    // Non-draft approvals (e.g. calendar holds, proposed tasks, follow-ups) execute directly
    // without popping up a comment modal unless the user explicitly taps Edit/Comment.
    if (target.action === "approve" && !target.draft) {
      void handleRelaySend({
        action: "approve",
        itemId: target.itemId,
        clientName: target.clientName,
        clientSlug: target.clientSlug,
        title: target.title,
        account: target.account ?? undefined,
        threadId: target.threadId ?? undefined,
        draftId: target.draftId ?? undefined,
        agentId: target.agentId ?? undefined,
        channel: target.channel ?? undefined,
        relatedIds: target.relatedIds,
        loopId: target.loopId ?? undefined,
        trackedKey: target.trackedKey ?? undefined,
      });
      return;
    }
    setRelayTarget(target);
  }

  async function handleBulkDismissProposals(selected: Array<{ id: string; clientName: string; clientSlug: string; title: string }>) {
    if (selected.length === 0) return;
    const keys: string[] = [];
    for (const p of selected) {
      keys.push(p.id.toLowerCase());
      if (p.id.toLowerCase().startsWith("cal:")) {
        keys.push(p.id.slice(4).toLowerCase());
      }
    }
    setClearedKeys((prev) => {
      const next = { ...prev };
      for (const k of keys) next[k] = true;
      return next;
    });
    showDismissFeedback(`Dismissed ${selected.length} meeting holds`, keys, selected.length);
    for (const p of selected) {
      try {
        await relayDecision({
          action: "dismiss",
          itemId: p.id,
          clientName: p.clientName,
          clientSlug: p.clientSlug,
          title: `Calendar: ${p.title}`,
          channel: "calendar",
          reason: "Bulk dismissed from Calendar view.",
        });
      } catch {
        // local dismissal still persists per item
      }
    }
    void refresh();
  }

  async function handleRelaySend(payload: RelayPayload) {
    if (relaying) return;
    setRelaying(true);
    try {
      const res = await relayDecision(payload);
      if (!res.ok) {
        toast.error(res.error ?? "Could not reach orchestrator agent.");
        return;
      }
      const badgeText =
        payload.action === "archive_email"
          ? "Email archive · relayed"
          : payload.action === "approve_close"
            ? "Sent & closed · relayed"
            : payload.action === "approve_wait"
              ? "Sent, archived & tracking reply"
              : payload.action === "approve"
                ? "Approved · relayed"
                : payload.action === "edit"
                  ? "Edits relayed"
                  : payload.action === "start_task"
                    ? "Task started · relayed"
                    : payload.action === "draft_reply"
                      ? "Draft requested"
                      : "Dismissed · relayed";
      setHandedOff((prev) => ({ ...prev, [payload.itemId]: badgeText }));
      const isSend =
        payload.action === "approve_close" ||
        payload.action === "approve_wait" ||
        payload.action === "approve";
      if (isSend && (payload.draftId || payload.threadId)) {
        setPendingSends((prev) => [
          ...prev.filter((p) => p.itemId !== payload.itemId),
          {
            itemId: payload.itemId,
            draftId: payload.draftId ?? null,
            threadId: payload.threadId ?? null,
            sinceMs: Date.now(),
          },
        ]);
      }

      const clearsQueue =
        payload.action === "approve_close" ||
        payload.action === "approve_wait" ||
        payload.action === "approve" ||
        payload.action === "archive_email" ||
        payload.action === "dismiss";
      if (clearsQueue) {
        advanceSelectionPast(payload.itemId);
        const keys = collectPayloadClearKeys(payload);
        setClearedKeys((prev) => {
          const next = { ...prev };
          for (const k of keys) next[k] = true;
          return next;
        });
      }

      setRelayTarget(null);
      setArchiveEmailTarget(null);
      setStartSeed(null);
      setDetailModalTarget(null);
      relayDoneToast(
        toast,
        res,
        clearsQueue
          ? `Sent to ${res.orchestratorName ?? "orchestrator"} · cleared from queue`
          : `Sent to ${res.orchestratorName ?? "orchestrator"}`,
      );
      await refresh();
      for (const delay of [4000, 12000]) {
        const t = setTimeout(() => {
          void refresh();
        }, delay);
        refreshTimersRef.current.push(t);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to relay decision.");
    } finally {
      setRelaying(false);
    }
  }

  async function handleRetag(input: {
    itemId: string;
    agentId?: string;
    threadId?: string;
    clientSlug: string;
    clientName?: string;
  }) {
    setRetagging(true);
    try {
      const res = await retagClient(input);
      if (!res.ok) {
        toast.error(res.error ?? "Could not change client tag.");
        return;
      }
      setRetagTarget(null);
      toast.show(`Moved to ${input.clientName ?? input.clientSlug}`, { variant: "success" });
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to change client tag.");
    } finally {
      setRetagging(false);
    }
  }

  async function handleSyncPress(mode: "fast" | "full" = "fast") {
    if (syncing) return;
    setSyncing(true);
    try {
      if (data?.sources.canRefreshNow) {
        const res = await syncFeeds(true, mode);
        if (!res.ok) {
          toast.error(res.message);
        } else {
          toast.show(res.message, { variant: "success" });
        }
      }
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Sync failed.");
    } finally {
      setSyncing(false);
    }
  }

  async function handleWake(item: DeskItem) {
    setWakingId(item.id);
    try {
      await wakeAgent(item);
      toast.show(`Woke ${item.clientName} thread`, { variant: "success" });
      void refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not wake thread.");
    } finally {
      setWakingId(null);
    }
  }

  async function handleConfirmArchive(item: DeskItem) {
    setArchiving(true);
    try {
      await archiveAgentConfirmed(item);
      advanceSelectionPast(item.id);
      if (expandedMobileId === item.id) setExpandedMobileId(null);
      setClearedKeys((prev) => ({
        ...prev,
        [item.id.toLowerCase()]: true,
        ...(item.agentId ? { [item.agentId.toLowerCase()]: true } : {}),
      }));
      toast.show("Archived Paseo thread", { variant: "success" });
      setArchiveTarget(null);
      void refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not archive thread.");
    } finally {
      setArchiving(false);
    }
  }

  async function copyRunningList() {
    if (!data?.runningList.plainText) return;
    try {
      await copyText(data.runningList.plainText);
      toast.show("Copied running list", { variant: "success" });
    } catch {
      toast.error("Could not copy running list.");
    }
  }

  // Responsive layout tiers (measured on container so 390px phone, 820px iPad, 1117px tight desktop,
  // and 1440px+ widescreen all adapt cleanly with zero compression or overflow)
  const isMobile = layout.compact || (containerWidth > 0 && containerWidth < 680);
  const isWide = !isMobile && (containerWidth === 0 || containerWidth >= 1020);
  const isMedium = !isMobile && !isWide;

  // Measure actual padded interior width so 820px tablet + sidebar + 3-Col chat never overflows
  const horizontalPad = isMobile ? 16 : isMedium ? 24 : 22;
  const usableWidth = containerWidth > 0 ? Math.max(320, containerWidth - horizontalPad * 2) : 1200;
  const willRenderQueueRail = isWide || (isMedium && showMediumSidebar);
  const minDockNeeded = willRenderQueueRail ? 230 + 300 + 280 + 28 : 300 + 280 + 14;

  // Determine whether the docked 3rd-column Live Chat fits comfortably at the current width
  const canDockThirdCol =
    viewMode === "split" &&
    chatPlacement === "column" &&
    !isMobile &&
    usableWidth >= minDockNeeded;

  // Clamp draggable pane widths jointly so the center thread card always keeps >= 300px
  const rawQueueMax = isWide
    ? canDockThirdCol
      ? Math.max(230, Math.min(380, Math.round(usableWidth * 0.27)))
      : Math.min(520, Math.round(usableWidth * 0.45))
    : Math.min(310, Math.round(usableWidth * 0.36));

  const effectiveQueueW = Math.round(Math.max(220, Math.min(queueWidth, rawQueueMax)));

  const remainingAfterQueue = willRenderQueueRail
    ? usableWidth - effectiveQueueW - 300 - 28
    : usableWidth - 300 - 14;
  const maxSafeChatW = Math.max(
    280,
    Math.min(
      isWide ? 520 : 360,
      remainingAfterQueue,
    ),
  );
  const effectiveChatW = Math.round(Math.max(280, Math.min(chatWidth, maxSafeChatW)));

  const effectivePrefs = useMemo(
    () => ({ ...prefs, viewMode, chatPlacement, queuePaneWidth: queueWidth, chatPaneWidth: chatWidth }),
    [prefs, viewMode, chatPlacement, queueWidth, chatWidth],
  );

  const handledCount = Object.keys(handedOff).length;
  // No backlog counters on tabs: work is a river, not a bucket to empty.
  const sectionPills: { id: DeskSection; label: string }[] = [
    { id: "needs-you", label: "Decide now" },
    { id: "briefs", label: "Briefs" },
    { id: "inbox", label: "Inbox" },
    { id: "working", label: "Working" },
    { id: "waiting", label: "Waiting" },
    { id: "calendar", label: "Calendar" },
    { id: "open-loops", label: "Follow-ups" },
  ];

  const isMultiViewSection = section !== "briefs" && section !== "calendar";
  // Split view now renders actions coupled directly inside the active card so buttons never
  // look detached below unrelated queue rows. Only Deck keeps a bottom thumb bar.
  const showMobileDecisionThumbBar = false;
  const showMobileInboxThumbBar = false;
  const showMobileDeckThumbBar =
    isMobile && viewMode === "deck" && isMultiViewSection && Boolean(activeDeckEntry);
  const hasMobileThumbBar =
    showMobileDecisionThumbBar || showMobileInboxThumbBar || showMobileDeckThumbBar;

  const freshness = evaluateFreshness(data?.reliability, nowMs);
  const sendReceipts = data?.reliability?.sendReceipts;
  useEffect(() => {
    if (pendingSends.length === 0 || !sendReceipts?.length) return;
    const confirmed = pendingSends
      .map((p) => ({ p, r: findSendReceipt(sendReceipts, p) }))
      .filter((m): m is { p: (typeof pendingSends)[number]; r: NonNullable<typeof m.r> } => m.r !== null);
    if (confirmed.length === 0) return;
    for (const { p, r } of confirmed) {
      const text = describeReceipt(r);
      toast.show(text, { variant: "success" });
      setHandedOff((prev) => ({ ...prev, [p.itemId]: text }));
    }
    const done = new Set(confirmed.map((m) => m.p.itemId));
    setPendingSends((prev) => prev.filter((p) => !done.has(p.itemId)));
  }, [sendReceipts, pendingSends, toast]);
  const activeClientLabel =
    clientFilter === "all"
      ? "Clients"
      : data?.clients.find((c) => c.slug === clientFilter)?.name ?? clientFilter;

  const activeItemIndex = selectedItem
    ? Math.max(0, filteredItems.findIndex((i) => i.id === selectedItem.id))
    : 0;
  const activeInboxIndex = selectedInbox
    ? Math.max(0, filteredInbox.findIndex((m) => m.id === selectedInbox.id))
    : 0;

  // Use generous width for 3-column split, Kanban, Grid, and Canvas
  const expandFullCanvas =
    canDockThirdCol || viewMode === "kanban" || viewMode === "grid" || viewMode === "canvas";

  const activeDockedChat =
    section === "inbox" && selectedInbox
      ? {
          agentId: selectedInbox.linkedAgentId,
          title: selectedInbox.subject,
          clientName: selectedInbox.clientName,
          fallbackStatus: null as DeskItem["agentStatus"],
        }
      : selectedItem
        ? {
            agentId: selectedItem.agentId,
            title: selectedItem.title,
            clientName: selectedItem.clientName,
            fallbackStatus: selectedItem.agentStatus,
          }
        : null;

  const activeDeckAgentId =
    activeDeckEntry?.kind === "item"
      ? activeDeckEntry.item.agentId
      : activeDeckEntry?.kind === "inbox"
        ? activeDeckEntry.message.linkedAgentId
        : null;
  const activeDeckFallbackStatus =
    activeDeckEntry?.kind === "item" ? activeDeckEntry.item.agentStatus : null;
  const activeDeckLiveStatus = useLiveAgentStatus(
    activeDeckAgentId,
    host.id,
    activeDeckFallbackStatus,
  );
  const activeDeckWorking = Boolean(
    activeDeckEntry &&
      (activeDeckLiveStatus === "running" ||
        activeDeckLiveStatus === "initializing" ||
        (activeDeckEntry.kind === "item" &&
          !activeDeckEntry.item.agentId &&
          activeDeckEntry.item.bucket === "working")),
  );

  // Resolve active item/inbox target for single-key shortcuts based on the visible workbench view
  function resolveShortcutTarget():
    | { kind: "inbox"; message: InboxMessage; isWorking: boolean }
    | { kind: "item"; item: DeskItem; isWorking: boolean }
    | null {
    if (viewMode === "deck") {
      if (!activeDeckEntry) return null;
      return activeDeckEntry.kind === "inbox"
        ? { kind: "inbox", message: activeDeckEntry.message, isWorking: activeDeckWorking }
        : { kind: "item", item: activeDeckEntry.item, isWorking: activeDeckWorking };
    }
    if (viewMode === "kanban" || viewMode === "grid" || viewMode === "canvas") {
      if (!detailModalTarget) return null;
      return detailModalTarget.kind === "inbox"
        ? { kind: "inbox", message: detailModalTarget.message, isWorking: false }
        : {
            kind: "item",
            item: detailModalTarget.item,
            isWorking: detailModalTarget.item.bucket === "working",
          };
    }
    if (section === "inbox" && selectedInbox) {
      return { kind: "inbox", message: selectedInbox, isWorking: selectedInboxWorking };
    }
    if (selectedItem) {
      return { kind: "item", item: selectedItem, isWorking: selectedItemWorking };
    }
    return null;
  }

  function shortcutApproveActive() {
    if (isStaleOffline) return;
    const target = resolveShortcutTarget();
    if (!target || target.isWorking) return;
    if (target.kind === "inbox") {
      const m = target.message;
      if (m.draft) {
        setRelayTarget({
          action: "approve_wait",
          itemId: m.id,
          clientName: m.clientName,
          clientSlug: m.clientSlug,
          title: m.subject,
          draft: m.draft.bodyText,
          account: m.account,
          threadId: m.threadId,
          draftId: m.draft.id,
          agentId: m.linkedAgentId,
          channel: m.channel,
          hasDraft: true,
        });
      } else {
        setStartSeed({
          itemId: m.id,
          clientName: m.clientName,
          clientSlug: m.clientSlug,
          title: m.subject,
          note: `Handle incoming ${m.channel} from ${m.fromName}: ${m.snippet}`,
          account: m.account,
          threadId: m.threadId,
          channel: m.channel,
        });
      }
      return;
    }
    const it = target.item;
    setRelayTarget({
      action: it.draft ? "approve_wait" : "approve",
      itemId: it.id,
      clientName: it.clientName,
      clientSlug: it.clientSlug,
      title: it.title,
      draft: it.draft,
      recipient: it.draftRecipient,
      question: it.question,
      account: it.sourceAccount,
      threadId: it.sourceThreadId,
      draftId: it.draftId,
      agentId: it.agentId,
      channel: it.draftChannel ?? it.trackedChannel,
      hasDraft: Boolean(it.draft),
    });
  }

  function shortcutArchiveActive() {
    if (isStaleOffline) return;
    const target = resolveShortcutTarget();
    if (!target) return;
    if (target.kind === "inbox") {
      const m = target.message;
      if (m.channel === "gmail" && m.account && m.threadId) {
        setArchiveEmailTarget({
          itemId: m.id,
          clientName: m.clientName,
          clientSlug: m.clientSlug,
          title: m.subject,
          account: m.account,
          threadId: m.threadId,
          agentId: m.linkedAgentId,
        });
      } else {
        void handleQuickDismiss({
          action: "dismiss",
          itemId: m.id,
          clientName: m.clientName,
          clientSlug: m.clientSlug,
          title: m.subject,
          draft: null,
          account: m.account,
          threadId: m.threadId,
          channel: m.channel,
        });
      }
      return;
    }
    const it = target.item;
    if (it.sourceAccount && it.sourceThreadId) {
      setArchiveEmailTarget({
        itemId: it.id,
        clientName: it.clientName,
        clientSlug: it.clientSlug,
        title: it.title,
        account: it.sourceAccount,
        threadId: it.sourceThreadId,
        agentId: it.agentId,
      });
    } else {
      void handleQuickDismiss({
        action: "dismiss",
        itemId: it.id,
        clientName: it.clientName,
        clientSlug: it.clientSlug,
        title: it.title,
        draft: null,
        agentId: it.agentId,
        threadId: it.sourceThreadId,
        channel: it.draftChannel ?? it.trackedChannel,
        relatedIds: it.dedupeKeys,
        loopId: it.loopId,
        trackedKey: it.trackedKey,
      });
    }
  }

  function shortcutToggleChat() {
    if (chatModalTarget) {
      setChatMinimized((m) => !m);
      return;
    }
    const target = resolveShortcutTarget();
    if (target?.kind === "inbox" && target.message.linkedAgentId) {
      openFloatingChat({
        agentId: target.message.linkedAgentId,
        title: target.message.subject,
        clientName: target.message.clientName,
        fallbackStatus: null,
      });
      return;
    }
    if (target?.kind === "item" && target.item.agentId) {
      openFloatingChat({
        agentId: target.item.agentId,
        title: target.item.title,
        clientName: target.item.clientName,
        fallbackStatus: target.item.agentStatus,
      });
      return;
    }
    if (activeDockedChat?.agentId) {
      openFloatingChat({
        agentId: activeDockedChat.agentId,
        title: activeDockedChat.title,
        clientName: activeDockedChat.clientName,
        fallbackStatus: activeDockedChat.fallbackStatus,
      });
    } else if (data?.orchestratorId) {
      openFloatingChat({
        agentId: data.orchestratorId,
        title: data.orchestratorName ?? "Orchestrator",
        clientName: "Orchestrator",
        fallbackStatus: null,
      });
    }
  }

  function shortcutEditActive() {
    const target = resolveShortcutTarget();
    if (!target) return;
    if (target.kind === "inbox") {
      const m = target.message;
      setRelayTarget({
        action: m.draft ? "edit" : "draft_reply",
        itemId: m.id,
        clientName: m.clientName,
        clientSlug: m.clientSlug,
        title: m.subject,
        draft: m.draft?.bodyText ?? null,
        account: m.account,
        threadId: m.threadId,
        draftId: m.draft?.id,
        agentId: m.linkedAgentId,
        channel: m.channel,
        hasDraft: Boolean(m.draft),
      });
      return;
    }
    const it = target.item;
    setRelayTarget({
      action: "edit",
      itemId: it.id,
      clientName: it.clientName,
      clientSlug: it.clientSlug,
      title: it.title,
      draft: it.draft,
      recipient: it.draftRecipient,
      question: it.question,
      account: it.sourceAccount,
      threadId: it.sourceThreadId,
      draftId: it.draftId,
      agentId: it.agentId,
      hasDraft: Boolean(it.draft),
    });
  }

  function shortcutRetagActive() {
    const target = resolveShortcutTarget();
    if (!target) return;
    if (target.kind === "inbox") {
      const m = target.message;
      setRetagTarget({
        itemId: m.id,
        title: m.subject,
        currentSlug: m.clientSlug,
        currentName: m.clientName,
        agentId: m.linkedAgentId,
        threadId: m.threadId,
      });
      return;
    }
    const it = target.item;
    setRetagTarget({
      itemId: it.id,
      title: it.title,
      currentSlug: it.clientSlug,
      currentName: it.clientName,
      agentId: it.agentId,
      threadId: it.sourceThreadId,
    });
  }

  function shortcutOpenMenuActive() {
    const target = resolveShortcutTarget();
    if (!target) return;
    if (target.kind === "inbox") {
      setContextTarget({ kind: "inbox", message: target.message });
    } else {
      setContextTarget({ kind: "item", item: target.item });
    }
  }

  const hasBlockingInputModal = Boolean(
    relayTarget ||
      archiveEmailTarget ||
      retagTarget ||
      startSeed ||
      clientsModalOpen ||
      customizeOpen ||
      viewPickerOpen ||
      definitionsOpen ||
      shortcutsOpen ||
      detailModalTarget ||
      archiveTarget ||
      isTypingInInput ||
      (chatModalTarget && !chatMinimized),
  );

  return (
    <View
      style={[
        { flex: 1, backgroundColor: theme.colors.surface0, overflow: "hidden" },
        Platform.OS === "web" ? ({ overscrollBehavior: "none" } as Record<string, unknown>) : {},
      ]}
      onLayout={(e) => {
        const w = Math.round(e.nativeEvent.layout.width);
        if (w > 0 && Math.abs(w - containerWidth) > 8) {
          setContainerWidth(w);
        }
      }}
    >
      {SUPPORTS_ACTION_HOOKS ? (
        <DeskKeyboardShortcuts
          enabled={prefs.enableKeyboardShortcuts && !hasBlockingInputModal}
          chatOverlayOpen={Boolean(prefs.enableKeyboardShortcuts && chatModalTarget)}
          onNext={selectNextItem}
          onPrev={selectPrevItem}
          onApprove={shortcutApproveActive}
          onArchive={shortcutArchiveActive}
          onToggleChat={shortcutToggleChat}
          onToggleMinimizeChat={() => {
            if (chatModalTarget) setChatMinimized((m) => !m);
          }}
          onEdit={shortcutEditActive}
          onRetag={shortcutRetagActive}
          onOpenMenu={shortcutOpenMenuActive}
          onStartTask={() => setStartSeed({})}
          onFocusSearch={() => searchInputRef.current?.focus?.()}
          onOpenClients={() => setClientsModalOpen(true)}
          onSwitchView={switchViewMode}
          onOpenShortcuts={() => setShortcutsOpen((v) => !v)}
        />
      ) : null}
      <ScrollView
        ref={outerScrollRef}
        scrollEnabled={!gestureLocked}
        nestedScrollEnabled
        keyboardShouldPersistTaps="handled"
        bounces={false}
        overScrollMode="never"
        showsHorizontalScrollIndicator={false}
        style={{ flex: 1 }}
        contentContainerStyle={{
          paddingHorizontal: isMobile ? 10 : expandFullCanvas ? 22 : isMedium ? 24 : 36,
          paddingTop: isMobile ? 6 : 24,
          paddingBottom: hasMobileThumbBar ? 84 : 44,
          gap: isMobile ? 8 : 14,
          maxWidth: expandFullCanvas ? 1640 : 1280,
          width: "100%",
          alignSelf: "center",
        }}
      >
        {/* Top Header: Compact non-wrapping mobile action bar (no greeting bloat); Editorial greeting on desktop */}
        {isMobile ? (
          <View style={{ gap: 6 }}>
          <View style={{ flexDirection: "row", flexWrap: "nowrap", alignItems: "center", gap: 6 }}>
            <View style={{ flex: 1.05, minWidth: 0 }}>
              <DeskButton
                label="Park"
                icon="Bookmark"
                primary
                mini
                fullWidth
                theme={theme}
                onPress={() => setParkOpen(true)}
              />
            </View>
            <View style={{ flex: 0.95, minWidth: 0 }}>
              <DeskButton
                label="Task"
                icon="Sparkles"
                mini
                fullWidth
                theme={theme}
                onPress={() => setStartSeed({})}
              />
            </View>
            {data?.orchestratorId ? (
              <View style={{ flex: 0.95, minWidth: 0 }}>
                <DeskButton
                  label="Boss"
                  icon="MessageSquare"
                  mini
                  fullWidth
                  theme={theme}
                  onPress={() =>
                    openFloatingChat({
                      agentId: data.orchestratorId!,
                      title: data.orchestratorName ?? "Orchestrator",
                      clientName: "Orchestrator",
                      fallbackStatus: null,
                    })
                  }
                />
              </View>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Refresh Decision Desk"
              accessibilityHint="Long press to also rebuild the day brief"
              disabled={syncing}
              onPress={() => void handleSyncPress()}
              onLongPress={() => void handleSyncPress("full")}
              style={({ pressed }) => ({
                minHeight: 38,
                minWidth: 38,
                justifyContent: "center",
                paddingHorizontal: 10,
                borderRadius: 9,
                borderWidth: 1,
                borderColor: theme.colors.border,
                backgroundColor: theme.colors.surface1,
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
                flexShrink: 0,
                opacity: syncing ? 0.5 : pressed ? 0.75 : 1,
              })}
            >
              <Icon name="RefreshCw" size={15} color={theme.colors.foregroundMuted} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="What each tab means"
              onPress={() => setDefinitionsOpen(true)}
              style={({ pressed }) => ({
                width: 38,
                minHeight: 38,
                borderRadius: 9,
                borderWidth: 1,
                borderColor: theme.colors.border,
                backgroundColor: theme.colors.surface1,
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
                opacity: pressed ? 0.75 : 1,
              })}
            >
              <Icon name="HelpCircle" size={15} color={theme.colors.foregroundMuted} />
            </Pressable>
          </View>
          <FreshnessLine
            freshness={freshness}
            syncing={syncing}
            onRetry={() => void handleSyncPress()}
            theme={theme}
          />
          </View>
        ) : (
        <View
          style={{
            flexDirection: "row",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: 12,
            flexWrap: "wrap",
          }}
        >
          <View style={{ flex: 1, minWidth: 180, gap: 4 }}>
            <Text
              accessibilityRole="header"
              style={{
                color: theme.colors.foreground,
                fontSize: isMedium ? 24 : 26,
                fontWeight: "400",
                lineHeight: isMedium ? 30 : 32,
              }}
            >
              {todayHeading()}
            </Text>
            <FreshnessLine
              freshness={freshness}
              syncing={syncing}
              onRetry={() => void handleSyncPress()}
              theme={theme}
            />
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <DeskButton
              label="Park for later"
              icon="Bookmark"
              primary
              theme={theme}
              onPress={() => setParkOpen(true)}
            />
            <DeskButton
              label="Start task"
              icon="Sparkles"
              theme={theme}
              onPress={() => setStartSeed({})}
            />
            {data?.orchestratorId ? (
              <DeskButton
                label={data.orchestratorName ?? "Orchestrator"}
                icon="MessageSquare"
                theme={theme}
                onPress={() =>
                  openFloatingChat({
                    agentId: data.orchestratorId!,
                    title: data.orchestratorName ?? "Orchestrator",
                    clientName: "Orchestrator",
                    fallbackStatus: null,
                  })
                }
              />
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Refresh Decision Desk"
              accessibilityHint="Long press to also rebuild the day brief"
              disabled={syncing}
              onPress={() => void handleSyncPress()}
              onLongPress={() => void handleSyncPress("full")}
              style={({ pressed }) => ({
                minHeight: 44,
                paddingHorizontal: 12,
                borderRadius: 11,
                borderWidth: 1,
                borderColor: theme.colors.border,
                backgroundColor: theme.colors.surface1,
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                opacity: syncing ? 0.5 : pressed ? 0.75 : 1,
              })}
            >
              <Icon name="RefreshCw" size={15} color={theme.colors.foregroundMuted} />
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, fontWeight: "500" }}>
                {syncing ? "Syncing" : "Refresh"}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Definitions and tab guide"
              onPress={() => setDefinitionsOpen(true)}
              style={({ pressed }) => ({
                minHeight: 44,
                minWidth: 44,
                borderRadius: 11,
                borderWidth: 1,
                borderColor: theme.colors.border,
                backgroundColor: theme.colors.surface1,
                alignItems: "center",
                justifyContent: "center",
                opacity: pressed ? 0.75 : 1,
              })}
            >
              <Icon name="HelpCircle" size={16} color={theme.colors.foregroundMuted} />
            </Pressable>
          </View>
        </View>
        )}

        {/* Offline / stale cache banner */}
        {isStaleOffline ? (
          <View
            style={{
              paddingHorizontal: 14,
              paddingVertical: 10,
              borderRadius: 12,
              backgroundColor: theme.colors.surface2,
              borderWidth: 1,
              borderColor: theme.colors.statusWarning,
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
            }}
          >
            <Icon name="WifiOff" size={16} color={theme.colors.statusWarning} />
            <Text style={{ color: theme.colors.foreground, fontSize: 14, flex: 1 }}>
              Showing cached snapshot ({staleReason ?? "reconnecting to host"}). Actions pause until synced.
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Retry snapshot refresh"
              onPress={() => void refresh()}
              style={{
                minHeight: 34,
                paddingHorizontal: 10,
                borderRadius: 8,
                backgroundColor: theme.colors.surface1,
                borderWidth: 1,
                borderColor: theme.colors.border,
                justifyContent: "center",
              }}
            >
              <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>
                Retry
              </Text>
            </Pressable>
          </View>
        ) : null}

        {/* Section pills (hidden in Kanban since Kanban shows all 4 live lanes together) */}
        {viewMode !== "kanban" ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: isMobile ? 5 : 8, paddingVertical: isMobile ? 0 : 2 }}
          >
            {sectionPills.map((pill) => {
              const active = section === pill.id;
              return (
                <Pressable
                  key={pill.id}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                  onPress={() => setSection(pill.id)}
                  style={({ pressed }) => ({
                    flexDirection: "row",
                    alignItems: "center",
                    gap: isMobile ? 5 : 6,
                    minHeight: isMobile ? 38 : 42,
                    paddingHorizontal: isMobile ? 10 : 14,
                    borderRadius: 999,
                    backgroundColor: active ? theme.colors.accent : theme.colors.surface1,
                    borderWidth: 1,
                    borderColor: active ? theme.colors.accent : theme.colors.border,
                    opacity: pressed ? 0.85 : 1,
                  })}
                >
                  <Text
                    style={{
                      color: active ? "#FFFFFF" : theme.colors.foreground,
                      fontSize: isMobile ? 12 : 14,
                      fontWeight: "600",
                    }}
                  >
                    {pill.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}

        {/* Top Utility Toolbar: Search + Clients Quick-Filter + Customize + Copy (collapsed behind Filters on mobile!) */}
        {!(isMobile && !mobileDeckFiltersOpen && !searchQuery && clientFilter === "all") ? (
        <View
          style={{
            flexDirection: isMobile ? "column" : "row",
            flexWrap: isMobile ? "nowrap" : "wrap",
            alignItems: isMobile ? "stretch" : "center",
            gap: isMobile ? 6 : 8,
          }}
        >
          <View
            style={{
              flex: isMobile ? undefined : 1,
              width: isMobile ? "100%" : undefined,
              minWidth: isMobile ? undefined : 240,
              minHeight: isMobile ? 36 : 44,
              paddingHorizontal: isMobile ? 10 : 12,
              borderRadius: isMobile ? 9 : 11,
              borderWidth: 1,
              borderColor: searchQuery ? theme.colors.accent : theme.colors.border,
              backgroundColor: theme.colors.surface1,
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
            }}
          >
            <Icon name="Search" size={isMobile ? 14 : 16} color={theme.colors.foregroundMuted} />
            <TextInput
              ref={searchInputRef}
              value={searchQuery}
              onChangeText={setSearchQuery}
              onFocus={() => setIsTypingInInput(true)}
              onBlur={() => setIsTypingInInput(false)}
              accessibilityLabel="Search Decision Desk"
              placeholder="Search threads, clients, drafts, tags..."
              placeholderTextColor={theme.colors.foregroundMuted}
              style={{
                flex: 1,
                minHeight: isMobile ? 32 : 40,
                color: theme.colors.foreground,
                fontSize: isMobile ? 14 : 15,
              }}
            />
            {searchQuery.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Clear search"
                onPress={() => setSearchQuery("")}
                style={{ padding: 4 }}
              >
                <Icon name="X" size={14} color={theme.colors.foregroundMuted} />
              </Pressable>
            ) : null}
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", gap: isMobile ? 6 : 8, flexWrap: "wrap" }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Filter by client"
              onPress={() => setClientsModalOpen(true)}
              style={({ pressed }) => ({
                flex: isMobile ? 1 : undefined,
                minHeight: isMobile ? 34 : 44,
                paddingHorizontal: isMobile ? 10 : 13,
                borderRadius: isMobile ? 9 : 11,
                borderWidth: 1,
                borderColor: clientFilter !== "all" ? theme.colors.accent : theme.colors.border,
                backgroundColor: clientFilter !== "all" ? theme.colors.accent : theme.colors.surface1,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: isMobile ? "space-between" : "flex-start",
                gap: 5,
                opacity: pressed ? 0.8 : 1,
              })}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 5, flexShrink: 1 }}>
                <Icon
                  name="Building2"
                  size={isMobile ? 13 : 15}
                  color={clientFilter !== "all" ? "#FFFFFF" : theme.colors.foregroundMuted}
                />
                <Text
                  numberOfLines={1}
                  style={{
                    color: clientFilter !== "all" ? "#FFFFFF" : theme.colors.foreground,
                    fontSize: isMobile ? 12.5 : 14,
                    fontWeight: "600",
                    maxWidth: 140,
                  }}
                >
                  {activeClientLabel}
                </Text>
              </View>
              <Icon
                name="ChevronDown"
                size={13}
                color={
                  clientFilter !== "all" ? "rgba(255,255,255,0.85)" : theme.colors.foregroundMuted
                }
              />
            </Pressable>

            {clientFilter !== "all" ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Clear client filter"
                onPress={() => setClientFilter("all")}
                style={{
                  minHeight: isMobile ? 34 : 44,
                  paddingHorizontal: isMobile ? 8 : 10,
                  borderRadius: isMobile ? 9 : 11,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  backgroundColor: theme.colors.surface2,
                  justifyContent: "center",
                }}
              >
                <Icon name="X" size={14} color={theme.colors.foregroundMuted} />
              </Pressable>
            ) : null}

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Customize view and thread fields"
              onPress={() => setCustomizeOpen(true)}
              style={({ pressed }) => ({
                minHeight: isMobile ? 34 : 44,
                paddingHorizontal: isMobile ? 10 : 12,
                borderRadius: isMobile ? 9 : 11,
                borderWidth: 1,
                borderColor: theme.colors.border,
                backgroundColor: theme.colors.surface1,
                flexDirection: "row",
                alignItems: "center",
                gap: 5,
                opacity: pressed ? 0.8 : 1,
              })}
            >
              <Icon name="SlidersHorizontal" size={isMobile ? 13 : 15} color={theme.colors.foregroundMuted} />
              <Text style={{ color: theme.colors.foreground, fontSize: isMobile ? 12.5 : 14, fontWeight: "500" }}>
                Customize
              </Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Copy running list"
              onPress={() => void copyRunningList()}
              style={({ pressed }) => ({
                minHeight: isMobile ? 34 : 44,
                paddingHorizontal: isMobile ? 9 : 11,
                borderRadius: isMobile ? 9 : 11,
                borderWidth: 1,
                borderColor: theme.colors.border,
                backgroundColor: theme.colors.surface1,
                flexDirection: "row",
                alignItems: "center",
                gap: 5,
                opacity: pressed ? 0.8 : 1,
              })}
            >
              <Icon name="Copy" size={isMobile ? 13 : 14} color={theme.colors.foregroundMuted} />
              {isWide ? (
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, fontWeight: "500" }}>
                  Copy list
                </Text>
              ) : null}
            </Pressable>

            {!isMobile ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Keyboard shortcuts guide"
                onPress={() => setShortcutsOpen(true)}
                style={({ pressed }) => ({
                  minHeight: 44,
                  minWidth: 42,
                  paddingHorizontal: 10,
                  borderRadius: 11,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  backgroundColor: theme.colors.surface1,
                  alignItems: "center",
                  justifyContent: "center",
                  opacity: pressed ? 0.8 : 1,
                })}
              >
                <Icon name="Keyboard" size={15} color={theme.colors.foregroundMuted} />
              </Pressable>
            ) : null}

            {handledCount > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={showHandled ? "Hide handled items" : "Show handled items"}
                onPress={() => setShowHandled((v) => !v)}
                style={({ pressed }) => ({
                  minHeight: isMobile ? 34 : 44,
                  paddingHorizontal: isMobile ? 9 : 11,
                  borderRadius: isMobile ? 9 : 11,
                  borderWidth: 1,
                  borderColor: showHandled ? theme.colors.accent : theme.colors.border,
                  backgroundColor: showHandled ? theme.colors.surface2 : theme.colors.surface1,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                  opacity: pressed ? 0.8 : 1,
                })}
              >
                <Icon name="CheckCircle2" size={13} color={theme.colors.statusSuccess} />
                <Text style={{ color: theme.colors.foreground, fontSize: isMobile ? 12 : 13, fontWeight: "500" }}>
                  {showHandled ? "Hide handled" : `${handledCount} handled`}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
        ) : !isMultiViewSection ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Show search and filters"
              onPress={() => setMobileDeckFiltersOpen(true)}
              style={{
                minHeight: 30,
                paddingHorizontal: 10,
                borderRadius: 8,
                backgroundColor: theme.colors.surface1,
                borderWidth: 1,
                borderColor: theme.colors.border,
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
              }}
            >
              <Icon name="Search" size={12} color={theme.colors.foregroundMuted} />
              <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "500" }}>
                Search & filters
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Customize view and thread fields"
              onPress={() => setCustomizeOpen(true)}
              style={{
                minHeight: 30,
                paddingHorizontal: 10,
                borderRadius: 8,
                backgroundColor: theme.colors.surface1,
                borderWidth: 1,
                borderColor: theme.colors.border,
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
              }}
            >
              <Icon name="SlidersHorizontal" size={12} color={theme.colors.foregroundMuted} />
              <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "500" }}>
                Customize
              </Text>
            </Pressable>
          </View>
        ) : null}

        {/* View Mode + Chat Placement Workbench Bar (Compact non-wrapping row on mobile, full bar on desktop) */}
        {isMultiViewSection ? (
          isMobile ? (
            <View style={{ flexDirection: "row", flexWrap: "nowrap", alignItems: "center", gap: 6 }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Switch view mode"
                onPress={() => setViewPickerOpen(true)}
                style={({ pressed }) => ({
                  minHeight: 38,
                  paddingHorizontal: 10,
                  borderRadius: 9,
                  backgroundColor: theme.colors.surface1,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  flexShrink: 0,
                  opacity: pressed ? 0.8 : 1,
                })}
              >
                <Icon
                  name={VIEW_MODES.find((m) => m.id === viewMode)?.icon ?? "Columns2"}
                  size={13}
                  color={theme.colors.foreground}
                />
                <Text numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: 12.5, fontWeight: "600" }}>
                  {viewMode === "split"
                    ? "List"
                    : VIEW_MODES.find((m) => m.id === viewMode)?.label ?? "List"}
                </Text>
                <Icon name="ChevronDown" size={12} color={theme.colors.foregroundMuted} />
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel={focusThree ? "Show all items" : "Show top 3 only"}
                onPress={() => setFocusThree((v) => !v)}
                style={{
                  minHeight: 38,
                  paddingHorizontal: 9,
                  borderRadius: 9,
                  backgroundColor: focusThree ? theme.colors.accent : theme.colors.surface1,
                  borderWidth: 1,
                  borderColor: focusThree ? theme.colors.accent : theme.colors.border,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  flexShrink: 0,
                }}
              >
                <Icon name="Zap" size={12} color={focusThree ? "#FFFFFF" : theme.colors.accent} />
                <Text
                  numberOfLines={1}
                  style={{
                    color: focusThree ? "#FFFFFF" : theme.colors.foreground,
                    fontSize: 12,
                    fontWeight: "600",
                  }}
                >
                  Top 3
                </Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel={mobileDeckFiltersOpen ? "Hide filters" : "Show search and filters"}
                onPress={() => setMobileDeckFiltersOpen((v) => !v)}
                style={{
                  minHeight: 38,
                  paddingHorizontal: 9,
                  borderRadius: 9,
                  backgroundColor:
                    mobileDeckFiltersOpen || searchQuery || clientFilter !== "all"
                      ? theme.colors.accent
                      : theme.colors.surface1,
                  borderWidth: 1,
                  borderColor:
                    mobileDeckFiltersOpen || searchQuery || clientFilter !== "all"
                      ? theme.colors.accent
                      : theme.colors.border,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  flex: 1,
                  minWidth: 0,
                  justifyContent: "center",
                }}
              >
                <Icon
                  name="SlidersHorizontal"
                  size={12}
                  color={
                    mobileDeckFiltersOpen || searchQuery || clientFilter !== "all"
                      ? "#FFFFFF"
                      : theme.colors.foregroundMuted
                  }
                />
                <Text
                  numberOfLines={1}
                  style={{
                    color:
                      mobileDeckFiltersOpen || searchQuery || clientFilter !== "all"
                        ? "#FFFFFF"
                        : theme.colors.foreground,
                    fontSize: 12,
                    fontWeight: "600",
                    flexShrink: 1,
                  }}
                >
                  {clientFilter !== "all" ? activeClientLabel : "Filter"}
                </Text>
              </Pressable>

              {viewMode === "split" ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={selectionMode ? "Exit multi-select" : "Multi-select triage"}
                  onPress={() => {
                    setSelectionMode((v) => !v);
                    setCheckedIds({});
                  }}
                  style={{
                    minHeight: 38,
                    minWidth: 74,
                    paddingHorizontal: 9,
                    borderRadius: 9,
                    backgroundColor: selectionMode ? theme.colors.accent : theme.colors.surface1,
                    borderWidth: 1,
                    borderColor: selectionMode ? theme.colors.accent : theme.colors.border,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 4,
                    flexShrink: 0,
                  }}
                >
                  <Icon
                    name="CheckSquare"
                    size={12}
                    color={selectionMode ? "#FFFFFF" : theme.colors.foregroundMuted}
                  />
                  <Text
                    numberOfLines={1}
                    style={{
                      color: selectionMode ? "#FFFFFF" : theme.colors.foreground,
                      fontSize: 12,
                      fontWeight: "600",
                    }}
                  >
                    {selectionMode ? "Done" : "Select"}
                  </Text>
                </Pressable>
              ) : null}

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Customize view and thread fields"
                onPress={() => setCustomizeOpen(true)}
                style={{
                  minHeight: 38,
                  width: 38,
                  borderRadius: 9,
                  backgroundColor: theme.colors.surface1,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <Icon name="Settings" size={14} color={theme.colors.foregroundMuted} />
              </Pressable>
            </View>
          ) : (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 10, alignItems: "center", paddingVertical: 2 }}
          >
            {/* 5-Way View Mode Segmented Control */}
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                padding: 3,
                borderRadius: 11,
                backgroundColor: theme.colors.surface1,
                borderWidth: 1,
                borderColor: theme.colors.border,
                gap: 2,
              }}
            >
              {VIEW_MODES.map((m) => {
                const active = viewMode === m.id;
                return (
                  <Pressable
                    key={m.id}
                    accessibilityRole="button"
                    accessibilityLabel={`Switch to ${m.label} view`}
                    accessibilityState={{ selected: active }}
                    onPress={() => switchViewMode(m.id)}
                    style={{
                      minHeight: 36,
                      paddingHorizontal: 10,
                      borderRadius: 8,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 5,
                      backgroundColor: active ? theme.colors.foreground : "transparent",
                    }}
                  >
                    <Icon
                      name={m.icon}
                      size={14}
                      color={active ? theme.colors.surface0 : theme.colors.foregroundMuted}
                    />
                    <Text
                      style={{
                        color: active ? theme.colors.surface0 : theme.colors.foreground,
                        fontSize: 13,
                        fontWeight: "600",
                      }}
                    >
                      {m.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {viewMode === "split" ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={selectionMode ? "Exit multi-select" : "Multi-select triage"}
                onPress={() => {
                  setSelectionMode((v) => !v);
                  setCheckedIds({});
                }}
                style={{
                  minHeight: 40,
                  paddingHorizontal: 11,
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: selectionMode ? theme.colors.accent : theme.colors.border,
                  backgroundColor: selectionMode ? theme.colors.accent : theme.colors.surface1,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                }}
              >
                <Icon
                  name="CheckSquare"
                  size={14}
                  color={selectionMode ? "#FFFFFF" : theme.colors.foregroundMuted}
                />
                <Text
                  style={{
                    color: selectionMode ? "#FFFFFF" : theme.colors.foreground,
                    fontSize: 12.5,
                    fontWeight: "600",
                  }}
                >
                  {selectionMode ? "Done selecting" : "Select"}
                </Text>
              </Pressable>
            ) : null}

            {/* Chat Placement Switcher (Desktop/Tablet only: Inline | Modal | 3-Col) */}
            {!isMobile && viewMode === "split" ? (
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  padding: 3,
                  borderRadius: 11,
                  backgroundColor: theme.colors.surface1,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  gap: 2,
                }}
              >
                <View style={{ paddingHorizontal: 6, flexDirection: "row", alignItems: "center", gap: 4 }}>
                  <Icon name="MessageSquare" size={13} color={theme.colors.foregroundMuted} />
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>
                    Chat:
                  </Text>
                </View>
                {CHAT_PLACEMENTS.filter((p) => (!isMobile ? true : p.id !== "column")).map((p) => {
                  const active = chatPlacement === p.id;
                  return (
                    <Pressable
                      key={p.id}
                      accessibilityRole="button"
                      accessibilityLabel={`Chat placement ${p.label}`}
                      accessibilityState={{ selected: active }}
                      onPress={() => switchChatPlacement(p.id)}
                      style={{
                        minHeight: 34,
                        paddingHorizontal: 9,
                        borderRadius: 8,
                        justifyContent: "center",
                        backgroundColor: active ? theme.colors.accent : "transparent",
                      }}
                    >
                      <Text
                        style={{
                          color: active ? "#FFFFFF" : theme.colors.foreground,
                          fontSize: 12,
                          fontWeight: "600",
                        }}
                      >
                        {p.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}

            {/* Medium / Tablet sidebar toggle (lets 1117px & iPad switch between Compact Rail and Resizable Split Sidebar!) */}
            {viewMode === "split" && isMedium && !canDockThirdCol ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={showMediumSidebar ? "Use compact rail" : "Show resizable sidebar"}
                onPress={() => {
                  const next = !showMediumSidebar;
                  setShowMediumSidebar(next);
                  void patchPrefs({ showMediumSidebar: next });
                }}
                style={{
                  minHeight: 40,
                  paddingHorizontal: 11,
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: showMediumSidebar ? theme.colors.accent : theme.colors.border,
                  backgroundColor: showMediumSidebar ? theme.colors.surface2 : theme.colors.surface1,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                }}
              >
                <Icon name="PanelLeft" size={14} color={theme.colors.foreground} />
                <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>
                  {showMediumSidebar ? "Hide sidebar" : "Show sidebar"}
                </Text>
              </Pressable>
            ) : null}
          </ScrollView>
          )
        ) : null}

        {/* High-visibility Dismissed feedback banner with 1-tap Undo */}
        {dismissBanner ? (
          <View
            style={{
              paddingHorizontal: 12,
              paddingVertical: 9,
              borderRadius: 11,
              backgroundColor: theme.colors.surface2,
              borderWidth: 1,
              borderColor: theme.colors.statusSuccess,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1, minWidth: 0 }}>
              <Icon name="CheckCircle2" size={16} color={theme.colors.statusSuccess} />
              <Text
                numberOfLines={1}
                style={{ color: theme.colors.foreground, fontSize: 13.5, fontWeight: "600", flex: 1 }}
              >
                {dismissBanner.label}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Undo dismiss"
              onPress={() => void handleUndoDismiss()}
              style={({ pressed }) => ({
                minHeight: 32,
                paddingHorizontal: 11,
                borderRadius: 8,
                backgroundColor: theme.colors.accent,
                alignItems: "center",
                justifyContent: "center",
                opacity: pressed ? 0.8 : 1,
              })}
            >
              <Text style={{ color: "#FFFFFF", fontSize: 12.5, fontWeight: "700" }}>Undo</Text>
            </Pressable>
          </View>
        ) : null}

        {/* Briefs Up Front: Human Weather-Forecast Day Brief (expanded by default) */}
        {data &&
        section === "needs-you" &&
        !selectionMode &&
        prefs.showBriefUpFront !== false &&
        filteredBriefs.length > 0 ? (
          <DayForecastCard
            brief={filteredBriefs[0]!}
            expanded={briefCardExpanded}
            detailsOpen={briefDetailsOpen}
            compact={isMobile}
            theme={theme}
            onToggleExpand={() => setBriefCardExpanded((v) => !v)}
            onToggleDetails={() => setBriefDetailsOpen((v) => !v)}
            onOpenBriefs={() => setSection("briefs")}
          />
        ) : null}

        {/* Multi-select bulk triage bar (anchored single-row controls: Dismiss | +1d | Boss | All | Cancel) */}
        {selectionMode && viewMode === "split" && isMultiViewSection ? (
          <View
            style={{
              paddingHorizontal: 10,
              paddingVertical: 8,
              borderRadius: 11,
              backgroundColor: theme.colors.surface2,
              borderWidth: 1,
              borderColor: theme.colors.accent,
              gap: 7,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <Text style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "700" }}>
                {Object.keys(checkedIds).length} selected
              </Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    const pool = section === "inbox" ? visibleInboxRows.map((m) => m.id) : visibleRows.map((i) => i.id);
                    const allSelected = pool.length > 0 && pool.every((id) => Boolean(checkedIds[id]));
                    if (allSelected) {
                      setCheckedIds({});
                    } else {
                      const next: Record<string, true> = {};
                      for (const id of pool) next[id] = true;
                      setCheckedIds(next);
                    }
                  }}
                  style={{
                    minHeight: 32,
                    paddingHorizontal: 9,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                    backgroundColor: theme.colors.surface1,
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>
                    All
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    setSelectionMode(false);
                    setCheckedIds({});
                  }}
                  style={{
                    minHeight: 32,
                    paddingHorizontal: 9,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                    backgroundColor: theme.colors.surface1,
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>
                    Cancel
                  </Text>
                </Pressable>
              </View>
            </View>
            <View style={{ flexDirection: "row", flexWrap: "nowrap", alignItems: "center", gap: 6 }}>
              {section !== "inbox" ? (
                <View style={{ flex: 1.1, minWidth: 0 }}>
                  <DeskButton
                    label={bulkBusy ? "..." : "Approve"}
                    icon="Check"
                    primary
                    mini
                    fullWidth
                    disabled={bulkBusy || Object.keys(checkedIds).length === 0}
                    theme={theme}
                    onPress={() => void handleBulkApproveSelected()}
                  />
                </View>
              ) : null}
              <View style={{ flex: 1.15, minWidth: 0 }}>
                <DeskButton
                  label={bulkBusy ? "..." : `Dismiss (${Object.keys(checkedIds).length})`}
                  icon="X"
                  primary={section === "inbox"}
                  mini
                  fullWidth
                  disabled={bulkBusy || Object.keys(checkedIds).length === 0}
                  theme={theme}
                  onPress={() => void handleBulkDismissSelected()}
                />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <DeskButton
                  label={nextDecisionWindow.shortLabel}
                  icon="Clock"
                  mini
                  fullWidth
                  disabled={bulkBusy || Object.keys(checkedIds).length === 0}
                  theme={theme}
                  onPress={() => {
                    if (section === "inbox") {
                      void handleBulkSnoozeSelected(1);
                    } else {
                      const chosen = filteredItems.filter((i) => Boolean(checkedIds[i.id]));
                      void handleSnoozeItemsToWindow(
                        chosen,
                        nextDecisionWindow.untilIso,
                        nextDecisionWindow.fullLabel,
                      );
                    }
                  }}
                />
              </View>
              {data?.orchestratorId ? (
                <View style={{ flex: 0.9, minWidth: 0 }}>
                  <DeskButton
                    label="Boss"
                    icon="MessageSquare"
                    mini
                    fullWidth
                    disabled={bulkBusy || Object.keys(checkedIds).length === 0}
                    theme={theme}
                    onPress={handleBulkSendToBoss}
                  />
                </View>
              ) : null}
            </View>
          </View>
        ) : null}

        {/* Loading / hard error state */}
        {isLoading && !data ? (
          <View style={{ paddingVertical: 32, alignItems: "center" }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 16 }}>
              Loading Decision Desk...
            </Text>
          </View>
        ) : error && !data ? (
          <View
            style={{
              padding: 18,
              borderRadius: 14,
              backgroundColor: theme.colors.surface1,
              borderWidth: 1,
              borderColor: theme.colors.statusDanger,
              gap: 10,
            }}
          >
            <Text style={{ color: theme.colors.foreground, fontSize: 16, fontWeight: "600" }}>
              Could not load Decision Desk
            </Text>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 15 }}>
              {error instanceof Error ? error.message : String(error)}
            </Text>
            <DeskButton label="Retry" icon="RefreshCw" theme={theme} onPress={() => void refresh()} />
          </View>
        ) : null}

        {/* === INBOX CHANNEL FILTER PILLS (shared across Split / Deck / Grid / Canvas when Inbox active) === */}
        {data && section === "inbox" && viewMode !== "kanban" ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: isMobile ? 5 : 8, paddingVertical: isMobile ? 0 : 2 }}
          >
            {(
              [
                ["all", "All"],
                ["drafts", "Drafts"],
                ["gmail", "Email"],
                ["whatsapp", "WhatsApp"],
                ["slack", "Slack"],
                ["imessage", "iMessage"],
              ] as const
            ).map(([key, label]) => {
              const active = inboxChannelFilter === key;
              return (
                <Pressable
                  key={key}
                  accessibilityRole="button"
                  accessibilityLabel={`Filter inbox ${label}`}
                  onPress={() => setInboxChannelFilter(key)}
                  style={{
                    minHeight: isMobile ? 28 : 38,
                    paddingHorizontal: isMobile ? 9 : 12,
                    borderRadius: 999,
                    justifyContent: "center",
                    backgroundColor: active ? theme.colors.foreground : theme.colors.surface1,
                    borderWidth: 1,
                    borderColor: active ? theme.colors.foreground : theme.colors.border,
                  }}
                >
                  <Text
                    style={{
                      color: active ? theme.colors.surface0 : theme.colors.foreground,
                      fontSize: isMobile ? 11.5 : 13,
                      fontWeight: "600",
                    }}
                  >
                    {label}
                  </Text>
                </Pressable>
              );
            })}

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Toggle FYI messages"
              onPress={() => setShowFyi((v) => !v)}
              style={{
                minHeight: isMobile ? 28 : 38,
                paddingHorizontal: isMobile ? 9 : 12,
                borderRadius: 999,
                justifyContent: "center",
                backgroundColor: showFyi ? theme.colors.surface2 : "transparent",
                borderWidth: 1,
                borderColor: theme.colors.border,
              }}
            >
              <Text
                style={{
                  color: theme.colors.foregroundMuted,
                  fontSize: isMobile ? 11.5 : 13,
                  fontWeight: "500",
                }}
              >
                {showFyi ? "Hiding noise" : "Include FYI"}
              </Text>
            </Pressable>
          </ScrollView>
        ) : null}

        {/* === BRIEFS VIEW === */}
        {data && section === "briefs" ? (
          <View style={{ gap: 14 }}>
            {filteredBriefs.length === 0 ? (
              <View
                style={{
                  padding: 24,
                  borderRadius: 16,
                  backgroundColor: theme.colors.surface1,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                }}
              >
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 16 }}>
                  {normalizedQuery
                    ? `No briefs matched "${searchQuery.trim()}".`
                    : "No briefs available yet."}
                </Text>
              </View>
            ) : (
              filteredBriefs.map((brief) => (
                <BriefSummaryCard key={brief.id} brief={brief} theme={theme} />
              ))
            )}
          </View>
        ) : null}

        {/* === CALENDAR HOLDS, PROPOSALS & COMMITMENT TIMELINE === */}
        {data && section === "calendar" ? (
          <CommitmentCalendarView
            proposals={filteredCalendar}
            calendarEvents={data.calendarEvents ?? []}
            items={allScopedItems}
            handedOff={handedOff}
            theme={theme}
            compact={isMobile}
            initialGroupMode={calendarGroupMode}
            onGroupModeChange={setCalendarGroupMode}
            onQuickSnooze={(item, days) => void handleQuickSnoozeItem(item, days)}
            onRelay={handleSmartRelay}
            onQuickDismiss={handleQuickDismiss}
            onBulkDismissProposals={(sel) => void handleBulkDismissProposals(sel)}
            onOpenItem={(item) => setDetailModalTarget({ kind: "item", item })}
          />
        ) : null}

        {/* === MULTI-MODE WORKBENCH VIEWS (DECK / KANBAN / GRID / CANVAS) === */}
        {data && isMultiViewSection && viewMode === "deck" ? (
          <TriageDeckView
            entries={boardEntries}
            hostId={host.id}
            theme={theme}
            prefs={effectivePrefs}
            isMobile={isMobile}
            orchestratorId={data.orchestratorId}
            orchestratorName={data.orchestratorName}
            skippedIds={deckSkippedIds}
            onSkipId={(id) => setDeckSkippedIds((prev) => (prev.includes(id) ? prev : [...prev, id]))}
            onUndoSkip={() => setDeckSkippedIds((prev) => prev.slice(0, -1))}
            onResetSkipped={() => setDeckSkippedIds([])}
            hideInlineActionBar={isMobile}
            onRelay={handleSmartRelay}
            onQuickDismiss={handleQuickDismiss}
            onArchiveEmail={setArchiveEmailTarget}
            onRetag={setRetagTarget}
            onStartTask={setStartSeed}
            onOpenChatModal={openFloatingChat}
            onOpenDetail={setDetailModalTarget}
            onOpenContextMenu={setContextTarget}
            onActiveEntryChange={setActiveDeckEntry}
            onDragStateChange={setGestureLocked}
          />
        ) : null}

        {data && isMultiViewSection && viewMode === "kanban" ? (
          <KanbanBoardView
            // Same rule as Decide now: river items (radar, FYI) flow by and stay out of Needs you.
            needsItems={allScopedItems.filter((i) => i.bucket === "needs-you" && i.flow !== "river")}
            workingItems={allScopedItems.filter((i) => i.bucket === "working")}
            waitingItems={allScopedItems.filter((i) => i.bucket === "waiting" || i.bucket === "parked")}
            inboxMessages={filteredInbox}
            hostId={host.id}
            theme={theme}
            prefs={effectivePrefs}
            isMobile={isMobile}
            onOpenDetail={setDetailModalTarget}
            onOpenContextMenu={setContextTarget}
            onOpenChatModal={openFloatingChat}
            onRelay={handleSmartRelay}
            onArchiveEmail={setArchiveEmailTarget}
            onStartTask={setStartSeed}
            onWake={handleWake}
            onDragStateChange={setGestureLocked}
          />
        ) : null}

        {data && isMultiViewSection && viewMode === "grid" ? (
          <BentoGridView
            entries={boardEntries}
            containerWidth={containerWidth || (isMobile ? 390 : 1200)}
            groupBy={prefs.gridGroupBy}
            onChangeGroupBy={(gridGroupBy) => void patchPrefs({ gridGroupBy })}
            hostId={host.id}
            theme={theme}
            prefs={effectivePrefs}
            onOpenDetail={setDetailModalTarget}
            onOpenContextMenu={setContextTarget}
            onOpenChatModal={openFloatingChat}
            onOpenClient={(slug) => openScreen({ screenId: "client", params: { client: slug } })}
            onRelay={handleSmartRelay}
            onArchiveEmail={setArchiveEmailTarget}
            onRetag={setRetagTarget}
            onStartTask={setStartSeed}
          />
        ) : null}

        {data && isMultiViewSection && viewMode === "canvas" ? (
          <SpatialCanvasView
            entries={boardEntries}
            canvasState={
              data.canvas ?? {
                activeLayoutId: null,
                activeLayoutName: "Workspace",
                revision: 0,
                positions: data.canvasPositions ?? {},
                notes: [],
                savedLayouts: [],
              }
            }
            hostId={host.id}
            theme={theme}
            prefs={effectivePrefs}
            onSaveCanvas={(input) => saveCanvasLayout(input)}
            onOpenDetail={setDetailModalTarget}
            onOpenContextMenu={setContextTarget}
            onOpenChatModal={openFloatingChat}
            onTextInputFocusChange={setIsTypingInInput}
            onDragStateChange={setGestureLocked}
          />
        ) : null}

        {/* === SPLIT VIEW (RESIZABLE 2-COLUMN / 3-COLUMN / TABLET RAIL / MOBILE) === */}
        {data && isMultiViewSection && viewMode === "split" && section === "inbox" ? (
          filteredInbox.length === 0 ? (
            <View
              style={{
                padding: 24,
                borderRadius: 16,
                backgroundColor: theme.colors.surface1,
                borderWidth: 1,
                borderColor: theme.colors.border,
                gap: 10,
              }}
            >
              <Text style={{ color: theme.colors.foreground, fontSize: 17, fontWeight: "600" }}>
                {normalizedQuery ? "No matching messages" : "Inbox clear"}
              </Text>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 16 }}>
                {normalizedQuery
                  ? `No inbox items matched "${searchQuery.trim()}".`
                  : data.sources.inboxLoaded
                    ? "No actionable emails or messages match this filter right now."
                    : "Configure inboxFeedPath in Settings to stream your inbox here."}
              </Text>
            </View>
          ) : isMedium && !showMediumSidebar ? (
            <View style={{ gap: 14 }}>
              <View style={{ gap: 8 }}>
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, fontWeight: "600" }}>
                    Message {activeInboxIndex + 1} of {filteredInbox.length}
                  </Text>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Previous message"
                      onPress={selectPrevItem}
                      style={{
                        minHeight: 34,
                        minWidth: 34,
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: theme.colors.border,
                        backgroundColor: theme.colors.surface1,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Icon name="ChevronLeft" size={16} color={theme.colors.foreground} />
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Next message"
                      onPress={selectNextItem}
                      style={{
                        minHeight: 34,
                        minWidth: 34,
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: theme.colors.border,
                        backgroundColor: theme.colors.surface1,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Icon name="ChevronRight" size={16} color={theme.colors.foreground} />
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => setMediumListOpen((v) => !v)}
                      style={{
                        minHeight: 34,
                        paddingHorizontal: 10,
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: theme.colors.border,
                        backgroundColor: mediumListOpen ? theme.colors.surface2 : theme.colors.surface1,
                        justifyContent: "center",
                      }}
                    >
                      <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>
                        {mediumListOpen ? "Compact rail" : `All ${filteredInbox.length}`}
                      </Text>
                    </Pressable>
                  </View>
                </View>

                {mediumListOpen ? (
                  <View style={{ gap: 4 }}>
                    {visibleInboxRows.map((msg) => (
                      <InboxQueueRow
                        key={msg.id}
                        message={msg}
                        selected={selectedInbox?.id === msg.id}
                        handedOff={Boolean(handedOff[msg.id])}
                        showTags={prefs.showListTags}
                        showTimes={prefs.showListTimes}
                        showOriginIcons={prefs.showListOriginIcons}
                        showClientName={prefs.showListClientName}
                        selectionMode={selectionMode}
                        checked={Boolean(checkedIds[msg.id])}
                        onToggleCheck={() => toggleCheckedId(msg.id)}
                        theme={theme}
                        onPress={() => {
                          setSelectedInboxId(msg.id);
                          setMediumListOpen(false);
                        }}
                        onOpenContextMenu={() => setContextTarget({ kind: "inbox", message: msg })}
                      />
                    ))}
                  </View>
                ) : (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={{ gap: 8, paddingVertical: 2 }}
                  >
                    {filteredInbox.slice(0, 14).map((msg) => (
                      <MediumQueueChip
                        key={msg.id}
                        label={msg.subject}
                        sublabel={`${msg.clientName} · ${msg.fromName}`}
                        selected={selectedInbox?.id === msg.id}
                        working={false}
                        dotColor={
                          msg.draft
                            ? theme.colors.statusSuccess
                            : msg.urgency === "high"
                              ? theme.colors.statusDanger
                              : theme.colors.statusWarning
                        }
                        theme={theme}
                        onPress={() => setSelectedInboxId(msg.id)}
                        onOpenContextMenu={() => setContextTarget({ kind: "inbox", message: msg })}
                      />
                    ))}
                  </ScrollView>
                )}
              </View>

              <View style={{ flexDirection: canDockThirdCol ? "row" : "column", alignItems: "flex-start" }}>
                {selectedInbox ? (
                  <View style={{ flex: 1, width: canDockThirdCol ? undefined : "100%", minWidth: 0 }}>
                    <InboxMessageCard
                      message={selectedInbox}
                      handedOffLabel={handedOff[selectedInbox.id] ?? null}
                      theme={theme}
                      hostId={host.id}
                      layout={layout}
                      navigation={navigation}
                      showInlineActionBar
                      prefs={effectivePrefs}
                      chatDocked={canDockThirdCol}
                      onStartTask={setStartSeed}
                      onRelay={handleSmartRelay}
                      onArchiveEmail={setArchiveEmailTarget}
                      onRetag={setRetagTarget}
                      onOpenChatModal={openFloatingChat}
                      onOpenClient={(slug) =>
                        openScreen({ screenId: "client", params: { client: slug } })
                      }
                    />
                  </View>
                ) : null}

                {canDockThirdCol && activeDockedChat ? (
                  <>
                    <ResizableSplitter
                      value={effectiveChatW}
                      min={280}
                      max={520}
                      defaultValue={360}
                      invertDelta
                      theme={theme}
                      accessibilityLabel="Resize live chat column"
                      onChange={setChatWidth}
                      onCommit={(w) => void patchPrefs({ chatPaneWidth: w })}
                    />
                    <DockedChatColumn
                      agentId={activeDockedChat.agentId}
                      title={activeDockedChat.title}
                      clientName={activeDockedChat.clientName}
                      fallbackStatus={activeDockedChat.fallbackStatus}
                      hostId={host.id}
                      width={effectiveChatW}
                      theme={theme}
                      navigation={navigation}
                      suspendedByModal={Boolean(
                        chatModalTarget &&
                          !chatMinimized &&
                          activeDockedChat.agentId &&
                          chatModalTarget.agentId === activeDockedChat.agentId,
                      )}
                      onDockBack={() => {
                        setChatModalTarget(null);
                        setChatMinimized(false);
                      }}
                      onPopOutModal={() => {
                        if (activeDockedChat.agentId) {
                          openFloatingChat({
                            agentId: activeDockedChat.agentId,
                            title: activeDockedChat.title,
                            clientName: activeDockedChat.clientName,
                            fallbackStatus: activeDockedChat.fallbackStatus,
                          });
                        }
                      }}
                      onSwitchInline={() => switchChatPlacement("inline")}
                    />
                  </>
                ) : null}
              </View>
            </View>
          ) : (
            <View
              onLayout={(e) => {
                listContainerYRef.current = e.nativeEvent.layout.y;
              }}
              style={{
                flexDirection: isMobile ? "column" : "row",
                alignItems: "flex-start",
                gap: isMobile ? 10 : 0,
              }}
            >
              {/* Resizable Inbox sidebar list (Accordion list on mobile, left rail on desktop) */}
              <View style={{ width: isMobile ? "100%" : effectiveQueueW, gap: isMobile ? 6 : 4 }}>
                {visibleInboxRows.map((msg) => {
                  const isExpandedRow =
                    isMobile && !selectionMode && expandedMobileId === msg.id;
                  return (
                    <View
                      key={msg.id}
                      onLayout={(e) => {
                        rowYMapRef.current[msg.id] = e.nativeEvent.layout.y;
                      }}
                      style={{ gap: 6 }}
                    >
                      <InboxQueueRow
                        message={msg}
                        selected={isMobile ? isExpandedRow : selectedInbox?.id === msg.id}
                        handedOff={Boolean(handedOff[msg.id])}
                        showTags={prefs.showListTags}
                        showTimes={prefs.showListTimes}
                        showOriginIcons={prefs.showListOriginIcons}
                        showClientName={prefs.showListClientName}
                        compact={isMobile}
                        selectionMode={selectionMode}
                        checked={Boolean(checkedIds[msg.id])}
                        onToggleCheck={() => toggleCheckedId(msg.id)}
                        accordionMode={isMobile}
                        expanded={isExpandedRow}
                        onSwipeDismiss={() =>
                          void handleQuickDismiss({
                            action: "dismiss",
                            itemId: msg.id,
                            clientName: msg.clientName,
                            clientSlug: msg.clientSlug,
                            title: msg.subject,
                            draft: null,
                            account: msg.account,
                            threadId: msg.threadId,
                            agentId: msg.linkedAgentId,
                            channel: msg.channel,
                          })
                        }
                        onSwipeSnooze={() => void handleQuickSnoozeInbox(msg, 1)}
                        onRowVoicePress={
                          msg.linkedAgentId || data?.orchestratorId
                            ? () => {
                                const voiceCtx = msg.linkedAgentId
                                  ? undefined
                                  : buildEntryVoiceContext({
                                      kind: "inbox",
                                      id: msg.id,
                                      message: msg,
                                    });
                                openFloatingChat({
                                  agentId: msg.linkedAgentId ?? data!.orchestratorId!,
                                  title: msg.linkedAgentId
                                    ? msg.subject
                                    : data?.orchestratorName ?? "Orchestrator",
                                  clientName: msg.clientName,
                                  fallbackStatus: null,
                                  ...(voiceCtx ?? {}),
                                });
                              }
                            : undefined
                        }
                        theme={theme}
                        onPress={() => {
                          if (selectionMode) {
                            setDetailModalTarget({ kind: "inbox", message: msg });
                            return;
                          }
                          setSelectedInboxId(msg.id);
                          if (isMobile) {
                            toggleMobileAccordionRow(msg.id);
                          }
                        }}
                        onOpenContextMenu={() => setContextTarget({ kind: "inbox", message: msg })}
                      />
                      {isExpandedRow ? (
                        <View style={{ paddingLeft: 4, paddingBottom: 4 }}>
                          <InboxMessageCard
                            message={msg}
                            handedOffLabel={handedOff[msg.id] ?? null}
                            theme={theme}
                            hostId={host.id}
                            layout={layout}
                            navigation={navigation}
                            showInlineActionBar
                            prefs={effectivePrefs}
                            onStartTask={setStartSeed}
                            onRelay={handleSmartRelay}
                            onQuickDismiss={handleQuickDismiss}
                            onArchiveEmail={setArchiveEmailTarget}
                            onRetag={setRetagTarget}
                            onOpenChatModal={openFloatingChat}
                            onVoicePress={
                              msg.linkedAgentId || data?.orchestratorId
                                ? () => {
                                    const voiceCtx = msg.linkedAgentId
                                      ? undefined
                                      : buildEntryVoiceContext({
                                          kind: "inbox",
                                          id: msg.id,
                                          message: msg,
                                        });
                                    openFloatingChat({
                                      agentId: msg.linkedAgentId ?? data!.orchestratorId!,
                                      title: msg.linkedAgentId
                                        ? msg.subject
                                        : data?.orchestratorName ?? "Orchestrator",
                                      clientName: msg.clientName,
                                      fallbackStatus: null,
                                      ...(voiceCtx ?? {}),
                                    });
                                  }
                                : undefined
                            }
                            onOpenClient={(slug) =>
                              openScreen({ screenId: "client", params: { client: slug } })
                            }
                          />
                        </View>
                      ) : null}
                    </View>
                  );
                })}
                {filteredInbox.length > MAX_DEFAULT_ROWS ? (
                  <DeskButton
                    label={
                      showAllRows ? "Show fewer" : "Show all"
                    }
                    icon={showAllRows ? "ChevronUp" : "ChevronDown"}
                    theme={theme}
                    onPress={() => setShowAllRows((v) => !v)}
                  />
                ) : null}
              </View>

              {!isMobile ? (
                <ResizableSplitter
                  value={effectiveQueueW}
                  min={220}
                  max={520}
                  defaultValue={340}
                  theme={theme}
                  accessibilityLabel="Resize inbox list sidebar"
                  onChange={setQueueWidth}
                  onCommit={(w) => void patchPrefs({ queuePaneWidth: w })}
                />
              ) : null}

              {!isMobile && selectedInbox ? (
                <View style={{ flex: 1, minWidth: 300 }}>
                  <InboxMessageCard
                    message={selectedInbox}
                    handedOffLabel={handedOff[selectedInbox.id] ?? null}
                    theme={theme}
                    hostId={host.id}
                    layout={layout}
                    navigation={navigation}
                    showInlineActionBar
                    prefs={effectivePrefs}
                    chatDocked={canDockThirdCol}
                    onStartTask={setStartSeed}
                    onRelay={handleSmartRelay}
                    onArchiveEmail={setArchiveEmailTarget}
                    onRetag={setRetagTarget}
                    onOpenChatModal={openFloatingChat}
                    onOpenClient={(slug) =>
                      openScreen({ screenId: "client", params: { client: slug } })
                    }
                  />
                </View>
              ) : null}

              {canDockThirdCol && activeDockedChat ? (
                <>
                  <ResizableSplitter
                    value={effectiveChatW}
                    min={280}
                    max={520}
                    defaultValue={380}
                    invertDelta
                    theme={theme}
                    accessibilityLabel="Resize live chat column"
                    onChange={setChatWidth}
                    onCommit={(w) => void patchPrefs({ chatPaneWidth: w })}
                  />
                  <DockedChatColumn
                    agentId={activeDockedChat.agentId}
                    title={activeDockedChat.title}
                    clientName={activeDockedChat.clientName}
                    fallbackStatus={activeDockedChat.fallbackStatus}
                    hostId={host.id}
                    width={effectiveChatW}
                    theme={theme}
                    navigation={navigation}
                    suspendedByModal={Boolean(
                      chatModalTarget &&
                        !chatMinimized &&
                        activeDockedChat.agentId &&
                        chatModalTarget.agentId === activeDockedChat.agentId,
                    )}
                    onDockBack={() => {
                      setChatModalTarget(null);
                      setChatMinimized(false);
                    }}
                    onPopOutModal={() => {
                      if (activeDockedChat.agentId) {
                        openFloatingChat({
                          agentId: activeDockedChat.agentId,
                          title: activeDockedChat.title,
                          clientName: activeDockedChat.clientName,
                          fallbackStatus: activeDockedChat.fallbackStatus,
                        });
                      }
                    }}
                    onSwitchInline={() => switchChatPlacement("inline")}
                  />
                </>
              ) : null}
            </View>
          )
        ) : null}

        {data && isMultiViewSection && viewMode === "split" && section !== "inbox" ? (
          (splitsRiver ? freshItems.length === 0 && staleItems.length === 0 : filteredItems.length === 0) ? (
            section === "needs-you" && !normalizedQuery ? (
              <View
                style={{
                  paddingVertical: isMobile ? 36 : 56,
                  paddingHorizontal: 16,
                  alignItems: "center",
                  gap: 12,
                }}
              >
                <Icon name="CheckCircle2" size={30} color={theme.colors.statusSuccess} />
                <View style={{ alignItems: "center", gap: 6, maxWidth: 440 }}>
                  <Text
                    style={{
                      color: theme.colors.foreground,
                      fontSize: isMobile ? 20 : 23,
                      fontWeight: "700",
                      textAlign: "center",
                    }}
                  >
                    Nothing needs you right now
                  </Text>
                  <Text
                    style={{
                      color: theme.colors.foregroundMuted,
                      fontSize: isMobile ? 15 : 16,
                      lineHeight: 23,
                      textAlign: "center",
                    }}
                  >
                    You can close this. Next check: {nextDecisionWindow.fullLabel}.
                    {riverItems.length > 0 ? " Low-priority items clear on their own." : ""}
                  </Text>
                </View>
                <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 4 }}>
                  {movingQuietlyTotal > 0 ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() =>
                        setSection(movingQuietlyWorking.length > 0 ? "working" : "waiting")
                      }
                      style={({ pressed }) => ({
                        minHeight: 44,
                        paddingHorizontal: 12,
                        justifyContent: "center",
                        opacity: pressed ? 0.6 : 1,
                        transform: [{ scale: pressed ? 0.97 : 1 }],
                      })}
                    >
                      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13.5, fontWeight: "600" }}>
                        See what's moving
                      </Text>
                    </Pressable>
                  ) : null}
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setParkOpen(true)}
                    style={({ pressed }) => ({
                      minHeight: 44,
                      paddingHorizontal: 12,
                      justifyContent: "center",
                      opacity: pressed ? 0.6 : 1,
                      transform: [{ scale: pressed ? 0.97 : 1 }],
                    })}
                  >
                    <Text style={{ color: theme.colors.accent, fontSize: 13.5, fontWeight: "600" }}>
                      Park an idea
                    </Text>
                  </Pressable>
                </View>
              </View>
            ) : (
              <View
                style={{
                  padding: 24,
                  borderRadius: 16,
                  backgroundColor: theme.colors.surface1,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  gap: 6,
                }}
              >
                <Text style={{ color: theme.colors.foreground, fontSize: 17, fontWeight: "600" }}>
                  {normalizedQuery ? "No matching threads" : "All clear here"}
                </Text>
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 15 }}>
                  {normalizedQuery
                    ? `Nothing in this tab matched "${searchQuery.trim()}".`
                    : "Nothing waiting in this view right now."}
                </Text>
              </View>
            )
          ) : isMedium && !showMediumSidebar ? (
            <View style={{ gap: 14 }}>
              <View style={{ gap: 8 }}>
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, fontWeight: "600" }}>
                    Item {activeItemIndex + 1} of {filteredItems.length}
                  </Text>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Previous item"
                      onPress={selectPrevItem}
                      style={{
                        minHeight: 34,
                        minWidth: 34,
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: theme.colors.border,
                        backgroundColor: theme.colors.surface1,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Icon name="ChevronLeft" size={16} color={theme.colors.foreground} />
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Next item"
                      onPress={selectNextItem}
                      style={{
                        minHeight: 34,
                        minWidth: 34,
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: theme.colors.border,
                        backgroundColor: theme.colors.surface1,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Icon name="ChevronRight" size={16} color={theme.colors.foreground} />
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => setMediumListOpen((v) => !v)}
                      style={{
                        minHeight: 34,
                        paddingHorizontal: 10,
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: theme.colors.border,
                        backgroundColor: mediumListOpen ? theme.colors.surface2 : theme.colors.surface1,
                        justifyContent: "center",
                      }}
                    >
                      <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>
                        {mediumListOpen ? "Compact rail" : `All ${filteredItems.length}`}
                      </Text>
                    </Pressable>
                  </View>
                </View>

                {mediumListOpen ? (
                  <View style={{ gap: 4 }}>
                    {visibleRows.map((item) => (
                      <QueueRow
                        key={item.id}
                        item={item}
                        selected={selectedItem?.id === item.id}
                        handedOff={Boolean(handedOff[item.id])}
                        hostId={host.id}
                        showTags={prefs.showListTags}
                        showTimes={prefs.showListTimes}
                        showOriginIcons={prefs.showListOriginIcons}
                        showClientName={prefs.showListClientName}
                        selectionMode={selectionMode}
                        checked={Boolean(checkedIds[item.id])}
                        onToggleCheck={() => toggleCheckedId(item.id)}
                        theme={theme}
                        onPress={() => {
                          setSelectedId(item.id);
                          setMediumListOpen(false);
                        }}
                        onOpenContextMenu={() => setContextTarget({ kind: "item", item })}
                      />
                    ))}
                  </View>
                ) : (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={{ gap: 8, paddingVertical: 2 }}
                  >
                    {filteredItems.slice(0, 14).map((item) => (
                      <MediumQueueItemChip
                        key={item.id}
                        item={item}
                        hostId={host.id}
                        selected={selectedItem?.id === item.id}
                        theme={theme}
                        onPress={() => setSelectedId(item.id)}
                        onOpenContextMenu={() => setContextTarget({ kind: "item", item })}
                      />
                    ))}
                  </ScrollView>
                )}
              </View>

              <View style={{ flexDirection: canDockThirdCol ? "row" : "column", alignItems: "flex-start" }}>
                {selectedItem ? (
                  <View style={{ flex: 1, width: canDockThirdCol ? undefined : "100%", minWidth: 0 }}>
                    <DecisionCard
                      item={selectedItem}
                      handedOffLabel={handedOff[selectedItem.id] ?? null}
                      theme={theme}
                      hostId={host.id}
                      layout={layout}
                      navigation={navigation}
                      showInlineDecisionButtons
                      prefs={effectivePrefs}
                      chatDocked={canDockThirdCol}
                      onRelay={handleSmartRelay}
                      onQuickDismiss={handleQuickDismiss}
                      onArchiveEmail={setArchiveEmailTarget}
                      onRetag={setRetagTarget}
                      onOpenChatModal={openFloatingChat}
                      onOpenClient={(slug) =>
                        openScreen({ screenId: "client", params: { client: slug } })
                      }
                      onWake={handleWake}
                      onRequestArchive={setArchiveTarget}
                      waking={wakingId === selectedItem.id}
                    />
                  </View>
                ) : null}

                {canDockThirdCol && activeDockedChat ? (
                  <>
                    <ResizableSplitter
                      value={effectiveChatW}
                      min={280}
                      max={520}
                      defaultValue={360}
                      invertDelta
                      theme={theme}
                      accessibilityLabel="Resize live chat column"
                      onChange={setChatWidth}
                      onCommit={(w) => void patchPrefs({ chatPaneWidth: w })}
                    />
                    <DockedChatColumn
                      agentId={activeDockedChat.agentId}
                      title={activeDockedChat.title}
                      clientName={activeDockedChat.clientName}
                      fallbackStatus={activeDockedChat.fallbackStatus}
                      hostId={host.id}
                      width={effectiveChatW}
                      theme={theme}
                      navigation={navigation}
                      suspendedByModal={Boolean(
                        chatModalTarget &&
                          !chatMinimized &&
                          activeDockedChat.agentId &&
                          chatModalTarget.agentId === activeDockedChat.agentId,
                      )}
                      onDockBack={() => {
                        setChatModalTarget(null);
                        setChatMinimized(false);
                      }}
                      onPopOutModal={() => {
                        if (activeDockedChat.agentId) {
                          openFloatingChat({
                            agentId: activeDockedChat.agentId,
                            title: activeDockedChat.title,
                            clientName: activeDockedChat.clientName,
                            fallbackStatus: activeDockedChat.fallbackStatus,
                          });
                        }
                      }}
                      onSwitchInline={() => switchChatPlacement("inline")}
                    />
                  </>
                ) : null}
              </View>
            </View>
          ) : (
            <View
              onLayout={(e) => {
                listContainerYRef.current = e.nativeEvent.layout.y;
              }}
              style={{
                flexDirection: isMobile ? "column" : "row",
                alignItems: "flex-start",
                gap: isMobile ? 10 : 0,
              }}
            >
              {/* Resizable Queue sidebar (Accordion list on mobile, left rail on desktop) */}
              <View style={{ width: isMobile ? "100%" : effectiveQueueW, gap: isMobile ? 6 : 4 }}>
                {focusThree && freshItems.length > 0 ? (
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      paddingHorizontal: 10,
                      paddingVertical: 6,
                      borderRadius: 9,
                      backgroundColor: theme.colors.surface2,
                      borderWidth: 1,
                      borderColor: theme.colors.accent,
                    }}
                  >
                    <Text style={{ color: theme.colors.accent, fontSize: 12, fontWeight: "700" }}>
                      Top 3 only
                    </Text>
                    <Pressable onPress={() => setFocusThree(false)}>
                      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>
                        Show all
                      </Text>
                    </Pressable>
                  </View>
                ) : null}
                {decideNowSegments ? (
                  <>
                    {decideNowSegments.prioritySingles.map((item) => {
                      const isExpandedRow =
                        isMobile && !selectionMode && expandedMobileId === item.id;
                      return (
                        <View
                          key={item.id}
                          onLayout={(e) => {
                            rowYMapRef.current[item.id] = e.nativeEvent.layout.y;
                          }}
                          style={{ gap: 6 }}
                        >
                          <QueueRow
                            item={item}
                            selected={isMobile ? isExpandedRow : selectedItem?.id === item.id}
                            handedOff={Boolean(handedOff[item.id])}
                            hostId={host.id}
                            showTags={prefs.showListTags}
                            showTimes={prefs.showListTimes}
                            showOriginIcons={prefs.showListOriginIcons}
                            showClientName={prefs.showListClientName}
                            compact={isMobile}
                            selectionMode={selectionMode}
                            checked={Boolean(checkedIds[item.id])}
                            onToggleCheck={() => toggleCheckedId(item.id)}
                            accordionMode={isMobile}
                            expanded={isExpandedRow}
                            onSwipeDismiss={() =>
                              void handleQuickDismiss({
                                action: "dismiss",
                                itemId: item.id,
                                clientName: item.clientName,
                                clientSlug: item.clientSlug,
                                title: item.title,
                                draft: null,
                                account: item.sourceAccount,
                                threadId: item.sourceThreadId,
                                agentId: item.agentId,
                                channel: item.draftChannel ?? item.trackedChannel,
                                relatedIds: item.dedupeKeys,
                                loopId: item.loopId,
                                trackedKey: item.trackedKey,
                              })
                            }
                            onSwipeSnooze={() =>
                              void handleSnoozeItemsToWindow(
                                [item],
                                nextDecisionWindow.untilIso,
                                nextDecisionWindow.fullLabel,
                              )
                            }
                            theme={theme}
                            onPress={() => {
                              if (selectionMode) {
                                toggleCheckedId(item.id);
                                return;
                              }
                              setSelectedId(item.id);
                              if (isMobile) toggleMobileAccordionRow(item.id);
                            }}
                            onOpenContextMenu={() => setContextTarget({ kind: "item", item })}
                          />
                          {isExpandedRow ? (
                            <View style={{ paddingLeft: 4, paddingBottom: 4 }}>
                              <DecisionCard
                                item={item}
                                handedOffLabel={handedOff[item.id] ?? null}
                                theme={theme}
                                hostId={host.id}
                                layout={layout}
                                navigation={navigation}
                                showInlineDecisionButtons
                                prefs={effectivePrefs}
                                onRelay={handleSmartRelay}
                                onQuickDismiss={handleQuickDismiss}
                                onArchiveEmail={setArchiveEmailTarget}
                                onRetag={setRetagTarget}
                                onOpenChatModal={openFloatingChat}
                                onOpenClient={(slug) =>
                                  openScreen({ screenId: "client", params: { client: slug } })
                                }
                                onWake={handleWake}
                                onRequestArchive={setArchiveTarget}
                                waking={wakingId === item.id}
                              />
                            </View>
                          ) : null}
                        </View>
                      );
                    })}

                    {decideNowSegments.bursts.map((burst) => {
                      const isCollapsed = collapsedBursts[burst.slug] ?? burst.items.length >= 4;
                      const displayedBurstItems = isCollapsed ? burst.items.slice(0, 1) : burst.items;
                      return (
                        <View
                          key={`burst-${burst.slug}`}
                          style={{ gap: 4, marginTop: 6 }}
                        >
                          <View
                            style={{
                              flexDirection: "row",
                              alignItems: "center",
                              justifyContent: "space-between",
                              gap: 6,
                            }}
                          >
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={`${isCollapsed ? "Expand" : "Collapse"} ${burst.clientName} burst`}
                              onPress={() =>
                                setCollapsedBursts((prev) => ({
                                  ...prev,
                                  [burst.slug]: !isCollapsed,
                                }))
                              }
                              style={{
                                flexDirection: "row",
                                alignItems: "center",
                                gap: 7,
                                flex: 1,
                                minWidth: 0,
                                minHeight: 36,
                              }}
                            >
                              <ClientMonogram
                                monogram={burst.clientMonogram}
                                theme={theme}
                                size={22}
                              />
                              <Text
                                numberOfLines={1}
                                style={{
                                  color: theme.colors.foreground,
                                  fontSize: 13.5,
                                  fontWeight: "700",
                                  flexShrink: 1,
                                }}
                              >
                                {burst.clientName}
                              </Text>
                              <Icon
                                name={isCollapsed ? "ChevronDown" : "ChevronUp"}
                                size={14}
                                color={theme.colors.foregroundMuted}
                              />
                            </Pressable>

                            <View style={{ flexDirection: "row", alignItems: "center", gap: 5, flexShrink: 0 }}>
                              <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={`Select all ${burst.clientName} items`}
                                onPress={() => {
                                  setSelectionMode(true);
                                  setCollapsedBursts((prev) => ({ ...prev, [burst.slug]: false }));
                                  const next: Record<string, true> = { ...checkedIds };
                                  for (const it of burst.items) next[it.id] = true;
                                  setCheckedIds(next);
                                }}
                                style={({ pressed }) => ({
                                  minHeight: 36,
                                  paddingHorizontal: 8,
                                  justifyContent: "center",
                                  opacity: pressed ? 0.6 : 1,
                                  transform: [{ scale: pressed ? 0.97 : 1 }],
                                })}
                              >
                                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12.5, fontWeight: "600" }}>
                                  Select
                                </Text>
                              </Pressable>
                              <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={`Snooze all ${burst.clientName} items until ${nextDecisionWindow.fullLabel}`}
                                onPress={() =>
                                  void handleSnoozeItemsToWindow(
                                    burst.items,
                                    nextDecisionWindow.untilIso,
                                    nextDecisionWindow.fullLabel,
                                  )
                                }
                                style={({ pressed }) => ({
                                  minHeight: 36,
                                  paddingHorizontal: 8,
                                  justifyContent: "center",
                                  opacity: pressed ? 0.6 : 1,
                                  transform: [{ scale: pressed ? 0.97 : 1 }],
                                })}
                              >
                                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12.5, fontWeight: "600" }}>
                                  {nextDecisionWindow.shortLabel}
                                </Text>
                              </Pressable>
                            </View>
                          </View>

                          <View style={{ gap: 5 }}>
                            {displayedBurstItems.map((item, burstIdx) => {
                              const isExpandedRow =
                                isMobile && !selectionMode && expandedMobileId === item.id;
                              // Reveal only rows the user just expanded, never on first load
                              const RowWrap =
                                burstIdx > 0 && collapsedBursts[burst.slug] === false ? RevealOnMount : Fragment;
                              return (
                                <RowWrap key={item.id}>
                                <View
                                  onLayout={(e) => {
                                    rowYMapRef.current[item.id] = e.nativeEvent.layout.y;
                                  }}
                                  style={{ gap: 6 }}
                                >
                                  <QueueRow
                                    item={item}
                                    selected={isMobile ? isExpandedRow : selectedItem?.id === item.id}
                                    handedOff={Boolean(handedOff[item.id])}
                                    hostId={host.id}
                                    showTags={prefs.showListTags}
                                    showTimes={prefs.showListTimes}
                                    showOriginIcons={prefs.showListOriginIcons}
                                    showClientName={false}
                                    compact={isMobile}
                                    selectionMode={selectionMode}
                                    checked={Boolean(checkedIds[item.id])}
                                    onToggleCheck={() => toggleCheckedId(item.id)}
                                    accordionMode={isMobile}
                                    expanded={isExpandedRow}
                                    onSwipeDismiss={() =>
                                      void handleQuickDismiss({
                                        action: "dismiss",
                                        itemId: item.id,
                                        clientName: item.clientName,
                                        clientSlug: item.clientSlug,
                                        title: item.title,
                                        draft: null,
                                        account: item.sourceAccount,
                                        threadId: item.sourceThreadId,
                                        agentId: item.agentId,
                                        channel: item.draftChannel ?? item.trackedChannel,
                                        relatedIds: item.dedupeKeys,
                                        loopId: item.loopId,
                                        trackedKey: item.trackedKey,
                                      })
                                    }
                                    onSwipeSnooze={() =>
                                      void handleSnoozeItemsToWindow(
                                        [item],
                                        nextDecisionWindow.untilIso,
                                        nextDecisionWindow.fullLabel,
                                      )
                                    }
                                    theme={theme}
                                    onPress={() => {
                                      if (selectionMode) {
                                        toggleCheckedId(item.id);
                                        return;
                                      }
                                      setSelectedId(item.id);
                                      if (isMobile) toggleMobileAccordionRow(item.id);
                                    }}
                                    onOpenContextMenu={() => setContextTarget({ kind: "item", item })}
                                  />
                                  {isExpandedRow ? (
                                    <View style={{ paddingLeft: 4, paddingBottom: 4 }}>
                                      <DecisionCard
                                        item={item}
                                        handedOffLabel={handedOff[item.id] ?? null}
                                        theme={theme}
                                        hostId={host.id}
                                        layout={layout}
                                        navigation={navigation}
                                        showInlineDecisionButtons
                                        prefs={effectivePrefs}
                                        onRelay={handleSmartRelay}
                                        onQuickDismiss={handleQuickDismiss}
                                        onArchiveEmail={setArchiveEmailTarget}
                                        onRetag={setRetagTarget}
                                        onOpenChatModal={openFloatingChat}
                                        onOpenClient={(slug) =>
                                          openScreen({ screenId: "client", params: { client: slug } })
                                        }
                                        onWake={handleWake}
                                        onRequestArchive={setArchiveTarget}
                                        waking={wakingId === item.id}
                                      />
                                    </View>
                                  ) : null}
                                </View>
                                </RowWrap>
                              );
                            })}
                            {isCollapsed && burst.items.length > 1 ? (
                              <Pressable
                                accessibilityRole="button"
                                onPress={() =>
                                  setCollapsedBursts((prev) => ({ ...prev, [burst.slug]: false }))
                                }
                                style={({ pressed }) => ({
                                  minHeight: 36,
                                  paddingHorizontal: 12,
                                  justifyContent: "center",
                                  opacity: pressed ? 0.6 : 1,
                                  transform: [{ scale: pressed ? 0.97 : 1 }],
                                })}
                              >
                                <Text style={{ color: theme.colors.accent, fontSize: 12.5, fontWeight: "600" }}>
                                  More from {burst.clientName}
                                </Text>
                              </Pressable>
                            ) : null}
                          </View>
                        </View>
                      );
                    })}

                    {(showAllRows ? decideNowSegments.otherSingles : decideNowSegments.otherSingles.slice(0, DECIDE_NOW_CUP)).map((item) => {
                      const isExpandedRow =
                        isMobile && !selectionMode && expandedMobileId === item.id;
                      return (
                        <View
                          key={item.id}
                          onLayout={(e) => {
                            rowYMapRef.current[item.id] = e.nativeEvent.layout.y;
                          }}
                          style={{ gap: 6 }}
                        >
                          <QueueRow
                            item={item}
                            selected={isMobile ? isExpandedRow : selectedItem?.id === item.id}
                            handedOff={Boolean(handedOff[item.id])}
                            hostId={host.id}
                            showTags={prefs.showListTags}
                            showTimes={prefs.showListTimes}
                            showOriginIcons={prefs.showListOriginIcons}
                            showClientName={prefs.showListClientName}
                            compact={isMobile}
                            selectionMode={selectionMode}
                            checked={Boolean(checkedIds[item.id])}
                            onToggleCheck={() => toggleCheckedId(item.id)}
                            accordionMode={isMobile}
                            expanded={isExpandedRow}
                            onSwipeDismiss={() =>
                              void handleQuickDismiss({
                                action: "dismiss",
                                itemId: item.id,
                                clientName: item.clientName,
                                clientSlug: item.clientSlug,
                                title: item.title,
                                draft: null,
                                account: item.sourceAccount,
                                threadId: item.sourceThreadId,
                                agentId: item.agentId,
                                channel: item.draftChannel ?? item.trackedChannel,
                                relatedIds: item.dedupeKeys,
                                loopId: item.loopId,
                                trackedKey: item.trackedKey,
                              })
                            }
                            onSwipeSnooze={() =>
                              void handleSnoozeItemsToWindow(
                                [item],
                                nextDecisionWindow.untilIso,
                                nextDecisionWindow.fullLabel,
                              )
                            }
                            theme={theme}
                            onPress={() => {
                              if (selectionMode) {
                                toggleCheckedId(item.id);
                                return;
                              }
                              setSelectedId(item.id);
                              if (isMobile) toggleMobileAccordionRow(item.id);
                            }}
                            onOpenContextMenu={() => setContextTarget({ kind: "item", item })}
                          />
                          {isExpandedRow ? (
                            <View style={{ paddingLeft: 4, paddingBottom: 4 }}>
                              <DecisionCard
                                item={item}
                                handedOffLabel={handedOff[item.id] ?? null}
                                theme={theme}
                                hostId={host.id}
                                layout={layout}
                                navigation={navigation}
                                showInlineDecisionButtons
                                prefs={effectivePrefs}
                                onRelay={handleSmartRelay}
                                onQuickDismiss={handleQuickDismiss}
                                onArchiveEmail={setArchiveEmailTarget}
                                onRetag={setRetagTarget}
                                onOpenChatModal={openFloatingChat}
                                onOpenClient={(slug) =>
                                  openScreen({ screenId: "client", params: { client: slug } })
                                }
                                onWake={handleWake}
                                onRequestArchive={setArchiveTarget}
                                waking={wakingId === item.id}
                              />
                            </View>
                          ) : null}
                        </View>
                      );
                    })}
                    {decideNowSegments.otherSingles.length > DECIDE_NOW_CUP ? (
                      <DeskButton
                        label={showAllRows ? "Show fewer" : "Show more"}
                        icon={showAllRows ? "ChevronUp" : "ChevronDown"}
                        theme={theme}
                        onPress={() => setShowAllRows((v) => !v)}
                      />
                    ) : null}
                  </>
                ) : (
                  visibleRows.map((item) => {
                  const isExpandedRow =
                    isMobile && !selectionMode && expandedMobileId === item.id;
                  return (
                    <View
                      key={item.id}
                      onLayout={(e) => {
                        rowYMapRef.current[item.id] = e.nativeEvent.layout.y;
                      }}
                      style={{ gap: 6 }}
                    >
                      <QueueRow
                        item={item}
                        selected={isMobile ? isExpandedRow : selectedItem?.id === item.id}
                        handedOff={Boolean(handedOff[item.id])}
                        hostId={host.id}
                        showTags={prefs.showListTags}
                        showTimes={prefs.showListTimes}
                        showOriginIcons={prefs.showListOriginIcons}
                        showClientName={prefs.showListClientName}
                        compact={isMobile}
                        selectionMode={selectionMode}
                        checked={Boolean(checkedIds[item.id])}
                        onToggleCheck={() => toggleCheckedId(item.id)}
                        accordionMode={isMobile}
                        expanded={isExpandedRow}
                        onSwipeDismiss={() =>
                          void handleQuickDismiss({
                            action: "dismiss",
                            itemId: item.id,
                            clientName: item.clientName,
                            clientSlug: item.clientSlug,
                            title: item.title,
                            draft: null,
                            account: item.sourceAccount,
                            threadId: item.sourceThreadId,
                            agentId: item.agentId,
                            channel: item.draftChannel ?? item.trackedChannel,
                            relatedIds: item.dedupeKeys,
                            loopId: item.loopId,
                            trackedKey: item.trackedKey,
                          })
                        }
                        onSwipeSnooze={() => void handleQuickSnoozeItem(item, 1)}
                        onRowVoicePress={
                          item.agentId || data?.orchestratorId
                            ? () => {
                                const voiceCtx = item.agentId
                                  ? undefined
                                  : buildEntryVoiceContext({
                                      kind: "item",
                                      id: item.id,
                                      item,
                                    });
                                openFloatingChat({
                                  agentId: item.agentId ?? data!.orchestratorId!,
                                  title: item.agentId
                                    ? item.title
                                    : data?.orchestratorName ?? "Orchestrator",
                                  clientName: item.clientName,
                                  fallbackStatus: item.agentId ? item.agentStatus : null,
                                  ...(voiceCtx ?? {}),
                                });
                              }
                            : undefined
                        }
                        theme={theme}
                        onPress={() => {
                          if (selectionMode) {
                            setDetailModalTarget({ kind: "item", item });
                            return;
                          }
                          setSelectedId(item.id);
                          if (isMobile) {
                            toggleMobileAccordionRow(item.id);
                          }
                        }}
                        onOpenContextMenu={() => setContextTarget({ kind: "item", item })}
                      />
                      {isExpandedRow ? (
                        <View style={{ paddingLeft: 4, paddingBottom: 4 }}>
                          <DecisionCard
                            item={item}
                            handedOffLabel={handedOff[item.id] ?? null}
                            theme={theme}
                            hostId={host.id}
                            layout={layout}
                            navigation={navigation}
                            showInlineDecisionButtons
                            prefs={effectivePrefs}
                            onRelay={handleSmartRelay}
                            onQuickDismiss={handleQuickDismiss}
                            onArchiveEmail={setArchiveEmailTarget}
                            onRetag={setRetagTarget}
                            onOpenChatModal={openFloatingChat}
                            onVoicePress={
                              item.agentId || data?.orchestratorId
                                ? () => {
                                    const voiceCtx = item.agentId
                                      ? undefined
                                      : buildEntryVoiceContext({
                                          kind: "item",
                                          id: item.id,
                                          item,
                                        });
                                    openFloatingChat({
                                      agentId: item.agentId ?? data!.orchestratorId!,
                                      title: item.agentId
                                        ? item.title
                                        : data?.orchestratorName ?? "Orchestrator",
                                      clientName: item.clientName,
                                      fallbackStatus: item.agentId ? item.agentStatus : null,
                                      ...(voiceCtx ?? {}),
                                    });
                                  }
                                : undefined
                            }
                            onOpenClient={(slug) =>
                              openScreen({ screenId: "client", params: { client: slug } })
                            }
                            onWake={handleWake}
                            onRequestArchive={setArchiveTarget}
                            waking={wakingId === item.id}
                          />
                        </View>
                      ) : null}
                    </View>
                  );
                }))}
                {!decideNowSegments && freshItems.length > cupSize ? (
                  <DeskButton
                    label={showAllRows ? "Show fewer" : "Show more"}
                    icon={showAllRows ? "ChevronUp" : "ChevronDown"}
                    theme={theme}
                    onPress={() => setShowAllRows((v) => !v)}
                  />
                ) : null}
                {staleItems.length > 0 ? (
                  <View style={{ gap: isMobile ? 4 : 4, marginTop: 6 }}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`${oldExpanded ? "Collapse" : "Expand"} older items`}
                      onPress={() => setOldExpanded((v) => !v)}
                      style={({ pressed }) => ({
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                        minHeight: 44,
                        paddingHorizontal: 4,
                        borderTopWidth: 1,
                        borderColor: theme.colors.border,
                        opacity: pressed ? 0.7 : 1,
                      })}
                    >
                      <Text
                        style={{
                          color: theme.colors.foregroundMuted,
                          fontSize: 12.5,
                          fontWeight: "600",
                        }}
                      >
                        Older than 2 weeks
                      </Text>
                      <Icon
                        name={oldExpanded ? "ChevronUp" : "ChevronDown"}
                        size={15}
                        color={theme.colors.foregroundMuted}
                      />
                    </Pressable>
                    {oldExpanded
                      ? staleItems.map((item) => {
                          const isExpandedRow =
                            isMobile && !selectionMode && expandedMobileId === item.id;
                          return (
                            <View key={item.id} style={{ gap: 6 }}>
                              <QueueRow
                                item={item}
                                selected={isMobile ? isExpandedRow : selectedItem?.id === item.id}
                                handedOff={Boolean(handedOff[item.id])}
                                hostId={host.id}
                                showTags={prefs.showListTags}
                                showTimes={prefs.showListTimes}
                                showOriginIcons={prefs.showListOriginIcons}
                                showClientName={prefs.showListClientName}
                                compact={isMobile}
                                selectionMode={selectionMode}
                                checked={Boolean(checkedIds[item.id])}
                                onToggleCheck={() => toggleCheckedId(item.id)}
                                accordionMode={isMobile}
                                expanded={isExpandedRow}
                                theme={theme}
                                onPress={() => {
                                  if (selectionMode) {
                                    toggleCheckedId(item.id);
                                    return;
                                  }
                                  setSelectedId(item.id);
                                  if (isMobile) {
                                    setExpandedMobileId(
                                      expandedMobileId === item.id ? null : item.id,
                                    );
                                  }
                                }}
                                onOpenContextMenu={() => setContextTarget({ kind: "item", item })}
                              />
                              {isExpandedRow ? (
                                <View style={{ paddingLeft: 4, paddingBottom: 4 }}>
                                  <DecisionCard
                                    item={item}
                                    handedOffLabel={handedOff[item.id] ?? null}
                                    theme={theme}
                                    hostId={host.id}
                                    layout={layout}
                                    navigation={navigation}
                                    showInlineDecisionButtons
                                    prefs={effectivePrefs}
                                    onRelay={handleSmartRelay}
                                    onQuickDismiss={handleQuickDismiss}
                                    onArchiveEmail={setArchiveEmailTarget}
                                    onRetag={setRetagTarget}
                                    onOpenChatModal={openFloatingChat}
                                    onVoicePress={
                                      item.agentId || data?.orchestratorId
                                        ? () => {
                                            const voiceCtx = item.agentId
                                              ? undefined
                                              : buildEntryVoiceContext({
                                                  kind: "item",
                                                  id: item.id,
                                                  item,
                                                });
                                            openFloatingChat({
                                              agentId: item.agentId ?? data!.orchestratorId!,
                                              title: item.agentId
                                                ? item.title
                                                : data?.orchestratorName ?? "Orchestrator",
                                              clientName: item.clientName,
                                              fallbackStatus: item.agentId
                                                ? item.agentStatus
                                                : null,
                                              ...(voiceCtx ?? {}),
                                            });
                                          }
                                        : undefined
                                    }
                                    onOpenClient={(slug) =>
                                      openScreen({ screenId: "client", params: { client: slug } })
                                    }
                                    onWake={handleWake}
                                    onRequestArchive={setArchiveTarget}
                                    waking={wakingId === item.id}
                                  />
                                </View>
                              ) : null}
                            </View>
                          );
                        })
                      : null}
                  </View>
                ) : null}

                {/* Quiet drawers on Decide now: background threads and River items never tempt polling */}
                {section === "needs-you" && movingQuietlyTotal > 0 ? (
                  <QuietDrawer
                    title="Moving quietly"
                    hint=""
                    dotColor={
                      movingQuietlyWorking.length > 0
                        ? theme.colors.statusSuccess
                        : theme.colors.foregroundMuted
                    }
                    expanded={movingQuietlyExpanded}
                    onToggle={() => setMovingQuietlyExpanded((v) => !v)}
                    rows={[...movingQuietlyWorking.slice(0, 4), ...movingQuietlyWaiting.slice(0, 4)].map(
                      (qItem) => ({
                        id: qItem.id,
                        title: qItem.title,
                        meta: `${qItem.clientName}${qItem.stateLabel ? ` · ${qItem.stateLabel}` : ""}`,
                        tag:
                          qItem.bucket === "working"
                            ? "In progress"
                            : qItem.snoozedUntil
                              ? "Snoozed"
                              : "Waiting",
                        tagColor:
                          qItem.bucket === "working"
                            ? theme.colors.statusSuccess
                            : theme.colors.foregroundMuted,
                        onPress: () => {
                          setSection(qItem.bucket === "working" ? "working" : "waiting");
                          setSelectedId(qItem.id);
                        },
                      }),
                    )}
                    theme={theme}
                  />
                ) : null}
                {riverItems.length > 0 ? (
                  <QuietDrawer
                    title="Flowing by"
                    hint="Clears on its own after 3 days"
                    dotColor={theme.colors.foregroundMuted}
                    expanded={riverExpanded}
                    onToggle={() => setRiverExpanded((v) => !v)}
                    rows={riverItems.slice(0, 8).map((rItem) => ({
                      id: rItem.id,
                      title: rItem.title,
                      meta: rItem.clientName,
                      tag: rItem.loopState === "parked-until" || rItem.bucket === "parked" ? "Parked" : "FYI",
                      tagColor: theme.colors.foregroundMuted,
                      onPress: () => {
                        if (isMobile) setDetailModalTarget({ kind: "item", item: rItem });
                        else setSelectedId(rItem.id);
                      },
                    }))}
                    theme={theme}
                  />
                ) : null}
              </View>

              {!isMobile ? (
                <ResizableSplitter
                  value={effectiveQueueW}
                  min={220}
                  max={520}
                  defaultValue={340}
                  theme={theme}
                  accessibilityLabel="Resize queue sidebar"
                  onChange={setQueueWidth}
                  onCommit={(w) => void patchPrefs({ queuePaneWidth: w })}
                />
              ) : null}

              {!isMobile && selectedItem ? (
                <View style={{ flex: 1, minWidth: 300 }}>
                  <DecisionCard
                    item={selectedItem}
                    handedOffLabel={handedOff[selectedItem.id] ?? null}
                    theme={theme}
                    hostId={host.id}
                    layout={layout}
                    navigation={navigation}
                    showInlineDecisionButtons
                    prefs={effectivePrefs}
                    chatDocked={canDockThirdCol}
                    onRelay={handleSmartRelay}
                    onQuickDismiss={handleQuickDismiss}
                    onArchiveEmail={setArchiveEmailTarget}
                    onRetag={setRetagTarget}
                    onOpenChatModal={openFloatingChat}
                    onOpenClient={(slug) =>
                      openScreen({ screenId: "client", params: { client: slug } })
                    }
                    onWake={handleWake}
                    onRequestArchive={setArchiveTarget}
                    waking={wakingId === selectedItem.id}
                  />
                </View>
              ) : null}

              {canDockThirdCol && activeDockedChat ? (
                <>
                  <ResizableSplitter
                    value={effectiveChatW}
                    min={280}
                    max={520}
                    defaultValue={380}
                    invertDelta
                    theme={theme}
                    accessibilityLabel="Resize live chat column"
                    onChange={setChatWidth}
                    onCommit={(w) => void patchPrefs({ chatPaneWidth: w })}
                  />
                  <DockedChatColumn
                    agentId={activeDockedChat.agentId}
                    title={activeDockedChat.title}
                    clientName={activeDockedChat.clientName}
                    fallbackStatus={activeDockedChat.fallbackStatus}
                    hostId={host.id}
                    width={effectiveChatW}
                    theme={theme}
                    navigation={navigation}
                    suspendedByModal={Boolean(
                      chatModalTarget &&
                        !chatMinimized &&
                        activeDockedChat.agentId &&
                        chatModalTarget.agentId === activeDockedChat.agentId,
                    )}
                    onDockBack={() => {
                      setChatModalTarget(null);
                      setChatMinimized(false);
                    }}
                    onPopOutModal={() => {
                      if (activeDockedChat.agentId) {
                        openFloatingChat({
                          agentId: activeDockedChat.agentId,
                          title: activeDockedChat.title,
                          clientName: activeDockedChat.clientName,
                          fallbackStatus: activeDockedChat.fallbackStatus,
                        });
                      }
                    }}
                    onSwitchInline={() => switchChatPlacement("inline")}
                  />
                </>
              ) : null}
            </View>
          )
        ) : null}
      </ScrollView>

      {/* Sticky mobile bottom thumb-reach bar (Needs you Split) */}
      {showMobileDecisionThumbBar && selectedItem ? (
        <View
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            bottom: 0,
            paddingHorizontal: 8,
            paddingTop: 7,
            paddingBottom: 14,
            backgroundColor: theme.colors.surface1,
            borderTopWidth: 1,
            borderColor: theme.colors.border,
            flexDirection: "row",
            gap: 6,
          }}
        >
          {selectedItemWorking ? (
            <DeskButton
              label="Working..."
              icon="Loader"
              primary
              compact
              disabled
              fullWidth
              theme={theme}
              onPress={() => {}}
            />
          ) : itemNeedsApproval(selectedItem) ? (
            <DeskButton
              label={selectedItem.approveLabel ?? "Approve"}
              icon="Check"
              primary
              compact
              fullWidth
              theme={theme}
              onPress={() =>
                setRelayTarget({
                  action: selectedItem.draft ? "approve_wait" : "approve",
                  itemId: selectedItem.id,
                  clientName: selectedItem.clientName,
                  clientSlug: selectedItem.clientSlug,
                  title: selectedItem.title,
                  draft: selectedItem.draft,
                  account: selectedItem.sourceAccount,
                  threadId: selectedItem.sourceThreadId,
                  draftId: selectedItem.draftId,
                  agentId: selectedItem.agentId,
                  channel: selectedItem.draftChannel ?? selectedItem.trackedChannel,
                  hasDraft: Boolean(selectedItem.draft),
                })
              }
            />
          ) : selectedItem.sourceAccount && selectedItem.sourceThreadId ? (
            <DeskButton
              label="Archive"
              icon="Archive"
              primary
              compact
              fullWidth
              theme={theme}
              onPress={() =>
                setArchiveEmailTarget({
                  itemId: selectedItem.id,
                  clientName: selectedItem.clientName,
                  clientSlug: selectedItem.clientSlug,
                  title: selectedItem.title,
                  account: selectedItem.sourceAccount!,
                  threadId: selectedItem.sourceThreadId!,
                  agentId: selectedItem.agentId,
                })
              }
            />
          ) : selectedItem.agentId && navigation?.openAgent ? (
            <DeskButton
              label="Open"
              icon="ArrowUpRight"
              primary
              compact
              fullWidth
              theme={theme}
              onPress={() =>
                navigation.openAgent!({
                  agentId: selectedItem.agentId!,
                  serverId: host.id,
                  ...(navigation.supportsFocusHost ? { focusHost: true } : {}),
                })
              }
            />
          ) : (
            <DeskButton
              label="Done"
              icon="CheckCircle2"
              primary
              compact
              fullWidth
              theme={theme}
              onPress={() =>
                void handleQuickDismiss({
                  action: "dismiss",
                  itemId: selectedItem.id,
                  clientName: selectedItem.clientName,
                  clientSlug: selectedItem.clientSlug,
                  title: selectedItem.title,
                  draft: null,
                  account: selectedItem.sourceAccount,
                  threadId: selectedItem.sourceThreadId,
                  agentId: selectedItem.agentId,
                  channel: selectedItem.draftChannel ?? selectedItem.trackedChannel,
                  relatedIds: selectedItem.dedupeKeys,
                  loopId: selectedItem.loopId,
                  trackedKey: selectedItem.trackedKey,
                })
              }
            />
          )}
          <DeskButton
            label="Edit"
            icon="Pencil"
            compact
            fullWidth
            theme={theme}
            onPress={() =>
              setRelayTarget({
                action: "edit",
                itemId: selectedItem.id,
                clientName: selectedItem.clientName,
                clientSlug: selectedItem.clientSlug,
                title: selectedItem.title,
                draft: selectedItem.draft,
                account: selectedItem.sourceAccount,
                threadId: selectedItem.sourceThreadId,
                draftId: selectedItem.draftId,
                agentId: selectedItem.agentId,
                channel: selectedItem.draftChannel ?? selectedItem.trackedChannel,
                hasDraft: Boolean(selectedItem.draft),
                relatedIds: selectedItem.dedupeKeys,
                loopId: selectedItem.loopId,
                trackedKey: selectedItem.trackedKey,
              })
            }
          />
          <DeskButton
            label={selectedItem.dismissLabel ?? "Dismiss"}
            icon="X"
            compact
            fullWidth
            theme={theme}
            onPress={() =>
              void handleQuickDismiss({
                action: "dismiss",
                itemId: selectedItem.id,
                clientName: selectedItem.clientName,
                clientSlug: selectedItem.clientSlug,
                title: selectedItem.title,
                draft: null,
                account: selectedItem.sourceAccount,
                threadId: selectedItem.sourceThreadId,
                agentId: selectedItem.agentId,
                channel: selectedItem.draftChannel ?? selectedItem.trackedChannel,
                relatedIds: selectedItem.dedupeKeys,
                loopId: selectedItem.loopId,
                trackedKey: selectedItem.trackedKey,
              })
            }
          />
          {selectedItem.agentId || data?.orchestratorId ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Voice reply and live chat"
              onPress={() => {
                const voiceCtx = selectedItem.agentId
                  ? undefined
                  : buildEntryVoiceContext({ kind: "item", id: selectedItem.id, item: selectedItem });
                openFloatingChat({
                  agentId: selectedItem.agentId ?? data!.orchestratorId!,
                  title: selectedItem.agentId
                    ? selectedItem.title
                    : data?.orchestratorName ?? "Orchestrator",
                  clientName: selectedItem.clientName,
                  fallbackStatus: selectedItem.agentId ? selectedItem.agentStatus : null,
                  ...(voiceCtx ?? {}),
                });
              }}
              style={({ pressed }) => ({
                width: 44,
                minHeight: 42,
                borderRadius: 11,
                backgroundColor: selectedItemWorking ? theme.colors.accent : theme.colors.surface2,
                borderWidth: selectedItemWorking ? 0 : 1,
                borderColor: theme.colors.border,
                alignItems: "center",
                justifyContent: "center",
                opacity: pressed ? 0.8 : 1,
                transform: [{ scale: pressed ? 0.96 : 1 }],
              })}
            >
              <Icon
                name="Mic"
                size={17}
                color={selectedItemWorking ? "#FFFFFF" : theme.colors.accent}
              />
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {/* Sticky mobile bottom thumb-reach bar (Unified Inbox Split) */}
      {showMobileInboxThumbBar && selectedInbox ? (
        <View
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            bottom: 0,
            paddingHorizontal: 8,
            paddingTop: 7,
            paddingBottom: 14,
            backgroundColor: theme.colors.surface1,
            borderTopWidth: 1,
            borderColor: theme.colors.border,
            flexDirection: "row",
            gap: 6,
          }}
        >
          {selectedInbox.draft ? (
            <DeskButton
              label={selectedInboxWorking ? "Working..." : "Approve"}
              icon={selectedInboxWorking ? "Loader" : "Check"}
              primary
              compact
              disabled={selectedInboxWorking}
              fullWidth
              theme={theme}
              onPress={() =>
                setRelayTarget({
                  action: "approve_wait",
                  itemId: selectedInbox.id,
                  clientName: selectedInbox.clientName,
                  clientSlug: selectedInbox.clientSlug,
                  title: selectedInbox.subject,
                  draft: selectedInbox.draft?.bodyText ?? null,
                  account: selectedInbox.account,
                  threadId: selectedInbox.threadId,
                  draftId: selectedInbox.draft?.id,
                  agentId: selectedInbox.linkedAgentId,
                  channel: selectedInbox.channel,
                  hasDraft: true,
                })
              }
            />
          ) : (
            <DeskButton
              label="Start"
              icon="Sparkles"
              primary
              compact
              fullWidth
              theme={theme}
              onPress={() =>
                setStartSeed({
                  itemId: selectedInbox.id,
                  clientName: selectedInbox.clientName,
                  clientSlug: selectedInbox.clientSlug,
                  title: selectedInbox.subject,
                  note: `Handle incoming ${selectedInbox.channel} from ${selectedInbox.fromName}: ${selectedInbox.snippet}`,
                  account: selectedInbox.account,
                  threadId: selectedInbox.threadId,
                  channel: selectedInbox.channel,
                })
              }
            />
          )}
          <DeskButton
            label={selectedInbox.draft ? "Edit" : "Draft"}
            icon="Pencil"
            compact
            fullWidth
            theme={theme}
            onPress={() =>
              setRelayTarget({
                action: selectedInbox.draft ? "edit" : "draft_reply",
                itemId: selectedInbox.id,
                clientName: selectedInbox.clientName,
                clientSlug: selectedInbox.clientSlug,
                title: selectedInbox.subject,
                draft: selectedInbox.draft?.bodyText ?? null,
                account: selectedInbox.account,
                threadId: selectedInbox.threadId,
                draftId: selectedInbox.draft?.id,
                agentId: selectedInbox.linkedAgentId,
                channel: selectedInbox.channel,
                hasDraft: Boolean(selectedInbox.draft),
              })
            }
          />
          <DeskButton
            label="Dismiss"
            icon="X"
            compact
            fullWidth
            theme={theme}
            onPress={() =>
              void handleQuickDismiss({
                action: "dismiss",
                itemId: selectedInbox.id,
                clientName: selectedInbox.clientName,
                clientSlug: selectedInbox.clientSlug,
                title: selectedInbox.subject,
                draft: null,
                account: selectedInbox.account,
                threadId: selectedInbox.threadId,
                channel: selectedInbox.channel,
              })
            }
          />
          {selectedInbox.linkedAgentId || data?.orchestratorId ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Voice reply and live chat"
              onPress={() => {
                const voiceCtx = selectedInbox.linkedAgentId
                  ? undefined
                  : buildEntryVoiceContext({
                      kind: "inbox",
                      id: selectedInbox.id,
                      message: selectedInbox,
                    });
                openFloatingChat({
                  agentId: selectedInbox.linkedAgentId ?? data!.orchestratorId!,
                  title: selectedInbox.linkedAgentId
                    ? selectedInbox.subject
                    : data?.orchestratorName ?? "Orchestrator",
                  clientName: selectedInbox.clientName,
                  fallbackStatus: null,
                  ...(voiceCtx ?? {}),
                });
              }}
              style={({ pressed }) => ({
                width: 44,
                minHeight: 42,
                borderRadius: 11,
                backgroundColor: selectedInboxWorking ? theme.colors.accent : theme.colors.surface2,
                borderWidth: selectedInboxWorking ? 0 : 1,
                borderColor: theme.colors.border,
                alignItems: "center",
                justifyContent: "center",
                opacity: pressed ? 0.8 : 1,
                transform: [{ scale: pressed ? 0.96 : 1 }],
              })}
            >
              <Icon
                name="Mic"
                size={17}
                color={selectedInboxWorking ? "#FFFFFF" : theme.colors.accent}
              />
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {/* Sticky mobile bottom thumb-reach dock (Deck mode: Next | Archive | Voice | Approve without swiping) */}
      {showMobileDeckThumbBar && activeDeckEntry ? (
        <View
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            bottom: 0,
            paddingHorizontal: 8,
            paddingTop: 7,
            paddingBottom: 14,
            backgroundColor: theme.colors.surface1,
            borderTopWidth: 1,
            borderColor: theme.colors.border,
            flexDirection: "row",
            gap: 6,
          }}
        >
          <DeskButton
            label="Next"
            icon="SkipForward"
            compact
            fullWidth
            theme={theme}
            onPress={() =>
              setDeckSkippedIds((prev) =>
                prev.includes(activeDeckEntry.id) ? prev : [...prev, activeDeckEntry.id],
              )
            }
          />
          <DeskButton
            label={
              (activeDeckEntry.kind === "item" &&
                activeDeckEntry.item.sourceAccount &&
                activeDeckEntry.item.sourceThreadId) ||
              (activeDeckEntry.kind === "inbox" &&
                activeDeckEntry.message.channel === "gmail" &&
                activeDeckEntry.message.account &&
                activeDeckEntry.message.threadId)
                ? "Archive"
                : "Dismiss"
            }
            icon="Archive"
            compact
            fullWidth
            theme={theme}
            onPress={() => {
              if (activeDeckEntry.kind === "item") {
                const it = activeDeckEntry.item;
                if (it.sourceAccount && it.sourceThreadId) {
                  setArchiveEmailTarget({
                    itemId: it.id,
                    clientName: it.clientName,
                    clientSlug: it.clientSlug,
                    title: it.title,
                    account: it.sourceAccount,
                    threadId: it.sourceThreadId,
                    agentId: it.agentId,
                  });
                } else {
                  void handleQuickDismiss({
                    action: "dismiss",
                    itemId: it.id,
                    clientName: it.clientName,
                    clientSlug: it.clientSlug,
                    title: it.title,
                    draft: null,
                    agentId: it.agentId,
                    threadId: it.sourceThreadId,
                    channel: it.draftChannel ?? it.trackedChannel,
                    relatedIds: it.dedupeKeys,
                    loopId: it.loopId,
                    trackedKey: it.trackedKey,
                  });
                }
              } else {
                const m = activeDeckEntry.message;
                if (m.channel === "gmail" && m.account && m.threadId) {
                  setArchiveEmailTarget({
                    itemId: m.id,
                    clientName: m.clientName,
                    clientSlug: m.clientSlug,
                    title: m.subject,
                    account: m.account,
                    threadId: m.threadId,
                    agentId: m.linkedAgentId,
                  });
                } else {
                  void handleQuickDismiss({
                    action: "dismiss",
                    itemId: m.id,
                    clientName: m.clientName,
                    clientSlug: m.clientSlug,
                    title: m.subject,
                    draft: null,
                    account: m.account,
                    threadId: m.threadId,
                    channel: m.channel,
                  });
                }
              }
            }}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Voice reply and live chat"
            onPress={() => {
              const targetAgentId = activeDeckAgentId ?? data?.orchestratorId ?? null;
              if (targetAgentId) {
                const voiceCtx = activeDeckAgentId
                  ? undefined
                  : buildEntryVoiceContext(activeDeckEntry);
                openFloatingChat({
                  agentId: targetAgentId,
                  title: activeDeckAgentId
                    ? activeDeckEntry.kind === "item"
                      ? activeDeckEntry.item.title
                      : activeDeckEntry.message.subject
                    : data?.orchestratorName ?? "Orchestrator",
                  clientName:
                    activeDeckEntry.kind === "item"
                      ? activeDeckEntry.item.clientName
                      : activeDeckEntry.message.clientName,
                  fallbackStatus:
                    activeDeckEntry.kind === "item" && activeDeckAgentId
                      ? activeDeckEntry.item.agentStatus
                      : null,
                  ...(voiceCtx ?? {}),
                });
              } else {
                shortcutEditActive();
              }
            }}
            style={({ pressed }) => ({
              width: 46,
              minHeight: 42,
              borderRadius: 11,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: activeDeckWorking ? theme.colors.accent : theme.colors.surface2,
              borderWidth: 1,
              borderColor: theme.colors.accent,
              opacity: pressed ? 0.82 : 1,
              transform: [{ scale: pressed ? 0.97 : 1 }],
            })}
          >
            <Icon
              name="Mic"
              size={17}
              color={activeDeckWorking ? "#FFFFFF" : theme.colors.accent}
            />
          </Pressable>
          <DeskButton
            label={
              activeDeckWorking
                ? "Working"
                : activeDeckEntry.kind === "item" || activeDeckEntry.message.draft
                  ? "Approve"
                  : "Start"
            }
            icon={
              activeDeckWorking
                ? "Loader"
                : activeDeckEntry.kind === "item" || activeDeckEntry.message.draft
                  ? "Check"
                  : "Sparkles"
            }
            primary
            compact
            disabled={activeDeckWorking}
            fullWidth
            theme={theme}
            onPress={() => shortcutApproveActive()}
          />
        </View>
      ) : null}

      {/* === MODALS === */}
      <RelaySheetModal
        target={relayTarget}
        orchestratorName={data?.orchestratorName ?? null}
        theme={theme}
        sending={relaying}
        onClose={() => setRelayTarget(null)}
        onSubmit={handleRelaySend}
      />

      <ArchiveEmailModal
        target={archiveEmailTarget}
        orchestratorName={data?.orchestratorName ?? null}
        theme={theme}
        sending={relaying}
        onClose={() => setArchiveEmailTarget(null)}
        onSubmit={handleRelaySend}
      />

      <RetagClientModal
        target={retagTarget}
        clients={data?.clients ?? []}
        theme={theme}
        saving={retagging}
        onClose={() => setRetagTarget(null)}
        onSave={handleRetag}
      />

      <ClientFilterModal
        open={clientsModalOpen}
        clients={data?.clients ?? []}
        selectedSlug={clientFilter}
        theme={theme}
        onClose={() => setClientsModalOpen(false)}
        onSelectFilter={setClientFilter}
        onOpenSpace={(slug) => openScreen({ screenId: "client", params: { client: slug } })}
      />

      <CustomizeViewModal
        open={customizeOpen}
        theme={theme}
        onClose={() => setCustomizeOpen(false)}
      />

      <ThreadChatModal
        target={chatModalTarget}
        hostId={host.id}
        theme={theme}
        layout={layout}
        navigation={navigation}
        wide={prefs.chatModalWide}
        minimized={chatMinimized}
        onToggleWide={() => void patchPrefs({ chatModalWide: !prefs.chatModalWide })}
        onMinimizedChange={setChatMinimized}
        onClose={() => {
          setChatModalTarget(null);
          setChatMinimized(false);
        }}
      />

      <ShortcutsHelpModal
        open={shortcutsOpen}
        enabled={prefs.enableKeyboardShortcuts}
        theme={theme}
        onToggleEnabled={() =>
          void patchPrefs({ enableKeyboardShortcuts: !prefs.enableKeyboardShortcuts })
        }
        onClose={() => setShortcutsOpen(false)}
      />

      <ItemActionMenuModal
        target={contextTarget}
        hostId={host.id}
        theme={theme}
        navigation={navigation}
        onClose={() => setContextTarget(null)}
        onApprove={handleSmartRelay}
        onEdit={setRelayTarget}
        onArchiveEmail={setArchiveEmailTarget}
        onRetag={setRetagTarget}
        onOpenChatModal={openFloatingChat}
        onWake={handleWake}
        onStartTask={setStartSeed}
        onOpenClient={(slug) => openScreen({ screenId: "client", params: { client: slug } })}
        onArchiveAgent={setArchiveTarget}
        onDismiss={handleQuickDismiss}
      />

      <DetailFocusModal
        target={detailModalTarget}
        handedOffLabel={
          detailModalTarget
            ? handedOff[
                detailModalTarget.kind === "item"
                  ? detailModalTarget.item.id
                  : detailModalTarget.message.id
              ] ?? null
            : null
        }
        theme={theme}
        hostId={host.id}
        layout={layout}
        navigation={navigation}
        prefs={effectivePrefs}
        waking={
          detailModalTarget?.kind === "item" && wakingId === detailModalTarget.item.id
        }
        onClose={() => setDetailModalTarget(null)}
        onRelay={handleSmartRelay}
        onQuickDismiss={handleQuickDismiss}
        onArchiveEmail={setArchiveEmailTarget}
        onRetag={setRetagTarget}
        onOpenClient={(slug) => openScreen({ screenId: "client", params: { client: slug } })}
        onWake={handleWake}
        onStartTask={setStartSeed}
        onRequestArchive={setArchiveTarget}
        onOpenChatModal={openFloatingChat}
      />

      <StartTaskModal
        seed={startSeed}
        clients={data?.clients ?? []}
        orchestratorName={data?.orchestratorName ?? null}
        theme={theme}
        sending={relaying}
        onClose={() => setStartSeed(null)}
        onSubmit={handleRelaySend}
      />

      <ArchiveConfirmModal
        item={archiveTarget}
        theme={theme}
        archiving={archiving}
        onClose={() => setArchiveTarget(null)}
        onConfirm={handleConfirmArchive}
      />

      <Modal
        open={viewPickerOpen}
        onOpenChange={(open) => {
          if (!open) setViewPickerOpen(false);
        }}
        title="Switch view"
        icon={<Icon name="LayoutGrid" size={16} color={theme.colors.accent} />}
      >
        <Modal.Content>
          <View style={{ gap: 8 }}>
            {VIEW_MODES.map((m) => {
              const active = viewMode === m.id;
              const title = m.id === "split" ? "List (accordion)" : m.label;
              const hint =
                m.id === "split"
                  ? "Scan rows first, tap any row to expand inline"
                  : m.id === "deck"
                    ? "One card at a time with swipe triage"
                    : m.id === "kanban"
                      ? "All live lanes side by side"
                      : m.id === "grid"
                        ? "Compact visual card grid"
                        : "Spatial board grouped by client";
              return (
                <Pressable
                  key={m.id}
                  accessibilityRole="button"
                  accessibilityLabel={`Switch to ${title}`}
                  onPress={() => {
                    switchViewMode(m.id);
                    setViewPickerOpen(false);
                  }}
                  style={({ pressed }) => ({
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 10,
                    minHeight: 48,
                    paddingHorizontal: 12,
                    paddingVertical: 10,
                    borderRadius: 11,
                    backgroundColor: active ? theme.colors.surface2 : theme.colors.surface1,
                    borderWidth: 1,
                    borderColor: active ? theme.colors.accent : theme.colors.border,
                    opacity: pressed ? 0.85 : 1,
                  })}
                >
                  <Icon
                    name={m.icon}
                    size={16}
                    color={active ? theme.colors.accent : theme.colors.foregroundMuted}
                  />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text
                      style={{
                        color: theme.colors.foreground,
                        fontSize: 14.5,
                        fontWeight: active ? "700" : "600",
                      }}
                    >
                      {title}
                    </Text>
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
                      {hint}
                    </Text>
                  </View>
                  {active ? <Icon name="Check" size={16} color={theme.colors.accent} /> : null}
                </Pressable>
              );
            })}
          </View>
        </Modal.Content>
      </Modal>

      <Modal
        open={definitionsOpen}
        onOpenChange={(open) => {
          if (!open) setDefinitionsOpen(false);
        }}
        title="What each section means"
        icon={<Icon name="HelpCircle" size={16} color={theme.colors.accent} />}
      >
        <Modal.Content>
          <View style={{ gap: 10 }}>
            {[
              {
                term: "Decide now",
                desc: "Drafts to approve, deadlines, and blockers. Never expires on its own.",
              },
              {
                term: "Park for later",
                desc: "Save an idea for later. Unused ideas clear after 3 days.",
              },
              {
                term: "Moving quietly",
                desc: "Agents that are running and threads waiting on someone else.",
              },
              {
                term: "Flowing by",
                desc: "Radar findings, FYIs, and parked ideas. Clears after 3 days with no activity.",
              },
              {
                term: "Briefs",
                desc: "Summaries of today, tomorrow, and the next two weeks.",
              },
              {
                term: "Inbox",
                desc: "Messages from Gmail, WhatsApp, Slack, and iMessage.",
              },
              {
                term: "Follow-ups",
                desc: "Promises you made and client asks you are tracking.",
              },
              {
                term: "Calendar",
                desc: "The next seven days, with due items and meeting holds.",
              },
            ].map((row) => (
              <View key={row.term} style={{ gap: 2 }}>
                <Text style={{ color: theme.colors.foreground, fontSize: 13.5, fontWeight: "700" }}>
                  {row.term}
                </Text>
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12.5, lineHeight: 18 }}>
                  {row.desc}
                </Text>
              </View>
            ))}
          </View>
        </Modal.Content>
      </Modal>
      <ParkIdeaModal
        open={parkOpen}
        clients={data?.clients ?? []}
        theme={theme}
        saving={parkingIdea}
        onClose={() => setParkOpen(false)}
        onSubmit={handleParkIdeaSubmit}
      />
    </View>
  );
}
