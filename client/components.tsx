import type { PluginHostProps, PluginScreenProps } from "@getpaseo/plugin/client";
import {
  AgentChat,
  Icon,
  Modal,
  TextInput,
  copyText,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type {
  BriefCard,
  CalendarProposal,
  DeskItem,
  RelayAction,
} from "../shared/contracts";
import { bucketColor, bucketLabel, formatRelativeAge } from "./data";

export interface RelayTarget {
  action: RelayAction;
  itemId: string;
  clientName: string;
  title: string;
  draft: string | null;
}

export function ClientMonogram({
  monogram,
  theme,
  size = 26,
}: {
  monogram: string;
  theme: PluginHostProps["theme"];
  size?: number;
}) {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: 7,
        backgroundColor: theme.colors.surface2,
        borderWidth: 1,
        borderColor: theme.colors.border,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Text
        style={{
          color: theme.colors.foreground,
          fontSize: Math.max(10, Math.round(size * 0.42)),
          fontWeight: "700",
        }}
      >
        {monogram}
      </Text>
    </View>
  );
}

export function DeskButton({
  label,
  icon,
  primary = false,
  subtle = false,
  disabled = false,
  fullWidth = false,
  theme,
  onPress,
}: {
  label: string;
  icon?: string;
  primary?: boolean;
  subtle?: boolean;
  disabled?: boolean;
  fullWidth?: boolean;
  theme: PluginHostProps["theme"];
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 44,
        flex: fullWidth ? 1 : undefined,
        paddingHorizontal: 14,
        paddingVertical: 10,
        borderRadius: 11,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 7,
        opacity: disabled ? 0.45 : pressed ? 0.84 : 1,
        backgroundColor: primary
          ? theme.colors.accent
          : subtle
            ? "transparent"
            : theme.colors.surface2,
        borderWidth: subtle ? 0 : 1,
        borderColor: primary ? theme.colors.accent : theme.colors.border,
      })}
    >
      {icon ? (
        <Icon
          name={icon}
          size={16}
          color={
            primary
              ? theme.colors.accentForeground
              : subtle
                ? theme.colors.foregroundMuted
                : theme.colors.foreground
          }
        />
      ) : null}
      <Text
        numberOfLines={1}
        style={{
          color: primary
            ? theme.colors.accentForeground
            : subtle
              ? theme.colors.foregroundMuted
              : theme.colors.foreground,
          fontSize: 15,
          fontWeight: primary ? "600" : "500",
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function StatePill({
  label,
  color,
  theme,
}: {
  label: string;
  color: string;
  theme: PluginHostProps["theme"];
}) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderRadius: 999,
        backgroundColor: theme.colors.surface2,
        borderWidth: 1,
        borderColor: theme.colors.border,
      }}
    >
      <View style={{ width: 7, height: 7, borderRadius: 999, backgroundColor: color }} />
      <Text style={{ color, fontSize: 12, fontWeight: "600" }}>{label}</Text>
    </View>
  );
}

export function QueueRow({
  item,
  selected,
  handedOff,
  theme,
  onPress,
}: {
  item: DeskItem;
  selected: boolean;
  handedOff: boolean;
  theme: PluginHostProps["theme"];
  onPress: () => void;
}) {
  const color = handedOff
    ? theme.colors.statusSuccess
    : bucketColor(item.bucket, item.overdue, theme);
  const rightMeta = item.overdue
    ? `${item.overdueDays}d late`
    : item.dueDate && (item.bucket === "waiting" || item.bucket === "parked")
      ? item.dueDate
      : formatRelativeAge(item.timestamp);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${item.title}, ${item.clientName}`}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 11,
        minHeight: 56,
        paddingHorizontal: 12,
        paddingVertical: 10,
        borderRadius: 12,
        backgroundColor: selected
          ? theme.colors.surface1
          : pressed
            ? theme.colors.surface2
            : "transparent",
        borderWidth: 1,
        borderColor: selected ? theme.colors.border : "transparent",
        opacity: handedOff ? 0.62 : 1,
      })}
    >
      <View style={{ width: 8, height: 8, borderRadius: 999, backgroundColor: color }} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          numberOfLines={1}
          style={{
            color: theme.colors.foreground,
            fontSize: 15,
            fontWeight: selected ? "600" : "500",
            lineHeight: 21,
          }}
        >
          {item.title}
        </Text>
        <Text
          numberOfLines={1}
          style={{
            color: theme.colors.foregroundMuted,
            fontSize: 13,
            lineHeight: 18,
            marginTop: 1,
          }}
        >
          {handedOff ? "Sent to orchestrator · " : ""}
          {item.clientName}
          {item.draft ? " · draft ready" : ""}
          {item.dueDate ? ` · due ${item.dueDate}` : ""}
        </Text>
      </View>
      {rightMeta ? (
        <Text
          style={{
            color: item.overdue ? theme.colors.statusDanger : theme.colors.foregroundMuted,
            fontSize: 12,
            fontWeight: item.overdue ? "600" : "400",
          }}
        >
          {rightMeta}
        </Text>
      ) : null}
    </Pressable>
  );
}

export function DecisionCard({
  item,
  handedOffLabel,
  theme,
  hostId,
  layout,
  navigation,
  showInlineDecisionButtons,
  onRelay,
  onOpenClient,
  onWake,
  onRequestArchive,
  waking,
}: {
  item: DeskItem;
  handedOffLabel: string | null;
  theme: PluginHostProps["theme"];
  hostId: string;
  layout: PluginHostProps["layout"];
  navigation: PluginScreenProps["navigation"];
  showInlineDecisionButtons: boolean;
  onRelay: (target: RelayTarget) => void;
  onOpenClient?: (slug: string) => void;
  onWake: (item: DeskItem) => void;
  onRequestArchive: (item: DeskItem) => void;
  waking: boolean;
}) {
  const toast = useToast();
  const [sourceOpen, setSourceOpen] = useState(false);
  const [peekOpen, setPeekOpen] = useState(false);

  useEffect(() => {
    setPeekOpen(false);
    setSourceOpen(false);
  }, [item.id]);

  const canEmbedChat = typeof AgentChat === "function" && Boolean(item.agentId);
  const pillColor = handedOffLabel
    ? theme.colors.statusSuccess
    : bucketColor(item.bucket, item.overdue, theme);
  const pillText = handedOffLabel
    ? handedOffLabel
    : item.overdue
      ? `${bucketLabel(item.bucket)} · ${item.overdueDays}d late`
      : bucketLabel(item.bucket);

  function openThread() {
    if (!item.agentId) return;
    if (navigation?.openAgent) {
      navigation.openAgent({
        agentId: item.agentId,
        serverId: hostId,
        ...(navigation.supportsFocusHost ? { focusHost: true } : {}),
      });
    } else {
      toast.show(`Thread ${item.agentShortId ?? item.agentId}`, { variant: "info" });
    }
  }

  async function copyDraftOrSummary() {
    const text = item.draft || `${item.clientName}: ${item.refresher}`;
    try {
      await copyText(text);
      toast.show(item.draft ? "Copied draft" : "Copied summary", { variant: "success" });
    } catch {
      toast.error("Could not copy to clipboard.");
    }
  }

  return (
    <View
      style={{
        backgroundColor: theme.colors.surface1,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: theme.colors.border,
        overflow: "hidden",
      }}
    >
      {/* Header band */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          paddingHorizontal: 16,
          paddingVertical: 12,
          backgroundColor: theme.colors.surface2,
          borderBottomWidth: 1,
          borderColor: theme.colors.border,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flex: 1, minWidth: 0 }}>
          <ClientMonogram monogram={item.clientMonogram} theme={theme} size={26} />
          <Text
            numberOfLines={1}
            style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "600" }}
          >
            {item.clientName}
          </Text>
        </View>
        <StatePill label={pillText} color={pillColor} theme={theme} />
      </View>

      {/* Body (>=16px readable mobile copy) */}
      <View style={{ padding: layout.compact ? 16 : 22, gap: 14 }}>
        <Text
          selectable
          style={{
            color: theme.colors.foreground,
            fontSize: layout.compact ? 20 : 23,
            fontWeight: "600",
            lineHeight: layout.compact ? 26 : 30,
          }}
        >
          {item.title}
        </Text>

        {/* 1-line refresher */}
        {item.refresher.trim() !== item.title.trim() ? (
          <Text
            selectable
            style={{
              color: theme.colors.foregroundMuted,
              fontSize: 16,
              lineHeight: 23,
            }}
          >
            {item.refresher}
          </Text>
        ) : null}

        {/* Decision question */}
        {item.question ? (
          <Text
            style={{
              color: theme.colors.foreground,
              fontSize: 16,
              fontWeight: "600",
              lineHeight: 23,
            }}
          >
            {item.question}
          </Text>
        ) : null}

        {/* Word-for-word outgoing draft */}
        {item.draft ? (
          <View
            style={{
              backgroundColor: theme.colors.surface0,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: theme.colors.border,
              padding: 14,
              gap: 6,
            }}
          >
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>
              Word-for-word draft
              {item.draftChannel ? ` · ${item.draftChannel}` : ""}
              {item.draftRecipient ? ` to ${item.draftRecipient}` : ""}
            </Text>
            <Text
              selectable
              style={{
                color: theme.colors.foreground,
                fontSize: 16,
                lineHeight: 24,
              }}
            >
              {item.draft}
            </Text>
          </View>
        ) : null}

        {/* Desktop inline Approve / Edit / Dismiss (mobile uses sticky bottom thumb bar) */}
        {showInlineDecisionButtons && item.bucket === "needs-you" ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingTop: 2 }}>
            <DeskButton
              label="Approve"
              icon="Check"
              primary
              theme={theme}
              onPress={() =>
                onRelay({
                  action: "approve",
                  itemId: item.id,
                  clientName: item.clientName,
                  title: item.title,
                  draft: item.draft,
                })
              }
            />
            <DeskButton
              label="Edit"
              icon="Pencil"
              theme={theme}
              onPress={() =>
                onRelay({
                  action: "edit",
                  itemId: item.id,
                  clientName: item.clientName,
                  title: item.title,
                  draft: item.draft,
                })
              }
            />
            <DeskButton
              label="Dismiss"
              icon="X"
              theme={theme}
              onPress={() =>
                onRelay({
                  action: "dismiss",
                  itemId: item.id,
                  clientName: item.clientName,
                  title: item.title,
                  draft: item.draft,
                })
              }
            />
          </View>
        ) : null}

        {/* Thread & utility controls */}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {item.canOpenThread ? (
            <DeskButton
              label="Open thread"
              icon="ArrowUpRight"
              primary={item.bucket !== "needs-you"}
              theme={theme}
              onPress={openThread}
            />
          ) : null}

          {canEmbedChat ? (
            <DeskButton
              label={peekOpen ? "Hide peek" : "Peek chat"}
              icon="MessageSquare"
              theme={theme}
              onPress={() => setPeekOpen((v) => !v)}
            />
          ) : null}

          {item.canWake ? (
            <DeskButton
              label={waking ? "Waking..." : "Wake"}
              icon="Zap"
              disabled={waking}
              theme={theme}
              onPress={() => onWake(item)}
            />
          ) : null}

          {!layout.compact && onOpenClient ? (
            <DeskButton
              label="Client space"
              icon="FolderOpen"
              subtle
              theme={theme}
              onPress={() => onOpenClient(item.clientSlug)}
            />
          ) : null}

          {!layout.compact ? (
            <DeskButton
              label={item.draft ? "Copy draft" : "Copy"}
              icon="Copy"
              subtle
              theme={theme}
              onPress={() => void copyDraftOrSummary()}
            />
          ) : null}

          {!layout.compact && item.agentId && !item.agentArchived ? (
            <DeskButton
              label="Archive..."
              icon="Archive"
              subtle
              theme={theme}
              onPress={() => onRequestArchive(item)}
            />
          ) : null}
        </View>

        {/* Read-only embedded AgentChat peek */}
        {peekOpen && canEmbedChat && item.agentId ? (
          <View
            style={{
              height: layout.compact ? 320 : 380,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: theme.colors.border,
              backgroundColor: theme.colors.surface0,
              overflow: "hidden",
            }}
          >
            <AgentChat agentId={item.agentId} hostId={hostId} composer={false} />
          </View>
        ) : null}

        {/* Collapsed source provenance */}
        <View
          style={{
            borderTopWidth: 1,
            borderColor: theme.colors.border,
            paddingTop: 8,
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Toggle source details"
            onPress={() => setSourceOpen((v) => !v)}
            style={{
              minHeight: 44,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 14, fontWeight: "500" }}>
              Source &amp; thread details
            </Text>
            <Icon
              name={sourceOpen ? "ChevronUp" : "ChevronDown"}
              size={16}
              color={theme.colors.foregroundMuted}
            />
          </Pressable>
          {sourceOpen ? (
            <View style={{ gap: 5, paddingBottom: 4 }}>
              <Text selectable style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>
                Sources: {item.origins.join(", ")} (read-only)
              </Text>
              {item.agentId ? (
                <Text selectable style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>
                  Thread: {item.agentShortId} ({item.agentStatus ?? "active"})
                  {item.provider ? ` · ${item.provider}` : ""}
                </Text>
              ) : null}
              {item.loopId ? (
                <Text selectable style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>
                  Open loop: {item.loopId} ({item.loopState ?? "open"})
                  {item.dueDate ? ` · due ${item.dueDate}` : ""}
                </Text>
              ) : null}
              {item.trackedChannel ? (
                <Text selectable style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>
                  Tracked {item.trackedChannel}: {item.trackedState}
                </Text>
              ) : null}
              {layout.compact ? (
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingTop: 6 }}>
                  {onOpenClient ? (
                    <DeskButton
                      label="Client space"
                      icon="FolderOpen"
                      theme={theme}
                      onPress={() => onOpenClient(item.clientSlug)}
                    />
                  ) : null}
                  <DeskButton
                    label={item.draft ? "Copy draft" : "Copy"}
                    icon="Copy"
                    theme={theme}
                    onPress={() => void copyDraftOrSummary()}
                  />
                  {item.agentId && !item.agentArchived ? (
                    <DeskButton
                      label="Archive..."
                      icon="Archive"
                      theme={theme}
                      onPress={() => onRequestArchive(item)}
                    />
                  ) : null}
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
      </View>
    </View>
  );
}

export function CalendarProposalCard({
  proposal,
  handedOffLabel,
  theme,
  onRelay,
}: {
  proposal: CalendarProposal;
  handedOffLabel: string | null;
  theme: PluginHostProps["theme"];
  onRelay: (target: RelayTarget) => void;
}) {
  return (
    <View
      style={{
        backgroundColor: theme.colors.surface1,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: theme.colors.border,
        padding: 16,
        gap: 10,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          flexWrap: "wrap",
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <ClientMonogram monogram={proposal.clientMonogram} theme={theme} size={24} />
          <Text style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "600" }}>
            {proposal.clientName}
          </Text>
        </View>
        <StatePill
          label={
            handedOffLabel ??
            proposal.proposedTime ??
            (proposal.dueDate ? `Due ${proposal.dueDate}` : "Proposed hold")
          }
          color={
            handedOffLabel
              ? theme.colors.statusSuccess
              : proposal.urgency === "high"
                ? theme.colors.statusWarning
                : theme.colors.foregroundMuted
          }
          theme={theme}
        />
      </View>

      <Text style={{ color: theme.colors.foreground, fontSize: 17, fontWeight: "600", lineHeight: 23 }}>
        {proposal.title}
      </Text>

      {proposal.summary.trim() !== proposal.title.trim() ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 16, lineHeight: 22 }}>
          {proposal.summary}
        </Text>
      ) : null}

      {proposal.who ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>
          With: {proposal.who} · via {proposal.source}
        </Text>
      ) : null}

      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingTop: 4 }}>
        <DeskButton
          label="Approve hold"
          icon="Check"
          primary
          theme={theme}
          onPress={() =>
            onRelay({
              action: "approve",
              itemId: proposal.id,
              clientName: proposal.clientName,
              title: `Calendar: ${proposal.title}${proposal.proposedTime ? ` (${proposal.proposedTime})` : ""}`,
              draft: null,
            })
          }
        />
        <DeskButton
          label="Edit"
          icon="Pencil"
          theme={theme}
          onPress={() =>
            onRelay({
              action: "edit",
              itemId: proposal.id,
              clientName: proposal.clientName,
              title: `Calendar: ${proposal.title}`,
              draft: proposal.proposedTime ? `Propose alternate time instead of ${proposal.proposedTime}` : null,
            })
          }
        />
        <DeskButton
          label="Dismiss"
          icon="X"
          theme={theme}
          onPress={() =>
            onRelay({
              action: "dismiss",
              itemId: proposal.id,
              clientName: proposal.clientName,
              title: `Calendar: ${proposal.title}`,
              draft: null,
            })
          }
        />
      </View>
    </View>
  );
}

export function BriefSummaryCard({
  brief,
  theme,
}: {
  brief: BriefCard;
  theme: PluginHostProps["theme"];
}) {
  return (
    <View
      style={{
        backgroundColor: theme.colors.surface1,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: theme.colors.border,
        padding: 18,
        gap: 10,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
        }}
      >
        <Text style={{ color: theme.colors.foreground, fontSize: 19, fontWeight: "600" }}>
          {brief.title}
        </Text>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>
          {formatRelativeAge(brief.generatedAt)}
        </Text>
      </View>
      {brief.headline ? (
        <Text style={{ color: theme.colors.foreground, fontSize: 16, fontWeight: "500", lineHeight: 23 }}>
          {brief.headline}
        </Text>
      ) : null}
      <View style={{ gap: 8, paddingTop: 2 }}>
        {brief.bullets.map((line, i) => (
          <Text
            key={`${brief.id}-${i}`}
            selectable
            style={{ color: theme.colors.foregroundMuted, fontSize: 16, lineHeight: 23 }}
          >
            · {line}
          </Text>
        ))}
      </View>
    </View>
  );
}

const DISMISS_REASONS = ["Already handled", "Not relevant", "Snooze until tomorrow", "Wrong context"];

export function RelaySheetModal({
  target,
  orchestratorName,
  sending,
  theme,
  onClose,
  onSend,
}: {
  target: RelayTarget | null;
  orchestratorName: string | null;
  sending: boolean;
  theme: PluginHostProps["theme"];
  onClose: () => void;
  onSend: (payload: {
    action: RelayAction;
    itemId: string;
    clientName: string;
    title: string;
    customMessage: string;
  }) => void;
}) {
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (!target) return;
    const verb = target.action.toUpperCase();
    const header = `[Decision Desk] ${verb} | Client: ${target.clientName} | Ref: ${target.itemId}\nItem: ${target.title}`;
    if (target.action === "approve") {
      setMessage(
        `${header}\nInstruction: Approved via Decision Desk. Proceed through the standard approval flow.`,
      );
    } else if (target.action === "edit") {
      setMessage(
        target.draft
          ? `${header}\nUpdated draft:\n${target.draft}`
          : `${header}\nEdit instructions:\n`,
      );
    } else {
      setMessage(`${header}\nDismiss reason: Already handled`);
    }
  }, [target]);

  const title =
    target?.action === "approve"
      ? "Approve via orchestrator"
      : target?.action === "edit"
        ? "Edit & relay to orchestrator"
        : "Dismiss via orchestrator";

  return (
    <Modal
      title={title}
      icon={<Icon name="Send" size={18} color={theme.colors.accent} />}
      open={Boolean(target)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Modal.Content>
        {target ? (
          <View style={{ gap: 14 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 15, lineHeight: 21 }}>
              Posts only to {orchestratorName ?? "your orchestrator agent"}. Never sends email,
              WhatsApp, or calendar invites directly.
            </Text>

            {target.action === "dismiss" ? (
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                {DISMISS_REASONS.map((reason) => (
                  <DeskButton
                    key={reason}
                    label={reason}
                    theme={theme}
                    onPress={() =>
                      setMessage((prev) =>
                        prev.includes("Dismiss reason:")
                          ? prev.replace(/Dismiss reason:.*/, `Dismiss reason: ${reason}`)
                          : `${prev}\nDismiss reason: ${reason}`,
                      )
                    }
                  />
                ))}
              </View>
            ) : null}

            <TextInput
              multiline
              value={message}
              onChangeText={setMessage}
              placeholder="Message for orchestrator..."
              placeholderTextColor={theme.colors.foregroundMuted}
              style={{
                minHeight: 120,
                padding: 12,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: theme.colors.border,
                backgroundColor: theme.colors.surface0,
                color: theme.colors.foreground,
                fontSize: 16,
                lineHeight: 22,
                textAlignVertical: "top",
              }}
            />

            <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 10 }}>
              <DeskButton label="Cancel" theme={theme} onPress={onClose} />
              <DeskButton
                label={sending ? "Sending..." : `Send to ${orchestratorName ?? "Orchestrator"}`}
                icon="Send"
                primary
                disabled={sending || !message.trim()}
                theme={theme}
                onPress={() =>
                  onSend({
                    action: target.action,
                    itemId: target.itemId,
                    clientName: target.clientName,
                    title: target.title,
                    customMessage: message.trim(),
                  })
                }
              />
            </View>
          </View>
        ) : null}
      </Modal.Content>
    </Modal>
  );
}

export function ArchiveConfirmModal({
  item,
  theme,
  archiving,
  onCancel,
  onConfirm,
}: {
  item: DeskItem | null;
  theme: PluginHostProps["theme"];
  archiving: boolean;
  onCancel: () => void;
  onConfirm: (item: DeskItem) => void;
}) {
  return (
    <Modal
      title="Archive Paseo thread?"
      icon={<Icon name="Archive" size={18} color={theme.colors.statusWarning} />}
      open={Boolean(item)}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <Modal.Content>
        {item ? (
          <View style={{ gap: 16 }}>
            <Text style={{ color: theme.colors.foreground, fontSize: 16, fontWeight: "600" }}>
              {item.title}
            </Text>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 15, lineHeight: 22 }}>
              Archives only the Paseo thread ({item.agentShortId}). Email, WhatsApp, and local
              files are never changed.
            </Text>
            <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 10 }}>
              <DeskButton label="Cancel" theme={theme} onPress={onCancel} />
              <DeskButton
                label={archiving ? "Archiving..." : "Confirm archive"}
                icon="Archive"
                primary
                disabled={archiving}
                theme={theme}
                onPress={() => onConfirm(item)}
              />
            </View>
          </View>
        ) : null}
      </Modal.Content>
    </Modal>
  );
}
