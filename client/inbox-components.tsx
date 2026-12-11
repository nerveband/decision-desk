import type { PluginHostProps, PluginScreenProps } from "@getpaseo/plugin/client";
import {
  AgentChat,
  ExternalLink,
  HtmlFrame,
  Icon,
  copyText,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { DeskDeviceSettingsValues, InboxMessage } from "../shared/contracts";
import {
  ClientMonogram,
  DeskButton,
  StatePill,
  TagPillRow,
  type RelayTarget,
  type StartTaskSeed,
} from "./components";
import { DEFAULT_DEVICE_PREFS, formatRelativeAge, useLiveAgentStatus } from "./data";
import { DeskHtmlView } from "./html-view";
import type { ArchiveEmailTarget, RetagTarget } from "./modals";
import { OriginBadgeStrip, filterNonOriginTags, originInputForInbox } from "./origin-icons";
import {
  ContextTriggerBox,
  DeskTooltip,
  WorkingStatusBanner,
  type ChatModalTarget,
} from "./motion";

function channelLabel(channel: InboxMessage["channel"]): string {
  switch (channel) {
    case "gmail":
      return "Email";
    case "whatsapp":
      return "WhatsApp";
    case "slack":
      return "Slack";
    case "imessage":
      return "iMessage";
  }
}

function inboxBucketLabel(bucket: InboxMessage["bucket"], hasDraft: boolean): string {
  if (hasDraft) return "Draft ready";
  switch (bucket) {
    case "urgent":
      return "Urgent";
    case "client_request":
      return "Request";
    case "reply_needed":
      return "Reply needed";
    case "campaign_update":
      return "Campaign";
    case "appointment":
      return "Calendar";
    case "fyi":
      return "FYI";
  }
}

function inboxBucketColor(msg: InboxMessage, theme: PluginHostProps["theme"]): string {
  if (msg.draft) return theme.colors.statusSuccess;
  if (msg.bucket === "urgent" || msg.urgency === "high") return theme.colors.statusDanger;
  if (msg.bucket === "client_request" || msg.bucket === "reply_needed") {
    return theme.colors.statusWarning;
  }
  return theme.colors.foregroundMuted;
}

export function InboxQueueRow({
  message,
  selected,
  handedOff,
  showTags = false,
  showTimes = true,
  showOriginIcons = true,
  showClientName = true,
  compact = false,
  theme,
  onPress,
  onOpenContextMenu,
}: {
  message: InboxMessage;
  selected: boolean;
  handedOff: boolean;
  showTags?: boolean;
  showTimes?: boolean;
  showOriginIcons?: boolean;
  showClientName?: boolean;
  compact?: boolean;
  theme: PluginHostProps["theme"];
  onPress: () => void;
  onOpenContextMenu?: () => void;
}) {
  const dotColor = handedOff ? theme.colors.statusSuccess : inboxBucketColor(message, theme);
  const age = showTimes ? formatRelativeAge(message.receivedAt) : "";

  const subParts: string[] = [];
  if (showClientName) subParts.push(message.fromName, message.clientName);
  if (showTags) {
    const cleanTags = filterNonOriginTags(message.tags).slice(0, 2);
    if (cleanTags.length > 0) subParts.push(...cleanTags);
  }
  const subText = subParts.join(" · ");
  const hasSubRow = showOriginIcons || subText.length > 0;

  return (
    <ContextTriggerBox onOpenMenu={onOpenContextMenu}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${message.clientName}: ${message.subject}`}
        onPress={onPress}
        onLongPress={onOpenContextMenu}
        style={({ pressed }) => ({
          flexDirection: "row",
          alignItems: "center",
          gap: compact ? 8 : 10,
          minHeight: compact ? (hasSubRow ? 44 : 38) : hasSubRow ? 54 : 46,
          paddingHorizontal: compact ? 10 : 12,
          paddingVertical: compact ? 6 : hasSubRow ? 9 : 7,
          borderRadius: compact ? 10 : 12,
          backgroundColor: selected
            ? theme.colors.surface2
            : pressed
              ? theme.colors.surface1
              : "transparent",
          borderWidth: 1,
          borderColor: selected ? theme.colors.border : "transparent",
        })}
      >
      <View
        style={{
          width: compact ? 7 : 8,
          height: compact ? 7 : 8,
          borderRadius: 4,
          backgroundColor: dotColor,
        }}
      />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          numberOfLines={1}
          style={{
            color: theme.colors.foreground,
            fontSize: compact ? 13.5 : 14.5,
            fontWeight: message.unread || selected ? "600" : "500",
            lineHeight: compact ? 18 : 20,
          }}
        >
          {message.subject}
        </Text>
        {hasSubRow ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 5, marginTop: 1 }}>
            {showOriginIcons ? (
              <OriginBadgeStrip input={originInputForInbox(message)} theme={theme} mode="compact" />
            ) : null}
            {subText ? (
              <Text
                numberOfLines={1}
                style={{
                  color: theme.colors.foregroundMuted,
                  fontSize: compact ? 11.5 : 12.5,
                  lineHeight: compact ? 15 : 17,
                  flex: 1,
                  minWidth: 0,
                }}
              >
                {subText}
              </Text>
            ) : null}
          </View>
        ) : null}
      </View>
      {age ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: compact ? 11 : 12 }}>
          {age}
        </Text>
      ) : null}
      </Pressable>
    </ContextTriggerBox>
  );
}

/**
 * Full inline email & message reader built on Paseo's sandboxed HtmlFrame + AgentChat.
 * Supports client re-tagging, live agent steering, and Gmail archiving via orchestrator.
 */
export function InboxMessageCard({
  message,
  handedOffLabel,
  theme,
  hostId,
  layout,
  navigation,
  showInlineActionBar,
  prefs = DEFAULT_DEVICE_PREFS,
  onStartTask,
  onRelay,
  onArchiveEmail,
  onRetag,
  onOpenClient,
  onOpenChatModal,
  chatDocked = false,
}: {
  message: InboxMessage;
  handedOffLabel: string | null;
  theme: PluginHostProps["theme"];
  hostId: string;
  layout: PluginHostProps["layout"];
  navigation: PluginScreenProps["navigation"];
  showInlineActionBar: boolean;
  prefs?: DeskDeviceSettingsValues;
  onStartTask: (seed: StartTaskSeed) => void;
  onRelay: (target: RelayTarget) => void;
  onArchiveEmail?: (target: ArchiveEmailTarget) => void;
  onRetag?: (target: RetagTarget) => void;
  onOpenClient?: (slug: string) => void;
  onOpenChatModal?: (chat: ChatModalTarget) => void;
  chatDocked?: boolean;
}) {
  const toast = useToast();
  const liveAgentStatus = useLiveAgentStatus(message.linkedAgentId, hostId, null);
  const isWorkingLive = liveAgentStatus === "running" || liveAgentStatus === "initializing";

  const [showPlainBody, setShowPlainBody] = useState(false);
  const [chatOpen, setChatOpen] = useState(prefs.defaultChatMode !== "closed");

  useEffect(() => {
    setShowPlainBody(false);
    setChatOpen(prefs.defaultChatMode !== "closed" && Boolean(message.linkedAgentId));
  }, [message.id, prefs.defaultChatMode, message.linkedAgentId]);

  const canEmbedChat = typeof AgentChat === "function" && Boolean(message.linkedAgentId);
  const canExternalLink = typeof ExternalLink === "function";
  const hasNativeHtmlFrame = typeof HtmlFrame === "function";
  const canArchiveGmail = Boolean(
    message.channel === "gmail" && message.account && message.threadId && onArchiveEmail,
  );

  function openLinkedAgent() {
    if (!message.linkedAgentId) return;
    if (navigation?.openAgent) {
      navigation.openAgent({
        agentId: message.linkedAgentId,
        serverId: hostId,
        ...(navigation.supportsFocusHost ? { focusHost: true } : {}),
      });
    }
  }

  return (
    <View
      style={{
        backgroundColor: theme.colors.surface1,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: isWorkingLive ? theme.colors.statusSuccess : theme.colors.border,
        overflow: "hidden",
      }}
    >
      {/* Header with clickable client re-tag */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          paddingHorizontal: layout.compact ? 12 : 16,
          paddingVertical: layout.compact ? 7 : 10,
          backgroundColor: theme.colors.surface2,
          borderBottomWidth: 1,
          borderColor: theme.colors.border,
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Change client tag for ${message.clientName}`}
          disabled={!onRetag}
          onPress={() =>
            onRetag?.({
              itemId: message.id,
              title: message.subject,
              currentSlug: message.clientSlug,
              currentName: message.clientName,
              agentId: message.linkedAgentId,
              threadId: message.threadId,
            })
          }
          style={({ pressed }) => ({
            flexDirection: "row",
            alignItems: "center",
            gap: layout.compact ? 7 : 10,
            flex: 1,
            minWidth: 0,
            opacity: pressed ? 0.75 : 1,
          })}
        >
          <ClientMonogram monogram={message.clientMonogram} theme={theme} size={layout.compact ? 22 : 26} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text
              numberOfLines={1}
              style={{
                color: theme.colors.foreground,
                fontSize: layout.compact ? 13 : 14,
                fontWeight: "600",
              }}
            >
              {message.fromName}
            </Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
              <Text
                numberOfLines={1}
                style={{ color: theme.colors.foregroundMuted, fontSize: layout.compact ? 11 : 12 }}
              >
                {message.clientName} · {channelLabel(message.channel)}
                {message.account ? ` (${message.account})` : ""}
              </Text>
              {onRetag ? <Icon name="Pencil" size={10} color={theme.colors.foregroundMuted} /> : null}
            </View>
          </View>
        </Pressable>
        <StatePill
          label={
            isWorkingLive
              ? "Working"
              : handedOffLabel ?? inboxBucketLabel(message.bucket, Boolean(message.draft))
          }
          color={
            isWorkingLive || handedOffLabel
              ? theme.colors.statusSuccess
              : inboxBucketColor(message, theme)
          }
          theme={theme}
          working={isWorkingLive}
          compact={layout.compact}
        />
      </View>

      <View style={{ padding: layout.compact ? 12 : 18, gap: layout.compact ? 8 : 12 }}>
        <View style={{ gap: layout.compact ? 5 : 6 }}>
          <Text
            selectable
            style={{
              color: theme.colors.foreground,
              fontSize: layout.compact ? 16 : 21,
              fontWeight: "600",
              lineHeight: layout.compact ? 21 : 28,
            }}
          >
            {message.subject}
          </Text>
          {message.receivedAt ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: layout.compact ? 11.5 : 13 }}>
              Received {formatRelativeAge(message.receivedAt)}
              {message.fromAddress ? ` · ${message.fromAddress}` : ""}
            </Text>
          ) : null}
          <OriginBadgeStrip input={originInputForInbox(message)} theme={theme} mode="labeled" />
          {prefs.showThreadTags ? <TagPillRow tags={filterNonOriginTags(message.tags)} theme={theme} /> : null}
        </View>

        {isWorkingLive ? (
          <WorkingStatusBanner
            theme={theme}
            onSteer={
              message.linkedAgentId && (canEmbedChat || navigation?.openAgent)
                ? () => {
                    const useModal = Boolean(
                      onOpenChatModal &&
                        (prefs.chatPlacement === "modal" ||
                          chatDocked ||
                          prefs.chatPlacement === "column"),
                    );
                    if (useModal && onOpenChatModal && canEmbedChat) {
                      onOpenChatModal({
                        agentId: message.linkedAgentId!,
                        title: message.subject,
                        clientName: message.clientName,
                        fallbackStatus: null,
                      });
                    } else if (canEmbedChat && !chatDocked) {
                      setChatOpen(true);
                    } else {
                      openLinkedAgent();
                    }
                  }
                : undefined
            }
          />
        ) : null}

        {isWorkingLive &&
        !chatDocked &&
        !(
          onOpenChatModal &&
          (prefs.chatPlacement === "modal" || prefs.chatPlacement === "column")
        ) &&
        chatOpen &&
        canEmbedChat &&
        message.linkedAgentId ? (
          <View
            style={{
              height: layout.compact ? 320 : 380,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: theme.colors.statusSuccess,
              backgroundColor: theme.colors.surface0,
              overflow: "hidden",
            }}
          >
            <AgentChat
              agentId={message.linkedAgentId}
              hostId={hostId}
              composer={{ controls: "all", placeholder: "Dictate or steer this thread..." }}
            />
          </View>
        ) : null}

        {message.attachments.length > 0 ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {message.attachments.map((att, idx) => (
              <View
                key={`${att.name}-${idx}`}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: 8,
                  backgroundColor: theme.colors.surface2,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                }}
              >
                <Icon name="Paperclip" size={13} color={theme.colors.foregroundMuted} />
                <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "500" }}>
                  {att.name}
                </Text>
              </View>
            ))}
          </View>
        ) : null}

        {/* Sandboxed HTML email view or clean plain/Markdown body */}
        <View style={{ gap: 6 }}>
          {message.bodyHtml && hasNativeHtmlFrame ? (
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>
                {showPlainBody ? "Plain text view" : "Sandboxed HTML email (tracking blocked)"}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Switch email HTML or plain text"
                onPress={() => setShowPlainBody((v) => !v)}
                style={{
                  paddingHorizontal: 8,
                  paddingVertical: 4,
                  borderRadius: 8,
                  backgroundColor: theme.colors.surface2,
                }}
              >
                <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>
                  {showPlainBody ? "HTML view" : "Plain text"}
                </Text>
              </Pressable>
            </View>
          ) : null}
          <DeskHtmlView
            html={showPlainBody ? null : message.bodyHtml}
            fallbackText={message.bodyText}
            theme={theme}
            maxHeight={420}
          />
        </View>

        {prefs.showPreviewLinks && message.previewUrls.length > 0 ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
            {message.previewUrls.slice(0, 3).map((url) => {
              const label = url.replace(/^https?:\/\/(www\.)?/i, "").slice(0, 34);
              if (canExternalLink) {
                return (
                  <ExternalLink key={url} href={url} accessibilityLabel={`Open ${label}`}>
                    <Text style={{ color: theme.colors.accent, fontSize: 14, fontWeight: "600" }}>
                      {label}
                    </Text>
                  </ExternalLink>
                );
              }
              return null;
            })}
          </View>
        ) : null}

        {prefs.showDraftInline && message.draft ? (
          <View
            style={{
              backgroundColor: theme.colors.surface0,
              borderRadius: 11,
              borderWidth: 1,
              borderColor:
                message.hygieneIssues.length > 0 ? theme.colors.statusWarning : theme.colors.accent,
              padding: layout.compact ? 10 : 14,
              gap: layout.compact ? 6 : 8,
            }}
          >
            <Text
              style={{
                color: theme.colors.foregroundMuted,
                fontSize: layout.compact ? 11 : 12,
                fontWeight: "600",
              }}
            >
              Staged outgoing draft{message.draft.to ? ` to ${message.draft.to}` : ""}
            </Text>
            {message.hygieneIssues.length > 0 ? (
              <Text
                style={{
                  color: theme.colors.statusWarning,
                  fontSize: layout.compact ? 12 : 13,
                  fontWeight: "500",
                }}
              >
                Draft check: {message.hygieneIssues.join(" · ")}
              </Text>
            ) : null}
            <Text
              selectable
              style={{
                color: theme.colors.foreground,
                fontSize: layout.compact ? 13.5 : 15,
                lineHeight: layout.compact ? 19 : 22,
              }}
            >
              {message.draft.bodyText}
            </Text>
          </View>
        ) : null}

        {showInlineActionBar ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {isWorkingLive ? (
              <DeskTooltip
                text="Linked agent is currently working. Steer in live chat or wait until it finishes."
                theme={theme}
              >
                <DeskButton label="Working..." icon="Loader" disabled theme={theme} onPress={() => {}} />
              </DeskTooltip>
            ) : message.draft ? (
              <DeskButton
                label="Approve & send..."
                icon="Check"
                primary
                theme={theme}
                onPress={() =>
                  onRelay({
                    action: "approve_wait",
                    itemId: message.id,
                    clientName: message.clientName,
                    clientSlug: message.clientSlug,
                    title: message.subject,
                    draft: message.draft?.bodyText ?? null,
                    account: message.account,
                    threadId: message.threadId,
                    draftId: message.draft?.id,
                    agentId: message.linkedAgentId,
                    channel: message.channel,
                    hasDraft: true,
                  })
                }
              />
            ) : (
              <DeskButton
                label="Start task"
                icon="Sparkles"
                primary
                theme={theme}
                onPress={() =>
                  onStartTask({
                    itemId: message.id,
                    clientName: message.clientName,
                    clientSlug: message.clientSlug,
                    title: message.subject,
                    note: `Handle incoming ${channelLabel(message.channel)} from ${message.fromName}: ${message.snippet}`,
                    account: message.account,
                    threadId: message.threadId,
                    channel: message.channel,
                  })
                }
              />
            )}

            <DeskButton
              label={message.draft ? "Edit draft" : "Draft reply"}
              icon="Pencil"
              theme={theme}
              onPress={() =>
                onRelay({
                  action: message.draft ? "edit" : "draft_reply",
                  itemId: message.id,
                  clientName: message.clientName,
                  clientSlug: message.clientSlug,
                  title: message.subject,
                  draft: message.draft?.bodyText ?? null,
                  account: message.account,
                  threadId: message.threadId,
                  draftId: message.draft?.id,
                  agentId: message.linkedAgentId,
                  channel: message.channel,
                  hasDraft: Boolean(message.draft),
                })
              }
            />

            {canArchiveGmail ? (
              <DeskTooltip
                text="Archive this Gmail thread and signal Done, Waiting on reply, or Not needed."
                theme={theme}
              >
                <DeskButton
                  label="Archive email"
                  icon="Archive"
                  theme={theme}
                  onPress={() =>
                    onArchiveEmail!({
                      itemId: message.id,
                      clientName: message.clientName,
                      clientSlug: message.clientSlug,
                      title: message.subject,
                      account: message.account!,
                      threadId: message.threadId!,
                      agentId: message.linkedAgentId,
                    })
                  }
                />
              </DeskTooltip>
            ) : (
              <DeskButton
                label="Dismiss"
                icon="X"
                theme={theme}
                onPress={() =>
                  onRelay({
                    action: "dismiss",
                    itemId: message.id,
                    clientName: message.clientName,
                    clientSlug: message.clientSlug,
                    title: message.subject,
                    draft: null,
                    account: message.account,
                    threadId: message.threadId,
                    agentId: message.linkedAgentId,
                    channel: message.channel,
                  })
                }
              />
            )}
          </View>
        ) : null}

        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: layout.compact ? 6 : 8 }}>
          {message.linkedAgentId ? (
            <DeskButton
              label="Open agent"
              icon="ArrowUpRight"
              mini={layout.compact}
              theme={theme}
              onPress={openLinkedAgent}
            />
          ) : null}
          {canEmbedChat ? (
            <DeskButton
              label={
                onOpenChatModal &&
                (layout.compact ||
                  prefs.chatPlacement === "modal" ||
                  chatDocked ||
                  prefs.chatPlacement === "column")
                  ? isWorkingLive
                    ? "Steer"
                    : "Voice & chat"
                  : chatOpen
                    ? "Hide live chat"
                    : isWorkingLive
                      ? "Steer in live chat"
                      : "Voice & chat"
              }
              icon="Mic"
              primary={isWorkingLive && !chatOpen && !chatDocked}
              mini={layout.compact}
              theme={theme}
              onPress={() => {
                if (
                  onOpenChatModal &&
                  message.linkedAgentId &&
                  (layout.compact ||
                    prefs.chatPlacement === "modal" ||
                    chatDocked ||
                    prefs.chatPlacement === "column")
                ) {
                  onOpenChatModal({
                    agentId: message.linkedAgentId,
                    title: message.subject,
                    clientName: message.clientName,
                    fallbackStatus: null,
                  });
                } else {
                  setChatOpen((v) => !v);
                }
              }}
            />
          ) : null}
          {onOpenClient ? (
            <DeskButton
              label="Client space"
              icon="FolderOpen"
              subtle
              theme={theme}
              onPress={() => onOpenClient(message.clientSlug)}
            />
          ) : null}
          <DeskButton
            label="Copy text"
            icon="Copy"
            subtle
            theme={theme}
            onPress={() => {
              void copyText(`${message.subject}\nFrom: ${message.fromName}\n\n${message.bodyText}`)
                .then(() => toast.show("Copied email text", { variant: "success" }))
                .catch(() => toast.error("Could not copy."));
            }}
          />
        </View>

        {!chatDocked &&
        !(onOpenChatModal && (prefs.chatPlacement === "modal" || prefs.chatPlacement === "column")) &&
        !isWorkingLive &&
        chatOpen &&
        canEmbedChat &&
        message.linkedAgentId ? (
          <View
            style={{
              height: layout.compact ? 340 : 400,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: theme.colors.border,
              backgroundColor: theme.colors.surface0,
              overflow: "hidden",
            }}
          >
            <AgentChat
              agentId={message.linkedAgentId}
              hostId={hostId}
              composer={{ controls: "all", placeholder: "Dictate or steer this thread..." }}
            />
          </View>
        ) : null}
      </View>
    </View>
  );
}
