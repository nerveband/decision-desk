import type { PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { Text, View } from "react-native";
import type { z } from "zod";
import type { deskTimelineSchema } from "../shared/contracts";

type DeskTimelineData = z.output<typeof deskTimelineSchema>;

export function DeskTimelineCard({
  item,
  theme,
}: PluginTimelineItemProps<DeskTimelineData>) {
  const { title, needsYou, working, waiting, calendar } = item.data;
  return (
    <View
      style={{
        backgroundColor: theme.colors.surface1,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: theme.colors.border,
        padding: 14,
        gap: 6,
      }}
    >
      <Text style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "600" }}>
        {title}
      </Text>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 14 }}>
        {needsYou} needs you · {working} working · {waiting} waiting · {calendar} calendar
      </Text>
    </View>
  );
}
