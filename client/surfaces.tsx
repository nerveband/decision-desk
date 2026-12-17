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
import { mergeAttachments, mergePreviewLinks, type DeskItem } from "../shared/contracts";
import { itemNeedsApproval, itemsForAgent, resolveThreadFooterIntent } from "../shared/thread-actions";
import {
  ArchiveConfirmModal,
  ClientMonogram,
  DeskButton,
  DeskSheetModal,
  ProofAndAttachmentsGrid,
  RelaySheetModal,
  StartTaskModal,
  StatePill,
  type RelayTarget,
  type StartTaskSeed,
} from "./components";
import {
  bucketColor,
  bucketLabel,
  formatRelativeAge,
  useDeskActions,
  useDeskSnapshot,
  useLiveAgentStatus,
  type RelayPayload,
  formatDueShort,
} from "./data";
import { DeskHtmlView } from "./html-view";
import { InboxMessageCard } from "./inbox-components";
import { ArchiveEmailModal, type ArchiveEmailTarget } from "./modals";
import { WorkingPulseIndicator, WorkingStatusBanner } from "./motion";
import { OriginBadgeStrip, originInputForItem } from "./origin-icons";

/**
 * Context-adapted footer card rendered inside Paseo chats (before approvals & composer).
 * - Orchestrator chat: compact count summary with a popup Decisions sheet + Desk button.
 * - Worker threads: adapts strictly to real context (Review draft / Decide / Archive email / Resolve)
 *   and stays completely hidden on plain finished coding or Q&A threads so bogus Approve buttons never appear.
 */
/** A staged item's id carries its revision. If the open sheet's version is gone (changed or cleared), close it. */
function useDropStaleStagedTarget(
  target: RelayTarget | null,
  setTarget: (t: RelayTarget | null) => void,
  items: readonly DeskItem[] | undefined,
  toast: ReturnType<typeof useToast>,
  sending: boolean,
) {
  useEffect(() => {
    // While our own approval is in flight the item disappears on purpose.
    if (sending || !target || !items || !target.itemId.startsWith("dec:stage:")) return;
    if (items.some((i) => i.id === target.itemId)) return;
    setTarget(null);
    toast.show("That item changed or was cleared. Look at the new version first.", { variant: "default" });
  }, [target, items, setTarget, toast, sending]);
}

export function DeskChatFooterItem({
  agentId,
  theme,
  host,
  openScreen,
}: PluginChatFooterItemProps) {
  const toast = useToast();
  const { data: snapshot, prefs, refresh } = useDeskSnapshot(host.id);
  const { relayDecision, archiveAgentConfirmed } = useDeskActions();
  const [relayTarget, setRelayTarget] = useState<RelayTarget | null>(null);
  const [archiveEmailTarget, setArchiveEmailTarget] = useState<ArchiveEmailTarget | null>(null);
  const [archiveAgentTarget, setArchiveAgentTarget] = useState<DeskItem | null>(null);
  const [decisionsPopupOpen, setDecisionsPopupOpen] = useState(false);
  const [contextChoiceOpen, setContextChoiceOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const liveStatus = useLiveAgentStatus(agentId, host.id, null);
  useDropStaleStagedTarget(relayTarget, setRelayTarget, snapshot?.items, toast, sending);

  if (!snapshot) return null;
  if (prefs.chatFooterMode === "off") return null;

  const isOrchestrator = snapshot.orchestratorId === agentId;
  const threadItems = itemsForAgent(snapshot.items, agentId);
  const threadPending = threadItems.filter((i) => i.bucket === "needs-you");
  // A thread with several open drafts or decisions gets the same list popup as the main chat.
  const showList = isOrchestrator || threadPending.length > 1;
  const linkedItem = threadItems[0] ?? null;
  const linkedInbox = snapshot.inboxMessages.find((m) => m.linkedAgentId === agentId) ?? null;
  const isWorkingLive =
    liveStatus === "running" ||
    liveStatus === "initializing" ||
    (!liveStatus && linkedItem?.bucket === "working");

  if (!isOrchestrator && !linkedItem && !linkedInbox) return null;

  const intent = isOrchestrator
    ? null
    : resolveThreadFooterIntent({
        linkedItem,
        linkedInbox,
        isWorkingLive,
        liveStatus,
        footerMode: prefs.chatFooterMode,
      });

  if (isOrchestrator) {
    if (prefs.chatFooterMode === "actionable-only") {
      if (isWorkingLive) return null;
      if (
        snapshot.counts.stagedDrafts === 0 &&
        snapshot.counts.needsYou === 0 &&
        snapshot.counts.inboxActionable === 0
      ) {
        return null;
      }
    }
  } else if (!intent || intent.kind === "none") {
    return null;
  }

  async function handleRelay(payload: RelayPayload) {
    if (sending) return;
    setSending(true);
    try {
      const res = await relayDecision(payload);
      if (!res.ok) {
        toast.error(res.error ?? "Could not reach orchestrator.");
        return;
      }
      setRelayTarget(null);
      setArchiveEmailTarget(null);
      setContextChoiceOpen(false);
      toast.show(res.savedLocally ? "Cleared here. No thread was told." : `Relayed to ${res.orchestratorName ?? "orchestrator"}`, { variant: "success" });
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Relay failed.");
    } finally {
      setSending(false);
    }
  }

  async function handleConfirmArchiveAgent(item: DeskItem) {
    if (!item.agentId) return;
    setArchiving(true);
    try {
      await archiveAgentConfirmed(item);
      setArchiveAgentTarget(null);
      setContextChoiceOpen(false);
      toast.show("Thread archived", { variant: "success" });
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Archive failed.");
    } finally {
      setArchiving(false);
    }
  }

  const pendingDecisions = isOrchestrator
    ? snapshot.items.filter((i) => i.bucket === "needs-you")
    : threadPending;
  // The main chat lists the top of the whole desk; a thread lists every one of its own items (capped by the store).
  const listCap = isOrchestrator ? 12 : pendingDecisions.length;
  const hiddenCount = pendingDecisions.length - Math.min(listCap, pendingDecisions.length);
  // Same rule as the single-item footer: no approving while the thread is mid-turn or errored.
  const threadBusy = !isOrchestrator && (isWorkingLive || liveStatus === "error");

  if (showList) {
    return (
      <>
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
            gap: 8,
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Reveal pending decisions"
            onPress={() => setDecisionsPopupOpen(true)}
            style={({ pressed }) => ({
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              flex: 1,
              minWidth: 0,
              opacity: pressed ? 0.75 : 1,
            })}
          >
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
              {isOrchestrator ? (
                <>
                  {snapshot.counts.needsYou} need you · {snapshot.counts.inboxActionable} inbox
                  {snapshot.counts.calendar > 0 ? ` · ${snapshot.counts.calendar} cal` : ""}
                </>
              ) : (
                `${threadPending.length} waiting on you from this thread`
              )}
            </Text>
          </Pressable>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 0 }}>
            {pendingDecisions.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Pop up pending decisions"
                onPress={() => setDecisionsPopupOpen(true)}
                style={({ pressed }) => ({
                  minHeight: 36,
                  paddingHorizontal: 10,
                  borderRadius: 9,
                  backgroundColor: theme.colors.accent,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                  opacity: pressed ? 0.82 : 1,
                })}
              >
                <Icon name="ListChecks" size={13} color="#FFFFFF" />
                <Text style={{ color: "#FFFFFF", fontSize: 12.5, fontWeight: "600" }}>
                  Decisions
                </Text>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open Decision Desk"
              onPress={() => openScreen({ screenId: "home" })}
              style={({ pressed }) => ({
                minHeight: 36,
                paddingHorizontal: 11,
                borderRadius: 9,
                backgroundColor: theme.colors.surface2,
                borderWidth: 1,
                borderColor: theme.colors.border,
                justifyContent: "center",
                opacity: pressed ? 0.8 : 1,
              })}
            >
              <Text style={{ color: theme.colors.foreground, fontSize: 12.5, fontWeight: "600" }}>
                Desk
              </Text>
            </Pressable>
          </View>
        </View>

        {/* Popup Decisions Drawer right inside chat */}
        <DeskSheetModal
          open={decisionsPopupOpen}
          title="Needs you"
          icon={<Icon name="ListChecks" size={17} color={theme.colors.accent} />}
          theme={theme}
          maxWidth={760}
          onClose={() => setDecisionsPopupOpen(false)}
        >
          <ScrollView style={{ maxHeight: 560 }} contentContainerStyle={{ gap: 10 }}>
            {pendingDecisions.length === 0 ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 14 }}>
                All caught up. No pending decisions right now.
              </Text>
            ) : (
              pendingDecisions.slice(0, listCap).map((item) => {
                const hasDraft = Boolean(item.draft?.trim());
                const needsApproval = itemNeedsApproval(item);
                const hasGmail = Boolean(item.sourceAccount && item.sourceThreadId);
                const age = formatRelativeAge(item.timestamp);

                const locked = threadBusy && (hasDraft || needsApproval);
                const actionLabel = locked
                  ? liveStatus === "error"
                    ? "Needs review"
                    : "Working..."
                  : hasDraft
                  ? "Review draft"
                  : needsApproval
                    ? "Decide"
                    : hasGmail
                      ? "Archive email"
                      : item.agentId
                        ? "Open"
                        : "Review";

                const handleRowAction = () => {
                  setDecisionsPopupOpen(false);
                  if (hasDraft || needsApproval) {
                    setRelayTarget({
                      action: hasDraft ? "approve_wait" : "approve",
                      itemId: item.id,
                      clientName: item.clientName,
                      clientSlug: item.clientSlug,
                      title: item.title,
                      draft: item.draft,
                      recipient: item.draftRecipient,
                      question: item.question,
                      account: item.sourceAccount,
                      threadId: item.sourceThreadId,
                      draftId: item.draftId,
                      agentId: item.agentId,
                      channel: item.draftChannel ?? item.trackedChannel,
                      hasDraft,
                    });
                  } else if (hasGmail) {
                    setArchiveEmailTarget({
                      itemId: item.id,
                      clientName: item.clientName,
                      clientSlug: item.clientSlug,
                      title: item.title,
                      account: item.sourceAccount!,
                      threadId: item.sourceThreadId!,
                      agentId: item.agentId,
                    });
                  } else {
                    openScreen({ screenId: "home", params: { section: "needs-you" } });
                  }
                };

                return (
                  <View
                    key={item.id}
                    style={{
                      padding: 10,
                      borderRadius: 11,
                      backgroundColor: theme.colors.surface1,
                      borderWidth: 1,
                      borderColor: theme.colors.border,
                      gap: 6,
                    }}
                  >
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                      }}
                    >
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1, minWidth: 0 }}>
                        <ClientMonogram monogram={item.clientMonogram} theme={theme} size={20} />
                        <Text
                          numberOfLines={1}
                          style={{
                            color: theme.colors.foregroundMuted,
                            fontSize: 12,
                            fontWeight: "600",
                            flexShrink: 1,
                          }}
                        >
                          {item.clientName}
                          {age ? ` · ${age}` : ""}
                        </Text>
                        <OriginBadgeStrip input={originInputForItem(item)} theme={theme} mode="compact" />
                      </View>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`${actionLabel} for ${item.title}`}
                        accessibilityState={{ disabled: locked }}
                        disabled={locked}
                        onPress={handleRowAction}
                        style={({ pressed }) => ({
                          minHeight: 32,
                          paddingHorizontal: 10,
                          borderRadius: 8,
                          backgroundColor: hasDraft ? theme.colors.accent : theme.colors.surface2,
                          borderWidth: hasDraft ? 0 : 1,
                          borderColor: theme.colors.border,
                          justifyContent: "center",
                          flexShrink: 0,
                          opacity: locked ? 0.55 : pressed ? 0.8 : 1,
                        })}
                      >
                        <Text
                          style={{
                            color: hasDraft ? "#FFFFFF" : theme.colors.foreground,
                            fontSize: 12,
                            fontWeight: "600",
                          }}
                        >
                          {actionLabel}
                        </Text>
                      </Pressable>
                    </View>
                    <Text
                      numberOfLines={2}
                      style={{ color: theme.colors.foreground, fontSize: 13.5, fontWeight: "600", lineHeight: 18 }}
                    >
                      {item.title}
                    </Text>
                    {item.question || item.refresher.trim() !== item.title.trim() ? (
                      <Text
                        numberOfLines={2}
                        style={{ color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 16 }}
                      >
                        {item.question ?? item.refresher}
                      </Text>
                    ) : null}
                  </View>
                );
              })
            )}

            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8, paddingTop: 4 }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, flexShrink: 1 }}>
                {hiddenCount > 0 ? `${hiddenCount} more in the full desk` : ""}
              </Text>
              <DeskButton
                label="Open full Decision Desk"
                icon="ArrowUpRight"
                mini
                theme={theme}
                onPress={() => {
                  setDecisionsPopupOpen(false);
                  openScreen({ screenId: "home", params: { section: "needs-you" } });
                }}
              />
            </View>
          </ScrollView>
        </DeskSheetModal>

        <RelaySheetModal
          target={relayTarget}
          orchestratorName={snapshot.orchestratorName}
          theme={theme}
          sending={sending}
          onClose={() => setRelayTarget(null)}
          onSubmit={handleRelay}
        />

        <ArchiveEmailModal
          target={archiveEmailTarget}
          orchestratorName={snapshot.orchestratorName}
          theme={theme}
          sending={sending}
          onClose={() => setArchiveEmailTarget(null)}
          onSubmit={handleRelay}
        />
      </>
    );
  }

  // Linked worker thread footer (narrow intent cleanly for TypeScript)
  if (!intent || intent.kind === "none") return null;
  const resolvedIntent = intent;
  const footerIconName =
    resolvedIntent.kind === "review_draft"
      ? "MailCheck"
      : resolvedIntent.kind === "decide"
        ? "HelpCircle"
        : resolvedIntent.kind === "archive_email"
          ? "Mail"
          : resolvedIntent.kind === "resolve_loop"
            ? "CheckCircle2"
            : "Layers";

  const subHint =
    resolvedIntent.kind === "decide"
      ? resolvedIntent.question
      : resolvedIntent.kind === "review_draft"
        ? resolvedIntent.title
        : resolvedIntent.kind === "resolve_loop"
          ? resolvedIntent.refresher
          : null;

  return (
    <>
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
          gap: 6,
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1, minWidth: 0 }}>
            {isWorkingLive ? (
              <WorkingPulseIndicator color={theme.colors.statusSuccess} size={7} />
            ) : (
              <Icon name={footerIconName} size={14} color={theme.colors.accent} />
            )}
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text
                numberOfLines={1}
                style={{
                  color: theme.colors.foreground,
                  fontSize: 13,
                  fontWeight: "600",
                }}
              >
                {resolvedIntent.clientName} · {resolvedIntent.badgeLabel}
              </Text>
              {subHint ? (
                <Text
                  numberOfLines={1}
                  style={{ color: theme.colors.foregroundMuted, fontSize: 11.5 }}
                >
                  {subHint}
                </Text>
              ) : null}
            </View>
          </View>

          <View style={{ flexDirection: "row", gap: 6, flexShrink: 0 }}>
            {resolvedIntent.kind === "review_draft" ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Review outgoing draft"
                onPress={() =>
                  setRelayTarget({
                    action: "approve_wait",
                    itemId: resolvedIntent.itemId,
                    clientName: resolvedIntent.clientName,
                    clientSlug: resolvedIntent.clientSlug,
                    title: resolvedIntent.title,
                    draft: resolvedIntent.draftText,
                    question: resolvedIntent.question,
                    account: resolvedIntent.account,
                    threadId: resolvedIntent.threadId,
                    draftId: resolvedIntent.draftId,
                    agentId,
                    channel: resolvedIntent.channel,
                    hasDraft: true,
                  })
                }
                style={({ pressed }) => ({
                  minHeight: 36,
                  paddingHorizontal: 11,
                  borderRadius: 9,
                  backgroundColor: theme.colors.accent,
                  justifyContent: "center",
                  opacity: pressed ? 0.82 : 1,
                })}
              >
                <Text style={{ color: "#FFFFFF", fontSize: 12.5, fontWeight: "600" }}>
                  {resolvedIntent.primaryLabel}
                </Text>
              </Pressable>
            ) : null}

            {resolvedIntent.kind === "decide" || resolvedIntent.kind === "resolve_loop" ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={resolvedIntent.primaryLabel}
                onPress={() => setContextChoiceOpen(true)}
                style={({ pressed }) => ({
                  minHeight: 36,
                  paddingHorizontal: 11,
                  borderRadius: 9,
                  backgroundColor: theme.colors.accent,
                  justifyContent: "center",
                  opacity: pressed ? 0.82 : 1,
                })}
              >
                <Text style={{ color: "#FFFFFF", fontSize: 12.5, fontWeight: "600" }}>
                  {resolvedIntent.primaryLabel}
                </Text>
              </Pressable>
            ) : null}

            {resolvedIntent.kind === "archive_email" ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Archive linked Gmail thread"
                onPress={() =>
                  setArchiveEmailTarget({
                    itemId: resolvedIntent.itemId,
                    clientName: resolvedIntent.clientName,
                    clientSlug: resolvedIntent.clientSlug,
                    title: resolvedIntent.title,
                    account: resolvedIntent.account,
                    threadId: resolvedIntent.threadId,
                    agentId,
                  })
                }
                style={({ pressed }) => ({
                  minHeight: 36,
                  paddingHorizontal: 11,
                  borderRadius: 9,
                  backgroundColor: theme.colors.surface2,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  justifyContent: "center",
                  opacity: pressed ? 0.82 : 1,
                })}
              >
                <Text style={{ color: theme.colors.foreground, fontSize: 12.5, fontWeight: "600" }}>
                  {resolvedIntent.primaryLabel}
                </Text>
              </Pressable>
            ) : null}

            {resolvedIntent.kind === "quiet_status" &&
            resolvedIntent.canArchiveAgent &&
            resolvedIntent.item ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Archive thread"
                onPress={() => setArchiveAgentTarget(resolvedIntent.item)}
                style={({ pressed }) => ({
                  minHeight: 36,
                  paddingHorizontal: 10,
                  borderRadius: 9,
                  backgroundColor: theme.colors.surface2,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  justifyContent: "center",
                  opacity: pressed ? 0.82 : 1,
                })}
              >
                <Text style={{ color: theme.colors.foreground, fontSize: 12.5, fontWeight: "600" }}>
                  Archive
                </Text>
              </Pressable>
            ) : null}

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open Decision Desk"
              onPress={() => openScreen({ screenId: "home" })}
              style={({ pressed }) => ({
                minHeight: 36,
                paddingHorizontal: 11,
                borderRadius: 9,
                backgroundColor: theme.colors.surface2,
                borderWidth: 1,
                borderColor: theme.colors.border,
                justifyContent: "center",
                opacity: pressed ? 0.8 : 1,
              })}
            >
              <Text style={{ color: theme.colors.foreground, fontSize: 12.5, fontWeight: "600" }}>
                Desk
              </Text>
            </Pressable>
          </View>
        </View>
      </View>

      {/* Contextual Decision / Loop Resolution Popup */}
      {resolvedIntent.kind === "decide" || resolvedIntent.kind === "resolve_loop" ? (
        <DeskSheetModal
          open={contextChoiceOpen}
          title={`${resolvedIntent.clientName} · ${resolvedIntent.badgeLabel}`}
          icon={
            <Icon
              name={resolvedIntent.kind === "decide" ? "HelpCircle" : "CheckCircle2"}
              size={17}
              color={theme.colors.accent}
            />
          }
          theme={theme}
          maxWidth={680}
          onClose={() => setContextChoiceOpen(false)}
        >
          <View style={{ gap: 14 }}>
            <Text style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "600" }}>
              {resolvedIntent.title}
            </Text>
            {resolvedIntent.refresher.trim() !== resolvedIntent.title.trim() ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13.5, lineHeight: 19 }}>
                {resolvedIntent.refresher}
              </Text>
            ) : null}
            {resolvedIntent.kind === "decide" ? (
              <Text style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "600" }}>
                {resolvedIntent.question}
              </Text>
            ) : null}

            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingTop: 4 }}>
              {resolvedIntent.kind === "decide" ? (
                <DeskButton
                  label="Approve"
                  icon="Check"
                  primary
                  compact
                  theme={theme}
                  onPress={() => {
                    setContextChoiceOpen(false);
                    setRelayTarget({
                      action: "approve",
                      itemId: resolvedIntent.itemId,
                      clientName: resolvedIntent.clientName,
                      clientSlug: resolvedIntent.clientSlug,
                      title: resolvedIntent.title,
                      draft: null,
                      account: resolvedIntent.account,
                      threadId: resolvedIntent.threadId,
                      agentId,
                      channel: resolvedIntent.channel,
                      hasDraft: false,
                    });
                  }}
                />
              ) : null}

              <DeskButton
                label={resolvedIntent.kind === "resolve_loop" ? "Update / note" : "Edit reply"}
                icon="Pencil"
                compact
                theme={theme}
                onPress={() => {
                  setContextChoiceOpen(false);
                  setRelayTarget({
                    action: "edit",
                    itemId: resolvedIntent.itemId,
                    clientName: resolvedIntent.clientName,
                    clientSlug: resolvedIntent.clientSlug,
                    title: resolvedIntent.title,
                    draft: null,
                    account: resolvedIntent.account,
                    threadId: resolvedIntent.threadId,
                    agentId,
                    hasDraft: false,
                  });
                }}
              />

              {resolvedIntent.hasGmailThread && resolvedIntent.account && resolvedIntent.threadId ? (
                <DeskButton
                  label="Archive email"
                  icon="Archive"
                  compact
                  theme={theme}
                  onPress={() => {
                    setContextChoiceOpen(false);
                    setArchiveEmailTarget({
                      itemId: resolvedIntent.itemId,
                      clientName: resolvedIntent.clientName,
                      clientSlug: resolvedIntent.clientSlug,
                      title: resolvedIntent.title,
                      account: resolvedIntent.account!,
                      threadId: resolvedIntent.threadId!,
                      agentId,
                    });
                  }}
                />
              ) : null}

              <DeskButton
                label={resolvedIntent.kind === "resolve_loop" ? "Mark done" : "Dismiss"}
                icon="CheckCircle2"
                primary={resolvedIntent.kind === "resolve_loop"}
                compact
                theme={theme}
                onPress={() => {
                  setContextChoiceOpen(false);
                  setRelayTarget({
                    action: "dismiss",
                    itemId: resolvedIntent.itemId,
                    clientName: resolvedIntent.clientName,
                    clientSlug: resolvedIntent.clientSlug,
                    title: resolvedIntent.title,
                    draft: null,
                    account: resolvedIntent.account,
                    threadId: resolvedIntent.threadId,
                    agentId,
                  });
                }}
              />
            </View>
          </View>
        </DeskSheetModal>
      ) : null}

      <RelaySheetModal
        target={relayTarget}
        orchestratorName={snapshot.orchestratorName}
        theme={theme}
        sending={sending}
        onClose={() => setRelayTarget(null)}
        onSubmit={handleRelay}
      />

      <ArchiveEmailModal
        target={archiveEmailTarget}
        orchestratorName={snapshot.orchestratorName}
        theme={theme}
        sending={sending}
        onClose={() => setArchiveEmailTarget(null)}
        onSubmit={handleRelay}
      />

      <ArchiveConfirmModal
        item={archiveAgentTarget}
        theme={theme}
        archiving={archiving}
        onClose={() => setArchiveAgentTarget(null)}
        onConfirm={handleConfirmArchiveAgent}
      />
    </>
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
  const threadItems = itemsForAgent(snapshot.items, agentId);
  const linkedItem = threadItems[0] ?? null;
  const linkedInbox = snapshot.inboxMessages.find((m) => m.linkedAgentId === agentId) ?? null;
  const hasDraft = Boolean(linkedItem?.draft || linkedInbox?.draft);
  const draftCount = threadItems.filter((i) => i.bucket === "needs-you" && i.draft?.trim()).length;
  const hasEmail = Boolean(linkedItem?.sourceBodyHtml || linkedInbox?.bodyHtml || linkedInbox);
  const refCount =
    mergePreviewLinks(linkedItem?.previewLinks, linkedInbox?.previewLinks).length +
    mergeAttachments(linkedItem?.attachments, linkedInbox?.attachments).length;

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

  if (!hasDraft && !hasEmail && refCount === 0) return null;

  return (
    <ComposerPill
      icon={hasDraft ? "MailCheck" : hasEmail ? "Mail" : "Link"}
      label={draftCount > 1 ? `${draftCount} drafts ready` : hasDraft ? "Draft ready" : hasEmail ? "Source email" : "Links & files"}
      title="Quick look: draft, links, files, and source message"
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
  const threadItems = snapshot ? itemsForAgent(snapshot.items, agentId) : [];
  const linkedItem = threadItems[0] ?? null;
  const otherDrafts = threadItems.slice(1).filter((i) => i.bucket === "needs-you" && i.draft?.trim());
  const linkedInbox = snapshot?.inboxMessages.find((m) => m.linkedAgentId === agentId) ?? null;
  // Show one record's draft and source together: the thread's own item when it has a draft or is an explicit
  // decision, otherwise the linked email. Never mix one record's text with another's HTML.
  const itemOwns = Boolean(
    linkedItem && (linkedItem.draft || linkedItem.id.startsWith("dec:") || !linkedInbox?.draft?.bodyText),
  );
  const draftHtml = itemOwns ? linkedItem?.draftHtml ?? null : linkedInbox?.draft?.bodyHtml ?? null;
  const draftText = itemOwns ? linkedItem?.draft ?? null : linkedInbox?.draft?.bodyText ?? null;
  const emailHtml = itemOwns ? linkedItem?.sourceBodyHtml ?? null : linkedInbox?.bodyHtml ?? null;
  const emailText = itemOwns ? linkedItem?.sourceBodyText ?? "" : linkedInbox?.bodyText ?? "";
  const previewLinks = mergePreviewLinks(linkedItem?.previewLinks, linkedInbox?.previewLinks);
  const attachments = mergeAttachments(linkedItem?.attachments, linkedInbox?.attachments);
  const hasRefs = previewLinks.length + attachments.length > 0;

  return (
    <ScrollView style={{ maxHeight: 620 }} contentContainerStyle={{ padding: 14, gap: 12, maxWidth: 460 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <Text style={{ color: theme.colors.foreground, fontSize: 16, fontWeight: "600" }}>
          {draftText ? (otherDrafts.length > 0 ? `${otherDrafts.length + 1} staged drafts` : "Staged outgoing draft") : hasRefs && !emailText ? "Links & files" : "Linked source email"}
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

      {draftText && otherDrafts.length > 0 && linkedItem ? (
        <Text style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "600" }}>{linkedItem.title}</Text>
      ) : null}
      {draftText ? (
        <DeskHtmlView html={draftHtml} fallbackText={draftText} theme={theme} maxHeight={260} />
      ) : null}
      {otherDrafts.map((d) => (
        <View key={d.id} style={{ gap: 6 }}>
          <Text style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "600" }}>{d.title}</Text>
          <DeskHtmlView html={d.draftHtml} fallbackText={d.draft ?? ""} theme={theme} maxHeight={260} />
        </View>
      ))}

      {hasRefs ? (
        <View style={{ gap: 6 }}>
          {draftText || emailText ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>
              Links & files
            </Text>
          ) : null}
          <ProofAndAttachmentsGrid
            previewLinks={previewLinks}
            attachments={attachments}
            compact
            theme={theme}
          />
        </View>
      ) : null}

      {emailHtml || emailText ? (
        <View style={{ gap: 4 }}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>
            Source message
          </Text>
          <DeskHtmlView html={emailHtml} fallbackText={emailText} theme={theme} maxHeight={260} />
        </View>
      ) : null}
    </ScrollView>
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
  useDropStaleStagedTarget(relayTarget, setRelayTarget, snapshot?.items, toast, sending);

  const linkedItem = useMemo(
    () => (snapshot ? itemsForAgent(snapshot.items, params.agentId)[0] ?? null : null),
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
    if (sending) return;
    setSending(true);
    try {
      const res = await relayDecision(payload);
      if (!res.ok) {
        toast.error(res.error ?? "Could not reach orchestrator.");
        return;
      }
      setRelayTarget(null);
      toast.show(res.savedLocally ? "Cleared here. No thread was told." : `Relayed to ${res.orchestratorName ?? "orchestrator"}`, { variant: "success" });
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Relay failed.");
    } finally {
      setSending(false);
    }
  }

  // Derive display and relay metadata atomically from ONE chosen record so draft and thread IDs never mismatch
  // An explicit decision (including a staged one) never borrows a linked email's draft.
  const useItemSource = Boolean(
    linkedItem && (linkedItem.draft || linkedItem.id.startsWith("dec:") || !linkedInbox?.draft?.bodyText),
  );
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
  useDropStaleStagedTarget(relayTarget, setRelayTarget, snapshot?.items, toast, sending);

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
    if (sending) return;
    setSending(true);
    try {
      const res = await relayDecision(payload);
      if (!res.ok) {
        toast.error(res.error ?? "Could not reach orchestrator.");
        return;
      }
      setRelayTarget(null);
      setStartSeed(null);
      toast.show(res.savedLocally ? "Cleared here. No thread was told." : `Relayed to ${res.orchestratorName ?? "orchestrator"}`, { variant: "success" });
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
                  {item.dueDate ? ` · due ${formatDueShort(item.dueDate)}` : ""}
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
