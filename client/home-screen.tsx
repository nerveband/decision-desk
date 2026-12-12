import {
  useActionHandler,
  useActionScope,
  type PluginScreenProps,
} from "@getpaseo/plugin/client";
import { Icon, ScrollView, TextInput, copyText, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Platform,
  Pressable,
  Text,
  View,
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
import { itemNeedsApproval } from "../shared/thread-actions";
import {
  ArchiveConfirmModal,
  BriefSummaryCard,
  CalendarProposalCard,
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
  formatRelativeAge,
  greetingForHour,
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
  RetagClientModal,
  type ArchiveEmailTarget,
  type RetagTarget,
} from "./modals";
import { ContextTriggerBox, WorkingPulseIndicator } from "./motion";
import { SpatialCanvasView, type CanvasCardEntry } from "./views/canvas-view";
import { BentoGridView, type GridCardEntry } from "./views/grid-view";
import { KanbanBoardView } from "./views/kanban-view";
import {
  TriageDeckView,
  buildEntryVoiceContext,
  type DeckCardEntry,
} from "./views/triage-deck";

const MAX_DEFAULT_ROWS = 12;

function mobileGreetingForHour(): string {
  const h = new Date().getHours();
  if (h < 12) return "Morning";
  if (h < 17) return "Afternoon";
  return "Evening";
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
              fontWeight: selected ? "600" : "500",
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
    retagClient,
    saveCanvasLayout,
    syncFeeds,
    wakeAgent,
    archiveAgentConfirmed,
  } = useDeskActions();

  const initialSection = (params.section as DeskSection | undefined) ?? prefs.defaultSection;
  const [section, setSection] = useState<DeskSection>(initialSection);
  const [viewMode, setViewMode] = useState<DeskViewMode>(prefs.viewMode);
  const [chatPlacement, setChatPlacement] = useState<ChatPlacement>(prefs.chatPlacement);
  const [queueWidth, setQueueWidth] = useState<number>(prefs.queuePaneWidth);
  const [chatWidth, setChatWidth] = useState<number>(prefs.chatPaneWidth);
  const [showMediumSidebar, setShowMediumSidebar] = useState<boolean>(prefs.showMediumSidebar);

  const [clientFilter, setClientFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [inboxChannelFilter, setInboxChannelFilter] = useState<"all" | "drafts" | InboxChannel>(
    "all",
  );
  const [showFyi, setShowFyi] = useState<boolean>(!prefs.hideFyiInbox);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedInboxId, setSelectedInboxId] = useState<string | null>(null);
  const [showAllRows, setShowAllRows] = useState(false);
  const [mediumListOpen, setMediumListOpen] = useState(false);
  const [containerWidth, setContainerWidth] = useState(0);

  const [relayTarget, setRelayTarget] = useState<RelayTarget | null>(null);
  const [archiveEmailTarget, setArchiveEmailTarget] = useState<ArchiveEmailTarget | null>(null);
  const [retagTarget, setRetagTarget] = useState<RetagTarget | null>(null);
  const [chatModalTarget, setChatModalTarget] = useState<ChatModalTarget | null>(null);
  const [chatMinimized, setChatMinimized] = useState(false);
  const [contextTarget, setContextTarget] = useState<ContextMenuTarget | null>(null);
  const [detailModalTarget, setDetailModalTarget] = useState<ContextMenuTarget | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [activeDeckEntry, setActiveDeckEntry] = useState<DeckCardEntry | null>(null);
  const [deckSkippedIds, setDeckSkippedIds] = useState<string[]>([]);
  const [isTypingInInput, setIsTypingInInput] = useState(false);
  const [gestureLocked, setGestureLocked] = useState(false);
  const [mobileDeckFiltersOpen, setMobileDeckFiltersOpen] = useState(false);
  const outerScrollRef = useRef<NativeScrollView | null>(null);

  const [clientsModalOpen, setClientsModalOpen] = useState(false);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [relaying, setRelaying] = useState(false);
  const [retagging, setRetagging] = useState(false);
  const [handedOff, setHandedOff] = useState<Record<string, string>>({});
  const [clearedKeys, setClearedKeys] = useState<Record<string, true>>({});
  const [showHandled, setShowHandled] = useState(false);
  const refreshTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const searchInputRef = useRef<NativeTextInput | null>(null);

  const openFloatingChat = (target: ChatModalTarget) => {
    setChatModalTarget(target);
    setChatMinimized(false);
  };

  const [startSeed, setStartSeed] = useState<StartTaskSeed | null>(null);
  const [syncing, setSyncing] = useState(false);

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
    };
  }, []);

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
  }, [section, clientFilter, inboxChannelFilter, searchQuery, viewMode]);

  useEffect(() => {
    setDeckSkippedIds([]);
  }, [section, clientFilter]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const isItemCleared = (i: DeskItem): boolean => {
    if (showHandled) return false;
    return Boolean(
      clearedKeys[i.id.toLowerCase()] ||
        (i.sourceThreadId && clearedKeys[i.sourceThreadId.toLowerCase()]) ||
        (i.draftId && clearedKeys[i.draftId.toLowerCase()]),
    );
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

  // Unified entries feed for Deck / Grid / Canvas views based on active section
  const boardEntries = useMemo<(DeckCardEntry & GridCardEntry & CanvasCardEntry)[]>(() => {
    if (section === "inbox") {
      return filteredInbox.map((message) => ({ kind: "inbox", id: message.id, message }));
    }
    return filteredItems.map((item) => ({ kind: "item", id: item.id, item }));
  }, [section, filteredInbox, filteredItems]);

  const selectedItem = useMemo(() => {
    if (filteredItems.length === 0) return null;
    return filteredItems.find((i) => i.id === selectedId) ?? filteredItems[0];
  }, [filteredItems, selectedId]);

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

  const visibleRows = showAllRows ? filteredItems : filteredItems.slice(0, MAX_DEFAULT_ROWS);
  const visibleInboxRows = showAllRows ? filteredInbox : filteredInbox.slice(0, MAX_DEFAULT_ROWS);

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

  async function handleRelaySend(payload: RelayPayload) {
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

      const clearsQueue =
        payload.action === "approve_close" ||
        payload.action === "approve_wait" ||
        payload.action === "approve" ||
        payload.action === "archive_email" ||
        payload.action === "dismiss";
      if (clearsQueue) {
        const nextCleared: Record<string, true> = {};
        for (const k of [payload.itemId, payload.threadId, payload.draftId]) {
          if (k && k.trim()) nextCleared[k.trim().toLowerCase()] = true;
        }
        setClearedKeys((prev) => ({ ...prev, ...nextCleared }));
      }

      setRelayTarget(null);
      setArchiveEmailTarget(null);
      setStartSeed(null);
      toast.show(
        clearsQueue
          ? `Sent to ${res.orchestratorName ?? "orchestrator"} · cleared from queue`
          : `Sent to ${res.orchestratorName ?? "orchestrator"}`,
        { variant: "success" },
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

  async function handleSyncPress() {
    setSyncing(true);
    try {
      if (data?.sources.canRefreshNow) {
        const res = await syncFeeds(true);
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
  const liveNeedsCount = (data?.items ?? []).filter(
    (i) => i.bucket === "needs-you" && !isItemCleared(i),
  ).length;
  const liveInboxCount = (data?.inboxMessages ?? []).filter(
    (m) => (m.bucket !== "fyi" || Boolean(m.draft)) && !isInboxCleared(m),
  ).length;

  const sectionPills: { id: DeskSection; label: string; count: number }[] = [
    { id: "needs-you", label: "Needs you", count: data ? liveNeedsCount : 0 },
    { id: "inbox", label: "Inbox", count: data ? liveInboxCount : 0 },
    { id: "working", label: "Working", count: data?.counts.working ?? 0 },
    {
      id: "waiting",
      label: "Waiting",
      count: (data?.counts.waiting ?? 0) + (data?.counts.parked ?? 0),
    },
    { id: "calendar", label: "Calendar", count: data?.counts.calendar ?? 0 },
    { id: "briefs", label: "Briefs", count: data?.counts.briefs ?? 0 },
    { id: "open-loops", label: "Open loops", count: data?.counts.openLoops ?? 0 },
  ];

  const isMultiViewSection = section !== "briefs" && section !== "calendar";
  const showMobileDecisionThumbBar =
    isMobile &&
    viewMode === "split" &&
    Boolean(selectedItem) &&
    (section === "needs-you" ||
      (section === "open-loops" && selectedItem?.loopState === "needs-me"));
  const showMobileInboxThumbBar =
    isMobile && viewMode === "split" && section === "inbox" && Boolean(selectedInbox);
  const showMobileDeckThumbBar =
    isMobile && viewMode === "deck" && isMultiViewSection && Boolean(activeDeckEntry);
  const hasMobileThumbBar =
    showMobileDecisionThumbBar || showMobileInboxThumbBar || showMobileDeckThumbBar;

  const greetingName = data?.userName?.trim() || "";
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
        setRelayTarget({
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
      setRelayTarget({
        action: "dismiss",
        itemId: it.id,
        clientName: it.clientName,
        clientSlug: it.clientSlug,
        title: it.title,
        draft: null,
        agentId: it.agentId,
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
          maxWidth: expandFullCanvas ? 1640 : isMedium && !showMediumSidebar ? 880 : 1280,
          width: "100%",
          alignSelf: "center",
        }}
      >
        {/* Top Greeting + Quick Action Row */}
        <View
          style={{
            flexDirection: "row",
            alignItems: isMobile ? "center" : "flex-start",
            justifyContent: "space-between",
            gap: isMobile ? 8 : 12,
            flexWrap: "wrap",
          }}
        >
          <View style={{ flex: 1, minWidth: isMobile ? 110 : 180 }}>
            {isMobile ? (
              <Text
                numberOfLines={1}
                style={{
                  color: theme.colors.foreground,
                  fontSize: 15,
                  fontWeight: "600",
                  lineHeight: 20,
                }}
              >
                {mobileGreetingForHour()}
                {greetingName ? `, ${greetingName}` : ""}
              </Text>
            ) : (
              <>
                <Text
                  style={{
                    color: theme.colors.foreground,
                    fontSize: isMedium ? 30 : 34,
                    fontWeight: "300",
                    lineHeight: isMedium ? 36 : 40,
                  }}
                >
                  {greetingForHour()}
                  {greetingName ? "," : ""}
                </Text>
                {greetingName ? (
                  <Text
                    style={{
                      color: theme.colors.foregroundMuted,
                      fontSize: isMedium ? 30 : 34,
                      fontWeight: "300",
                      lineHeight: isMedium ? 36 : 40,
                    }}
                  >
                    {greetingName}
                  </Text>
                ) : null}
              </>
            )}
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", gap: isMobile ? 5 : 8, flexWrap: "wrap" }}>
            <DeskButton
              label={isMobile ? "Task" : "Start task"}
              icon="Sparkles"
              primary
              mini={isMobile}
              theme={theme}
              onPress={() => setStartSeed({})}
            />
            {data?.orchestratorId ? (
              <DeskButton
                label={isMobile ? "Boss" : data.orchestratorName ?? "Orchestrator"}
                icon="MessageSquare"
                mini={isMobile}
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
              accessibilityLabel="Sync Decision Desk"
              disabled={syncing}
              onPress={() => void handleSyncPress()}
              style={({ pressed }) => ({
                minHeight: isMobile ? 34 : 44,
                paddingHorizontal: isMobile ? 8 : 12,
                borderRadius: isMobile ? 9 : 11,
                borderWidth: 1,
                borderColor: theme.colors.border,
                backgroundColor: theme.colors.surface1,
                flexDirection: "row",
                alignItems: "center",
                gap: isMobile ? 4 : 6,
                opacity: syncing ? 0.5 : pressed ? 0.75 : 1,
              })}
            >
              <Icon
                name="RefreshCw"
                size={isMobile ? 13 : 15}
                color={theme.colors.foregroundMuted}
              />
              <Text
                style={{
                  color: theme.colors.foregroundMuted,
                  fontSize: isMobile ? 11.5 : 13,
                  fontWeight: "500",
                }}
              >
                {syncing
                  ? "..."
                  : data?.generatedAt
                    ? formatRelativeAge(data.generatedAt)
                    : "Sync"}
              </Text>
            </Pressable>
          </View>
        </View>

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
                    gap: isMobile ? 4 : 6,
                    minHeight: isMobile ? 32 : 42,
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
                      fontWeight: active ? "600" : "500",
                    }}
                  >
                    {pill.label}
                  </Text>
                  <Text
                    style={{
                      color: active ? "rgba(255,255,255,0.82)" : theme.colors.foregroundMuted,
                      fontSize: isMobile ? 11 : 12,
                      fontWeight: "600",
                    }}
                  >
                    {pill.count}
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

        {/* View Mode + Chat Placement Workbench Bar (Desktop, Tablet, and Mobile) */}
        {isMultiViewSection ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: isMobile ? 6 : 10, alignItems: "center", paddingVertical: isMobile ? 0 : 2 }}
          >
            {/* 5-Way View Mode Segmented Control */}
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                padding: isMobile ? 2 : 3,
                borderRadius: isMobile ? 9 : 11,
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
                      minHeight: isMobile ? 30 : 36,
                      paddingHorizontal: isMobile ? 8 : 10,
                      borderRadius: isMobile ? 7 : 8,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: isMobile ? 4 : 5,
                      backgroundColor: active ? theme.colors.foreground : "transparent",
                    }}
                  >
                    <Icon
                      name={m.icon}
                      size={isMobile ? 12 : 14}
                      color={active ? theme.colors.surface0 : theme.colors.foregroundMuted}
                    />
                    <Text
                      style={{
                        color: active ? theme.colors.surface0 : theme.colors.foreground,
                        fontSize: isMobile ? 12 : 13,
                        fontWeight: active ? "600" : "500",
                      }}
                    >
                      {m.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {/* Compact Filter + Customize triggers on mobile so first card & draft sit above the fold */}
            {isMobile ? (
              <>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={mobileDeckFiltersOpen ? "Hide filters" : "Show search and filters"}
                  onPress={() => setMobileDeckFiltersOpen((v) => !v)}
                  style={{
                    minHeight: 34,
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
                  }}
                >
                  <Icon
                    name="Search"
                    size={12}
                    color={
                      mobileDeckFiltersOpen || searchQuery || clientFilter !== "all"
                        ? "#FFFFFF"
                        : theme.colors.foregroundMuted
                    }
                  />
                  <Text
                    style={{
                      color:
                        mobileDeckFiltersOpen || searchQuery || clientFilter !== "all"
                          ? "#FFFFFF"
                          : theme.colors.foreground,
                      fontSize: 12,
                      fontWeight: "600",
                    }}
                  >
                    {clientFilter !== "all" ? activeClientLabel : "Filter"}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Customize view and thread fields"
                  onPress={() => setCustomizeOpen(true)}
                  style={{
                    minHeight: 34,
                    minWidth: 34,
                    paddingHorizontal: 8,
                    borderRadius: 9,
                    backgroundColor: theme.colors.surface1,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Icon name="SlidersHorizontal" size={13} color={theme.colors.foregroundMuted} />
                </Pressable>
              </>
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

        {/* === CALENDAR HOLDS & PROPOSALS VIEW === */}
        {data && section === "calendar" ? (
          <View style={{ gap: 14 }}>
            {filteredCalendar.length === 0 ? (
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
                    ? `No calendar items matched "${searchQuery.trim()}".`
                    : "No pending calendar holds or proposals."}
                </Text>
              </View>
            ) : (
              filteredCalendar.map((proposal) => (
                <CalendarProposalCard
                  key={proposal.id}
                  proposal={proposal}
                  handedOffLabel={handedOff[proposal.id] ?? null}
                  theme={theme}
                  onRelay={setRelayTarget}
                />
              ))
            )}
          </View>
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
            onRelay={setRelayTarget}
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
            needsItems={allScopedItems.filter((i) => i.bucket === "needs-you")}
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
            onRelay={setRelayTarget}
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
            onRelay={setRelayTarget}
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
                      onRelay={setRelayTarget}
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
              style={{
                flexDirection: isMobile ? "column" : "row",
                alignItems: "flex-start",
                gap: isMobile ? 16 : 0,
              }}
            >
              {isMobile && selectedInbox ? (
                <View style={{ width: "100%" }}>
                  <InboxMessageCard
                    message={selectedInbox}
                    handedOffLabel={handedOff[selectedInbox.id] ?? null}
                    theme={theme}
                    hostId={host.id}
                    layout={layout}
                    navigation={navigation}
                    showInlineActionBar={false}
                    prefs={effectivePrefs}
                    onStartTask={setStartSeed}
                    onRelay={setRelayTarget}
                    onArchiveEmail={setArchiveEmailTarget}
                    onRetag={setRetagTarget}
                    onOpenChatModal={openFloatingChat}
                    onOpenClient={(slug) =>
                      openScreen({ screenId: "client", params: { client: slug } })
                    }
                  />
                </View>
              ) : null}

              {/* Resizable Inbox sidebar list */}
              <View style={{ width: isMobile ? "100%" : effectiveQueueW, gap: isMobile ? 2 : 4 }}>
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
                    compact={isMobile}
                    theme={theme}
                    onPress={() => {
                      setSelectedInboxId(msg.id);
                      if (isMobile) {
                        outerScrollRef.current?.scrollTo?.({ y: 0, animated: true });
                      }
                    }}
                    onOpenContextMenu={() => setContextTarget({ kind: "inbox", message: msg })}
                  />
                ))}
                {filteredInbox.length > MAX_DEFAULT_ROWS ? (
                  <DeskButton
                    label={
                      showAllRows ? "Show fewer" : `Show all ${filteredInbox.length} messages`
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
                    onRelay={setRelayTarget}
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
          filteredItems.length === 0 ? (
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
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 16 }}>
                {normalizedQuery
                  ? `Nothing in this tab matched "${searchQuery.trim()}".`
                  : data.runningList.closingPrompt}
              </Text>
            </View>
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
                      onRelay={setRelayTarget}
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
              style={{
                flexDirection: isMobile ? "column" : "row",
                alignItems: "flex-start",
                gap: isMobile ? 16 : 0,
              }}
            >
              {isMobile && selectedItem ? (
                <View style={{ width: "100%" }}>
                  <DecisionCard
                    item={selectedItem}
                    handedOffLabel={handedOff[selectedItem.id] ?? null}
                    theme={theme}
                    hostId={host.id}
                    layout={layout}
                    navigation={navigation}
                    showInlineDecisionButtons={false}
                    prefs={effectivePrefs}
                    onRelay={setRelayTarget}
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

              {/* Resizable Queue sidebar */}
              <View style={{ width: isMobile ? "100%" : effectiveQueueW, gap: isMobile ? 2 : 4 }}>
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
                    compact={isMobile}
                    theme={theme}
                    onPress={() => {
                      setSelectedId(item.id);
                      if (isMobile) {
                        outerScrollRef.current?.scrollTo?.({ y: 0, animated: true });
                      }
                    }}
                    onOpenContextMenu={() => setContextTarget({ kind: "item", item })}
                  />
                ))}
                {filteredItems.length > MAX_DEFAULT_ROWS ? (
                  <DeskButton
                    label={showAllRows ? "Show fewer" : `Show all ${filteredItems.length} items`}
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
                    onRelay={setRelayTarget}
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
              label="Approve"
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
                setRelayTarget({
                  action: "dismiss",
                  itemId: selectedItem.id,
                  clientName: selectedItem.clientName,
                  clientSlug: selectedItem.clientSlug,
                  title: selectedItem.title,
                  draft: null,
                  account: selectedItem.sourceAccount,
                  threadId: selectedItem.sourceThreadId,
                  agentId: selectedItem.agentId,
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
              setRelayTarget({
                action: "dismiss",
                itemId: selectedItem.id,
                clientName: selectedItem.clientName,
                clientSlug: selectedItem.clientSlug,
                title: selectedItem.title,
                draft: null,
                account: selectedItem.sourceAccount,
                threadId: selectedItem.sourceThreadId,
                agentId: selectedItem.agentId,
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
              setRelayTarget({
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
                  setRelayTarget({
                    action: "dismiss",
                    itemId: it.id,
                    clientName: it.clientName,
                    clientSlug: it.clientSlug,
                    title: it.title,
                    draft: null,
                    agentId: it.agentId,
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
                  setRelayTarget({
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
              flex: 1,
              minHeight: 42,
              paddingHorizontal: 8,
              borderRadius: 11,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 4,
              backgroundColor: activeDeckWorking ? theme.colors.accent : theme.colors.surface2,
              borderWidth: 1,
              borderColor: theme.colors.accent,
              opacity: pressed ? 0.82 : 1,
              transform: [{ scale: pressed ? 0.97 : 1 }],
            })}
          >
            <Icon
              name="Mic"
              size={14}
              color={activeDeckWorking ? "#FFFFFF" : theme.colors.accent}
            />
            <Text
              numberOfLines={1}
              style={{
                color: activeDeckWorking ? "#FFFFFF" : theme.colors.foreground,
                fontSize: 12.5,
                fontWeight: "600",
              }}
            >
              {activeDeckWorking ? "Steer" : "Voice"}
            </Text>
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
        onApprove={setRelayTarget}
        onEdit={setRelayTarget}
        onArchiveEmail={setArchiveEmailTarget}
        onRetag={setRetagTarget}
        onOpenChatModal={openFloatingChat}
        onWake={handleWake}
        onStartTask={setStartSeed}
        onOpenClient={(slug) => openScreen({ screenId: "client", params: { client: slug } })}
        onArchiveAgent={setArchiveTarget}
        onDismiss={setRelayTarget}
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
        onRelay={setRelayTarget}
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
    </View>
  );
}
