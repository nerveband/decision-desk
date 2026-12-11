import type { PluginHostProps } from "@getpaseo/plugin/client";
import { HtmlFrame, Markdown } from "@getpaseo/plugin/client/ui";
import { useMemo } from "react";
import { Text, View } from "react-native";
import { buildSandboxedHtmlDocument } from "../shared/html-doc";

/**
 * Cross-platform HTML renderer built on Paseo's sandboxed HtmlFrame (web, desktop, iOS, Android).
 * Enforces strict empty CSP (blocks remote tracking beacons & scripts) and falls back cleanly
 * to Paseo's Markdown or selectable Text on older hosts.
 */
export function DeskHtmlView({
  html,
  fallbackText,
  theme,
  maxHeight = 420,
  minHeight = 90,
  active = true,
  onMessage,
}: {
  html: string | null | undefined;
  fallbackText: string;
  theme: PluginHostProps["theme"];
  maxHeight?: number;
  minHeight?: number;
  active?: boolean;
  onMessage?: (message: unknown) => void;
}) {
  const canRenderHtmlFrame = typeof HtmlFrame === "function" && Boolean(html && html.trim());
  const canRenderMarkdown = typeof Markdown === "function";

  const wrappedHtml = useMemo(() => {
    if (!canRenderHtmlFrame || !html) return "";
    return buildSandboxedHtmlDocument(html, {
      surfaceBg: theme.colors.surface0,
      surfaceRaised: theme.colors.surface1,
      textColor: theme.colors.foreground,
      mutedColor: theme.colors.foregroundMuted,
      borderColor: theme.colors.border,
      accentColor: theme.colors.accent,
    });
  }, [
    canRenderHtmlFrame,
    html,
    theme.colors.surface0,
    theme.colors.surface1,
    theme.colors.foreground,
    theme.colors.foregroundMuted,
    theme.colors.border,
    theme.colors.accent,
  ]);

  if (canRenderHtmlFrame && wrappedHtml) {
    return (
      <View
        style={{
          borderRadius: 12,
          borderWidth: 1,
          borderColor: theme.colors.border,
          backgroundColor: theme.colors.surface0,
          overflow: "hidden",
        }}
      >
        <HtmlFrame
          html={wrappedHtml}
          csp={{}}
          autoHeight={{ min: minHeight, max: maxHeight }}
          active={active}
          onMessage={onMessage}
        />
      </View>
    );
  }

  return (
    <View
      style={{
        borderRadius: 12,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface0,
        padding: 12,
      }}
    >
      {canRenderMarkdown ? (
        <Markdown>{fallbackText}</Markdown>
      ) : (
        <Text selectable style={{ color: theme.colors.foreground, fontSize: 13.5, lineHeight: 19 }}>
          {fallbackText}
        </Text>
      )}
    </View>
  );
}
