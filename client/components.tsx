import type { PluginHostProps, PluginScreenProps } from "@getpaseo/plugin/client";
import {
  AgentChat,
  ExternalLink,
  Icon,
  Markdown,
  Modal,
  ScrollView,
  TextInput,
  copyText,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useEffect, useState, type ReactNode } from "react";
import { Modal as RNModal, Platform, Pressable, Text, View, useWindowDimensions } from "react-native";
import type {
  BriefCard,
  CalendarProposal,
  ClientSummary,
  DeskDeviceSettingsValues,
  DeskItem,
  RelayAction,
} from "../shared/contracts";
import { itemNeedsApproval } from "../shared/thread-actions";
import {
  DEFAULT_DEVICE_PREFS,
  bucketColor,
  bucketLabel,
  formatRelativeAge,
  useLiveAgentStatus,
  type RelayPayload,
} from "./data";
import { DeskHtmlView } from "./html-view";
import type { ArchiveEmailTarget, RetagTarget } from "./modals";
import { OriginBadgeStrip, filterNonOriginTags, originInputForItem } from "./origin-icons";
import {
  ContextTriggerBox,
  DeskTooltip,
  WorkingPulseIndicator,
  WorkingStatusBanner,
  type ChatModalTarget,
} from "./motion";

export interface RelayTarget {
  action: RelayAction;
  itemId: string;
  clientName: string;
  clientSlug?: string;
  title: string;
  draft: string | null;
  account?: string | null;
  threadId?: string | null;
  draftId?: string | null;
  agentId?: string | null;
  channel?: string | null;
  hasDraft?: boolean;
}

export function ClientMonogram({
  monogram,
  theme,
  size = 28,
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
        borderRadius: Math.round(size * 0.28),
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
          fontSize: Math.max(10, Math.round(size * 0.4)),
          fontWeight: "600",
          letterSpacing: 0.3,
        }}
      >
        {monogram.slice(0, 2).toUpperCase()}
      </Text>
    </View>
  );
}

export function StatePill({
  label,
  color,
  theme,
  working = false,
  compact = false,
}: {
  label: string;
  color: string;
  theme: PluginHostProps["theme"];
  working?: boolean;
  compact?: boolean;
}) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: compact ? 4 : 6,
        paddingHorizontal: compact ? 8 : 10,
        paddingVertical: compact ? 3 : 5,
        borderRadius: 999,
        backgroundColor: theme.colors.surface2,
        borderWidth: 1,
        borderColor: working ? color : theme.colors.border,
      }}
    >
      {working ? (
        <WorkingPulseIndicator color={color} size={compact ? 11 : 13} />
      ) : (
        <View
          style={{
            width: compact ? 6 : 7,
            height: compact ? 6 : 7,
            borderRadius: 4,
            backgroundColor: color,
          }}
        />
      )}
      <Text style={{ color, fontSize: compact ? 11 : 12, fontWeight: "600" }}>{label}</Text>
    </View>
  );
}

export function TagPillRow({
  tags,
  theme,
}: {
  tags: readonly string[];
  theme: PluginHostProps["theme"];
}) {
  if (!tags || tags.length === 0) return null;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
      {tags.slice(0, 5).map((tag) => (
        <View
          key={tag}
          style={{
            paddingHorizontal: 8,
            paddingVertical: 3,
            borderRadius: 999,
            backgroundColor: theme.colors.surface2,
            borderWidth: 1,
            borderColor: theme.colors.border,
          }}
        >
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "500" }}>
            {tag}
          </Text>
        </View>
      ))}
    </View>
  );
}

export function DeskButton({
  label,
  icon,
  onPress,
  theme,
  primary,
  danger,
  subtle,
  disabled,
  fullWidth,
  compact = false,
  mini = false,
}: {
  label: string;
  icon?: string;
  onPress: () => void;
  theme: PluginHostProps["theme"];
  primary?: boolean;
  danger?: boolean;
  subtle?: boolean;
  disabled?: boolean;
  fullWidth?: boolean;
  compact?: boolean;
  mini?: boolean;
}) {
  const bg = primary
    ? theme.colors.accent
    : danger
      ? theme.colors.statusDanger
      : subtle
        ? "transparent"
        : theme.colors.surface2;
  const fg =
    primary || danger ? "#FFFFFF" : subtle ? theme.colors.foregroundMuted : theme.colors.foreground;

  const webTouchStyle =
    Platform.OS === "web"
      ? ({
          touchAction: "manipulation",
          userSelect: "none",
          WebkitUserSelect: "none",
        } as Record<string, unknown>)
      : {};

  return (
    <Pressable
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [
        {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: mini ? 4 : compact ? 4 : 6,
          minHeight: mini ? 34 : compact ? 42 : 44,
          paddingHorizontal: mini ? 9 : compact ? 8 : 14,
          paddingVertical: mini ? 5 : compact ? 7 : 10,
          borderRadius: mini ? 9 : 11,
          backgroundColor: bg,
          borderWidth: primary || danger || subtle ? 0 : 1,
          borderColor: theme.colors.border,
          opacity: disabled ? 0.45 : pressed ? 0.84 : 1,
          transform: [{ scale: pressed && !disabled ? 0.97 : 1 }],
          ...(fullWidth ? { flex: 1 } : {}),
        },
        webTouchStyle,
      ]}
    >
      {icon ? <Icon name={icon} size={mini ? 13 : compact ? 14 : 15} color={fg} /> : null}
      <Text
        numberOfLines={1}
        style={{ color: fg, fontSize: mini ? 12 : compact ? 12.5 : 14, fontWeight: "600" }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function QueueRow({
  item,
  selected,
  handedOff,
  hostId = "",
  showTags = false,
  showTimes = true,
  showOriginIcons = true,
  showClientName = true,
  compact = false,
  theme,
  onPress,
  onOpenContextMenu,
}: {
  item: DeskItem;
  selected: boolean;
  handedOff: boolean;
  hostId?: string;
  showTags?: boolean;
  showTimes?: boolean;
  showOriginIcons?: boolean;
  showClientName?: boolean;
  compact?: boolean;
  theme: PluginHostProps["theme"];
  onPress: () => void;
  onOpenContextMenu?: () => void;
}) {
  const liveStatus = useLiveAgentStatus(item.agentId, hostId, item.agentStatus);
  const isWorking =
    liveStatus === "running" ||
    liveStatus === "initializing" ||
    (!item.agentId && item.bucket === "working");
  const dotColor = handedOff
    ? theme.colors.statusSuccess
    : bucketColor(isWorking ? "working" : item.bucket, item.overdue, theme);
  const rightMeta = isWorking
    ? "working"
    : !showTimes
      ? ""
      : item.overdue
        ? `${item.overdueDays}d late`
        : item.dueDate
          ? item.dueDate
          : formatRelativeAge(item.timestamp);

  const subParts: string[] = [];
  if (handedOff) subParts.push("Sent to orchestrator");
  if (showClientName) subParts.push(item.clientName);
  if (showTags) {
    const cleanTags = filterNonOriginTags(item.tags).slice(0, 2);
    if (cleanTags.length > 0) subParts.push(...cleanTags);
  }
  if (showTimes && item.dueDate) subParts.push(`due ${item.dueDate}`);
  const subText = subParts.join(" · ");
  const hasSubRow = showOriginIcons || subText.length > 0;

  return (
    <ContextTriggerBox onOpenMenu={onOpenContextMenu}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${item.clientName}: ${item.title}`}
        onPress={onPress}
        onLongPress={onOpenContextMenu}
        style={({ pressed }) => ({
          flexDirection: "row",
          alignItems: "center",
          gap: compact ? 8 : 10,
          minHeight: compact ? (hasSubRow ? 44 : 38) : hasSubRow ? 52 : 44,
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
        {isWorking ? (
          <WorkingPulseIndicator color={dotColor} size={compact ? 13 : 15} />
        ) : (
          <View
            style={{
              width: compact ? 7 : 8,
              height: compact ? 7 : 8,
              borderRadius: 4,
              backgroundColor: dotColor,
            }}
          />
        )}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          numberOfLines={1}
          style={{
            color: theme.colors.foreground,
            fontSize: compact ? 13.5 : 14.5,
            fontWeight: selected ? "600" : "500",
            lineHeight: compact ? 18 : 20,
          }}
        >
          {item.title}
        </Text>
        {hasSubRow ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 5, marginTop: 1 }}>
            {showOriginIcons ? (
              <OriginBadgeStrip input={originInputForItem(item)} theme={theme} mode="compact" />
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
      {rightMeta ? (
        <Text
          style={{
            color: isWorking
              ? theme.colors.statusSuccess
              : item.overdue
                ? theme.colors.statusDanger
                : theme.colors.foregroundMuted,
            fontSize: compact ? 11 : 12,
            fontWeight: isWorking || item.overdue ? "600" : "400",
          }}
        >
          {rightMeta}
        </Text>
      ) : null}
      </Pressable>
    </ContextTriggerBox>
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
  prefs = DEFAULT_DEVICE_PREFS,
  onRelay,
  onArchiveEmail,
  onRetag,
  onOpenClient,
  onWake,
  onRequestArchive,
  onOpenChatModal,
  chatDocked = false,
  waking,
}: {
  item: DeskItem;
  handedOffLabel: string | null;
  theme: PluginHostProps["theme"];
  hostId: string;
  layout: PluginHostProps["layout"];
  navigation: PluginScreenProps["navigation"];
  showInlineDecisionButtons: boolean;
  prefs?: DeskDeviceSettingsValues;
  onRelay: (target: RelayTarget) => void;
  onArchiveEmail?: (target: ArchiveEmailTarget) => void;
  onRetag?: (target: RetagTarget) => void;
  onOpenClient?: (slug: string) => void;
  onWake: (item: DeskItem) => void;
  onRequestArchive: (item: DeskItem) => void;
  onOpenChatModal?: (chat: ChatModalTarget) => void;
  chatDocked?: boolean;
  waking: boolean;
}) {
  const toast = useToast();
  const liveStatus = useLiveAgentStatus(item.agentId, hostId, item.agentStatus);
  const isWorkingLive =
    waking ||
    liveStatus === "running" ||
    liveStatus === "initializing" ||
    (!item.agentId && item.bucket === "working");

  const [sourceOpen, setSourceOpen] = useState(prefs.showSourceDetailsByDefault);
  const [emailPreviewOpen, setEmailPreviewOpen] = useState(false);
  const [draftAsHtml, setDraftAsHtml] = useState(false);
  const [chatMode, setChatMode] = useState<"closed" | "peek" | "live">(prefs.defaultChatMode);
  const [wakeInfoOpen, setWakeInfoOpen] = useState(false);

  useEffect(() => {
    setChatMode(prefs.defaultChatMode);
    setSourceOpen(prefs.showSourceDetailsByDefault);
    setEmailPreviewOpen(Boolean(prefs.autoShowHtml && item.sourceBodyHtml && !item.draft));
    setDraftAsHtml(Boolean(prefs.autoShowHtml && item.draftHtml));
    setWakeInfoOpen(false);
  }, [
    item.id,
    prefs.defaultChatMode,
    prefs.showSourceDetailsByDefault,
    prefs.autoShowHtml,
    item.sourceBodyHtml,
    item.draft,
    item.draftHtml,
  ]);

  const canEmbedChat = typeof AgentChat === "function" && Boolean(item.agentId);
  const canExternalLink = typeof ExternalLink === "function";
  const hasGmailThread = Boolean(item.sourceAccount && item.sourceThreadId);
  const needsApproval = itemNeedsApproval(item);

  const effectiveBucket = isWorkingLive ? "working" : item.bucket;
  const pillColor = isWorkingLive
    ? theme.colors.statusSuccess
    : handedOffLabel
      ? theme.colors.statusSuccess
      : bucketColor(effectiveBucket, item.overdue, theme);
  const pillText = isWorkingLive
    ? "Working"
    : handedOffLabel
      ? handedOffLabel
      : item.overdue
        ? `${bucketLabel(effectiveBucket)} · ${item.overdueDays}d late`
        : bucketLabel(effectiveBucket);

  const makeTarget = (action: RelayAction): RelayTarget => ({
    action,
    itemId: item.id,
    clientName: item.clientName,
    clientSlug: item.clientSlug,
    title: item.title,
    draft: item.draft,
    account: item.sourceAccount,
    threadId: item.sourceThreadId,
    draftId: item.draftId,
    agentId: item.agentId,
    channel: item.draftChannel ?? item.trackedChannel,
    hasDraft: Boolean(item.draft),
  });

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

  const useModalChat = Boolean(
    onOpenChatModal &&
      item.agentId &&
      (layout.compact ||
        prefs.chatPlacement === "modal" ||
        chatDocked ||
        prefs.chatPlacement === "column"),
  );
  const canShowInlineChat = !chatDocked && !useModalChat && canEmbedChat && Boolean(item.agentId);

  function triggerSteer() {
    if (!item.agentId) return;
    if (useModalChat && onOpenChatModal && canEmbedChat) {
      onOpenChatModal({
        agentId: item.agentId,
        title: item.title,
        clientName: item.clientName,
        fallbackStatus: item.agentStatus,
      });
      return;
    }
    if (canShowInlineChat) {
      setChatMode("live");
      return;
    }
    openThread();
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
        borderColor: isWorkingLive ? theme.colors.statusSuccess : theme.colors.border,
        overflow: "hidden",
      }}
    >
      {/* Header band with clickable Client re-tag pill */}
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
          accessibilityLabel={`Change client tag for ${item.clientName}`}
          disabled={!onRetag}
          onPress={() =>
            onRetag?.({
              itemId: item.id,
              title: item.title,
              currentSlug: item.clientSlug,
              currentName: item.clientName,
              agentId: item.agentId,
              threadId: item.sourceThreadId,
            })
          }
          style={({ pressed }) => ({
            flexDirection: "row",
            alignItems: "center",
            gap: layout.compact ? 6 : 8,
            flex: 1,
            minWidth: 0,
            minHeight: layout.compact ? 30 : 36,
            opacity: pressed ? 0.75 : 1,
          })}
        >
          <ClientMonogram monogram={item.clientMonogram} theme={theme} size={layout.compact ? 22 : 26} />
          <Text
            numberOfLines={1}
            style={{
              color: theme.colors.foreground,
              fontSize: layout.compact ? 13 : 14.5,
              fontWeight: "600",
            }}
          >
            {item.clientName}
          </Text>
          {onRetag ? <Icon name="Pencil" size={11} color={theme.colors.foregroundMuted} /> : null}
        </Pressable>
        <StatePill
          label={pillText}
          color={pillColor}
          theme={theme}
          working={isWorkingLive}
          compact={layout.compact}
        />
      </View>

      {/* Body (high-density native mobile typography) */}
      <View style={{ padding: layout.compact ? 12 : 20, gap: layout.compact ? 8 : 13 }}>
        <View style={{ gap: layout.compact ? 6 : 8 }}>
          <Text
            selectable
            style={{
              color: theme.colors.foreground,
              fontSize: layout.compact ? 16 : 21,
              fontWeight: "600",
              lineHeight: layout.compact ? 21 : 28,
            }}
          >
            {item.title}
          </Text>
          <OriginBadgeStrip input={originInputForItem(item)} theme={theme} mode="labeled" />
          {prefs.showThreadTags ? <TagPillRow tags={filterNonOriginTags(item.tags)} theme={theme} /> : null}
        </View>

        {/* Live animated working indicator when agent is actively running */}
        {isWorkingLive ? (
          <WorkingStatusBanner
            theme={theme}
            onSteer={
              item.agentId && (canEmbedChat || item.canOpenThread) ? triggerSteer : undefined
            }
          />
        ) : null}

        {/* When steering inline (no modal opener), show live chat immediately under the banner */}
        {isWorkingLive && canShowInlineChat && chatMode === "live" && item.agentId ? (
          <View
            style={{
              height: layout.compact ? 340 : 400,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: theme.colors.statusSuccess,
              backgroundColor: theme.colors.surface0,
              overflow: "hidden",
            }}
          >
            <AgentChat
              agentId={item.agentId}
              hostId={hostId}
              composer={{ controls: "all", placeholder: "Steer or dictate to this thread..." }}
            />
          </View>
        ) : null}

        {/* 1-line refresher */}
        {prefs.showRefresher && item.refresher.trim() !== item.title.trim() ? (
          <Text
            selectable
            style={{
              color: theme.colors.foregroundMuted,
              fontSize: layout.compact ? 13 : 15,
              lineHeight: layout.compact ? 18 : 22,
            }}
          >
            {item.refresher}
          </Text>
        ) : null}

        {/* Decision question (hidden while working so Approve isn't visually competing) */}
        {!isWorkingLive && item.question ? (
          <Text
            style={{
              color: theme.colors.foreground,
              fontSize: layout.compact ? 13.5 : 15,
              fontWeight: "600",
              lineHeight: layout.compact ? 18 : 22,
            }}
          >
            {item.question}
          </Text>
        ) : null}

        {/* Word-for-word outgoing draft (plain or sandboxed HtmlFrame) */}
        {prefs.showDraftInline && item.draft ? (
          <View
            style={{
              backgroundColor: theme.colors.surface0,
              borderRadius: 11,
              borderWidth: 1,
              borderColor:
                item.hygieneIssues.length > 0 ? theme.colors.statusWarning : theme.colors.border,
              padding: layout.compact ? 10 : 14,
              gap: layout.compact ? 6 : 8,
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
              <Text
                style={{
                  color: theme.colors.foregroundMuted,
                  fontSize: layout.compact ? 11 : 12,
                  fontWeight: "600",
                }}
              >
                Word-for-word draft
                {item.draftChannel ? ` · ${item.draftChannel}` : ""}
                {item.draftRecipient ? ` to ${item.draftRecipient}` : ""}
              </Text>
              {item.draftHtml ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Toggle draft HTML preview"
                  onPress={() => setDraftAsHtml((v) => !v)}
                  style={{
                    paddingHorizontal: 8,
                    paddingVertical: 3,
                    borderRadius: 7,
                    backgroundColor: theme.colors.surface2,
                  }}
                >
                  <Text style={{ color: theme.colors.foreground, fontSize: 11, fontWeight: "600" }}>
                    {draftAsHtml ? "Plain text" : "HTML view"}
                  </Text>
                </Pressable>
              ) : null}
            </View>

            {item.hygieneIssues.length > 0 ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Icon name="AlertTriangle" size={13} color={theme.colors.statusWarning} />
                <Text
                  style={{
                    color: theme.colors.statusWarning,
                    fontSize: layout.compact ? 12 : 13,
                    fontWeight: "500",
                  }}
                >
                  Draft check: {item.hygieneIssues.join(" · ")}
                </Text>
              </View>
            ) : null}

            {draftAsHtml && item.draftHtml ? (
              <DeskHtmlView
                html={item.draftHtml}
                fallbackText={item.draft}
                theme={theme}
                maxHeight={layout.compact ? 260 : 340}
              />
            ) : (
              <Text
                selectable
                style={{
                  color: theme.colors.foreground,
                  fontSize: layout.compact ? 13.5 : 15,
                  lineHeight: layout.compact ? 19 : 23,
                }}
              >
                {item.draft}
              </Text>
            )}
          </View>
        ) : null}

        {/* High-signal preview links */}
        {prefs.showPreviewLinks && item.previewUrls.length > 0 ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
            {item.previewUrls.slice(0, 3).map((url) => {
              const label = url.replace(/^https?:\/\/(www\.)?/i, "").slice(0, 34);
              if (canExternalLink) {
                return (
                  <ExternalLink key={url} href={url} accessibilityLabel={`Open ${label}`}>
                    <Text
                      numberOfLines={1}
                      style={{ color: theme.colors.accent, fontSize: 14, fontWeight: "600" }}
                    >
                      {label}
                    </Text>
                  </ExternalLink>
                );
              }
              return (
                <Text key={url} selectable style={{ color: theme.colors.accent, fontSize: 13 }}>
                  {url}
                </Text>
              );
            })}
          </View>
        ) : null}

        {/* Inline source email / message preview */}
        {item.sourceBodyHtml || item.sourceBodyText ? (
          <View style={{ gap: 8 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Toggle source email preview"
              onPress={() => setEmailPreviewOpen((v) => !v)}
              style={{
                minHeight: layout.compact ? 36 : 42,
                paddingHorizontal: layout.compact ? 10 : 12,
                borderRadius: 9,
                backgroundColor: theme.colors.surface2,
                borderWidth: 1,
                borderColor: theme.colors.border,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Icon name="Mail" size={layout.compact ? 13 : 15} color={theme.colors.foregroundMuted} />
                <Text
                  style={{
                    color: theme.colors.foreground,
                    fontSize: layout.compact ? 12.5 : 14,
                    fontWeight: "600",
                  }}
                >
                  {emailPreviewOpen ? "Hide source email" : "Read source email"}
                </Text>
              </View>
              <Icon
                name={emailPreviewOpen ? "ChevronUp" : "ChevronDown"}
                size={16}
                color={theme.colors.foregroundMuted}
              />
            </Pressable>
            {emailPreviewOpen ? (
              <DeskHtmlView
                html={item.sourceBodyHtml}
                fallbackText={item.sourceBodyText ?? item.refresher}
                theme={theme}
                maxHeight={380}
              />
            ) : null}
          </View>
        ) : null}

        {/* Decision controls (adapted to context: only show Approve when a draft or explicit decision needs approval) */}
        {showInlineDecisionButtons &&
        (item.bucket === "needs-you" || item.loopState === "needs-me" || isWorkingLive) ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingTop: 2 }}>
            {isWorkingLive ? (
              <DeskTooltip
                text="Actions stay locked while this agent is working. Use Voice & chat to steer or wait until it finishes."
                theme={theme}
              >
                <DeskButton
                  label="Working..."
                  icon="Loader"
                  disabled
                  theme={theme}
                  onPress={() => {}}
                />
              </DeskTooltip>
            ) : needsApproval ? (
              <DeskButton
                label={item.draft ? "Approve & send..." : "Approve"}
                icon="Check"
                primary
                theme={theme}
                onPress={() => onRelay(makeTarget(item.draft ? "approve_wait" : "approve"))}
              />
            ) : null}

            <DeskButton
              label={isWorkingLive ? "Queue note" : needsApproval ? "Edit" : "Reply / note"}
              icon="Pencil"
              theme={theme}
              onPress={() => onRelay(makeTarget("edit"))}
            />

            {hasGmailThread && onArchiveEmail ? (
              <DeskTooltip
                text="Archive the linked Gmail thread and mark Done, Waiting on reply, or Dismiss."
                theme={theme}
              >
                <DeskButton
                  label="Archive email"
                  icon="Archive"
                  primary={!isWorkingLive && !needsApproval}
                  theme={theme}
                  onPress={() =>
                    onArchiveEmail({
                      itemId: item.id,
                      clientName: item.clientName,
                      clientSlug: item.clientSlug,
                      title: item.title,
                      account: item.sourceAccount!,
                      threadId: item.sourceThreadId!,
                      agentId: item.agentId,
                    })
                  }
                />
              </DeskTooltip>
            ) : (
              <DeskButton
                label={needsApproval ? "Dismiss" : "Done"}
                icon={needsApproval ? "X" : "CheckCircle2"}
                disabled={isWorkingLive}
                theme={theme}
                onPress={() => onRelay(makeTarget("dismiss"))}
              />
            )}
          </View>
        ) : null}

        {/* Thread & embedded conversation controls */}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: layout.compact ? 6 : 8, alignItems: "center" }}>
          {item.canOpenThread ? (
            <DeskButton
              label="Open thread"
              icon="ArrowUpRight"
              primary={!isWorkingLive && (item.bucket !== "needs-you" || (!needsApproval && !hasGmailThread))}
              mini={layout.compact}
              theme={theme}
              onPress={openThread}
            />
          ) : null}

          {canEmbedChat ? (
            <DeskButton
              label={
                useModalChat
                  ? isWorkingLive
                    ? "Steer"
                    : "Voice & chat"
                  : chatMode === "live"
                    ? "Hide chat"
                    : isWorkingLive
                      ? "Steer in live chat"
                      : "Voice & chat"
              }
              icon="Mic"
              primary={isWorkingLive && chatMode !== "live" && !chatDocked}
              mini={layout.compact}
              theme={theme}
              onPress={() => {
                if (useModalChat && onOpenChatModal && item.agentId) {
                  onOpenChatModal({
                    agentId: item.agentId,
                    title: item.title,
                    clientName: item.clientName,
                    fallbackStatus: item.agentStatus,
                  });
                } else {
                  setChatMode((m) => (m === "live" ? "closed" : "live"));
                }
              }}
            />
          ) : null}

          {item.canWake && !isWorkingLive ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
              <DeskTooltip
                text="Wake nudges this idle agent to re-check status and report what needs a decision next. Never sends email or messages."
                theme={theme}
              >
                <DeskButton
                  label={waking ? "Waking..." : "Wake"}
                  icon="Zap"
                  disabled={waking}
                  theme={theme}
                  onPress={() => onWake(item)}
                />
              </DeskTooltip>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Explain Wake button"
                onPress={() => setWakeInfoOpen((v) => !v)}
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 999,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: wakeInfoOpen ? theme.colors.surface2 : "transparent",
                }}
              >
                <Icon name="HelpCircle" size={15} color={theme.colors.foregroundMuted} />
              </Pressable>
            </View>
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
              label="Archive agent..."
              icon="Archive"
              subtle
              theme={theme}
              onPress={() => onRequestArchive(item)}
            />
          ) : null}
        </View>

        {wakeInfoOpen ? (
          <View
            style={{
              padding: 10,
              borderRadius: 10,
              backgroundColor: theme.colors.surface2,
              borderWidth: 1,
              borderColor: theme.colors.border,
            }}
          >
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, lineHeight: 19 }}>
              Wake sends a quick read-only check-in prompt to this idle Paseo agent so it reports back
              with a 2-line status update. It never sends emails or external messages.
            </Text>
          </View>
        ) : null}

        {/* Embedded Paseo AgentChat (inline mode; skipped when already mounted under working banner) */}
        {canShowInlineChat &&
        chatMode !== "closed" &&
        !(isWorkingLive && chatMode === "live") &&
        item.agentId ? (
          <View style={{ gap: 6 }}>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>
                {chatMode === "live"
                  ? "Embedded conversation (sending moves this thread to Working)"
                  : "Embedded conversation (read-only peek)"}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Toggle read-only vs live chat"
                onPress={() => setChatMode((m) => (m === "live" ? "peek" : "live"))}
                style={{
                  paddingHorizontal: 8,
                  paddingVertical: 4,
                  borderRadius: 8,
                  backgroundColor: theme.colors.surface2,
                }}
              >
                <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>
                  {chatMode === "live" ? "Read-only" : "Enable composer"}
                </Text>
              </Pressable>
            </View>
            <View
              style={{
                height: layout.compact ? 360 : 420,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: theme.colors.border,
                backgroundColor: theme.colors.surface0,
                overflow: "hidden",
              }}
            >
              <AgentChat
                agentId={item.agentId}
                hostId={hostId}
                composer={
                  chatMode === "live"
                    ? { controls: "all", placeholder: "Dictate or steer this thread..." }
                    : false
                }
              />
            </View>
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
                  Thread: {item.agentShortId} ({liveStatus ?? "active"})
                  {item.provider ? ` · ${item.provider}` : ""}
                </Text>
              ) : null}
              {item.sourceThreadId ? (
                <Text selectable style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>
                  Source thread: {item.sourceThreadId}
                  {item.sourceAccount ? ` (${item.sourceAccount})` : ""}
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
                  {hasGmailThread && onArchiveEmail ? (
                    <DeskButton
                      label="Archive email"
                      icon="Archive"
                      theme={theme}
                      onPress={() =>
                        onArchiveEmail({
                          itemId: item.id,
                          clientName: item.clientName,
                          clientSlug: item.clientSlug,
                          title: item.title,
                          account: item.sourceAccount!,
                          threadId: item.sourceThreadId!,
                          agentId: item.agentId,
                        })
                      }
                    />
                  ) : null}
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
                      label="Archive agent..."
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
              clientSlug: proposal.clientSlug,
              title: `Calendar: ${proposal.title}${proposal.proposedTime ? ` (${proposal.proposedTime})` : ""}`,
              draft: null,
              channel: "calendar",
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
              clientSlug: proposal.clientSlug,
              title: `Calendar: ${proposal.title}`,
              draft: proposal.proposedTime
                ? `Propose alternate time instead of ${proposal.proposedTime}`
                : null,
              channel: "calendar",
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
              clientSlug: proposal.clientSlug,
              title: `Calendar: ${proposal.title}`,
              draft: null,
              channel: "calendar",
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
  const canRenderMarkdown = typeof Markdown === "function";
  const markdownBody = brief.bullets.map((b) => `- ${b}`).join("\n");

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
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Text style={{ color: theme.colors.foreground, fontSize: 18, fontWeight: "600" }}>
          {brief.title}
        </Text>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
          {formatRelativeAge(brief.generatedAt)}
        </Text>
      </View>

      {brief.headline ? (
        <Text style={{ color: theme.colors.foreground, fontSize: 16, fontWeight: "500", lineHeight: 22 }}>
          {brief.headline}
        </Text>
      ) : null}

      {brief.bodyHtml ? (
        <DeskHtmlView
          html={brief.bodyHtml}
          fallbackText={markdownBody || brief.headline}
          theme={theme}
          maxHeight={380}
        />
      ) : canRenderMarkdown && markdownBody ? (
        <Markdown>{markdownBody}</Markdown>
      ) : (
        <View style={{ gap: 8, paddingTop: 2 }}>
          {brief.bullets.map((b, idx) => (
            <Text
              key={`${brief.id}-${idx}`}
              style={{ color: theme.colors.foregroundMuted, fontSize: 16, lineHeight: 23 }}
            >
              · {b}
            </Text>
          ))}
        </View>
      )}
    </View>
  );
}

/**
 * Responsive wide dialog across desktop, tablet, and mobile:
 * - Mobile (<680px): uses Paseo's native bottom sheet <Modal> so iOS/Android safe-area & keyboard gestures stay native.
 * - Tablet & Desktop (>=680px): renders a spacious, airy centered dialog (up to maxWidth) instead of Paseo's 520px cap.
 */
export function DeskSheetModal({
  open,
  title,
  icon,
  theme,
  maxWidth = 760,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  icon?: ReactNode;
  theme: PluginHostProps["theme"];
  maxWidth?: number;
  onClose: () => void;
  children: ReactNode;
}) {
  const { width } = useWindowDimensions();
  const isCompact = width > 0 && width < 680;

  useEffect(() => {
    if (!open || isCompact || Platform.OS !== "web") return;
    const win = globalThis as unknown as {
      addEventListener?: (t: string, fn: (e: { key?: string }) => void) => void;
      removeEventListener?: (t: string, fn: (e: { key?: string }) => void) => void;
    };
    const onKey = (e: { key?: string }) => {
      if (e.key === "Escape") onClose();
    };
    win.addEventListener?.("keydown", onKey);
    return () => {
      win.removeEventListener?.("keydown", onKey);
    };
  }, [open, isCompact, onClose]);

  if (isCompact) {
    return (
      <Modal
        open={open}
        onOpenChange={(next) => {
          if (!next) onClose();
        }}
        title={title}
        icon={icon}
      >
        <Modal.Content
          scrollable
          contentContainerStyle={{
            paddingHorizontal: 18,
            paddingTop: 14,
            paddingBottom: 26,
            gap: 16,
          }}
        >
          {children}
        </Modal.Content>
      </Modal>
    );
  }

  if (!open) return null;

  return (
    <RNModal
      visible={open}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View
        style={{
          flex: 1,
          backgroundColor: "rgba(18, 18, 20, 0.34)",
          justifyContent: "center",
          alignItems: "center",
          paddingHorizontal: width >= 1024 ? 32 : 20,
          paddingVertical: 24,
        }}
      >
        <Pressable
          accessibilityLabel="Close dialog"
          onPress={onClose}
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
          }}
        />
        <View
          style={{
            width: width >= 1024 ? "88%" : "94%",
            maxWidth,
            maxHeight: "88%",
            borderRadius: 18,
            backgroundColor: theme.colors.surface0,
            borderWidth: 1,
            borderColor: theme.colors.border,
            overflow: "hidden",
            shadowColor: "#000000",
            shadowOpacity: 0.16,
            shadowRadius: 28,
            shadowOffset: { width: 0, height: 12 },
          }}
        >
          {/* Spacious modal header */}
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              paddingHorizontal: 24,
              paddingVertical: 18,
              borderBottomWidth: 1,
              borderColor: theme.colors.border,
              backgroundColor: theme.colors.surface1,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flex: 1, minWidth: 0 }}>
              {icon}
              <Text
                numberOfLines={1}
                style={{
                  color: theme.colors.foreground,
                  fontSize: 17,
                  fontWeight: "600",
                  flexShrink: 1,
                }}
              >
                {title}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Close ${title}`}
              onPress={onClose}
              style={({ pressed }) => ({
                width: 36,
                height: 36,
                borderRadius: 9,
                backgroundColor: theme.colors.surface2,
                borderWidth: 1,
                borderColor: theme.colors.border,
                alignItems: "center",
                justifyContent: "center",
                opacity: pressed ? 0.78 : 1,
              })}
            >
              <Icon name="X" size={16} color={theme.colors.foreground} />
            </Pressable>
          </View>

          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{
              paddingHorizontal: 24,
              paddingVertical: 22,
              gap: 18,
            }}
          >
            {children}
          </ScrollView>
        </View>
      </View>
    </RNModal>
  );
}

export function RelaySheetModal({
  target,
  orchestratorName,
  theme,
  sending,
  onClose,
  onSubmit,
}: {
  target: RelayTarget | null;
  orchestratorName: string | null;
  theme: PluginHostProps["theme"];
  sending: boolean;
  onClose: () => void;
  onSubmit: (payload: RelayPayload) => Promise<void>;
}) {
  const [selectedAction, setSelectedAction] = useState<RelayAction>("approve");
  const [messageText, setMessageText] = useState("");

  function buildMessage(t: RelayTarget, action: RelayAction): string {
    const headerParts = [
      `[Decision Desk] ${action.toUpperCase()}`,
      `Client: ${t.clientName}`,
      `Ref: ${t.itemId}`,
    ];
    if (t.channel) headerParts.push(`Channel: ${t.channel}`);
    if (t.account) headerParts.push(`Account: ${t.account}`);
    if (t.threadId) headerParts.push(`Thread: ${t.threadId}`);
    if (t.draftId) headerParts.push(`Draft: ${t.draftId}`);
    if (t.agentId) headerParts.push(`Agent: ${t.agentId}`);

    const head = `${headerParts.join(" | ")}\nItem: ${t.title}`;
    if (action === "approve_close") {
      return `${head}\nInstruction: Approved. Send the staged draft, archive Gmail thread and worker agent, and close without follow-up tracking.`;
    }
    if (action === "approve_wait") {
      return `${head}\nInstruction: Approved. Send the staged draft, archive Gmail thread and worker agent, and mark waiting on reply so 3-day follow-up stays tracked.`;
    }
    if (action === "approve") {
      return `${head}\nInstruction: Approved. Proceed through the standard approval flow.`;
    }
    if (action === "edit") {
      return `${head}\nRequested edit:\n${t.draft ?? "Adjust wording before sending:"}`;
    }
    if (action === "draft_reply") {
      return `${head}\nDraft reply request:\nComplete doable reversible prep first and stage a word-for-word outgoing draft for approval.`;
    }
    return `${head}\nDismiss reason: Not needed / already handled.`;
  }

  useEffect(() => {
    if (!target) return;
    setSelectedAction(target.action);
    setMessageText(buildMessage(target, target.action));
  }, [target]);

  const isApproveMode =
    selectedAction === "approve" ||
    selectedAction === "approve_close" ||
    selectedAction === "approve_wait";

  const heading = !target
    ? ""
    : isApproveMode
      ? "Approve & relay to orchestrator"
      : selectedAction === "edit"
        ? "Edit & relay to orchestrator"
        : selectedAction === "draft_reply"
          ? "Request draft reply"
          : "Dismiss & notify orchestrator";

  const { width } = useWindowDimensions();
  const isCompact = width > 0 && width < 680;

  return (
    <DeskSheetModal
      open={Boolean(target)}
      onClose={onClose}
      title={heading}
      icon={<Icon name="Send" size={17} color={theme.colors.accent} />}
      theme={theme}
      maxWidth={780}
    >
      {target ? (
        <View style={{ gap: isCompact ? 14 : 18 }}>
          {/* Clean context summary pill so you know exactly what item you are relaying */}
          <View
            style={{
              paddingHorizontal: isCompact ? 13 : 16,
              paddingVertical: isCompact ? 11 : 13,
              borderRadius: 12,
              backgroundColor: theme.colors.surface1,
              borderWidth: 1,
              borderColor: theme.colors.border,
              gap: 4,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <Text
                numberOfLines={1}
                style={{
                  color: theme.colors.accent,
                  fontSize: 12,
                  fontWeight: "700",
                  letterSpacing: 0.2,
                }}
              >
                {target.clientName}
                {target.channel ? ` · ${target.channel}` : ""}
              </Text>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
                Relays to {orchestratorName ?? "orchestrator"} only
              </Text>
            </View>
            <Text
              style={{
                color: theme.colors.foreground,
                fontSize: isCompact ? 15 : 16.5,
                fontWeight: "600",
                lineHeight: isCompact ? 20 : 23,
              }}
            >
              {target.title}
            </Text>
          </View>

          {isApproveMode && target.hasDraft ? (
            <View style={{ gap: 10 }}>
              {(
                [
                  {
                    id: "approve_wait" as const,
                    title: "Send, archive & track reply",
                    hint: "Sends draft, archives Gmail thread + Paseo agent, and keeps it in Waiting for 3-day follow-up.",
                    icon: "Clock",
                  },
                  {
                    id: "approve_close" as const,
                    title: "Send & close (no follow-up)",
                    hint: "Sends draft, archives Gmail thread + Paseo agent, no follow-up reminder (new replies still return to Inbox).",
                    icon: "CheckCircle2",
                  },
                ] as const
              ).map((choice) => {
                const active = selectedAction === choice.id;
                return (
                  <Pressable
                    key={choice.id}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: active }}
                    accessibilityLabel={choice.title}
                    onPress={() => {
                      setSelectedAction(choice.id);
                      setMessageText(buildMessage(target, choice.id));
                    }}
                    style={{
                      flexDirection: "row",
                      alignItems: "flex-start",
                      gap: 12,
                      padding: isCompact ? 12 : 15,
                      borderRadius: 12,
                      backgroundColor: active ? theme.colors.surface2 : theme.colors.surface0,
                      borderWidth: 1,
                      borderColor: active ? theme.colors.accent : theme.colors.border,
                    }}
                  >
                    <Icon
                      name={choice.icon}
                      size={18}
                      color={active ? theme.colors.accent : theme.colors.foregroundMuted}
                    />
                    <View style={{ flex: 1, gap: 3 }}>
                      <Text style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "600" }}>
                        {choice.title}
                      </Text>
                      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13.5, lineHeight: 19 }}>
                        {choice.hint}
                      </Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>
          ) : null}

          <View style={{ gap: 6 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12.5, fontWeight: "600" }}>
              Instruction message (editable)
            </Text>
            <TextInput
              multiline
              value={messageText}
              onChangeText={setMessageText}
              placeholder="Message to orchestrator..."
              placeholderTextColor={theme.colors.foregroundMuted}
              style={{
                minHeight: isCompact ? 185 : target.draft ? 280 : 220,
                paddingHorizontal: isCompact ? 14 : 18,
                paddingVertical: isCompact ? 14 : 16,
                borderRadius: 13,
                borderWidth: 1,
                borderColor: theme.colors.border,
                backgroundColor: theme.colors.surface1,
                color: theme.colors.foreground,
                fontSize: isCompact ? 15 : 16,
                lineHeight: isCompact ? 22 : 25,
                textAlignVertical: "top",
              }}
            />
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12.5, lineHeight: 18 }}>
              Posts only to {orchestratorName ?? "your orchestrator agent"}. Never sends email,
              WhatsApp, or calendar invites directly.
            </Text>
          </View>

          <View
            style={{
              flexDirection: "row",
              justifyContent: "flex-end",
              gap: 10,
              paddingTop: 4,
            }}
          >
            <DeskButton
              label="Cancel"
              theme={theme}
              fullWidth={isCompact}
              onPress={onClose}
              disabled={sending}
            />
            <DeskButton
              label={sending ? "Sending..." : `Send to ${orchestratorName ?? "orchestrator"}`}
              icon="Send"
              primary
              fullWidth={isCompact}
              disabled={sending || !messageText.trim()}
              theme={theme}
              onPress={() => {
                void onSubmit({
                  action: selectedAction,
                  itemId: target.itemId,
                  clientName: target.clientName,
                  clientSlug: target.clientSlug,
                  title: target.title,
                  customMessage: messageText.trim(),
                  account: target.account ?? undefined,
                  threadId: target.threadId ?? undefined,
                  draftId: target.draftId ?? undefined,
                  agentId: target.agentId ?? undefined,
                  channel: target.channel ?? undefined,
                });
              }}
            />
          </View>
        </View>
      ) : null}
    </DeskSheetModal>
  );
}

export interface StartTaskSeed {
  clientName?: string;
  clientSlug?: string;
  title?: string;
  note?: string;
  account?: string | null;
  threadId?: string | null;
  channel?: string | null;
  itemId?: string;
}

export function StartTaskModal({
  seed,
  clients,
  orchestratorName,
  theme,
  sending,
  onClose,
  onSubmit,
}: {
  seed: StartTaskSeed | null;
  clients: readonly ClientSummary[];
  orchestratorName: string | null;
  theme: PluginHostProps["theme"];
  sending: boolean;
  onClose: () => void;
  onSubmit: (payload: RelayPayload) => Promise<void>;
}) {
  const [clientName, setClientName] = useState("");
  const [title, setTitle] = useState("");
  const [instructions, setInstructions] = useState("");
  const [routingHint, setRoutingHint] = useState<"default" | "visual" | "deep">("default");

  useEffect(() => {
    if (!seed) return;
    setClientName(seed.clientName ?? clients[0]?.name ?? "Workspace");
    setTitle(seed.title ?? "");
    setInstructions(seed.note ?? "");
    setRoutingHint("default");
  }, [seed, clients]);

  const hintLabel =
    routingHint === "visual"
      ? "Visual / design routing"
      : routingHint === "deep"
        ? "Deep reasoning routing"
        : "Default work agent routing";

  return (
    <DeskSheetModal
      open={Boolean(seed)}
      onClose={onClose}
      title="Start task in Paseo"
      icon={<Icon name="Sparkles" size={17} color={theme.colors.accent} />}
      theme={theme}
      maxWidth={740}
    >
        {seed ? (
          <View style={{ gap: 14 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 15, lineHeight: 22 }}>
              Relays a structured launch request to {orchestratorName ?? "your orchestrator"} to open a
              top-level work agent in the right project workspace.
            </Text>

            {clients.length > 0 ? (
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                {clients
                  .filter(
                    (c, idx, arr) =>
                      arr.findIndex((x) => x.name.toLowerCase() === c.name.toLowerCase()) === idx,
                  )
                  .slice(0, 6)
                  .map((c) => {
                    const active = clientName.toLowerCase() === c.name.toLowerCase();
                    return (
                      <Pressable
                        key={c.slug}
                        accessibilityRole="button"
                        accessibilityLabel={`Select client ${c.name}`}
                        onPress={() => setClientName(c.name)}
                        style={{
                          minHeight: 38,
                          paddingHorizontal: 11,
                          borderRadius: 999,
                          justifyContent: "center",
                          backgroundColor: active ? theme.colors.accent : theme.colors.surface2,
                          borderWidth: 1,
                          borderColor: active ? theme.colors.accent : theme.colors.border,
                        }}
                      >
                        <Text
                          style={{
                            color: active ? "#FFFFFF" : theme.colors.foreground,
                            fontSize: 13,
                            fontWeight: "600",
                          }}
                        >
                          {c.name}
                        </Text>
                      </Pressable>
                    );
                  })}
              </View>
            ) : null}

            <TextInput
              value={clientName}
              onChangeText={setClientName}
              placeholder="Client or project name"
              placeholderTextColor={theme.colors.foregroundMuted}
              style={{
                minHeight: 44,
                paddingHorizontal: 12,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: theme.colors.border,
                backgroundColor: theme.colors.surface0,
                color: theme.colors.foreground,
                fontSize: 16,
              }}
            />

            <TextInput
              value={title}
              onChangeText={setTitle}
              placeholder="Task title (short)"
              placeholderTextColor={theme.colors.foregroundMuted}
              style={{
                minHeight: 44,
                paddingHorizontal: 12,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: theme.colors.border,
                backgroundColor: theme.colors.surface0,
                color: theme.colors.foreground,
                fontSize: 16,
              }}
            />

            <TextInput
              multiline
              value={instructions}
              onChangeText={setInstructions}
              placeholder="What should the agent do? (Do reversible work first, draft reply, share preview...)"
              placeholderTextColor={theme.colors.foregroundMuted}
              style={{
                minHeight: 165,
                paddingHorizontal: 16,
                paddingVertical: 14,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: theme.colors.border,
                backgroundColor: theme.colors.surface1,
                color: theme.colors.foreground,
                fontSize: 16,
                lineHeight: 24,
                textAlignVertical: "top",
              }}
            />

            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {(
                [
                  ["default", "Standard"],
                  ["visual", "Visual / UI"],
                  ["deep", "Deep reasoning"],
                ] as const
              ).map(([key, label]) => {
                const active = routingHint === key;
                return (
                  <Pressable
                    key={key}
                    accessibilityRole="button"
                    accessibilityLabel={`Routing preset ${label}`}
                    onPress={() => setRoutingHint(key)}
                    style={{
                      minHeight: 38,
                      paddingHorizontal: 11,
                      borderRadius: 9,
                      justifyContent: "center",
                      backgroundColor: active ? theme.colors.accent : theme.colors.surface2,
                      borderWidth: 1,
                      borderColor: active ? theme.colors.accent : theme.colors.border,
                    }}
                  >
                    <Text
                      style={{
                        color: active ? "#FFFFFF" : theme.colors.foreground,
                        fontSize: 13,
                        fontWeight: "600",
                      }}
                    >
                      {label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 10, paddingTop: 4 }}>
              <DeskButton label="Cancel" theme={theme} onPress={onClose} disabled={sending} />
              <DeskButton
                label={sending ? "Starting..." : "Launch via orchestrator"}
                icon="Sparkles"
                primary
                disabled={sending || (!title.trim() && !instructions.trim())}
                theme={theme}
                onPress={() => {
                  void onSubmit({
                    action: "start_task",
                    itemId: seed.itemId ?? `new-task:${Date.now()}`,
                    clientName: clientName.trim() || "Workspace",
                    clientSlug: seed.clientSlug,
                    title: title.trim() || instructions.trim().slice(0, 72),
                    note: instructions.trim() || title.trim(),
                    account: seed.account ?? undefined,
                    threadId: seed.threadId ?? undefined,
                    channel: seed.channel ?? undefined,
                    modelHint: hintLabel,
                  });
                }}
              />
            </View>
          </View>
        ) : null}
    </DeskSheetModal>
  );
}

export function OrchestratorChatModal({
  open,
  orchestratorId,
  orchestratorName,
  hostId,
  theme,
  layout,
  onClose,
}: {
  open: boolean;
  orchestratorId: string | null;
  orchestratorName: string | null;
  hostId: string;
  theme: PluginHostProps["theme"];
  layout: PluginHostProps["layout"];
  onClose: () => void;
}) {
  const canEmbed = typeof AgentChat === "function" && Boolean(orchestratorId);

  return (
    <Modal
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={orchestratorName ?? "Orchestrator chat"}
      icon={<Icon name="MessageSquare" size={16} color={theme.colors.accent} />}
    >
      <Modal.Content scrollable={false}>
        {canEmbed && orchestratorId ? (
          <View
            style={{
              height: layout.compact ? 480 : 540,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: theme.colors.border,
              backgroundColor: theme.colors.surface0,
              overflow: "hidden",
            }}
          >
            <AgentChat
              agentId={orchestratorId}
              hostId={hostId}
              composer={{
                controls: "all",
                placeholder: `Dictate or message ${orchestratorName ?? "orchestrator"}...`,
              }}
            />
          </View>
        ) : (
          <View style={{ padding: 16 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 16 }}>
              No active orchestrator agent found on this host.
            </Text>
          </View>
        )}
      </Modal.Content>
    </Modal>
  );
}

export function ArchiveConfirmModal({
  item,
  theme,
  archiving,
  onClose,
  onConfirm,
}: {
  item: DeskItem | null;
  theme: PluginHostProps["theme"];
  archiving: boolean;
  onClose: () => void;
  onConfirm: (item: DeskItem) => Promise<void>;
}) {
  return (
    <Modal
      open={Boolean(item)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="Archive Paseo thread?"
      icon={<Icon name="Archive" size={16} color={theme.colors.statusDanger} />}
    >
      <Modal.Content>
        {item ? (
          <View style={{ gap: 14 }}>
            <Text style={{ color: theme.colors.foreground, fontSize: 16, lineHeight: 23 }}>
              Archive "{item.title}" ({item.clientName})?
            </Text>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 15, lineHeight: 22 }}>
              This archives only the Paseo agent. Gmail, WhatsApp, and open-loops stay untouched.
            </Text>
            <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 10 }}>
              <DeskButton label="Cancel" theme={theme} onPress={onClose} disabled={archiving} />
              <DeskButton
                label={archiving ? "Archiving..." : "Confirm archive"}
                icon="Archive"
                danger
                disabled={archiving}
                theme={theme}
                onPress={() => void onConfirm(item)}
              />
            </View>
          </View>
        ) : null}
      </Modal.Content>
    </Modal>
  );
}
