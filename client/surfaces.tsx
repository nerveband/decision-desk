import type {
  PluginAgentPanelProps,
  PluginChatFooterItemProps,
  PluginComposerPillItemProps,
  PluginComposerPillPopoverProps,
  PluginWorkspacePanelProps,
} from "@getpaseo/plugin/client";
import { ComposerPill, Icon, ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  DeskButton,
  RelaySheetModal,
  StartTaskModal,
  StatePill,
  type RelayTarget,
  type StartTaskSeed,
} from "./components";
import {
  bucketColor,
  bucketLabel,
  useDeskActions,
  useDeskSnapshot,
  useLiveAgentStatus,
  type RelayPayload,
} from "./data";
import { DeskHtmlView } from "./html-view";
import { InboxMessageCard } from "./inbox-components";
import { WorkingPulseIndicator, WorkingStatusBanner } from "./motion";

/**
 * Scrolling footer card rendered inside interactive Paseo chats (before approvals & composer).
 * Shows live desk status on the orchestrator chat, or linked decision/draft controls on worker chats.
 */
export function DeskChatFooterItem({
  agentId,
  theme,
  host,
  openScreen,
}: PluginChatFooterItemProps) {
  const toast = useToast();
  const { data: snapshot, prefs, refresh } = useDeskSnapshot(host.id);
  const { relayDecision } = useDeskActions();
  const [relayTarget, setRelayTarget] = useState<RelayTarget | null>(null);
  const [sending, setSending] = useState(false);
  const liveStatus = useLiveAgentStatus(agentId, host.id, null);

  if (!snapshot) return null;
  if (prefs.chatFooterMode === "off") return null;

  const isOrchestrator = snapshot.orchestratorId === agentId;
  const linkedItem = snapshot.items.find((i) => i.agentId === agentId) ?? null;
  const linkedInbox = snapshot.inboxMessages.find((m) => m.linkedAgentId === agentId) ?? null;
  const isWorkingLive =
    liveStatus === "running" ||
    liveStatus === "initializing" ||
    (!liveStatus && linkedItem?.bucket === "working");

  if (!isOrchestrator && !linkedItem && !linkedInbox) return null;

  // Pick ONE authoritative actionable record so identifiers and draft text never mix across unrelated items
  const actionableItem =
    linkedItem &&
    linkedItem.bucket === "needs-you" &&
    (Boolean(linkedItem.draft) || Boolean(linkedItem.question))
      ? linkedItem
      : null;
  const actionableInbox =
    !actionableItem &&
    (!linkedItem || linkedItem.bucket === "needs-you") &&
    linkedInbox &&
    Boolean(linkedInbox.draft?.bodyText)
      ? linkedInbox
      : null;

  const actionableRecord = actionableItem
    ? {
        itemId: actionableItem.id,
        clientName: actionableItem.clientName,
        title: actionableItem.title,
        draftText: actionableItem.draft,
        draftId: actionableItem.draftId,
        threadId: actionableItem.sourceThreadId,
        account: actionableItem.sourceAccount,
        channel: actionableItem.draftChannel ?? actionableItem.trackedChannel,
      }
    : actionableInbox
      ? {
          itemId: actionableInbox.id,
          clientName: actionableInbox.clientName,
          title: actionableInbox.subject,
          draftText: actionableInbox.draft?.bodyText ?? null,
          draftId: actionableInbox.draft?.id ?? null,
          threadId: actionableInbox.threadId,
          account: actionableInbox.account,
          channel: actionableInbox.channel,
        }
      : null;

  const clientName =
    actionableRecord?.clientName ?? linkedItem?.clientName ?? linkedInbox?.clientName ?? "Workspace";
  const draftText = actionableRecord?.draftText ?? null;
  const hasActionableFooter = Boolean(actionableRecord);

  // Earned presence: in default "actionable-only" mode, never duplicate Paseo's
  // built-in working spinner/timer or show a banner when nothing needs approval.
  if (prefs.chatFooterMode === "actionable-only") {
    if (isWorkingLive) return null;
    if (isOrchestrator) {
      if (
        snapshot.counts.stagedDrafts === 0 &&
        snapshot.counts.needsYou === 0 &&
        snapshot.counts.inboxActionable === 0
      ) {
        return null;
      }
    } else if (!hasActionableFooter) {
      return null;
    }
  }

  async function handleRelay(payload: RelayPayload) {
    setSending(true);
    try {
      const res = await relayDecision(payload);
      if (!res.ok) {
        toast.error(res.error ?? "Could not reach orchestrator.");
        return;
      }
      setRelayTarget(null);
      toast.show(`Relayed to ${res.orchestratorName ?? "orchestrator"}`, { variant: "success" });
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Relay failed.");
    } finally {
      setSending(false);
    }
  }

  if (isOrchestrator) {
    return (
      <View
        style={{
          marginHorizontal: 10,
          marginTop: 14,
          marginBottom: 4,
          paddingHorizontal: 12,
          paddingVertical: 8,
          borderRadius: 12,
          backgroundColor: theme.colors.surface1,
          borderWidth: 1,
          borderColor: theme.colors.border,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1, minWidth: 0 }}>
          <Icon name="Layers" size={14} color={theme.colors.accent} />
          <Text
            numberOfLines={2}
            style={{
              flex: 1,
              flexShrink: 1,
              color: theme.colors.foreground,
              fontSize: 13,
              fontWeight: "600",
              lineHeight: 18,
            }}
          >
            {snapshot.counts.needsYou} need you · {snapshot.counts.inboxActionable} inbox
            {snapshot.counts.calendar > 0 ? ` · ${snapshot.counts.calendar} cal` : ""}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open Decision Desk"
          onPress={() => openScreen({ screenId: "home" })}
          style={({ pressed }) => ({
            minHeight: 38,
            paddingHorizontal: 12,
            borderRadius: 9,
            backgroundColor: theme.colors.surface2,
            borderWidth: 1,
            borderColor: theme.colors.border,
            justifyContent: "center",
            flexShrink: 0,
            opacity: pressed ? 0.8 : 1,
          })}
        >
          <Text style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "600" }}>
            Desk
          </Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View
      style={{
        marginHorizontal: 10,
        marginTop: 14,
        marginBottom: 4,
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 12,
        backgroundColor: theme.colors.surface1,
        borderWidth: 1,
        borderColor: theme.colors.border,
        gap: 8,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          flexWrap: "wrap",
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1, minWidth: 0 }}>
          {isWorkingLive ? (
            <WorkingPulseIndicator color={theme.colors.statusSuccess} size={7} />
          ) : (
            <Icon name={draftText ? "MailCheck" : "Layers"} size={15} color={theme.colors.accent} />
          )}
          <Text
            numberOfLines={1}
            style={{
              flex: 1,
              flexShrink: 1,
              color: theme.colors.foreground,
              fontSize: 13,
              fontWeight: "600",
            }}
          >
            {clientName}
            {isWorkingLive
              ? " · Working"
              : draftText
                ? " · Draft ready"
                : linkedItem
                  ? ` · ${bucketLabel(linkedItem.bucket)}`
                  : ""}
          </Text>
        </View>
        <View style={{ flexDirection: "row", gap: 6, flexShrink: 0 }}>
          {actionableRecord && !isWorkingLive ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Approve from chat footer"
              onPress={() =>
                setRelayTarget({
                  action: actionableRecord.draftText ? "approve_wait" : "approve",
                  itemId: actionableRecord.itemId,
                  clientName: actionableRecord.clientName,
                  title: actionableRecord.title,
                  draft: actionableRecord.draftText,
                  account: actionableRecord.account,
                  threadId: actionableRecord.threadId,
                  draftId: actionableRecord.draftId,
                  agentId,
                  channel: actionableRecord.channel,
                  hasDraft: Boolean(actionableRecord.draftText),
                })
              }
              style={{
                minHeight: 44,
                paddingHorizontal: 14,
                borderRadius: 10,
                backgroundColor: theme.colors.accent,
                justifyContent: "center",
              }}
            >
              <Text
                style={{
                  color: "#FFFFFF",
                  fontSize: 13,
                  fontWeight: "600",
                }}
              >
                {actionableRecord.draftText ? "Approve draft" : "Approve"}
              </Text>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open Decision Desk"
            onPress={() => openScreen({ screenId: "home" })}
            style={{
              minHeight: 44,
              paddingHorizontal: 14,
              borderRadius: 10,
              backgroundColor: theme.colors.surface2,
              borderWidth: 1,
              borderColor: theme.colors.border,
              justifyContent: "center",
            }}
          >
            <Text style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "600" }}>
              Desk
            </Text>
          </Pressable>
        </View>
      </View>

      <RelaySheetModal
        target={relayTarget}
        orchestratorName={snapshot.orchestratorName}
        theme={theme}
        sending={sending}
        onClose={() => setRelayTarget(null)}
        onSubmit={handleRelay}
      />
    </View>
  );
}

/**
 * Declarative composer pill above visible agent tabs (shows only when linked draft/email/decisions exist).
 */
export function DeskComposerPill({
  agentId,
  host,
  openScreen,
  openPopover,
}: PluginComposerPillItemProps) {
  const { data: snapshot } = useDeskSnapshot(host.id);
  if (!snapshot || typeof ComposerPill !== "function") return null;

  const isOrchestrator = snapshot.orchestratorId === agentId;
  const linkedItem = snapshot.items.find((i) => i.agentId === agentId) ?? null;
  const linkedInbox = snapshot.inboxMessages.find((m) => m.linkedAgentId === agentId) ?? null;
  const hasDraft = Boolean(linkedItem?.draft || linkedInbox?.draft);
  const hasEmail = Boolean(linkedItem?.sourceBodyHtml || linkedInbox?.bodyHtml || linkedInbox);

  if (isOrchestrator) {
    if (snapshot.counts.needsYou === 0 && snapshot.counts.inboxActionable === 0) return null;
    return (
      <ComposerPill
        icon="Layers"
        label={`${snapshot.counts.needsYou} decisions`}
        title="Open Decision Desk"
        onPress={() => openScreen({ screenId: "home" })}
      />
    );
  }

  if (!hasDraft && !hasEmail) return null;

  return (
    <ComposerPill
      icon={hasDraft ? "MailCheck" : "Mail"}
      label={hasDraft ? "Draft ready" : "Source email"}
      title={hasDraft ? "Review staged outgoing draft" : "Read source email inline"}
      onPress={() => openPopover(DeskPillPopover)}
    />
  );
}

function DeskPillPopover({
  agentId,
  theme,
  host,
  close,
  openScreen,
}: PluginComposerPillPopoverProps) {
  const { data: snapshot } = useDeskSnapshot(host.id);
  const linkedItem = snapshot?.items.find((i) => i.agentId === agentId) ?? null;
  const linkedInbox = snapshot?.inboxMessages.find((m) => m.linkedAgentId === agentId) ?? null;
  const draftHtml = linkedItem?.draftHtml ?? linkedInbox?.draft?.bodyHtml ?? null;
  const draftText = linkedItem?.draft ?? linkedInbox?.draft?.bodyText ?? null;
  const emailHtml = linkedItem?.sourceBodyHtml ?? linkedInbox?.bodyHtml ?? null;
  const emailText = linkedItem?.sourceBodyText ?? linkedInbox?.bodyText ?? "";

  return (
    <View style={{ padding: 14, gap: 12, maxWidth: 460 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <Text style={{ color: theme.colors.foreground, fontSize: 16, fontWeight: "600" }}>
          {draftText ? "Staged outgoing draft" : "Linked source email"}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open full Decision Desk"
          onPress={() => {
            close();
            openScreen({ screenId: "home" });
          }}
          style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: theme.colors.surface2 }}
        >
          <Text style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "600" }}>
            Open Desk
          </Text>
        </Pressable>
      </View>

      {draftText ? (
        <DeskHtmlView html={draftHtml} fallbackText={draftText} theme={theme} maxHeight={260} />
      ) : null}

      {emailHtml || emailText ? (
        <View style={{ gap: 4 }}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>
            Source message
          </Text>
          <DeskHtmlView html={emailHtml} fallbackText={emailText} theme={theme} maxHeight={260} />
        </View>
      ) : null}
    </View>
  );
}

/**
 * Agent Panel ("Inbox & Draft") mounted right beside any agent chat tab.
 * Shows the linked incoming email in HtmlFrame, staged outgoing draft, and Approve/Edit/Dismiss.
 */
export function DeskAgentContextPanel({
  params,
  theme,
  host,
  layout,
  tab,
  openScreen,
}: PluginAgentPanelProps) {
  const toast = useToast();
  const { setTitle } = tab;
  const { data: snapshot, refresh } = useDeskSnapshot(host.id);
  const { relayDecision } = useDeskActions();
  const [relayTarget, setRelayTarget] = useState<RelayTarget | null>(null);
  const [sending, setSending] = useState(false);

  const linkedItem = useMemo(
    () => snapshot?.items.find((i) => i.agentId === params.agentId) ?? null,
    [snapshot, params.agentId],
  );
  const linkedInbox = useMemo(
    () => snapshot?.inboxMessages.find((m) => m.linkedAgentId === params.agentId) ?? null,
    [snapshot, params.agentId],
  );
  const liveAgentStatus = useLiveAgentStatus(
    params.agentId,
    host.id,
    linkedItem?.agentStatus ?? null,
  );
  const isWorkingLive =
    liveAgentStatus === "running" ||
    liveAgentStatus === "initializing" ||
    (!liveAgentStatus && linkedItem?.bucket === "working");

  useEffect(() => {
    const label = linkedItem?.clientName ?? linkedInbox?.clientName;
    setTitle(label ? `Inbox & Draft: ${label}` : null);
  }, [linkedItem?.clientName, linkedInbox?.clientName, setTitle]);

  async function handleRelay(payload: RelayPayload) {
    setSending(true);
    try {
      const res = await relayDecision(payload);
      if (!res.ok) {
        toast.error(res.error ?? "Could not reach orchestrator.");
        return;
      }
      setRelayTarget(null);
      toast.show(`Relayed to ${res.orchestratorName ?? "orchestrator"}`, { variant: "success" });
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Relay failed.");
    } finally {
      setSending(false);
    }
  }

  // Derive display and relay metadata atomically from ONE chosen record so draft and thread IDs never mismatch
  const useItemSource = Boolean(linkedItem && (linkedItem.draft || !linkedInbox?.draft?.bodyText));
  const panelRecord =
    useItemSource && linkedItem
      ? {
          itemId: linkedItem.id,
          clientName: linkedItem.clientName,
          title: linkedItem.title,
          draftText: linkedItem.draft,
          draftHtml: linkedItem.draftHtml ?? null,
          draftId: linkedItem.draftId,
          emailHtml: linkedItem.sourceBodyHtml ?? null,
          emailText: linkedItem.sourceBodyText ?? null,
          account: linkedItem.sourceAccount,
          threadId: linkedItem.sourceThreadId,
          channel: linkedItem.draftChannel ?? linkedItem.trackedChannel,
        }
      : linkedInbox
        ? {
            itemId: linkedInbox.id,
            clientName: linkedInbox.clientName,
            title: linkedInbox.subject,
            draftText: linkedInbox.draft?.bodyText ?? null,
            draftHtml: linkedInbox.draft?.bodyHtml ?? null,
            draftId: linkedInbox.draft?.id ?? null,
            emailHtml: linkedInbox.bodyHtml ?? null,
            emailText: linkedInbox.bodyText ?? null,
            account: linkedInbox.account,
            threadId: linkedInbox.threadId,
            channel: linkedInbox.channel,
          }
        : null;

  const draftText = panelRecord?.draftText ?? null;
  const draftHtml = panelRecord?.draftHtml ?? null;
  const emailHtml = panelRecord?.emailHtml ?? null;
  const emailText = panelRecord?.emailText ?? null;
  const clientName = panelRecord?.clientName ?? "Workspace";
  const title = panelRecord?.title ?? "Agent thread";

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: layout.compact ? 14 : 20, gap: 16 }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={{ color: theme.colors.foreground, fontSize: 19, fontWeight: "600" }}>
              {title}
            </Text>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>
              {clientName}
              {linkedItem?.loopId ? ` · ${linkedItem.loopId}` : ""}
              {linkedItem?.dueDate ? ` · due ${linkedItem.dueDate}` : ""}
            </Text>
          </View>
          {linkedItem ? (
            <StatePill
              label={isWorkingLive ? "Working" : bucketLabel(linkedItem.bucket)}
              color={
                isWorkingLive
                  ? theme.colors.statusSuccess
                  : bucketColor(linkedItem.bucket, linkedItem.overdue, theme)
              }
              working={isWorkingLive}
              theme={theme}
            />
          ) : null}
        </View>

        {!panelRecord ? (
          <View
            style={{
              padding: 18,
              borderRadius: 14,
              backgroundColor: theme.colors.surface1,
              borderWidth: 1,
              borderColor: theme.colors.border,
              gap: 10,
            }}
          >
            <Text style={{ color: theme.colors.foreground, fontSize: 16, fontWeight: "500" }}>
              No linked email or staged draft for this thread yet.
            </Text>
            <DeskButton
              label="Open full Decision Desk"
              icon="Layers"
              theme={theme}
              onPress={() => openScreen({ screenId: "home" })}
            />
          </View>
        ) : (
          <>
            {isWorkingLive ? <WorkingStatusBanner theme={theme} /> : null}
            {/* Quick Approve / Edit / Dismiss */}
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              <DeskButton
                label={isWorkingLive ? "Working..." : draftText ? "Approve & send..." : "Approve"}
                icon={isWorkingLive ? "Loader" : "Check"}
                primary
                disabled={isWorkingLive}
                theme={theme}
                onPress={() =>
                  setRelayTarget({
                    action: draftText ? "approve_wait" : "approve",
                    itemId: panelRecord.itemId,
                    clientName: panelRecord.clientName,
                    title: panelRecord.title,
                    draft: panelRecord.draftText,
                    account: panelRecord.account,
                    threadId: panelRecord.threadId,
                    draftId: panelRecord.draftId,
                    agentId: params.agentId,
                    channel: panelRecord.channel,
                    hasDraft: Boolean(panelRecord.draftText),
                  })
                }
              />
              <DeskButton
                label="Edit"
                icon="Pencil"
                theme={theme}
                onPress={() =>
                  setRelayTarget({
                    action: "edit",
                    itemId: panelRecord.itemId,
                    clientName: panelRecord.clientName,
                    title: panelRecord.title,
                    draft: panelRecord.draftText,
                    account: panelRecord.account,
                    threadId: panelRecord.threadId,
                    draftId: panelRecord.draftId,
                    agentId: params.agentId,
                    hasDraft: Boolean(panelRecord.draftText),
                  })
                }
              />
              <DeskButton
                label="Dismiss"
                icon="X"
                theme={theme}
                onPress={() =>
                  setRelayTarget({
                    action: "dismiss",
                    itemId: linkedItem?.id ?? linkedInbox?.id ?? `paseo:${params.agentId}`,
                    clientName,
                    title,
                    draft: null,
                    agentId: params.agentId,
                  })
                }
              />
            </View>

            {draftText ? (
              <View style={{ gap: 6 }}>
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, fontWeight: "600" }}>
                  Staged outgoing draft
                </Text>
                <DeskHtmlView html={draftHtml} fallbackText={draftText} theme={theme} maxHeight={380} />
              </View>
            ) : null}

            {emailHtml || emailText ? (
              <View style={{ gap: 6 }}>
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, fontWeight: "600" }}>
                  Source email / message
                </Text>
                <DeskHtmlView
                  html={emailHtml}
                  fallbackText={emailText ?? linkedItem?.refresher ?? ""}
                  theme={theme}
                  maxHeight={440}
                />
              </View>
            ) : null}
          </>
        )}
      </ScrollView>

      <RelaySheetModal
        target={relayTarget}
        orchestratorName={snapshot?.orchestratorName ?? null}
        theme={theme}
        sending={sending}
        onClose={() => setRelayTarget(null)}
        onSubmit={handleRelay}
      />
    </View>
  );
}

/**
 * Workspace Panel ("Decision Desk") mounted as a tab beside agents, terminals, and files.
 * Scopes directly to the current workspace's client (decisions, unread inbox, quick Start Task).
 */
export function DeskWorkspacePanel({
  workspaceId,
  theme,
  host,
  layout,
  navigation,
  tab,
  openScreen,
}: PluginWorkspacePanelProps) {
  const toast = useToast();
  const { setTitle } = tab;
  const { data: snapshot, refresh } = useDeskSnapshot(host.id);
  const { relayDecision } = useDeskActions();
  const [relayTarget, setRelayTarget] = useState<RelayTarget | null>(null);
  const [startSeed, setStartSeed] = useState<StartTaskSeed | null>(null);
  const [sending, setSending] = useState(false);

  const badge = snapshot?.workspaceBadges[workspaceId];
  const clientSlug = badge?.clientSlug ?? null;
  const clientName = badge?.clientName ?? "Workspace";

  useEffect(() => {
    setTitle(badge?.clientName ? `Desk: ${badge.clientName}` : null);
  }, [badge?.clientName, setTitle]);

  const wsItems = useMemo(() => {
    if (!snapshot) return [];
    if (clientSlug) {
      return snapshot.items.filter((i) => i.clientSlug === clientSlug || i.workspaceId === workspaceId);
    }
    return snapshot.items.filter((i) => i.workspaceId === workspaceId);
  }, [snapshot, clientSlug, workspaceId]);

  const wsInbox = useMemo(() => {
    if (!snapshot || !clientSlug) return [];
    return snapshot.inboxMessages.filter((m) => m.clientSlug === clientSlug).slice(0, 6);
  }, [snapshot, clientSlug]);

  async function handleRelay(payload: RelayPayload) {
    setSending(true);
    try {
      const res = await relayDecision(payload);
      if (!res.ok) {
        toast.error(res.error ?? "Could not reach orchestrator.");
        return;
      }
      setRelayTarget(null);
      setStartSeed(null);
      toast.show(`Relayed to ${res.orchestratorName ?? "orchestrator"}`, { variant: "success" });
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Relay failed.");
    } finally {
      setSending(false);
    }
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: layout.compact ? 14 : 20, gap: 16 }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
          <View>
            <Text style={{ color: theme.colors.foreground, fontSize: 20, fontWeight: "600" }}>
              {clientName}
            </Text>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>
              {wsItems.length} threads · {wsInbox.length} inbox messages
            </Text>
          </View>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <DeskButton
              label="Start task"
              icon="Sparkles"
              primary
              theme={theme}
              onPress={() =>
                setStartSeed({
                  clientName,
                  clientSlug: clientSlug ?? undefined,
                })
              }
            />
            <DeskButton
              label="Full Desk"
              icon="Layers"
              theme={theme}
              onPress={() =>
                clientSlug
                  ? openScreen({ screenId: "client", params: { client: clientSlug } })
                  : openScreen({ screenId: "home" })
              }
            />
          </View>
        </View>

        {wsInbox.length > 0 ? (
          <View style={{ gap: 10 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, fontWeight: "600" }}>
              Recent Inbox
            </Text>
            {wsInbox.map((msg) => (
              <InboxMessageCard
                key={msg.id}
                message={msg}
                handedOffLabel={null}
                theme={theme}
                hostId={host.id}
                layout={layout}
                navigation={navigation}
                showInlineActionBar
                onStartTask={setStartSeed}
                onRelay={setRelayTarget}
              />
            ))}
          </View>
        ) : null}

        {wsItems.length > 0 ? (
          <View style={{ gap: 8 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, fontWeight: "600" }}>
              Active Items
            </Text>
            {wsItems.slice(0, 12).map((item) => (
              <Pressable
                key={item.id}
                accessibilityRole="button"
                accessibilityLabel={item.title}
                onPress={() => {
                  if (item.agentId && navigation?.openAgent) {
                    navigation.openAgent({ agentId: item.agentId, serverId: host.id });
                  } else {
                    openScreen({
                      screenId: "home",
                      params: {
                        section: item.bucket === "waiting" ? "waiting" : "needs-you",
                      },
                    });
                  }
                }}
                style={{
                  padding: 12,
                  borderRadius: 12,
                  backgroundColor: theme.colors.surface1,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  gap: 4,
                }}
              >
                <Text style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "600" }}>
                  {item.title}
                </Text>
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>
                  {bucketLabel(item.bucket)}
                  {item.draft ? " · draft ready" : ""}
                  {item.dueDate ? ` · due ${item.dueDate}` : ""}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}
      </ScrollView>

      <RelaySheetModal
        target={relayTarget}
        orchestratorName={snapshot?.orchestratorName ?? null}
        theme={theme}
        sending={sending}
        onClose={() => setRelayTarget(null)}
        onSubmit={handleRelay}
      />

      <StartTaskModal
        seed={startSeed}
        clients={snapshot?.clients ?? []}
        orchestratorName={snapshot?.orchestratorName ?? null}
        theme={theme}
        sending={sending}
        onClose={() => setStartSeed(null)}
        onSubmit={handleRelay}
      />
    </View>
  );
}
