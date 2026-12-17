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
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Image,
  Linking,
  Modal as RNModal,
  PanResponder,
  Platform,
  Pressable,
  Share,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import type {
  BriefCard,
  CalendarProposal,
  ClientSummary,
  DeskDeviceSettingsValues,
  DeskItem,
  InboxAttachment,
  PreviewLink,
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
  formatDueShort,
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
  recipient?: string | null;
  question?: string | null;
  hasDraft?: boolean;
  relatedIds?: string[];
  loopId?: string | null;
  trackedKey?: string | null;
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
  const shown = filterNonOriginTags(tags ?? []);
  if (shown.length === 0) return null;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
      {shown.slice(0, 5).map((tag) => (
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
          minHeight: mini ? 38 : compact ? 44 : 44,
          paddingHorizontal: mini ? 9 : compact ? 8 : 14,
          paddingVertical: mini ? 6 : compact ? 8 : 10,
          borderRadius: mini ? 9 : 11,
          backgroundColor: bg,
          borderWidth: 1,
          borderColor: primary || danger || subtle ? "transparent" : theme.colors.border,
          opacity: disabled ? 0.45 : pressed ? 0.84 : 1,
          ...(fullWidth ? { flex: 1, minWidth: 0 } : {}),
        },
        webTouchStyle,
      ]}
    >
      {icon ? <Icon name={icon} size={mini ? 13 : compact ? 14 : 15} color={fg} /> : null}
      <Text
        numberOfLines={1}
        style={{
          color: fg,
          fontSize: mini ? 12 : compact ? 12.5 : 14,
          fontWeight: "600",
          flexShrink: 1,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function openSourceDeepLink(url: string): void {
  if (!url) return;
  try {
    const g = globalThis as unknown as {
      open?: (u: string, target?: string, features?: string) => unknown;
      location?: { href: string };
    };
    if (Platform.OS === "web" && typeof g.open === "function") {
      if (/^https?:\/\//i.test(url)) {
        g.open(url, "_blank", "noopener,noreferrer");
      } else if (g.location) {
        g.location.href = url;
      }
      return;
    }
    void Linking.openURL(url).catch(() => {});
  } catch {
    // Best-effort deep link open
  }
}

export function deepLinkLabel(url: string | null | undefined, channel?: string | null): string {
  const u = (url ?? "").toLowerCase();
  const ch = (channel ?? "").toLowerCase();
  if (u.includes("mail.google.com") || ch === "gmail") return "Open in Gmail";
  if (u.startsWith("whatsapp:") || u.includes("wa.me/") || ch === "wa" || ch === "whatsapp") {
    return "Open in WhatsApp";
  }
  if (u.startsWith("sms:") || ch === "imsg" || ch === "imessage") return "Open in Messages";
  if (u.startsWith("slack:") || u.includes("slack.com") || ch === "slack") return "Open in Slack";
  if (u.startsWith("drafts:") || ch === "drafts") return "Open in Drafts";
  return "Open source";
}

export async function shareTextOrUrl(title: string, textOrUrl: string): Promise<"shared" | "copied"> {
  try {
    const nav = (globalThis as unknown as {
      navigator?: { share?: (data: { title?: string; text?: string; url?: string }) => Promise<void> };
    }).navigator;
    if (Platform.OS === "web" && typeof nav?.share === "function") {
      const isUrl = /^https?:\/\//i.test(textOrUrl);
      await nav.share(isUrl ? { title, url: textOrUrl } : { title, text: textOrUrl });
      return "shared";
    }
    if (Platform.OS !== "web" && typeof Share?.share === "function") {
      await Share.share({ title, message: textOrUrl });
      return "shared";
    }
  } catch {
    // Fall back to clipboard copy below
  }
  await copyText(textOrUrl);
  return "copied";
}

function formatBytesShort(bytes: number | null | undefined): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function proofKindStyle(kind: PreviewLink["kind"]): { badge: string; bg: string; fg: string } {
  switch (kind) {
    case "preview":
      return { badge: "PREVIEW", bg: "#173d2c", fg: "#a8f0c8" };
    case "figma":
      return { badge: "FIGMA", bg: "#223052", fg: "#bed4ff" };
    case "pdf":
      return { badge: "PDF", bg: "#4e221b", fg: "#fbc8be" };
    case "doc":
      return { badge: "DOC", bg: "#1c3652", fg: "#b8dcff" };
    case "design":
      return { badge: "DESIGN", bg: "#3b234d", fg: "#e2c2ff" };
    case "image":
      return { badge: "IMAGE", bg: "#1c3f3d", fg: "#b4f0ea" };
    case "meeting":
      return { badge: "MEET", bg: "#4d3515", fg: "#fde0a6" };
    default:
      return { badge: "LINK", bg: "#272b2e", fg: "#d6dce0" };
  }
}

/**
 * Dense 2-column visual proof & attachment strip with 1-tap Open, Copy, and Share per item.
 */
export function ProofAndAttachmentsGrid({
  previewLinks,
  previewUrls,
  attachments,
  compact = false,
  theme,
}: {
  previewLinks?: readonly PreviewLink[];
  previewUrls?: readonly string[];
  attachments?: readonly InboxAttachment[];
  compact?: boolean;
  theme: PluginHostProps["theme"];
}) {
  const toast = useToast();
  const links: PreviewLink[] =
    previewLinks && previewLinks.length > 0
      ? [...previewLinks]
      : (previewUrls ?? []).slice(0, 4).map((u) => {
          const dom = u.replace(/^https?:\/\/(www\.)?/i, "").split("/")[0] || "link";
          return {
            url: u,
            domain: dom,
            label: u.replace(/^https?:\/\/(www\.)?/i, "").slice(0, 32),
            kind:
              dom.includes("share.wavedepth.com") || dom.endsWith(".here.now")
                ? "preview"
                : dom.includes("figma.com")
                  ? "figma"
                  : /\.(png|jpe?g|webp|gif)$/i.test(u)
                    ? "image"
                    : /\.pdf$/i.test(u)
                      ? "pdf"
                      : "web",
            thumbUrl: /\.(png|jpe?g|webp|gif)$/i.test(u) ? u : null,
          };
        });
  const atts = attachments ?? [];
  if (links.length === 0 && atts.length === 0) return null;

  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
      {links.slice(0, 4).map((lnk) => {
        const meta = proofKindStyle(lnk.kind);
        return (
          <View
            key={lnk.url}
            style={{
              flexGrow: 1,
              flexBasis: "48%",
              minWidth: compact ? 136 : 170,
              borderRadius: 10,
              backgroundColor: theme.colors.surface0,
              borderWidth: 1,
              borderColor: theme.colors.border,
              overflow: "hidden",
            }}
          >
            <Pressable
              accessibilityRole="link"
              accessibilityLabel={`Open ${lnk.label}`}
              onPress={() => openSourceDeepLink(lnk.url)}
              style={({ pressed }) => ({ opacity: pressed ? 0.82 : 1 })}
            >
              {lnk.thumbUrl ? (
                <Image
                  source={{ uri: lnk.thumbUrl }}
                  resizeMode="cover"
                  style={{ width: "100%", height: compact ? 54 : 68, backgroundColor: meta.bg }}
                />
              ) : (
                <View
                  style={{
                    height: compact ? 30 : 34,
                    paddingHorizontal: 8,
                    backgroundColor: meta.bg,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                  }}
                >
                  <Text style={{ color: meta.fg, fontSize: 10, fontWeight: "700", letterSpacing: 0.4 }}>
                    {meta.badge}
                  </Text>
                  <Icon name="ExternalLink" size={12} color={meta.fg} />
                </View>
              )}
              <View style={{ paddingHorizontal: 8, paddingTop: 6, paddingBottom: 4 }}>
                <Text
                  numberOfLines={1}
                  style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}
                >
                  {lnk.label}
                </Text>
                <Text
                  numberOfLines={1}
                  style={{ color: theme.colors.foregroundMuted, fontSize: 10.5 }}
                >
                  {lnk.domain}
                </Text>
              </View>
            </Pressable>
            <View
              style={{
                flexDirection: "row",
                flexWrap: "nowrap",
                borderTopWidth: 1,
                borderColor: theme.colors.border,
              }}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Open ${lnk.label}`}
                onPress={() => openSourceDeepLink(lnk.url)}
                style={({ pressed }) => ({
                  flex: 1,
                  minHeight: 32,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 3,
                  opacity: pressed ? 0.7 : 1,
                })}
              >
                <Icon name="ExternalLink" size={11} color={theme.colors.accent} />
                <Text numberOfLines={1} style={{ color: theme.colors.accent, fontSize: 11, fontWeight: "600" }}>
                  Open
                </Text>
              </Pressable>
              <View style={{ width: 1, backgroundColor: theme.colors.border }} />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Copy ${lnk.label} link`}
                onPress={() => {
                  void copyText(lnk.url)
                    .then(() => toast.show("Copied link", { variant: "success" }))
                    .catch(() => toast.error("Could not copy link"));
                }}
                style={({ pressed }) => ({
                  flex: 1,
                  minHeight: 32,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 3,
                  opacity: pressed ? 0.7 : 1,
                })}
              >
                <Icon name="Copy" size={11} color={theme.colors.foregroundMuted} />
                <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600" }}>
                  Copy
                </Text>
              </Pressable>
              <View style={{ width: 1, backgroundColor: theme.colors.border }} />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Share ${lnk.label}`}
                onPress={() => {
                  void shareTextOrUrl(lnk.label, lnk.url)
                    .then((res) =>
                      toast.show(res === "shared" ? "Shared link" : "Copied to share", {
                        variant: "success",
                      }),
                    )
                    .catch(() => {});
                }}
                style={({ pressed }) => ({
                  width: 34,
                  minHeight: 32,
                  alignItems: "center",
                  justifyContent: "center",
                  opacity: pressed ? 0.7 : 1,
                })}
              >
                <Icon name="Share2" size={11} color={theme.colors.foregroundMuted} />
              </Pressable>
            </View>
          </View>
        );
      })}

      {atts.slice(0, 4).map((att) => {
        const isPdf = /pdf/i.test(att.mimeType ?? "") || /\.pdf$/i.test(att.name);
        const isImg = /image/i.test(att.mimeType ?? "") || /\.(png|jpe?g|webp|gif)$/i.test(att.name);
        const badge = isPdf ? "PDF" : isImg ? "IMG" : "FILE";
        const sizeLbl = formatBytesShort(att.sizeBytes);
        return (
          <View
            key={`${att.name}-${att.sizeBytes ?? 0}`}
            style={{
              flexGrow: 1,
              flexBasis: "48%",
              minWidth: compact ? 136 : 170,
              borderRadius: 10,
              backgroundColor: theme.colors.surface0,
              borderWidth: 1,
              borderColor: theme.colors.border,
              paddingHorizontal: 8,
              paddingVertical: 7,
              flexDirection: "row",
              alignItems: "center",
              gap: 7,
            }}
          >
            <View
              style={{
                paddingHorizontal: 6,
                paddingVertical: 4,
                borderRadius: 6,
                backgroundColor: isPdf ? "#4e221b" : isImg ? "#1c3f3d" : theme.colors.surface2,
              }}
            >
              <Text
                style={{
                  color: isPdf ? "#fbc8be" : isImg ? "#b4f0ea" : theme.colors.foregroundMuted,
                  fontSize: 10,
                  fontWeight: "700",
                }}
              >
                {badge}
              </Text>
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text
                numberOfLines={1}
                style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}
              >
                {att.name}
              </Text>
              {sizeLbl ? (
                <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 10.5 }}>
                  {sizeLbl}
                </Text>
              ) : null}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Copy filename ${att.name}`}
              onPress={() => {
                void copyText(att.name)
                  .then(() => toast.show("Copied filename", { variant: "success" }))
                  .catch(() => {});
              }}
              style={{ width: 28, height: 28, alignItems: "center", justifyContent: "center" }}
            >
              <Icon name="Copy" size={12} color={theme.colors.foregroundMuted} />
            </Pressable>
          </View>
        );
      })}
    </View>
  );
}

/**
 * Horizontal swipe wrapper for mobile list rows:
 * swipe left -> Dismiss, swipe right -> Snooze +1d.
 */
export function SwipeRowWrapper({
  enabled,
  onSwipeDismiss,
  onSwipeSnooze,
  theme,
  children,
}: {
  enabled: boolean;
  onSwipeDismiss?: () => void;
  onSwipeSnooze?: () => void;
  theme: PluginHostProps["theme"];
  children: ReactNode;
}) {
  const [dx, setDx] = useState(0);
  const dismissRef = useRef(onSwipeDismiss);
  const snoozeRef = useRef(onSwipeSnooze);
  dismissRef.current = onSwipeDismiss;
  snoozeRef.current = onSwipeSnooze;

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, gs) =>
          enabled &&
          Boolean(dismissRef.current || snoozeRef.current) &&
          Math.abs(gs.dx) > 24 &&
          Math.abs(gs.dx) > Math.abs(gs.dy) * 2.2,
        onPanResponderMove: (_, gs) => {
          const minX = dismissRef.current ? -108 : 0;
          const maxX = snoozeRef.current ? 108 : 0;
          setDx(Math.max(minX, Math.min(maxX, gs.dx)));
        },
        onPanResponderRelease: (_, gs) => {
          if (gs.dx <= -72 && dismissRef.current) {
            setDx(0);
            dismissRef.current();
            return;
          }
          if (gs.dx >= 72 && snoozeRef.current) {
            setDx(0);
            snoozeRef.current();
            return;
          }
          setDx(0);
        },
        onPanResponderTerminate: () => setDx(0),
      }),
    [enabled],
  );

  if (!enabled || (!onSwipeDismiss && !onSwipeSnooze)) {
    return <>{children}</>;
  }

  return (
    <View style={{ position: "relative", overflow: "hidden", borderRadius: 10 }}>
      {dx !== 0 ? (
        <View
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: 0,
            right: 0,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: dx < 0 ? "flex-end" : "flex-start",
            paddingHorizontal: 14,
            backgroundColor: dx < 0 ? theme.colors.statusDanger : theme.colors.statusWarning,
            borderRadius: 10,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
            <Icon name={dx < 0 ? "X" : "Clock"} size={14} color="#FFFFFF" />
            <Text style={{ color: "#FFFFFF", fontSize: 12.5, fontWeight: "700" }}>
              {dx < 0 ? "Dismiss" : "Snooze +1d"}
            </Text>
          </View>
        </View>
      ) : null}
      <View {...panResponder.panHandlers} style={{ transform: [{ translateX: dx }] }}>
        {children}
      </View>
    </View>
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
  selectionMode = false,
  checked = false,
  onToggleCheck,
  accordionMode = false,
  expanded = false,
  onSwipeDismiss,
  onSwipeSnooze,
  onRowVoicePress,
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
  selectionMode?: boolean;
  checked?: boolean;
  onToggleCheck?: () => void;
  accordionMode?: boolean;
  expanded?: boolean;
  onSwipeDismiss?: () => void;
  onSwipeSnooze?: () => void;
  onRowVoicePress?: () => void;
  theme: PluginHostProps["theme"];
  onPress: () => void;
  onOpenContextMenu?: () => void;
}) {
  const liveStatus = useLiveAgentStatus(item.agentId, hostId, item.agentStatus);
  const isWorking = liveStatus === "running" || liveStatus === "initializing";
  const dotColor = handedOff
    ? theme.colors.statusSuccess
    : item.silentRisk
      ? theme.colors.statusDanger
      : bucketColor(isWorking ? "working" : item.bucket, item.overdue, theme);
  const rightMeta = isWorking
    ? "working"
    : !showTimes
      ? ""
      : item.overdue
        ? "late"
        : item.snoozedUntil
          ? "snoozed"
          : item.dueDate
            ? formatDueShort(item.dueDate)
            : formatRelativeAge(item.timestamp);

  const subParts: string[] = [];
  if (handedOff) subParts.push("Sent");
  if (item.silentRisk) subParts.push("No draft");
  // Bare WhatsApp IDs ("37589637681282") are not names; the client name covers it.
  if (item.who && !/^\d{10,}$/.test(item.who.trim())) subParts.push(item.who);
  if (showClientName && (!item.who || item.clientName.toLowerCase() !== item.who.toLowerCase())) {
    subParts.push(item.clientName);
  }
  if (showTags) {
    const cleanTags = filterNonOriginTags(item.tags).slice(0, 2);
    if (cleanTags.length > 0) subParts.push(...cleanTags);
  }
  const hasMedia = (item.attachments?.length ?? 0) > 0 || (item.previewLinks?.length ?? 0) > 0;
  if (hasMedia) {
    subParts.push(
      (item.attachments?.length ?? 0) > 0
        ? `${item.attachments!.length} file${item.attachments!.length === 1 ? "" : "s"}`
        : `${item.previewLinks!.length} link${item.previewLinks!.length === 1 ? "" : "s"}`,
    );
  }
  const subText = subParts.join(" · ");
  const hasSubRow = showOriginIcons || subText.length > 0;

  return (
    <SwipeRowWrapper
      enabled={compact && !selectionMode && !expanded}
      onSwipeDismiss={onSwipeDismiss}
      onSwipeSnooze={onSwipeSnooze}
      theme={theme}
    >
      <ContextTriggerBox onOpenMenu={onOpenContextMenu}>
        <Pressable
          accessibilityRole={selectionMode ? "checkbox" : "button"}
          accessibilityState={selectionMode ? { checked } : undefined}
          accessibilityLabel={`${item.clientName}: ${item.title}`}
          onPress={selectionMode && onToggleCheck ? onToggleCheck : onPress}
          onLongPress={onOpenContextMenu}
          style={({ pressed }) => ({
            flexDirection: "row",
            alignItems: "center",
            gap: compact ? 8 : 10,
            minHeight: compact ? (hasSubRow ? 48 : 44) : hasSubRow ? 52 : 44,
            paddingHorizontal: compact ? 10 : 12,
            paddingVertical: compact ? 7 : hasSubRow ? 9 : 7,
            borderRadius: compact ? 10 : 12,
            backgroundColor:
              checked || selected || expanded
                ? theme.colors.surface2
                : pressed
                  ? theme.colors.surface1
                  : "transparent",
          })}
        >
          {selectionMode ? (
            <View
              style={{
                width: 22,
                height: 22,
                borderRadius: 6,
                borderWidth: 1.5,
                borderColor: checked ? theme.colors.accent : theme.colors.border,
                backgroundColor: checked ? theme.colors.accent : theme.colors.surface0,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              {checked ? <Icon name="Check" size={13} color="#FFFFFF" /> : null}
            </View>
          ) : isWorking ? (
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
                fontWeight: "600",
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
                      color: item.silentRisk ? theme.colors.statusWarning : theme.colors.foregroundMuted,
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
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 0 }}>
            {!selectionMode && onRowVoicePress && compact ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Voice note for ${item.title}`}
                onPress={(e) => {
                  e.stopPropagation?.();
                  onRowVoicePress();
                }}
                style={({ pressed }) => ({
                  width: 30,
                  height: 30,
                  borderRadius: 8,
                  backgroundColor: theme.colors.surface2,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  alignItems: "center",
                  justifyContent: "center",
                  opacity: pressed ? 0.75 : 1,
                })}
              >
                <Icon name="Mic" size={13} color={theme.colors.accent} />
              </Pressable>
            ) : null}
            {selectionMode ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Inspect ${item.title}`}
                onPress={(e) => {
                  e.stopPropagation?.();
                  onPress();
                }}
                style={{ width: 28, height: 28, alignItems: "center", justifyContent: "center" }}
              >
                <Icon name="Eye" size={14} color={theme.colors.foregroundMuted} />
              </Pressable>
            ) : accordionMode ? (
              <Icon
                name={expanded ? "ChevronUp" : "ChevronDown"}
                size={15}
                color={expanded ? theme.colors.accent : theme.colors.foregroundMuted}
              />
            ) : null}
            {rightMeta ? (
              <Text
                numberOfLines={1}
                style={{
                  color: isWorking
                    ? theme.colors.statusSuccess
                    : item.overdue
                      ? theme.colors.statusDanger
                      : theme.colors.foregroundMuted,
                  fontSize: compact ? 11 : 11.5,
                  fontWeight: isWorking || item.overdue ? "700" : "500",
                }}
              >
                {rightMeta}
              </Text>
            ) : null}
          </View>
        </Pressable>
      </ContextTriggerBox>
    </SwipeRowWrapper>
  );
}

const cardDisclosureMemory = new Map<
  string,
  { sourceOpen: boolean; emailPreviewOpen: boolean; draftOpen: boolean }
>();

function shortLinkLabel(url: string): string {
  return url.replace(/^https?:\/\/(www\.)?/i, "").split(/[/?#]/)[0] || "Link";
}

/**
 * Pinned at the top of the detail pane: one tap to the draft, a link, or a file,
 * without scrolling past metadata. Links open directly; draft and files open a quick look.
 */
function QuickRefRow({
  item,
  theme,
  onQuickLook,
}: {
  item: DeskItem;
  theme: PluginHostProps["theme"];
  onQuickLook: () => void;
}) {
  const rawLinks =
    item.previewLinks && item.previewLinks.length > 0
      ? item.previewLinks.map((l) => ({
          url: l.url,
          // Scraped anchor text can be a stray word ("the"); fall back to the domain.
          label: l.label && l.label.trim().length > 3 ? l.label.trim() : l.domain || shortLinkLabel(l.url),
        }))
      : (item.previewUrls ?? []).map((u) => ({ url: u, label: shortLinkLabel(u) }));
  const seenLinks = new Set<string>();
  const links = rawLinks.filter((l) => {
    const key = l.label.toLowerCase();
    if (seenLinks.has(l.url) || seenLinks.has(key)) return false;
    seenLinks.add(l.url);
    seenLinks.add(key);
    return true;
  });
  const files = item.attachments ?? [];
  const hasSource = Boolean(item.sourceBodyHtml || item.sourceBodyText);
  if (!item.draft && links.length === 0 && files.length === 0) return null;

  const chip = (key: string, icon: string, label: string, a11y: string, onPress: () => void, strong = false) => (
    <Pressable
      key={key}
      accessibilityRole={icon === "ExternalLink" ? "link" : "button"}
      accessibilityLabel={a11y}
      onPress={onPress}
      hitSlop={{ top: 6, bottom: 6 }}
      style={({ pressed }) => ({
        minHeight: 34,
        maxWidth: 240,
        paddingHorizontal: 11,
        borderRadius: 9,
        backgroundColor: strong ? theme.colors.accent : theme.colors.surface2,
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        opacity: pressed ? 0.8 : 1,
        transform: [{ scale: pressed ? 0.97 : 1 }],
      })}
    >
      <Icon
        name={icon as never}
        size={13}
        color={strong ? "#FFFFFF" : theme.colors.foregroundMuted}
      />
      <Text
        numberOfLines={1}
        style={{
          color: strong ? "#FFFFFF" : theme.colors.foreground,
          fontSize: 13,
          fontWeight: "600",
          flexShrink: 1,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );

  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
      {item.draft ? chip("draft", "MailCheck", "Draft", "Quick look at the draft", onQuickLook, true) : null}
      {links.slice(0, 3).map((l) =>
        chip(`l:${l.url}`, "ExternalLink", l.label, `Open ${l.label}`, () => openSourceDeepLink(l.url)),
      )}
      {files.slice(0, 2).map((f) => chip(`f:${f.name}`, "Paperclip", f.name, `Quick look at ${f.name}`, onQuickLook))}
      {links.length > 3 || files.length > 2
        ? chip("more", "MoreHorizontal", "More", "Quick look at all links and files", onQuickLook)
        : null}
      {!item.draft && hasSource ? chip("src", "Mail", "Email", "Quick look at the source email", onQuickLook) : null}
    </View>
  );
}

function QuickLookSheet({
  item,
  open,
  theme,
  onClose,
}: {
  item: DeskItem;
  open: boolean;
  theme: PluginHostProps["theme"];
  onClose: () => void;
}) {
  const hasRefs =
    (item.previewLinks?.length ?? 0) + (item.previewUrls?.length ?? 0) + (item.attachments?.length ?? 0) > 0;
  const label = (t: string) => (
    <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>{t}</Text>
  );
  return (
    <DeskSheetModal open={open} title={item.title} theme={theme} maxWidth={640} onClose={onClose}>
      <View style={{ gap: 16 }}>
        {item.draft ? (
          <View style={{ gap: 6 }}>
            {label("Draft")}
            <DeskHtmlView html={item.draftHtml} fallbackText={item.draft} theme={theme} maxHeight={320} />
          </View>
        ) : null}
        {hasRefs ? (
          <View style={{ gap: 6 }}>
            {label("Links & files")}
            <ProofAndAttachmentsGrid
              previewLinks={item.previewLinks}
              previewUrls={item.previewUrls}
              attachments={item.attachments}
              compact
              theme={theme}
            />
          </View>
        ) : null}
        {item.sourceBodyHtml || item.sourceBodyText ? (
          <View style={{ gap: 6 }}>
            {label("Source message")}
            <DeskHtmlView
              html={item.sourceBodyHtml}
              fallbackText={item.sourceBodyText ?? item.refresher}
              theme={theme}
              maxHeight={320}
            />
          </View>
        ) : null}
      </View>
    </DeskSheetModal>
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
  onQuickDismiss,
  onArchiveEmail,
  onRetag,
  onOpenClient,
  onWake,
  onRequestArchive,
  onOpenChatModal,
  onVoicePress,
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
  onQuickDismiss?: (target: RelayTarget) => void;
  onArchiveEmail?: (target: ArchiveEmailTarget) => void;
  onRetag?: (target: RetagTarget) => void;
  onOpenClient?: (slug: string) => void;
  onWake: (item: DeskItem) => void;
  onRequestArchive: (item: DeskItem) => void;
  onOpenChatModal?: (chat: ChatModalTarget) => void;
  onVoicePress?: () => void;
  chatDocked?: boolean;
  waking: boolean;
}) {
  const toast = useToast();
  const liveStatus = useLiveAgentStatus(item.agentId, hostId, item.agentStatus);
  const isWorkingLive =
    waking || liveStatus === "running" || liveStatus === "initializing";

  const savedCardDisc = cardDisclosureMemory.get(item.id);
  const [sourceOpen, setSourceOpenState] = useState(
    savedCardDisc?.sourceOpen ?? prefs.showSourceDetailsByDefault,
  );
  const [emailPreviewOpen, setEmailPreviewOpenState] = useState(
    savedCardDisc?.emailPreviewOpen ?? false,
  );
  const [draftOpen, setDraftOpenState] = useState(
    savedCardDisc?.draftOpen ?? !layout.compact,
  );
  const [draftAsHtml, setDraftAsHtml] = useState(false);
  const [chatMode, setChatMode] = useState<"closed" | "peek" | "live">(prefs.defaultChatMode);
  const [wakeInfoOpen, setWakeInfoOpen] = useState(false);
  const [quickLookOpen, setQuickLookOpen] = useState(false);

  const persistCardDisc = (patch: Partial<{ sourceOpen: boolean; emailPreviewOpen: boolean; draftOpen: boolean }>) => {
    const prev = cardDisclosureMemory.get(item.id) ?? {
      sourceOpen,
      emailPreviewOpen,
      draftOpen,
    };
    cardDisclosureMemory.set(item.id, { ...prev, ...patch });
  };
  const setSourceOpen = (val: boolean | ((v: boolean) => boolean)) => {
    setSourceOpenState((prev) => {
      const next = typeof val === "function" ? val(prev) : val;
      persistCardDisc({ sourceOpen: next });
      return next;
    });
  };
  const setEmailPreviewOpen = (val: boolean | ((v: boolean) => boolean)) => {
    setEmailPreviewOpenState((prev) => {
      const next = typeof val === "function" ? val(prev) : val;
      persistCardDisc({ emailPreviewOpen: next });
      return next;
    });
  };
  const setDraftOpen = (val: boolean | ((v: boolean) => boolean)) => {
    setDraftOpenState((prev) => {
      const next = typeof val === "function" ? val(prev) : val;
      persistCardDisc({ draftOpen: next });
      return next;
    });
  };

  useEffect(() => {
    const mem = cardDisclosureMemory.get(item.id);
    setSourceOpenState(mem?.sourceOpen ?? prefs.showSourceDetailsByDefault);
    setEmailPreviewOpenState(mem?.emailPreviewOpen ?? false);
    setDraftOpenState(mem?.draftOpen ?? !layout.compact);
  }, [item.id, prefs.showSourceDetailsByDefault, layout.compact]);

  useEffect(() => {
    setChatMode(prefs.defaultChatMode);
    setSourceOpen(prefs.showSourceDetailsByDefault);
    setEmailPreviewOpen(Boolean(prefs.autoShowHtml && item.sourceBodyHtml && !item.draft));
    setDraftOpen(!layout.compact);
    setDraftAsHtml(Boolean(prefs.autoShowHtml && item.draftHtml));
    setWakeInfoOpen(false);
  }, [
    item.id,
    layout.compact,
    prefs.defaultChatMode,
    prefs.showSourceDetailsByDefault,
    prefs.autoShowHtml,
    item.sourceBodyHtml,
    item.draft,
    item.draftHtml,
  ]);

  const canEmbedChat = typeof AgentChat === "function" && Boolean(item.agentId);
  const canExternalLink = typeof ExternalLink === "function";
  const isProposedTask =
    item.draftChannel === "proposed-task" || /^dec:(finding|wip)-/i.test(item.id);
  const hasGmailThread = !isProposedTask && Boolean(item.sourceAccount && item.sourceThreadId);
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
        ? `${bucketLabel(effectiveBucket)} · late`
        : bucketLabel(effectiveBucket);

  const makeTarget = (action: RelayAction): RelayTarget => ({
    action,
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
    hasDraft: Boolean(item.draft),
    relatedIds: item.dedupeKeys,
    loopId: item.loopId,
    trackedKey: item.trackedKey,
  });

  const whenLabel = formatRelativeAge(item.timestamp);
  const originDisplay = item.originLabel?.trim() || item.who?.trim() || null;
  const whoMetaParts = [
    originDisplay,
    item.who && originDisplay && !originDisplay.toLowerCase().includes(item.who.toLowerCase())
      ? item.who
      : null,
    // Future stamps ("tomorrow", "in 3d") are scheduling noise on a received item; skip them.
    whenLabel && whenLabel !== "tomorrow" && !whenLabel.startsWith("in ")
      ? whenLabel === "now"
        ? "just now"
        : `${whenLabel} ago`
      : null,
    item.dueDate
      ? `due ${formatDueShort(item.dueDate)}`
      : item.estimatedDueDate
        ? `est. ${formatDueShort(item.estimatedDueDate)}`
        : null,
  ].filter(Boolean);
  const displayAsk = item.ask?.trim() || item.refresher.trim();
  const displayAction = item.suggestedAction?.trim() || item.question?.trim() || null;
  const isEmailSource =
    item.origins.includes("gmail") ||
    item.trackedChannel === "gmail" ||
    Boolean(item.sourceBodyHtml);
  const sourceMessageCount = item.sourceBodyText
    ? item.sourceBodyText.split(/\n\n+/).filter((b) => b.trim().length > 0).length
    : 0;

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
        borderColor: isWorkingLive
          ? theme.colors.statusSuccess
          : layout.compact
            ? theme.colors.accent
            : theme.colors.border,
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
          <QuickRefRow item={item} theme={theme} onQuickLook={() => setQuickLookOpen(true)} />
          <OriginBadgeStrip input={originInputForItem(item)} theme={theme} mode="labeled" />
          {whoMetaParts.length > 0 || item.stateLabel || (item.linkedAgentTitle && item.linkedAgentTitle !== item.title) ? (
            <View style={{ gap: 4 }}>
              {whoMetaParts.length > 0 ? (
                <Text
                  selectable
                  style={{
                    color: theme.colors.foregroundMuted,
                    fontSize: layout.compact ? 12.5 : 13.5,
                    fontWeight: "600",
                    lineHeight: layout.compact ? 17 : 19,
                  }}
                >
                  {whoMetaParts.join(" · ")}
                </Text>
              ) : null}
              {item.stateLabel ? (
                <Text
                  selectable
                  style={{
                    color: item.stale ? theme.colors.foregroundMuted : theme.colors.accent,
                    fontSize: layout.compact ? 12 : 13,
                    fontWeight: "600",
                    lineHeight: layout.compact ? 16 : 18,
                  }}
                >
                  {item.stateLabel}
                </Text>
              ) : null}
              {item.linkedAgentTitle && item.linkedAgentTitle !== item.title ? (
                <Text
                  numberOfLines={1}
                  style={{
                    color: theme.colors.foregroundMuted,
                    fontSize: layout.compact ? 12 : 12.5,
                  }}
                >
                  Linked agent: {item.linkedAgentTitle}
                  {item.agentShortId ? ` (${item.agentShortId})` : ""}
                  {item.agentArchived ? " · archived" : ""}
                </Text>
              ) : null}
            </View>
          ) : null}
          {!layout.compact && prefs.showThreadTags ? (
            <TagPillRow tags={filterNonOriginTags(item.tags)} theme={theme} />
          ) : null}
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

        {/* Silent-risk signal + Last decision memory + Diff summary + Linked Agent deliverable */}
        {item.silentRisk || item.lastDecision || item.diffSummary || item.agentDeliverable || (item.crossChannelNotes && item.crossChannelNotes.length > 0) ? (
          <View style={{ gap: 6 }}>
            {item.silentRisk ? (
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  paddingHorizontal: 9,
                  paddingVertical: 5,
                  borderRadius: 8,
                  backgroundColor: theme.colors.surface0,
                  borderWidth: 1,
                  borderColor: theme.colors.statusWarning,
                }}
              >
                <Icon name="AlertTriangle" size={13} color={theme.colors.statusWarning} />
                <Text
                  numberOfLines={1}
                  style={{ color: theme.colors.statusWarning, fontSize: 12, fontWeight: "700", flex: 1 }}
                >
                  {item.silentRisk}
                </Text>
              </View>
            ) : null}

            {item.lastDecision ? (
              <View
                style={{
                  paddingHorizontal: 0,
                  paddingVertical: 6,
                  flexDirection: "row",
                  alignItems: "flex-start",
                  gap: 6,
                }}
              >
                <Icon name="History" size={13} color={theme.colors.accent} />
                <Text
                  numberOfLines={2}
                  style={{
                    flex: 1,
                    color: theme.colors.foregroundMuted,
                    fontSize: 12,
                    lineHeight: 17,
                  }}
                >
                  {item.lastDecision}
                </Text>
              </View>
            ) : null}

            {item.diffSummary ? (
              <View
                style={{
                  paddingHorizontal: 0,
                  paddingVertical: 5,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                <Icon name="GitCompare" size={12} color={theme.colors.accent} />
                <Text
                  numberOfLines={2}
                  style={{ flex: 1, color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}
                >
                  Changed: {item.diffSummary}
                </Text>
              </View>
            ) : null}

            {item.agentDeliverable ? (
              <View
                style={{
                  paddingHorizontal: 0,
                  paddingVertical: 7,
                  gap: 5,
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Icon name="FileCheck2" size={13} color={theme.colors.accent} />
                  <Text
                    numberOfLines={2}
                    style={{ flex: 1, color: theme.colors.foreground, fontSize: 12, lineHeight: 16 }}
                  >
                    {item.agentDeliverable.summary}
                  </Text>
                </View>
              </View>
            ) : null}

            {item.crossChannelNotes && item.crossChannelNotes.length > 0 ? (
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                {item.crossChannelNotes.map((cn, idx) => (
                  <Pressable
                    key={`${cn.channel}-${idx}`}
                    disabled={!cn.sourceUrl}
                    onPress={() => cn.sourceUrl && openSourceDeepLink(cn.sourceUrl)}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 4,
                      paddingHorizontal: 8,
                      paddingVertical: 4,
                      borderRadius: 999,
                      backgroundColor: theme.colors.surface2,
                      borderWidth: 1,
                      borderColor: theme.colors.border,
                    }}
                  >
                    <Icon name="Link2" size={11} color={theme.colors.accent} />
                    <Text style={{ color: theme.colors.foreground, fontSize: 11.5, fontWeight: "600" }}>
                      {cn.label} · {cn.ageLabel}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
          </View>
        ) : null}

        {/* What they said / 1-line refresher */}
        {prefs.showRefresher && displayAsk && displayAsk !== item.title.trim() ? (
          <Text
            selectable
            style={{
              color: theme.colors.foregroundMuted,
              fontSize: layout.compact ? 13.5 : 15,
              lineHeight: layout.compact ? 19 : 22,
            }}
          >
            {displayAsk}
          </Text>
        ) : null}

        {/* Suggested next action / decision prompt (hidden while working) */}
        {!isWorkingLive && displayAction ? (
          <View
            style={{
              paddingHorizontal: 0,
              paddingVertical: layout.compact ? 7 : 9,
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
            }}
          >
            <Icon name="ArrowRight" size={14} color={theme.colors.accent} />
            <Text
              selectable
              style={{
                flex: 1,
                color: theme.colors.foreground,
                fontSize: layout.compact ? 13 : 14.5,
                fontWeight: "600",
                lineHeight: layout.compact ? 18 : 21,
              }}
            >
              {displayAction}
            </Text>
          </View>
        ) : null}

        {/* Links and files live in the pinned chip row under the title (plus the quick look sheet) */}

        {/* Inline source email / conversation chain + deep link + copy link (single non-wrapping row) */}
        {item.sourceBodyHtml || item.sourceBodyText || item.sourceUrl ? (
          <View style={{ gap: 8 }}>
            <View style={{ flexDirection: "row", flexWrap: "nowrap", alignItems: "center", gap: 6 }}>
              {item.sourceBodyHtml || item.sourceBodyText ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Toggle full conversation"
                  onPress={() => setEmailPreviewOpen((v) => !v)}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    minHeight: 40,
                    paddingHorizontal: 10,
                    borderRadius: 9,
                    backgroundColor: theme.colors.surface2,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 6,
                  }}
                >
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1, minWidth: 0 }}>
                    <Icon
                      name={isEmailSource ? "Mail" : "MessageSquare"}
                      size={13}
                      color={theme.colors.foregroundMuted}
                    />
                    <Text
                      numberOfLines={1}
                      style={{
                        color: theme.colors.foreground,
                        fontSize: layout.compact ? 12.5 : 13.5,
                        fontWeight: "600",
                        flexShrink: 1,
                      }}
                    >
                      {emailPreviewOpen
                        ? isEmailSource
                          ? "Hide chain"
                          : "Hide thread"
                        : isEmailSource
                          ? sourceMessageCount > 1
                            ? "Email chain"
                            : "Read email"
                          : sourceMessageCount > 1
                            ? "Thread"
                            : "Read message"}
                    </Text>
                  </View>
                  <Icon
                    name={emailPreviewOpen ? "ChevronUp" : "ChevronDown"}
                    size={15}
                    color={theme.colors.foregroundMuted}
                  />
                </Pressable>
              ) : null}

              {item.sourceUrl ? (
                <Pressable
                  accessibilityRole="link"
                  accessibilityLabel={deepLinkLabel(item.sourceUrl, item.trackedChannel ?? item.draftChannel)}
                  onPress={() => openSourceDeepLink(item.sourceUrl!)}
                  style={({ pressed }) => ({
                    minHeight: 40,
                    paddingHorizontal: 10,
                    borderRadius: 9,
                    backgroundColor: theme.colors.surface2,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 5,
                    flexShrink: 0,
                    opacity: pressed ? 0.78 : 1,
                  })}
                >
                  <Icon name="ExternalLink" size={13} color={theme.colors.accent} />
                  <Text
                    numberOfLines={1}
                    style={{
                      color: theme.colors.accent,
                      fontSize: layout.compact ? 12 : 13,
                      fontWeight: "600",
                    }}
                  >
                    {deepLinkLabel(item.sourceUrl, item.trackedChannel ?? item.draftChannel).replace("Open in ", "")}
                  </Text>
                </Pressable>
              ) : null}

              {item.sourceUrl ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Copy source link"
                  onPress={() => {
                    void copyText(item.sourceUrl!)
                      .then(() => toast.show("Copied link", { variant: "success" }))
                      .catch(() => {});
                  }}
                  style={({ pressed }) => ({
                    width: 40,
                    minHeight: 40,
                    borderRadius: 9,
                    backgroundColor: theme.colors.surface2,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                    opacity: pressed ? 0.75 : 1,
                  })}
                >
                  <Icon name="Copy" size={13} color={theme.colors.foregroundMuted} />
                </Pressable>
              ) : null}
            </View>
            {emailPreviewOpen && (item.sourceBodyHtml || item.sourceBodyText) ? (
              <DeskHtmlView
                html={item.sourceBodyHtml}
                fallbackText={item.sourceBodyText ?? item.refresher}
                theme={theme}
                maxHeight={360}
              />
            ) : null}
          </View>
        ) : null}

        {/* Outgoing draft (collapsed 1-line bar on mobile so evidence leads above the fold) */}
        {prefs.showDraftInline && item.draft ? (
          <View
            style={{
              backgroundColor: theme.colors.surface0,
              borderRadius: 11,
              borderWidth: 1,
              borderColor:
                item.hygieneIssues.length > 0 ? theme.colors.statusWarning : theme.colors.border,
              overflow: "hidden",
            }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={draftOpen ? "Collapse draft" : "Expand draft reply"}
              onPress={() => setDraftOpen((v) => !v)}
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
                paddingHorizontal: 11,
                minHeight: 40,
                paddingVertical: 8,
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1, minWidth: 0 }}>
                <Icon name="FileText" size={13} color={theme.colors.accent} />
                <Text
                  numberOfLines={1}
                  style={{
                    color: theme.colors.foreground,
                    fontSize: 12.5,
                    fontWeight: "600",
                    flexShrink: 1,
                  }}
                >
                  Draft ready
                  {item.draftChannel ? ` · ${item.draftChannel}` : ""}
                  {item.draftRecipient ? ` to ${item.draftRecipient}` : ""}
                </Text>
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 0 }}>
                {draftOpen && item.draftHtml ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Toggle draft HTML preview"
                    onPress={(e) => {
                      e.stopPropagation?.();
                      setDraftAsHtml((v) => !v);
                    }}
                    style={{
                      paddingHorizontal: 7,
                      paddingVertical: 3,
                      borderRadius: 6,
                      backgroundColor: theme.colors.surface2,
                    }}
                  >
                    <Text style={{ color: theme.colors.foreground, fontSize: 11, fontWeight: "600" }}>
                      {draftAsHtml ? "Plain" : "HTML"}
                    </Text>
                  </Pressable>
                ) : null}
                <Icon
                  name={draftOpen ? "ChevronUp" : "ChevronDown"}
                  size={15}
                  color={theme.colors.foregroundMuted}
                />
              </View>
            </Pressable>

            {draftOpen ? (
              <View style={{ paddingHorizontal: 11, paddingBottom: 11, gap: 6 }}>
                {item.hygieneIssues.length > 0 ? (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <Icon name="AlertTriangle" size={13} color={theme.colors.statusWarning} />
                    <Text
                      style={{
                        color: theme.colors.statusWarning,
                        fontSize: 12,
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
                    maxHeight={layout.compact ? 240 : 320}
                  />
                ) : (
                  <Text
                    selectable
                    style={{
                      color: theme.colors.foreground,
                      fontSize: layout.compact ? 13.5 : 14.5,
                      lineHeight: layout.compact ? 19 : 22,
                    }}
                  >
                    {item.draft}
                  </Text>
                )}
              </View>
            ) : null}
          </View>
        ) : null}

        {/* Pre-computed 1-tap quick options strip */}
        {!isWorkingLive && item.quickOptions && item.quickOptions.length > 0 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 6, paddingVertical: 1 }}
          >
            {item.quickOptions.map((opt, idx) => (
              <Pressable
                key={`${opt.label}-${idx}`}
                accessibilityRole="button"
                accessibilityLabel={opt.label}
                onPress={() =>
                  onRelay({
                    ...makeTarget("edit"),
                    draft: opt.instruction,
                  })
                }
                style={({ pressed }) => ({
                  minHeight: 36,
                  paddingHorizontal: 10,
                  borderRadius: 999,
                  backgroundColor: theme.colors.surface2,
                  borderWidth: 1,
                  borderColor: theme.colors.accent,
                  justifyContent: "center",
                  opacity: pressed ? 0.78 : 1,
                })}
              >
                <Text
                  numberOfLines={1}
                  style={{ color: theme.colors.accent, fontSize: 12, fontWeight: "600" }}
                >
                  {opt.label}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        ) : null}

        {/* Anchored Single-Row Non-Wrapping Action Bar (buttons stay side-by-side on all widths) */}
        {showInlineDecisionButtons &&
        (item.bucket === "needs-you" || item.loopState === "needs-me" || isWorkingLive) ? (
          <View
            style={{
              flexDirection: "row",
              flexWrap: "nowrap",
              alignItems: "center",
              gap: 6,
              paddingTop: 4,
              borderTopWidth: 1,
              borderColor: theme.colors.border,
            }}
          >
            {isWorkingLive ? (
              <View style={{ flex: 1.15, minWidth: 0 }}>
                <DeskButton
                  label="Working..."
                  icon="Loader"
                  compact={layout.compact}
                  fullWidth
                  disabled
                  theme={theme}
                  onPress={() => {}}
                />
              </View>
            ) : needsApproval ? (
              <View style={{ flex: 1.2, minWidth: 0 }}>
                <DeskButton
                  label={
                    item.approveLabel ??
                    (item.draft ? (layout.compact ? "Approve" : "Approve & send") : "Approve")
                  }
                  icon="Check"
                  primary
                  compact={layout.compact}
                  fullWidth
                  theme={theme}
                  onPress={() => onRelay(makeTarget(item.draft ? "approve_wait" : "approve"))}
                />
              </View>
            ) : null}

            <View style={{ flex: 1, minWidth: 0 }}>
              <DeskButton
                label={isWorkingLive ? "Note" : needsApproval ? "Edit" : "Reply"}
                icon="Pencil"
                compact={layout.compact}
                fullWidth
                theme={theme}
                onPress={() => onRelay(makeTarget("edit"))}
              />
            </View>

            {hasGmailThread && onArchiveEmail ? (
              <View style={{ flex: 1, minWidth: 0 }}>
                <DeskButton
                  label="Archive"
                  icon="Archive"
                  primary={!isWorkingLive && !needsApproval}
                  compact={layout.compact}
                  fullWidth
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
              </View>
            ) : (
              <View style={{ flex: 1, minWidth: 0 }}>
                <DeskButton
                  label={needsApproval ? item.dismissLabel ?? "Dismiss" : "Done"}
                  icon={needsApproval ? "X" : "CheckCircle2"}
                  primary={!isWorkingLive && !needsApproval}
                  compact={layout.compact}
                  fullWidth
                  disabled={isWorkingLive}
                  theme={theme}
                  onPress={() => {
                    const t = makeTarget("dismiss");
                    if (onQuickDismiss) onQuickDismiss(t);
                    else onRelay(t);
                  }}
                />
              </View>
            )}

            {onVoicePress || canEmbedChat ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={isWorkingLive ? "Steer live chat" : "Voice and live chat"}
                onPress={() => {
                  if (onVoicePress) {
                    onVoicePress();
                  } else if (useModalChat && onOpenChatModal && item.agentId) {
                    onOpenChatModal({
                      agentId: item.agentId,
                      title: item.title,
                      clientName: item.clientName,
                      fallbackStatus: item.agentStatus,
                    });
                  } else if (canEmbedChat) {
                    setChatMode((m) => (m === "live" ? "closed" : "live"));
                  }
                }}
                style={({ pressed }) => ({
                  width: 44,
                  height: 44,
                  flexShrink: 0,
                  borderRadius: 11,
                  backgroundColor:
                    isWorkingLive || chatMode === "live"
                      ? theme.colors.accent
                      : theme.colors.surface2,
                  borderWidth: 1,
                  borderColor:
                    isWorkingLive || chatMode === "live"
                      ? theme.colors.accent
                      : theme.colors.border,
                  alignItems: "center",
                  justifyContent: "center",
                  opacity: pressed ? 0.8 : 1,
                })}
              >
                <Icon
                  name="Mic"
                  size={17}
                  color={isWorkingLive || chatMode === "live" ? "#FFFFFF" : theme.colors.accent}
                />
              </Pressable>
            ) : null}
          </View>
        ) : showInlineDecisionButtons &&
          !isWorkingLive &&
          (item.bucket === "waiting" || item.bucket === "parked" || item.bucket === "backlog") ? (
          <View style={{ flexDirection: "row", flexWrap: "nowrap", alignItems: "center", gap: 6, paddingTop: 4, borderTopWidth: 1, borderColor: theme.colors.border }}>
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
            <DeskButton
              label="Reply / note"
              icon="Pencil"
              theme={theme}
              onPress={() => onRelay(makeTarget("edit"))}
            />
            <DeskButton
              label="Mark done"
              icon="CheckCircle2"
              theme={theme}
              onPress={() => {
                const t = makeTarget("dismiss");
                if (onQuickDismiss) onQuickDismiss(t);
                else onRelay(t);
              }}
            />
            {onVoicePress || canEmbedChat ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Voice and live chat"
                onPress={() => {
                  if (onVoicePress) {
                    onVoicePress();
                  } else if (useModalChat && onOpenChatModal && item.agentId) {
                    onOpenChatModal({
                      agentId: item.agentId,
                      title: item.title,
                      clientName: item.clientName,
                      fallbackStatus: item.agentStatus,
                    });
                  } else if (canEmbedChat) {
                    setChatMode((m) => (m === "live" ? "closed" : "live"));
                  }
                }}
                style={({ pressed }) => ({
                  width: 44,
                  minHeight: 44,
                  borderRadius: 11,
                  backgroundColor: chatMode === "live" ? theme.colors.accent : theme.colors.surface2,
                  borderWidth: chatMode === "live" ? 0 : 1,
                  borderColor: theme.colors.border,
                  alignItems: "center",
                  justifyContent: "center",
                  opacity: pressed ? 0.8 : 1,
                })}
              >
                <Icon
                  name="Mic"
                  size={17}
                  color={chatMode === "live" ? "#FFFFFF" : theme.colors.accent}
                />
              </Pressable>
            ) : null}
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

          {!showInlineDecisionButtons && canEmbedChat ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={isWorkingLive ? "Steer live chat" : "Voice and live chat"}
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
              style={({ pressed }) => ({
                width: 40,
                height: 40,
                borderRadius: 10,
                backgroundColor:
                  isWorkingLive || chatMode === "live"
                    ? theme.colors.accent
                    : theme.colors.surface2,
                borderWidth: isWorkingLive || chatMode === "live" ? 0 : 1,
                borderColor: theme.colors.border,
                alignItems: "center",
                justifyContent: "center",
                opacity: pressed ? 0.8 : 1,
              })}
            >
              <Icon
                name="Mic"
                size={16}
                color={isWorkingLive || chatMode === "live" ? "#FFFFFF" : theme.colors.accent}
              />
            </Pressable>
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

          {item.agentId && !item.agentArchived ? (
            <DeskButton
              label={layout.compact ? "Archive" : "Archive thread"}
              icon="Archive"
              mini={layout.compact}
              subtle={!layout.compact}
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
                  {item.dueDate ? ` · due ${formatDueShort(item.dueDate)}` : ""}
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
      <QuickLookSheet item={item} open={quickLookOpen} theme={theme} onClose={() => setQuickLookOpen(false)} />
    </View>
  );
}

export function CalendarProposalCard({
  proposal,
  handedOffLabel,
  selectionMode = false,
  checked = false,
  onToggleCheck,
  theme,
  onRelay,
  onQuickDismiss,
}: {
  proposal: CalendarProposal;
  handedOffLabel: string | null;
  selectionMode?: boolean;
  checked?: boolean;
  onToggleCheck?: () => void;
  theme: PluginHostProps["theme"];
  onRelay: (target: RelayTarget) => void;
  onQuickDismiss?: (target: RelayTarget) => void;
}) {
  const dismissTarget: RelayTarget = {
    action: "dismiss",
    itemId: proposal.id,
    clientName: proposal.clientName,
    clientSlug: proposal.clientSlug,
    title: `Calendar: ${proposal.title}`,
    draft: null,
    channel: "calendar",
  };
  return (
    <Pressable
      disabled={!selectionMode || !onToggleCheck}
      onPress={onToggleCheck}
      style={{
        backgroundColor: checked ? theme.colors.surface2 : theme.colors.surface1,
        borderRadius: 14,
        borderWidth: 1,
        borderColor: checked ? theme.colors.accent : theme.colors.border,
        padding: 14,
        gap: 9,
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
          {selectionMode ? (
            <View
              style={{
                width: 22,
                height: 22,
                borderRadius: 6,
                borderWidth: 1.5,
                borderColor: checked ? theme.colors.accent : theme.colors.border,
                backgroundColor: checked ? theme.colors.accent : theme.colors.surface0,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              {checked ? <Icon name="Check" size={13} color="#FFFFFF" /> : null}
            </View>
          ) : null}
          <ClientMonogram monogram={proposal.clientMonogram} theme={theme} size={22} />
          <Text style={{ color: theme.colors.foreground, fontSize: 13.5, fontWeight: "600" }}>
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

      <Text style={{ color: theme.colors.foreground, fontSize: 15.5, fontWeight: "600", lineHeight: 21 }}>
        {proposal.title}
      </Text>

      {proposal.summary.trim() !== proposal.title.trim() ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 14, lineHeight: 20 }}>
          {proposal.summary}
        </Text>
      ) : null}

      {proposal.who ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12.5 }}>
          With: {proposal.who} · via {proposal.source}
        </Text>
      ) : null}

      {!selectionMode ? (
        <View style={{ flexDirection: "row", flexWrap: "nowrap", gap: 6, paddingTop: 2 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <DeskButton
              label="Approve"
              icon="Check"
              primary
              compact
              fullWidth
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
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <DeskButton
              label="Comment"
              icon="Pencil"
              compact
              fullWidth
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
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <DeskButton
              label="Dismiss"
              icon="X"
              compact
              fullWidth
              theme={theme}
              onPress={() => {
                if (onQuickDismiss) onQuickDismiss(dismissTarget);
                else onRelay(dismissTarget);
              }}
            />
          </View>
        </View>
      ) : null}
    </Pressable>
  );
}

function forecastMoodMeta(
  mood: BriefCard["mood"] | undefined,
  theme: PluginHostProps["theme"],
): { icon: string; color: string } {
  switch (mood) {
    case "clear":
      return { icon: "Sun", color: theme.colors.statusSuccess };
    case "busy":
      return { icon: "Wind", color: theme.colors.statusWarning };
    case "storm":
      return { icon: "CloudLightning", color: theme.colors.statusDanger };
    default:
      return { icon: "CloudSun", color: theme.colors.accent };
  }
}

function renderScannableBoldText(
  raw: string,
  boldColor: string,
) {
  const text = (raw || "").trim();
  if (!text) return null;
  if (text.includes("**")) {
    const parts = text.split(/(\*\*[^*]+\*\*)/g);
    return parts.map((part, idx) => {
      if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
        return (
          <Text key={idx} style={{ fontWeight: "700", color: boldColor }}>
            {part.slice(2, -2)}
          </Text>
        );
      }
      return <Text key={idx}>{part}</Text>;
    });
  }
  // Fallback: bold a short leading "Topic:" prefix if present
  const colonIdx = text.indexOf(":");
  if (colonIdx > 2 && colonIdx <= 34) {
    return (
      <>
        <Text style={{ fontWeight: "700", color: boldColor }}>
          {text.slice(0, colonIdx + 1)}
        </Text>
        <Text>{text.slice(colonIdx + 1)}</Text>
      </>
    );
  }
  return text;
}

export function DayForecastCard({
  brief,
  expanded,
  detailsOpen,
  compact = false,
  theme,
  onToggleExpand,
  onToggleDetails,
  onOpenBriefs,
}: {
  brief: BriefCard;
  expanded: boolean;
  detailsOpen?: boolean;
  compact?: boolean;
  theme: PluginHostProps["theme"];
  onToggleExpand?: () => void;
  onToggleDetails?: () => void;
  onOpenBriefs?: () => void;
}) {
  const moodMeta = forecastMoodMeta(brief.mood, theme);
  const horizons = brief.horizons ?? [];
  const [localDetailsOpen, setLocalDetailsOpen] = useState(false);
  const isDetailsOpen = detailsOpen !== undefined ? detailsOpen : localDetailsOpen;
  const toggleDetails = () => {
    if (onToggleDetails) onToggleDetails();
    else setLocalDetailsOpen((v) => !v);
  };
  const hasExtraDetails = Boolean(brief.narrative || brief.bullets.length > 0);
  const plainHeadline = brief.headline.replace(/\*\*/g, "");

  return (
    <View
      style={{
        borderRadius: compact ? 14 : 16,
        backgroundColor: theme.colors.surface1,
        borderWidth: 1,
        borderColor: theme.colors.border,
        overflow: "hidden",
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={expanded ? "Collapse day forecast" : "Expand day forecast"}
        disabled={!onToggleExpand}
        onPress={onToggleExpand}
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          paddingHorizontal: compact ? 13 : 16,
          paddingVertical: compact ? 11 : 13,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1, minWidth: 0 }}>
          <Icon name={moodMeta.icon} size={17} color={moodMeta.color} />
          <Text
            numberOfLines={1}
            style={{
              color: theme.colors.foreground,
              fontSize: compact ? 14.5 : 16,
              fontWeight: "700",
            }}
          >
            {brief.condition || brief.title}
          </Text>
          {!expanded ? (
            <Text
              numberOfLines={1}
              style={{
                color: theme.colors.foregroundMuted,
                fontSize: 13,
                flex: 1,
                minWidth: 0,
              }}
            >
              · {plainHeadline}
            </Text>
          ) : null}
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 7, flexShrink: 0 }}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11.5 }}>
            {formatRelativeAge(brief.generatedAt)}
          </Text>
          {onOpenBriefs ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open all briefs"
              onPress={(e) => {
                e.stopPropagation?.();
                onOpenBriefs();
              }}
              style={({ pressed }) => ({
                minHeight: 32,
                paddingHorizontal: 6,
                justifyContent: "center",
                opacity: pressed ? 0.6 : 1,
                transform: [{ scale: pressed ? 0.97 : 1 }],
              })}
            >
              <Text style={{ color: theme.colors.accent, fontSize: 12.5, fontWeight: "600" }}>
                All briefs
              </Text>
            </Pressable>
          ) : null}
          {onToggleExpand ? (
            <Icon
              name={expanded ? "ChevronUp" : "ChevronDown"}
              size={16}
              color={theme.colors.foregroundMuted}
            />
          ) : null}
        </View>
      </Pressable>

      {expanded ? (
        <View
          style={{
            paddingHorizontal: compact ? 14 : 18,
            paddingTop: 0,
            paddingBottom: compact ? 8 : 10,
            gap: compact ? 12 : 16,
          }}
        >
          <Text
            style={{
              color: theme.colors.foreground,
              fontSize: compact ? 17 : 19.5,
              fontWeight: "600",
              lineHeight: compact ? 24 : 27,
            }}
          >
            {renderScannableBoldText(brief.headline, theme.colors.foreground)}
          </Text>

          {horizons.length > 0 ? (
            <View
              style={
                compact
                  ? { gap: 8 }
                  : { flexDirection: "row", flexWrap: "wrap", rowGap: 14, columnGap: 24 }
              }
            >
              {horizons.slice(0, 4).map((h) => {
                const toneColor =
                  h.tone === "alert"
                    ? theme.colors.statusDanger
                    : h.tone === "warn"
                      ? theme.colors.statusWarning
                      : theme.colors.statusSuccess;
                return (
                  <View
                    key={h.label}
                    style={{
                      ...(compact ? {} : { flexBasis: "45%", flexGrow: 1 }),
                      gap: 3,
                    }}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
                      <View
                        style={{
                          width: 8,
                          height: 8,
                          borderRadius: 4,
                          backgroundColor: toneColor,
                          flexShrink: 0,
                        }}
                      />
                      <Text
                        numberOfLines={1}
                        style={{
                          color: theme.colors.foregroundMuted,
                          fontSize: compact ? 12.5 : 13,
                          fontWeight: "700",
                          letterSpacing: 0.2,
                        }}
                      >
                        {h.label}
                      </Text>
                    </View>
                    <Text
                      style={{
                        color: theme.colors.foregroundMuted,
                        fontSize: compact ? 14.5 : 15.5,
                        fontWeight: "400",
                        lineHeight: compact ? 21 : 22,
                      }}
                    >
                      {renderScannableBoldText(h.outlook, theme.colors.foreground)}
                    </Text>
                  </View>
                );
              })}
            </View>
          ) : null}

          {hasExtraDetails ? (
            <View style={{ gap: 8 }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={isDetailsOpen ? "Hide extra brief details" : "Show watchouts and notes"}
                onPress={toggleDetails}
                style={({ pressed }) => ({
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  minHeight: 44,
                  borderTopWidth: 1,
                  borderColor: theme.colors.border,
                  opacity: pressed ? 0.7 : 1,
                })}
              >
                <Text
                  style={{
                    color: theme.colors.foreground,
                    fontSize: compact ? 13.5 : 14,
                    fontWeight: "600",
                  }}
                >
                  {isDetailsOpen
                    ? "Hide prep & background"
                    : "Prep & moving quietly"}
                </Text>
                <Icon
                  name={isDetailsOpen ? "ChevronUp" : "ChevronDown"}
                  size={15}
                  color={theme.colors.foregroundMuted}
                />
              </Pressable>

              {isDetailsOpen ? (
                <View style={{ gap: 10, paddingHorizontal: 2, paddingTop: 2 }}>
                  {brief.bullets.length > 0 ? (
                    <View style={{ gap: 7 }}>
                      {brief.bullets.slice(0, 4).map((b, i) => (
                        <Text
                          key={i}
                          style={{
                            color: theme.colors.foregroundMuted,
                            fontSize: compact ? 14 : 15,
                            lineHeight: compact ? 20.5 : 22,
                          }}
                        >
                          • {renderScannableBoldText(b, theme.colors.foreground)}
                        </Text>
                      ))}
                    </View>
                  ) : null}

                  {brief.narrative ? (
                    <Text
                      style={{
                        color: theme.colors.foregroundMuted,
                        fontSize: compact ? 14 : 15,
                        lineHeight: compact ? 21 : 22.5,
                        paddingTop: brief.bullets.length > 0 ? 6 : 0,
                        borderTopWidth: brief.bullets.length > 0 ? 1 : 0,
                        borderColor: theme.colors.border,
                      }}
                    >
                      {renderScannableBoldText(brief.narrative, theme.colors.foreground)}
                    </Text>
                  ) : null}
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}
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

  if (brief.condition || brief.narrative || (brief.horizons && brief.horizons.length > 0)) {
    return <DayForecastCard brief={brief} expanded theme={theme} />;
  }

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

  // Staged items: the server writes the relay from the stored record (exact text, destination, version),
  // so the sheet shows that record and only collects an optional note or the edited text.
  const isStaged = Boolean(target && /^dec:stage:/.test(target.itemId));
  const stagedText = (t: RelayTarget, action: RelayAction) => (action === "edit" ? t.draft ?? "" : "");

  useEffect(() => {
    if (!target) return;
    setSelectedAction(target.action);
    setMessageText(isStaged ? stagedText(target, target.action) : buildMessage(target, target.action));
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
                    title: isStaged ? "Send & track reply" : "Send, archive & track reply",
                    hint: isStaged
                      ? `Sends this exact text${target.channel === "gmail" && target.threadId ? ", archives the email thread" : ""}, and keeps it in Waiting for a follow-up.`
                      : "Sends draft, archives Gmail thread + Paseo agent, and keeps it in Waiting for 3-day follow-up.",
                    icon: "Clock",
                  },
                  {
                    id: "approve_close" as const,
                    title: isStaged ? "Send & close" : "Send & close (no follow-up)",
                    hint: isStaged
                      ? `Sends this exact text${target.channel === "gmail" && target.threadId ? " and archives the email thread" : ""}, no follow-up reminder.`
                      : "Sends draft, archives Gmail thread + Paseo agent, no follow-up reminder (new replies still return to Inbox).",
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
                      // Keep a typed note when switching how to send a staged draft.
                      if (!isStaged) setMessageText(buildMessage(target, choice.id));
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

          {isStaged && selectedAction !== "edit" ? (
            <View style={{ gap: 6 }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12.5, fontWeight: "600" }}>
                {target.draft ? (target.recipient ? `What gets sent to ${target.recipient}` : "What gets sent") : "The question"}
              </Text>
              {target.draft ? (
                <DeskHtmlView html={null} fallbackText={target.draft} theme={theme} maxHeight={320} />
              ) : (
                <Text style={{ color: theme.colors.foreground, fontSize: 15, lineHeight: 22 }}>
                  {target.question ?? target.title}
                </Text>
              )}
            </View>
          ) : null}

          <View style={{ gap: 6 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12.5, fontWeight: "600" }}>
              {!isStaged
                ? "Instruction message (editable)"
                : selectedAction === "edit"
                  ? "Your edited version (the thread revises it; nothing is sent)"
                  : "Note (optional, not part of the message)"}
            </Text>
            <TextInput
              multiline
              value={messageText}
              onChangeText={setMessageText}
              placeholder={isStaged ? "Optional note..." : "Message to orchestrator..."}
              placeholderTextColor={theme.colors.foregroundMuted}
              style={{
                minHeight: isStaged && selectedAction !== "edit" ? 90 : isCompact ? 185 : target.draft ? 280 : 220,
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
              disabled={sending || (!isStaged && !messageText.trim())}
              theme={theme}
              onPress={() => {
                const text = messageText.trim();
                void onSubmit({
                  action: selectedAction,
                  itemId: target.itemId,
                  clientName: target.clientName,
                  clientSlug: target.clientSlug,
                  title: target.title,
                  ...(isStaged
                    ? selectedAction === "edit"
                      ? { editedDraft: text || undefined }
                      : { note: text || undefined }
                    : { customMessage: text }),
                  account: target.account ?? undefined,
                  threadId: target.threadId ?? undefined,
                  draftId: target.draftId ?? undefined,
                  agentId: target.agentId ?? undefined,
                  channel: target.channel ?? undefined,
                  relatedIds: target.relatedIds,
                  loopId: target.loopId ?? undefined,
                  trackedKey: target.trackedKey ?? undefined,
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
