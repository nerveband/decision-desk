import type { PluginHostProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Animated, Easing, Pressable, Text, View } from "react-native";

const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((val) => {
        if (mounted) setReduced(Boolean(val));
      })
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener?.("reduceMotionChanged", (val) => {
      if (mounted) setReduced(Boolean(val));
    });
    return () => {
      mounted = false;
      sub?.remove?.();
    };
  }, []);

  return reduced;
}

/**
 * Calm state-indication pulse ring for actively working agents.
 * Animates GPU-composited transform + opacity only (never scale(0)) and respects reduced motion.
 */
export function WorkingPulseIndicator({
  color,
  size = 10,
}: {
  color: string;
  size?: number;
}) {
  const reducedMotion = useReducedMotion();
  const progress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (reducedMotion) {
      progress.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(progress, {
          toValue: 1,
          duration: 1350,
          easing: EASE_OUT,
          useNativeDriver: true,
        }),
        Animated.timing(progress, {
          toValue: 0,
          duration: 0,
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => {
      loop.stop();
    };
  }, [progress, reducedMotion]);

  const ringScale = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [0.95, 2.15],
  });
  const ringOpacity = progress.interpolate({
    inputRange: [0, 0.2, 1],
    outputRange: [0.55, 0.45, 0],
  });

  return (
    <View
      style={{
        width: size * 2,
        height: size * 2,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {!reducedMotion ? (
        <Animated.View
          pointerEvents="none"
          style={{
            position: "absolute",
            width: size,
            height: size,
            borderRadius: size / 2,
            backgroundColor: color,
            opacity: ringOpacity,
            transform: [{ scale: ringScale }],
          }}
        />
      ) : null}
      <View
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: color,
        }}
      />
    </View>
  );
}

/**
 * Clear inline banner shown when the active thread is actively processing.
 * Uses GPU-only staggered opacity dots + pulse ring so the user immediately sees
 * that Approve is intentionally locked until the agent returns.
 */
export function WorkingStatusBanner({
  theme,
  onSteer,
  liveChatOpen,
}: {
  theme: PluginHostProps["theme"];
  onSteer?: () => void;
  liveChatOpen?: boolean;
}) {
  const reducedMotion = useReducedMotion();
  const shimmer = useRef(new Animated.Value(0.55)).current;

  useEffect(() => {
    if (reducedMotion) {
      shimmer.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(shimmer, {
          toValue: 1,
          duration: 900,
          easing: EASE_OUT,
          useNativeDriver: true,
        }),
        Animated.timing(shimmer, {
          toValue: 0.55,
          duration: 900,
          easing: EASE_OUT,
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => {
      loop.stop();
    };
  }, [shimmer, reducedMotion]);

  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 10,
        flexWrap: "wrap",
        paddingHorizontal: 14,
        paddingVertical: 11,
        borderRadius: 12,
        backgroundColor: theme.colors.surface2,
        borderWidth: 1,
        borderColor: theme.colors.statusSuccess,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flex: 1, minWidth: 180 }}>
        <WorkingPulseIndicator color={theme.colors.statusSuccess} size={9} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Animated.Text
            style={{
              color: theme.colors.foreground,
              fontSize: 14,
              fontWeight: "600",
              opacity: shimmer,
            }}
          >
            Agent is working...
          </Animated.Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, lineHeight: 18 }}>
            Approve stays disabled until this turn finishes. Use Live chat to steer.
          </Text>
        </View>
      </View>
      {onSteer && !liveChatOpen ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Steer agent in live chat"
          onPress={onSteer}
          style={({ pressed }) => ({
            minHeight: 38,
            paddingHorizontal: 12,
            borderRadius: 9,
            backgroundColor: theme.colors.surface1,
            borderWidth: 1,
            borderColor: theme.colors.border,
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            opacity: pressed ? 0.78 : 1,
          })}
        >
          <Icon name="MessageSquare" size={14} color={theme.colors.foreground} />
          <Text style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "600" }}>
            Steer
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/**
 * Cross-platform hover tooltip (desktop/web) with fast 150ms ease-out opacity/translate entrance.
 * Zero DOM globals; relies purely on React Native Pressable hover events.
 */
export function DeskTooltip({
  text,
  theme,
  children,
}: {
  text: string;
  theme: PluginHostProps["theme"];
  children: ReactNode;
}) {
  const reducedMotion = useReducedMotion();
  const [visible, setVisible] = useState(false);
  const anim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(anim, {
      toValue: visible ? 1 : 0,
      duration: reducedMotion ? 0 : 150,
      easing: EASE_OUT,
      useNativeDriver: true,
    }).start();
  }, [visible, anim, reducedMotion]);

  const translateY = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [4, 0],
  });

  return (
    <View style={{ position: "relative" }}>
      <Pressable
        onHoverIn={() => setVisible(true)}
        onHoverOut={() => setVisible(false)}
        accessibilityHint={text}
      >
        {children}
      </Pressable>
      {visible ? (
        <Animated.View
          pointerEvents="none"
          style={{
            position: "absolute",
            bottom: "100%",
            left: 0,
            marginBottom: 6,
            minWidth: 210,
            maxWidth: 280,
            paddingHorizontal: 10,
            paddingVertical: 7,
            borderRadius: 9,
            backgroundColor: theme.colors.foreground,
            zIndex: 40,
            opacity: anim,
            transform: [{ translateY }],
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
