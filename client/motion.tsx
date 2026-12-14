import type { PluginHostProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Animated, Easing, Platform, Pressable, Text, View } from "react-native";
import type { DeskItem } from "../shared/contracts";

export interface ChatModalTarget {
  agentId: string;
  title: string;
  clientName: string;
  fallbackStatus: DeskItem["agentStatus"];
  /** Optional item context when opening Boss/Orchestrator about an unlinked card. */
  contextLabel?: string | null;
  contextPrompt?: string | null;
}

/**
 * Cross-platform wrapper enabling right-click context menus on desktop/web
 * (via React Native Web's onContextMenu prop) without any browser DOM globals.
 */
export function ContextTriggerBox({
  onOpenMenu,
  children,
}: {
  onOpenMenu?: () => void;
  children: ReactNode;
}) {
  if (!onOpenMenu) return <>{children}</>;
  const webProps = {
    onContextMenu: (e: { preventDefault?: () => void }) => {
      e?.preventDefault?.();
      onOpenMenu();
    },
  } as Record<string, unknown>;

  return <View {...webProps}>{children}</View>;
}

const EASE_OUT_FAST = Easing.bezier(0.23, 1, 0.32, 1);
const EASE_IN_OUT = Easing.bezier(0.77, 0, 0.175, 1);
/** Native driver keeps transform/opacity off the JS thread; react-native-web has no native driver. */
const NATIVE_DRIVER = Platform.OS !== "web";

function useReduceMotion(): boolean {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    let active = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((val) => {
        if (active) setReduced(Boolean(val));
      })
      .catch(() => {});

    const sub = AccessibilityInfo.addEventListener?.("reduceMotionChanged", (val) => {
      setReduced(Boolean(val));
    });
    return () => {
      active = false;
      sub?.remove?.();
    };
  }, []);

  return reduced;
}

/**
 * Crisp circular rotating working spinner (GPU transform-only).
 * Immediately unmistakable at a glance in queue rows, cards, banners, and footers.
 * Falls back to a gentle opacity breath when OS Reduce Motion is enabled.
 */
export function WorkingPulseIndicator({
  color,
  size = 14,
}: {
  color: string;
  size?: number;
}) {
  const reduceMotion = useReduceMotion();
  const spin = useRef(new Animated.Value(0)).current;
  const breath = useRef(new Animated.Value(0.65)).current;

  useEffect(() => {
    if (reduceMotion) {
      const loop = Animated.loop(
        Animated.sequence([
          Animated.timing(breath, {
            toValue: 1,
            duration: 900,
            easing: EASE_IN_OUT,
            useNativeDriver: NATIVE_DRIVER,
          }),
          Animated.timing(breath, {
            toValue: 0.45,
            duration: 900,
            easing: EASE_IN_OUT,
            useNativeDriver: NATIVE_DRIVER,
          }),
        ]),
      );
      loop.start();
      return () => loop.stop();
    }

    spin.setValue(0);
    const loop = Animated.loop(
      Animated.timing(spin, {
        toValue: 1,
        duration: 820,
        easing: Easing.linear,
        useNativeDriver: NATIVE_DRIVER,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [reduceMotion, spin, breath]);

  const diameter = Math.max(12, size <= 9 ? size * 2 : size);
  const stroke = diameter >= 18 ? 2.5 : 2;
  const rotate = spin.interpolate({
    inputRange: [0, 1],
    outputRange: ["0deg", "360deg"],
  });

  return (
    <View
      accessibilityLabel="Working"
      style={{
        width: diameter,
        height: diameter,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {/* Subtle circular track */}
      <View
        style={{
          position: "absolute",
          width: diameter,
          height: diameter,
          borderRadius: diameter / 2,
          borderWidth: stroke,
          borderColor: color,
          opacity: 0.2,
        }}
      />
      {reduceMotion ? (
        <Animated.View
          style={{
            width: Math.round(diameter * 0.5),
            height: Math.round(diameter * 0.5),
            borderRadius: diameter / 4,
            backgroundColor: color,
            opacity: breath,
          }}
        />
      ) : (
        <Animated.View
          style={{
            width: diameter,
            height: diameter,
            borderRadius: diameter / 2,
            borderWidth: stroke,
            borderColor: "transparent",
            borderTopColor: color,
            borderRightColor: color,
            transform: [{ rotate }],
          }}
        />
      )}
    </View>
  );
}

/**
 * Calm banner shown on working cards explaining why Approve is temporarily locked.
 */
export function WorkingStatusBanner({
  theme,
  onSteer,
  steerLabel = "Steer",
}: {
  theme: PluginHostProps["theme"];
  onSteer?: () => void;
  steerLabel?: string;
}) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 10,
        paddingHorizontal: 14,
        paddingVertical: 11,
        borderRadius: 12,
        backgroundColor: theme.colors.surface2,
        borderWidth: 1,
        borderColor: theme.colors.statusSuccess,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 11, flex: 1 }}>
        <WorkingPulseIndicator color={theme.colors.statusSuccess} size={18} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "600" }}>
            Agent is working...
          </Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, lineHeight: 18 }}>
            Approve stays disabled until this turn finishes. Use Live chat to steer.
          </Text>
        </View>
      </View>
      {onSteer ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={steerLabel}
          onPress={onSteer}
          style={({ pressed }) => ({
            minHeight: 44,
            paddingHorizontal: 14,
            borderRadius: 10,
            backgroundColor: theme.colors.accent,
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            opacity: pressed ? 0.82 : 1,
          })}
        >
          <Icon name="MessageSquare" size={14} color="#FFFFFF" />
          <Text style={{ color: "#FFFFFF", fontSize: 13, fontWeight: "600" }}>
            {steerLabel}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/**
 * Cross-platform hover tooltip for desktop/web (uses RN Pressable onHoverIn/onHoverOut,
 * zero DOM APIs). Fast 140ms ease-out entrance.
 */
/** When a tooltip closed recently, the next one opens instantly (no delay, no animation). */
let lastTooltipClosedAt = 0;
const TOOLTIP_WARM_MS = 500;

export function DeskTooltip({
  text,
  theme,
  children,
}: {
  text: string;
  theme: PluginHostProps["theme"];
  children: ReactNode;
}) {
  const [visible, setVisible] = useState(false);
  const anim = useRef(new Animated.Value(0)).current;
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  function handleHoverIn() {
    if (timerRef.current) clearTimeout(timerRef.current);
    if (Date.now() - lastTooltipClosedAt < TOOLTIP_WARM_MS) {
      anim.setValue(1);
      setVisible(true);
      return;
    }
    timerRef.current = setTimeout(() => {
      setVisible(true);
      anim.setValue(0);
      Animated.timing(anim, {
        toValue: 1,
        duration: 140,
        easing: EASE_OUT_FAST,
        useNativeDriver: NATIVE_DRIVER,
      }).start();
    }, 200);
  }

  function handleHoverOut() {
    if (timerRef.current) clearTimeout(timerRef.current);
    if (visible) lastTooltipClosedAt = Date.now();
    setVisible(false);
  }

  const hoverProps = {
    onMouseEnter: (e: { pointerType?: string }) => {
      if (e?.pointerType === "touch") return;
      handleHoverIn();
    },
    onMouseLeave: handleHoverOut,
    onTouchStart: handleHoverOut,
  } as Record<string, unknown>;

  return (
    <View {...hoverProps} style={{ position: "relative" }}>
      {children}
      {visible ? (
        <Animated.View
          pointerEvents="none"
          style={{
            position: "absolute",
            bottom: "100%",
            left: 0,
            marginBottom: 8,
            minWidth: 210,
            maxWidth: 280,
            paddingHorizontal: 11,
            paddingVertical: 8,
            borderRadius: 10,
            backgroundColor: theme.colors.foreground,
            zIndex: 50,
            opacity: anim,
            transform: [
              {
                translateY: anim.interpolate({
                  inputRange: [0, 1],
                  outputRange: [4, 0],
                }),
              },
            ],
          }}
        >
          <Text style={{ color: theme.colors.surface0, fontSize: 12, lineHeight: 17 }}>
            {text}
          </Text>
        </Animated.View>
      ) : null}
    </View>
  );
}

/**
 * One-time entrance for content revealed by a collapsible (drawer rows, expanded client groups).
 * 200ms strong ease-out, opacity + 6px rise; opacity only under Reduce Motion. Collapse is instant.
 */
export function RevealOnMount({ children }: { children: ReactNode }) {
  const reduceMotion = useReduceMotion();
  const progress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const anim = Animated.timing(progress, {
      toValue: 1,
      duration: 200,
      easing: EASE_OUT_FAST,
      useNativeDriver: NATIVE_DRIVER,
    });
    anim.start();
    return () => anim.stop();
  }, [progress]);

  const translateY = progress.interpolate({ inputRange: [0, 1], outputRange: [reduceMotion ? 0 : 6, 0] });
  return (
    <Animated.View style={{ opacity: progress, transform: [{ translateY }] }}>{children}</Animated.View>
  );
}
