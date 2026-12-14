import type { PluginHostProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { CalendarEventItem, CalendarProposal, DeskItem } from "../../shared/contracts";
import { CalendarProposalCard, ClientMonogram, type RelayTarget } from "../components";
import { bucketColor, bucketLabel } from "../data";
import { OriginBadgeStrip, originInputForItem } from "../origin-icons";

function localYmd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function addDaysLocal(base: Date, days: number): Date {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + days);
  return d;
}

function parseYmdLocal(ymd: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd.slice(0, 10));
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function isoToLocalYmd(iso: string | null | undefined): string | null {
  if (!iso) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso.length >= 10 && /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10) : null;
  return localYmd(new Date(ms));
}

function formatYmdShort(ymd: string | null | undefined): string {
  if (!ymd) return "";
  const d = parseYmdLocal(ymd);
  if (!d) return ymd;
  return d.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

function formatWeekSpan(start: Date, end: Date): string {
  const s = start.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const e =
    start.getMonth() === end.getMonth()
      ? String(end.getDate())
      : end.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return `${s}-${e}`;
}

function formatEventTime(ev: CalendarEventItem): string {
  if (ev.allDay || !ev.startIso.includes("T")) return "All day";
  const ms = Date.parse(ev.startIso);
  if (!Number.isFinite(ms)) return ev.startIso.slice(11, 16);
  return new Date(ms).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });
}

function shortCalendarAccount(acct: string | null | undefined): string {
  if (!acct) return "";
  const low = acct.toLowerCase();
  if (low.includes("datstra")) return "Datstra";
  if (low.includes("wavedepth")) return "wavedepth";
  if (low.includes("ashrafali")) return "Personal";
  if (low.includes("nerveband")) return "Gmail";
  return acct.split("@")[0] ?? "";
}

function dayDiffYmd(targetYmd: string, todayYmd: string): number {
  const a = parseYmdLocal(targetYmd);
  const b = parseYmdLocal(todayYmd);
  if (!a || !b) return 999;
  return Math.round((a.getTime() - b.getTime()) / 86_400_000);
}

export function CommitmentCalendarView({
  proposals,
  calendarEvents = [],
  items,
  handedOff,
  theme,
  compact,
  initialGroupMode = "due",
  onGroupModeChange,
  onQuickSnooze,
  onRelay,
  onQuickDismiss,
  onBulkDismissProposals,
  onOpenItem,
}: {
  proposals: readonly CalendarProposal[];
  calendarEvents?: readonly CalendarEventItem[];
  items: readonly DeskItem[];
  handedOff: Readonly<Record<string, string>>;
  theme: PluginHostProps["theme"];
  compact: boolean;
  initialGroupMode?: "due" | "arrived";
  onGroupModeChange?: (next: "due" | "arrived") => void;
  onQuickSnooze?: (item: DeskItem, days: number) => void;
  onRelay: (target: RelayTarget) => void;
  onQuickDismiss?: (target: RelayTarget) => void;
  onBulkDismissProposals?: (selected: CalendarProposal[]) => void;
  onOpenItem: (item: DeskItem) => void;
}) {
  const [groupMode, setGroupModeState] = useState<"due" | "arrived">(initialGroupMode);
  const [weekOffset, setWeekOffset] = useState<0 | 1>(0);
  const [selectedDay, setSelectedDay] = useState<string | "all" | "overdue">("all");
  const [proposalsOpen, setProposalsOpen] = useState<boolean>(proposals.length <= 2);
  const [proposalSelectMode, setProposalSelectMode] = useState<boolean>(false);
  const [checkedProposals, setCheckedProposals] = useState<Record<string, true>>({});
  const checkedProposalCount = Object.keys(checkedProposals).length;

  const setGroupMode = (next: "due" | "arrived") => {
    setGroupModeState(next);
    onGroupModeChange?.(next);
  };

  const nowDate = useMemo(() => new Date(), []);
  const todayYmd = localYmd(nowDate);
  const tomorrowYmd = localYmd(addDaysLocal(nowDate, 1));

  // Build 7-day strip starting from today (week 0) or +7 days (week 1)
  const weekDays = useMemo(() => {
    const start = addDaysLocal(nowDate, weekOffset * 7);
    return Array.from({ length: 7 }, (_, idx) => {
      const d = addDaysLocal(start, idx);
      return {
        ymd: localYmd(d),
        weekday: d.toLocaleDateString("en-US", { weekday: "short" }),
        dayNum: d.getDate(),
        date: d,
      };
    });
  }, [nowDate, weekOffset]);

  const week0Span = useMemo(
    () => formatWeekSpan(nowDate, addDaysLocal(nowDate, 6)),
    [nowDate],
  );
  const week1Span = useMemo(
    () => formatWeekSpan(addDaysLocal(nowDate, 7), addDaysLocal(nowDate, 13)),
    [nowDate],
  );

  // Only show REAL active commitments (never closed/idle backlog threads or stale ghosts)
  const activeCommitments = useMemo(
    () =>
      items.filter(
        (i) =>
          (i.bucket === "needs-you" || i.bucket === "waiting" || i.bucket === "working" || i.bucket === "parked") &&
          !i.stale,
      ),
    [items],
  );

  const eventsByDay = useMemo(() => {
    const map = new Map<string, CalendarEventItem[]>();
    for (const ev of calendarEvents) {
      const ymd = isoToLocalYmd(ev.startIso);
      if (!ymd) continue;
      const list = map.get(ymd) ?? [];
      list.push(ev);
      map.set(ymd, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.startIso.localeCompare(b.startIso));
    }
    return map;
  }, [calendarEvents]);

  const { commitmentsByDay, overdueItems } = useMemo(() => {
    const map = new Map<string, DeskItem[]>();
    const overdue: DeskItem[] = [];
    for (const item of activeCommitments) {
      const target = item.dueDate ?? item.estimatedDueDate ?? null;
      if (!target) {
        const list = map.get(todayYmd) ?? [];
        list.push(item);
        map.set(todayYmd, list);
        continue;
      }
      const d = dayDiffYmd(target, todayYmd);
      if (d < 0) {
        overdue.push(item);
      } else {
        const list = map.get(target) ?? [];
        list.push(item);
        map.set(target, list);
      }
    }
    return { commitmentsByDay: map, overdueItems: overdue };
  }, [activeCommitments, todayYmd]);

  const daysUntilMonday = () => {
    const dow = nowDate.getDay();
    return dow === 0 ? 1 : 8 - dow;
  };

  const arrivedGroups = useMemo(() => {
    const byDay = new Map<string, DeskItem[]>();
    for (const item of activeCommitments) {
      const ymd = isoToLocalYmd(item.timestamp) ?? "unknown";
      const list = byDay.get(ymd) ?? [];
      list.push(item);
      byDay.set(ymd, list);
    }
    return Array.from(byDay.entries())
      .sort((a, b) => (b[0] === "unknown" ? -1 : a[0] === "unknown" ? 1 : b[0].localeCompare(a[0])))
      .map(([ymd, list]) => {
        const diff = ymd === "unknown" ? 999 : dayDiffYmd(ymd, todayYmd);
        const label =
          ymd === "unknown"
            ? "Undated"
            : diff === 0
              ? `Arrived Today · ${formatYmdShort(ymd)}`
              : diff === -1
                ? `Arrived Yesterday · ${formatYmdShort(ymd)}`
                : `Arrived ${formatYmdShort(ymd)}`;
        return { key: ymd, label, accent: diff === 0, items: list };
      });
  }, [activeCommitments, todayYmd]);

  const visibleDays = useMemo(() => {
    if (selectedDay === "overdue") return [];
    if (selectedDay !== "all") {
      return weekDays.filter((d) => d.ymd === selectedDay);
    }
    return weekDays;
  }, [weekDays, selectedDay]);

  const renderCommitmentCard = (item: DeskItem) => {
    const arrivedYmd = isoToLocalYmd(item.timestamp);
    const explicitDue = Boolean(item.dueDate);
    const dueYmd = item.dueDate ?? item.estimatedDueDate ?? null;
    const dotColor = bucketColor(item.bucket, item.overdue, theme);
    return (
      <Pressable
        key={item.id}
        accessibilityRole="button"
        accessibilityLabel={`${item.clientName}: ${item.title}`}
        onPress={() => onOpenItem(item)}
        style={({ pressed }) => ({
          padding: compact ? 10 : 13,
          borderRadius: 11,
          backgroundColor: pressed ? theme.colors.surface2 : theme.colors.surface1,
          borderWidth: 1,
          borderColor: theme.colors.border,
          gap: 5,
        })}
      >
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1, minWidth: 0 }}>
            <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: dotColor, flexShrink: 0 }} />
            <ClientMonogram monogram={item.clientMonogram} theme={theme} size={19} />
            <Text
              numberOfLines={1}
              style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600", flexShrink: 1 }}
            >
              {item.clientName}
              {item.who && item.who.toLowerCase() !== item.clientName.toLowerCase()
                ? ` · ${item.who}`
                : ""}
            </Text>
          </View>
          <Text style={{ color: dotColor, fontSize: 11.5, fontWeight: "600", flexShrink: 0 }}>
            {bucketLabel(item.bucket)}
          </Text>
        </View>

        <Text
          numberOfLines={2}
          style={{
            color: theme.colors.foreground,
            fontSize: compact ? 13.5 : 14.5,
            fontWeight: "600",
            lineHeight: compact ? 18.5 : 20,
          }}
        >
          {item.title}
        </Text>

        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 7 }}>
          <OriginBadgeStrip input={originInputForItem(item)} theme={theme} mode="compact" />
          {arrivedYmd ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11.5 }}>
              Arrived {formatYmdShort(arrivedYmd)}
            </Text>
          ) : null}
          {dueYmd ? (
            <Text
              style={{
                color: item.overdue ? theme.colors.statusDanger : theme.colors.accent,
                fontSize: 11.5,
                fontWeight: "600",
              }}
            >
              {explicitDue ? "Due" : "Est."} {formatYmdShort(dueYmd)}
            </Text>
          ) : null}
        </View>

        {onQuickSnooze ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingTop: 2 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600" }}>
              Move:
            </Text>
            {[
              { label: "+1d", days: 1 },
              { label: "+3d", days: 3 },
              { label: "Mon", days: daysUntilMonday() },
            ].map((opt) => (
              <Pressable
                key={opt.label}
                accessibilityRole="button"
                accessibilityLabel={`Snooze ${item.title} ${opt.label}`}
                onPress={(e) => {
                  e.stopPropagation?.();
                  onQuickSnooze(item, opt.days);
                }}
                style={({ pressed }) => ({
                  paddingHorizontal: 9,
                  paddingVertical: 4,
                  minHeight: 28,
                  borderRadius: 7,
                  backgroundColor: pressed ? theme.colors.surface2 : theme.colors.surface0,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  justifyContent: "center",
                })}
              >
                <Text style={{ color: theme.colors.foreground, fontSize: 11.5, fontWeight: "600" }}>
                  {opt.label}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}
      </Pressable>
    );
  };

  return (
    <View style={{ gap: 12 }}>
      {/* Header + Schedule / By Arrived toggle (Schedule ALWAYS leads at the top!) */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          flexWrap: "wrap",
        }}
      >
        <View style={{ flex: 1, minWidth: 160 }}>
          <Text style={{ color: theme.colors.foreground, fontSize: compact ? 15 : 17, fontWeight: "700" }}>
            Calendar & Commitments
          </Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
            {calendarEvents.length} scheduled meeting{calendarEvents.length === 1 ? "" : "s"} ·{" "}
            {activeCommitments.length} active commitment{activeCommitments.length === 1 ? "" : "s"}
          </Text>
        </View>
        <View
          style={{
            flexDirection: "row",
            borderRadius: 10,
            borderWidth: 1,
            borderColor: theme.colors.border,
            backgroundColor: theme.colors.surface1,
            padding: 2,
            gap: 2,
          }}
        >
          {(
            [
              { id: "due" as const, label: "Schedule" },
              { id: "arrived" as const, label: "By Arrived" },
            ] as const
          ).map((opt) => {
            const active = groupMode === opt.id;
            return (
              <Pressable
                key={opt.id}
                accessibilityRole="button"
                onPress={() => setGroupMode(opt.id)}
                style={{
                  paddingHorizontal: 11,
                  paddingVertical: 6,
                  minHeight: 34,
                  borderRadius: 8,
                  backgroundColor: active ? theme.colors.accent : "transparent",
                  justifyContent: "center",
                }}
              >
                <Text
                  style={{
                    color: active ? "#FFFFFF" : theme.colors.foregroundMuted,
                    fontSize: 12,
                    fontWeight: "600",
                  }}
                >
                  {opt.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {groupMode === "due" ? (
        <>
          {/* Week switcher + quick scope pills */}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setWeekOffset(0);
                setSelectedDay("all");
              }}
              style={{
                paddingHorizontal: 10,
                paddingVertical: 6,
                minHeight: 34,
                borderRadius: 9,
                backgroundColor:
                  weekOffset === 0 && selectedDay !== "overdue"
                    ? theme.colors.accent
                    : theme.colors.surface1,
                borderWidth: 1,
                borderColor:
                  weekOffset === 0 && selectedDay !== "overdue"
                    ? theme.colors.accent
                    : theme.colors.border,
                justifyContent: "center",
              }}
            >
              <Text
                style={{
                  color:
                    weekOffset === 0 && selectedDay !== "overdue"
                      ? "#FFFFFF"
                      : theme.colors.foreground,
                  fontSize: 12,
                  fontWeight: "600",
                }}
              >
                {week0Span}
              </Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setWeekOffset(1);
                setSelectedDay("all");
              }}
              style={{
                paddingHorizontal: 10,
                paddingVertical: 6,
                minHeight: 34,
                borderRadius: 9,
                backgroundColor:
                  weekOffset === 1 && selectedDay !== "overdue"
                    ? theme.colors.accent
                    : theme.colors.surface1,
                borderWidth: 1,
                borderColor:
                  weekOffset === 1 && selectedDay !== "overdue"
                    ? theme.colors.accent
                    : theme.colors.border,
                justifyContent: "center",
              }}
            >
              <Text
                style={{
                  color:
                    weekOffset === 1 && selectedDay !== "overdue"
                      ? "#FFFFFF"
                      : theme.colors.foreground,
                  fontSize: 12,
                  fontWeight: "600",
                }}
              >
                {week1Span}
              </Text>
            </Pressable>

            {overdueItems.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                onPress={() =>
                  setSelectedDay((cur) => (cur === "overdue" ? "all" : "overdue"))
                }
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  minHeight: 34,
                  borderRadius: 9,
                  backgroundColor:
                    selectedDay === "overdue" ? theme.colors.statusDanger : theme.colors.surface1,
                  borderWidth: 1,
                  borderColor:
                    selectedDay === "overdue" ? theme.colors.statusDanger : theme.colors.border,
                  justifyContent: "center",
                }}
              >
                <Text
                  style={{
                    color:
                      selectedDay === "overdue" ? "#FFFFFF" : theme.colors.statusDanger,
                    fontSize: 12,
                    fontWeight: "600",
                  }}
                >
                  Past due ({overdueItems.length})
                </Text>
              </Pressable>
            ) : null}

            {selectedDay !== "all" && selectedDay !== "overdue" ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setSelectedDay("all")}
                style={{
                  paddingHorizontal: 9,
                  paddingVertical: 6,
                  minHeight: 34,
                  borderRadius: 9,
                  backgroundColor: theme.colors.surface2,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  justifyContent: "center",
                }}
              >
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11.5, fontWeight: "600" }}>
                  Show all 7 days
                </Text>
              </Pressable>
            ) : null}
          </View>

          {/* 7-day interactive calendar strip */}
          <View
            style={{
              flexDirection: "row",
              gap: 4,
              padding: 6,
              borderRadius: 12,
              backgroundColor: theme.colors.surface1,
              borderWidth: 1,
              borderColor: theme.colors.border,
            }}
          >
            {weekDays.map((d) => {
              const isToday = d.ymd === todayYmd;
              const isSel = selectedDay === d.ymd;
              const evCount = (eventsByDay.get(d.ymd) ?? []).length;
              const comCount = (commitmentsByDay.get(d.ymd) ?? []).length;
              return (
                <Pressable
                  key={d.ymd}
                  accessibilityRole="button"
                  accessibilityLabel={`${d.weekday} ${d.dayNum}, ${evCount} meetings, ${comCount} commitments`}
                  onPress={() => setSelectedDay((cur) => (cur === d.ymd ? "all" : d.ymd))}
                  style={{
                    flex: 1,
                    minHeight: 58,
                    borderRadius: 9,
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 3,
                    paddingVertical: 6,
                    backgroundColor: isSel
                      ? theme.colors.accent
                      : isToday
                        ? theme.colors.surface2
                        : "transparent",
                    borderWidth: 1,
                    borderColor: isSel
                      ? theme.colors.accent
                      : isToday
                        ? theme.colors.accent
                        : "transparent",
                  }}
                >
                  <Text
                    style={{
                      color: isSel ? "#FFFFFF" : theme.colors.foregroundMuted,
                      fontSize: 10.5,
                      fontWeight: "600",
                    }}
                  >
                    {d.weekday}
                  </Text>
                  <Text
                    style={{
                      color: isSel ? "#FFFFFF" : theme.colors.foreground,
                      fontSize: 15,
                      fontWeight: "700",
                    }}
                  >
                    {d.dayNum}
                  </Text>
                  <View style={{ flexDirection: "row", gap: 3, height: 6, alignItems: "center" }}>
                    {evCount > 0 ? (
                      <View
                        style={{
                          width: 5,
                          height: 5,
                          borderRadius: 3,
                          backgroundColor: isSel ? "#FFFFFF" : theme.colors.accent,
                        }}
                      />
                    ) : null}
                    {comCount > 0 ? (
                      <View
                        style={{
                          width: 5,
                          height: 5,
                          borderRadius: 3,
                          backgroundColor: isSel ? "#FDE68A" : theme.colors.statusWarning,
                        }}
                      />
                    ) : null}
                  </View>
                </Pressable>
              );
            })}
          </View>

          {/* Past due section (shown when Overdue pill selected, OR collapsed summary at top of week 0) */}
          {selectedDay === "overdue" ? (
            <View style={{ gap: 7 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Icon name="AlertCircle" size={14} color={theme.colors.statusDanger} />
                <Text style={{ color: theme.colors.statusDanger, fontSize: 13, fontWeight: "700" }}>
                  Past target date ({overdueItems.length})
                </Text>
              </View>
              {overdueItems.map(renderCommitmentCard)}
            </View>
          ) : (
            <View style={{ gap: 12 }}>
              {visibleDays.map((d) => {
                const dayEvents = eventsByDay.get(d.ymd) ?? [];
                const dayCommitments = commitmentsByDay.get(d.ymd) ?? [];
                if (selectedDay === "all" && dayEvents.length === 0 && dayCommitments.length === 0) {
                  return null;
                }
                const dayTitle =
                  d.ymd === todayYmd
                    ? `Today · ${formatYmdShort(d.ymd)}`
                    : d.ymd === tomorrowYmd
                      ? `Tomorrow · ${formatYmdShort(d.ymd)}`
                      : formatYmdShort(d.ymd);
                return (
                  <View key={d.ymd} style={{ gap: 7 }}>
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                        paddingTop: 2,
                      }}
                    >
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <Icon
                          name="Calendar"
                          size={13}
                          color={d.ymd === todayYmd ? theme.colors.accent : theme.colors.foregroundMuted}
                        />
                        <Text
                          style={{
                            color: d.ymd === todayYmd ? theme.colors.accent : theme.colors.foreground,
                            fontSize: 13,
                            fontWeight: "700",
                          }}
                        >
                          {dayTitle}
                        </Text>
                      </View>
                      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11.5 }}>
                        {dayEvents.length > 0 ? `${dayEvents.length} mtg` : ""}
                        {dayEvents.length > 0 && dayCommitments.length > 0 ? " · " : ""}
                        {dayCommitments.length > 0 ? `${dayCommitments.length} due` : ""}
                      </Text>
                    </View>

                    {dayEvents.length > 0 ? (
                      <View
                        style={{
                          borderRadius: 11,
                          backgroundColor: theme.colors.surface1,
                          borderWidth: 1,
                          borderColor: theme.colors.border,
                          overflow: "hidden",
                        }}
                      >
                        {dayEvents.map((ev, idx) => {
                          const calTag = shortCalendarAccount(ev.account);
                          return (
                            <View
                              key={ev.id}
                              style={{
                                flexDirection: "row",
                                alignItems: "center",
                                gap: 10,
                                paddingHorizontal: compact ? 10 : 12,
                                paddingVertical: compact ? 8 : 9,
                                borderTopWidth: idx === 0 ? 0 : 1,
                                borderColor: theme.colors.border,
                              }}
                            >
                              <View
                                style={{
                                  width: 68,
                                  flexShrink: 0,
                                }}
                              >
                                <Text
                                  style={{
                                    color: theme.colors.accent,
                                    fontSize: 11.5,
                                    fontWeight: "700",
                                  }}
                                >
                                  {formatEventTime(ev)}
                                </Text>
                              </View>
                              <Text
                                numberOfLines={2}
                                style={{
                                  color: theme.colors.foreground,
                                  fontSize: compact ? 13 : 13.5,
                                  fontWeight: "600",
                                  flex: 1,
                                  minWidth: 0,
                                }}
                              >
                                {ev.summary}
                              </Text>
                              {calTag ? (
                                <Text
                                  style={{
                                    color: theme.colors.foregroundMuted,
                                    fontSize: 10.5,
                                    fontWeight: "600",
                                    flexShrink: 0,
                                  }}
                                >
                                  {calTag}
                                </Text>
                              ) : null}
                            </View>
                          );
                        })}
                      </View>
                    ) : null}

                    {dayCommitments.length > 0 ? (
                      <View style={{ gap: 6 }}>{dayCommitments.map(renderCommitmentCard)}</View>
                    ) : null}

                    {selectedDay !== "all" && dayEvents.length === 0 && dayCommitments.length === 0 ? (
                      <View
                        style={{
                          padding: 14,
                          borderRadius: 11,
                          backgroundColor: theme.colors.surface1,
                          borderWidth: 1,
                          borderColor: theme.colors.border,
                        }}
                      >
                        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>
                          Clear day. No meetings or active commitments scheduled.
                        </Text>
                      </View>
                    ) : null}
                  </View>
                );
              })}

              {selectedDay === "all" &&
              visibleDays.every(
                (d) => (eventsByDay.get(d.ymd) ?? []).length === 0 && (commitmentsByDay.get(d.ymd) ?? []).length === 0,
              ) ? (
                <View
                  style={{
                    padding: 18,
                    borderRadius: 12,
                    backgroundColor: theme.colors.surface1,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                  }}
                >
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13.5 }}>
                    This week looks wide open. Nothing scheduled or due here yet.
                  </Text>
                </View>
              ) : null}
            </View>
          )}
        </>
      ) : arrivedGroups.length === 0 ? (
        <View
          style={{
            padding: 18,
            borderRadius: 12,
            backgroundColor: theme.colors.surface1,
            borderWidth: 1,
            borderColor: theme.colors.border,
          }}
        >
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13.5 }}>
            No active commitments right now.
          </Text>
        </View>
      ) : (
        <View style={{ gap: 12 }}>
          {arrivedGroups.map((grp) => (
            <View key={grp.key} style={{ gap: 6 }}>
              <Text
                style={{
                  color: grp.accent ? theme.colors.accent : theme.colors.foregroundMuted,
                  fontSize: 12.5,
                  fontWeight: "700",
                }}
              >
                {grp.label} ({grp.items.length})
              </Text>
              <View style={{ gap: 6 }}>{grp.items.map(renderCommitmentCard)}</View>
            </View>
          ))}
        </View>
      )}

      {/* Collapsible Meeting Holds & Proposals with Multi-Select (below the real calendar schedule) */}
      {proposals.length > 0 ? (
        <View
          style={{
            gap: 8,
            paddingTop: 8,
            borderTopWidth: 1,
            borderColor: theme.colors.border,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <Pressable
              accessibilityRole="button"
              onPress={() => setProposalsOpen((v) => !v)}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                flex: 1,
                minHeight: 36,
              }}
            >
              <Icon
                name={proposalsOpen ? "ChevronDown" : "ChevronRight"}
                size={15}
                color={theme.colors.foregroundMuted}
              />
              <Text style={{ color: theme.colors.foreground, fontSize: 13.5, fontWeight: "700" }}>
                Meeting holds & proposals
              </Text>
            </Pressable>

            {proposalsOpen && onBulkDismissProposals ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setProposalSelectMode((v) => !v);
                  setCheckedProposals({});
                }}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  minHeight: 34,
                  minWidth: 72,
                  borderRadius: 9,
                  backgroundColor: proposalSelectMode ? theme.colors.accent : theme.colors.surface1,
                  borderWidth: 1,
                  borderColor: proposalSelectMode ? theme.colors.accent : theme.colors.border,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Text
                  style={{
                    color: proposalSelectMode ? "#FFFFFF" : theme.colors.foreground,
                    fontSize: 12,
                    fontWeight: "600",
                  }}
                >
                  {proposalSelectMode ? "Done" : "Select"}
                </Text>
              </Pressable>
            ) : null}
          </View>

          {proposalsOpen && proposalSelectMode && onBulkDismissProposals ? (
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                padding: 8,
                borderRadius: 10,
                backgroundColor: theme.colors.surface2,
                borderWidth: 1,
                borderColor: theme.colors.border,
              }}
            >
              <Pressable
                accessibilityRole="button"
                disabled={checkedProposalCount === 0}
                onPress={() => {
                  const chosen = proposals.filter((p) => checkedProposals[p.id]);
                  if (chosen.length === 0) return;
                  onBulkDismissProposals(chosen);
                  setCheckedProposals({});
                  setProposalSelectMode(false);
                }}
                style={{
                  flex: 1,
                  minHeight: 36,
                  borderRadius: 8,
                  backgroundColor:
                    checkedProposalCount > 0 ? theme.colors.statusDanger : theme.colors.surface1,
                  alignItems: "center",
                  justifyContent: "center",
                  opacity: checkedProposalCount > 0 ? 1 : 0.5,
                }}
              >
                <Text
                  style={{
                    color: checkedProposalCount > 0 ? "#FFFFFF" : theme.colors.foregroundMuted,
                    fontSize: 12.5,
                    fontWeight: "600",
                  }}
                >
                  Dismiss ({checkedProposalCount})
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  if (checkedProposalCount === proposals.length) {
                    setCheckedProposals({});
                  } else {
                    const all: Record<string, true> = {};
                    for (const p of proposals) all[p.id] = true;
                    setCheckedProposals(all);
                  }
                }}
                style={{
                  paddingHorizontal: 11,
                  minHeight: 36,
                  borderRadius: 8,
                  backgroundColor: theme.colors.surface1,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Text style={{ color: theme.colors.foreground, fontSize: 12.5, fontWeight: "600" }}>
                  {checkedProposalCount === proposals.length ? "Clear" : "All"}
                </Text>
              </Pressable>
            </View>
          ) : null}

          {proposalsOpen ? (
            <View style={{ gap: 8 }}>
              {proposals.map((proposal) => (
                <CalendarProposalCard
                  key={proposal.id}
                  proposal={proposal}
                  handedOffLabel={handedOff[proposal.id] ?? null}
                  selectionMode={proposalSelectMode}
                  checked={Boolean(checkedProposals[proposal.id])}
                  onToggleCheck={() =>
                    setCheckedProposals((prev) => {
                      const next = { ...prev };
                      if (next[proposal.id]) delete next[proposal.id];
                      else next[proposal.id] = true;
                      return next;
                    })
                  }
                  theme={theme}
                  onRelay={onRelay}
                  onQuickDismiss={onQuickDismiss}
                />
              ))}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
