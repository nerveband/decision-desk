import type { PluginHostProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import type { DeskItem, InboxMessage } from "../shared/contracts";
import {
  ORIGIN_VISUALS,
  resolveOriginBadges,
  type OriginBadgeKind,
  type ResolveOriginBadgesInput,
} from "../shared/origin-svg";
import { DeskTooltip } from "./motion";

function isDarkTheme(theme: PluginHostProps["theme"]): boolean {
  const bg = (theme.colors.surface0 || "").toLowerCase();
  if (bg.startsWith("#") && bg.length >= 7) {
    const r = Number.parseInt(bg.slice(1, 3), 16);
    const g = Number.parseInt(bg.slice(3, 5), 16);
    const b = Number.parseInt(bg.slice(5, 7), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return (r * 299 + g * 587 + b * 114) / 1000 < 128;
    }
  }
  return false;
}

export function OriginGlyph({
  kind,
  size = 13,
  theme,
}: {
  kind: OriginBadgeKind;
  size?: number;
  theme: PluginHostProps["theme"];
}) {
  const meta = ORIGIN_VISUALS[kind];
  const dark = isDarkTheme(theme);
  return (
    <Icon
      icon={{ svg: dark && meta.svgDark ? meta.svgDark : meta.svg }}
      size={size}
      color={dark ? meta.accentDark : meta.accentLight}
    />
  );
}

/**
 * Compact or labeled origin + multi-place + draft icon strip.
 * Renders crisp inline SVGs via Paseo's native cross-platform <Icon icon={{ svg }} />.
 */
export function OriginBadgeStrip({
  input,
  theme,
  mode = "compact",
  maxIcons = 3,
}: {
  input: ResolveOriginBadgesInput;
  theme: PluginHostProps["theme"];
  mode?: "compact" | "labeled";
  maxIcons?: number;
}) {
  const resolved = resolveOriginBadges(input);
  const dark = isDarkTheme(theme);
  if (resolved.places.length === 0 && !resolved.hasDraft) return null;

  if (mode === "labeled") {
    return (
      <View
        accessibilityLabel={resolved.summary}
        style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}
      >
        {resolved.places.map((kind) => {
          const meta = ORIGIN_VISUALS[kind];
          const fg = dark ? meta.accentDark : meta.accentLight;
          const bg = dark ? meta.tintDark : meta.tintLight;
          return (
            <View
              key={kind}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
                paddingHorizontal: 7,
                paddingVertical: 2,
                borderRadius: 999,
                backgroundColor: bg,
                borderWidth: 1,
                borderColor: theme.colors.border,
              }}
            >
              <OriginGlyph kind={kind} size={12} theme={theme} />
              <Text style={{ color: fg, fontSize: 11, fontWeight: "600" }}>{meta.label}</Text>
            </View>
          );
        })}
        {resolved.hasDraft ? (
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
              paddingHorizontal: 7,
              paddingVertical: 2,
              borderRadius: 999,
              backgroundColor: dark
                ? ORIGIN_VISUALS.draft.tintDark
                : ORIGIN_VISUALS.draft.tintLight,
              borderWidth: 1,
              borderColor: dark
                ? ORIGIN_VISUALS.draft.accentDark
                : ORIGIN_VISUALS.draft.accentLight,
            }}
          >
            <OriginGlyph kind="draft" size={11} theme={theme} />
            <Text
              style={{
                color: dark
                  ? ORIGIN_VISUALS.draft.accentDark
                  : ORIGIN_VISUALS.draft.accentLight,
                fontSize: 11,
                fontWeight: "700",
              }}
            >
              Draft ready
            </Text>
          </View>
        ) : null}
        {resolved.isMultiPlace ? (
          <View
            style={{
              paddingHorizontal: 7,
              paddingVertical: 3,
              borderRadius: 999,
              backgroundColor: theme.colors.surface2,
              borderWidth: 1,
              borderColor: theme.colors.border,
            }}
          >
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600" }}>
              {resolved.places.length} places
            </Text>
          </View>
        ) : null}
      </View>
    );
  }

  // Compact row/card mode: tight cluster of 13px SVGs + optional Draft pill
  const visiblePlaces = resolved.places.slice(0, maxIcons);
  const overflowCount = Math.max(0, resolved.places.length - visiblePlaces.length);

  const strip = (
    <View
      accessibilityLabel={resolved.summary}
      style={{ flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 0 }}
    >
      {visiblePlaces.length > 0 ? (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 3,
            paddingHorizontal: resolved.isMultiPlace ? 5 : 3,
            paddingVertical: 2,
            borderRadius: 7,
            backgroundColor: resolved.isMultiPlace ? theme.colors.surface2 : "transparent",
            borderWidth: resolved.isMultiPlace ? 1 : 0,
            borderColor: theme.colors.border,
          }}
        >
          {visiblePlaces.map((kind) => (
            <OriginGlyph key={kind} kind={kind} size={13} theme={theme} />
          ))}
          {overflowCount > 0 ? (
            <Text
              style={{
                color: theme.colors.foregroundMuted,
                fontSize: 10,
                fontWeight: "700",
                marginLeft: 1,
              }}
            >
              +{overflowCount}
            </Text>
          ) : null}
        </View>
      ) : null}

      {resolved.hasDraft ? (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 3,
            paddingHorizontal: 5,
            paddingVertical: 2,
            borderRadius: 7,
            backgroundColor: dark
              ? ORIGIN_VISUALS.draft.tintDark
              : ORIGIN_VISUALS.draft.tintLight,
          }}
        >
          <OriginGlyph kind="draft" size={11} theme={theme} />
          <Text
            style={{
              color: dark
                ? ORIGIN_VISUALS.draft.accentDark
                : ORIGIN_VISUALS.draft.accentLight,
              fontSize: 10,
              fontWeight: "700",
            }}
          >
            Draft
          </Text>
        </View>
      ) : null}
    </View>
  );

  return (
    <DeskTooltip text={resolved.summary} theme={theme}>
      {strip}
    </DeskTooltip>
  );
}

export function originInputForItem(item: DeskItem): ResolveOriginBadgesInput {
  return {
    origins: item.origins,
    draftChannel: item.draftChannel,
    trackedChannel: item.trackedChannel,
    loopSource: item.loopSource,
    hasAgent: Boolean(item.agentId),
    hasLoop: Boolean(item.loopId),
    hasDraft: Boolean(item.draft),
  };
}

export function originInputForInbox(msg: InboxMessage): ResolveOriginBadgesInput {
  return {
    channel: msg.channel,
    hasAgent: Boolean(msg.linkedAgentId),
    hasDraft: Boolean(msg.draft),
  };
}

const REDUNDANT_ORIGIN_TAGS = new Set([
  "gmail",
  "gmail thread",
  "email",
  "email thread",
  "whatsapp",
  "whatsapp thread",
  "wa",
  "slack",
  "slack thread",
  "imessage",
  "imessage thread",
  "imsg",
  "draft ready",
  "linked agent",
  "paseo",
  "open-loop",
  "open loop",
]);

/** Agent provider ids are plumbing, not something a person decides on. */
/** Bucket and pipeline slugs repeat the state pill ("Needs you") or are internal plumbing. */
const BUCKET_TAGS = new Set([
  "needs-me",
  "needs-you",
  "waiting",
  "working",
  "parked",
  "backlog",
  "done",
  "proposed-task",
  "decisions",
  "finding",
  "manual",
  "agent archived",
]);
const PROVIDER_TAGS = new Set(["pi", "omp", "claude", "codex", "opencode", "gemini", "cursor", "amp", "aider", "copilot"]);

/**
 * Removes text tags already conveyed by the SVG origin & draft icons, plus internal
 * key:value tags (source:gmail), snake_case and kebab-case slugs, ids like OL-0029, and provider ids (pi)
 * so headers stay human-first.
 */
export function filterNonOriginTags(tags: readonly string[]): string[] {
  return tags.filter((t) => {
    const k = t.trim().toLowerCase();
    return (
      !REDUNDANT_ORIGIN_TAGS.has(k) &&
      !PROVIDER_TAGS.has(k) &&
      !BUCKET_TAGS.has(k) &&
      !k.includes(":") &&
      !k.includes("_") &&
      !/^[a-z]{1,4}-\d+$/.test(k) &&
      // Hyphenated pipeline slugs (waiting-other, parked-until, paseo-schedule)
      !/^[a-z0-9]+(-[a-z0-9]+)+$/.test(t.trim())
    );
  });
}
