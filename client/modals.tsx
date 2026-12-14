import { useSettings, type PluginHostProps } from "@getpaseo/plugin/client";
import { Icon, Modal, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  deskDeviceSettings,
  type ArchiveDisposition,
  type ChatFooterMode,
  type ChatPlacement,
  type ClientSummary,
  type DefaultChatMode,
  type DeskDeviceSettingsValues,
  type DeskViewMode,
  type SidebarBadgeMode,
  type WorkspaceBadgeMode,
} from "../shared/contracts";
import { ClientMonogram, DeskButton, DeskSheetModal } from "./components";
import { DEFAULT_DEVICE_PREFS, type RelayPayload } from "./data";

export interface ArchiveEmailTarget {
  itemId: string;
  clientName: string;
  clientSlug: string;
  title: string;
  account: string;
  threadId: string;
  agentId?: string | null;
}

/**
 * Signals to the orchestrator how to close/archive an associated Gmail thread
 * (Done & archive, Mark waiting on reply, or Dismiss / not needed).
 * Never mutates Gmail directly from the plugin.
 */
export function ArchiveEmailModal({
  target,
  orchestratorName,
  theme,
  sending,
  onClose,
  onSubmit,
}: {
  target: ArchiveEmailTarget | null;
  orchestratorName: string | null;
  theme: PluginHostProps["theme"];
  sending: boolean;
  onClose: () => void;
  onSubmit: (payload: RelayPayload) => Promise<void>;
}) {
  const [disposition, setDisposition] = useState<ArchiveDisposition>("waiting");
  const [note, setNote] = useState("");

  useEffect(() => {
    if (!target) return;
    setDisposition("waiting");
    setNote("");
  }, [target]);

  const choices: { id: ArchiveDisposition; title: string; hint: string; icon: string }[] = [
    {
      id: "waiting",
      title: "Archive & track reply (Waiting)",
      hint: "Archives Gmail out of inbox + archives Paseo agent, and keeps 3-day follow-up tracking active.",
      icon: "Clock",
    },
    {
      id: "done",
      title: "Archive & close (Done)",
      hint: "Archives Gmail + Paseo agent and stops follow-up reminders (new replies still return to Inbox).",
      icon: "CheckCircle2",
    },
    {
      id: "dismiss",
      title: "Not needed / Dismiss",
      hint: "Archives Gmail without action and teaches your radar to skip similar noise.",
      icon: "ArchiveX",
    },
  ];

  return (
    <DeskSheetModal
      open={Boolean(target)}
      onClose={onClose}
      title="Archive associated email"
      icon={<Icon name="Archive" size={17} color={theme.colors.accent} />}
      theme={theme}
      maxWidth={680}
    >
        {target ? (
          <View style={{ gap: 16 }}>
            <Text style={{ color: theme.colors.foreground, fontSize: 16, fontWeight: "600" }}>
              {target.title}
            </Text>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 14, lineHeight: 20 }}>
              Account: {target.account} · Signals {orchestratorName ?? "your orchestrator"} to update
              Gmail state and clean up this thread.
            </Text>

            <View style={{ gap: 8 }}>
              {choices.map((c) => {
                const active = disposition === c.id;
                return (
                  <Pressable
                    key={c.id}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: active }}
                    onPress={() => setDisposition(c.id)}
                    style={{
                      flexDirection: "row",
                      alignItems: "flex-start",
                      gap: 10,
                      padding: 12,
                      borderRadius: 12,
                      backgroundColor: active ? theme.colors.surface2 : theme.colors.surface0,
                      borderWidth: 1,
                      borderColor: active ? theme.colors.accent : theme.colors.border,
                    }}
                  >
                    <Icon
                      name={c.icon}
                      size={18}
                      color={active ? theme.colors.accent : theme.colors.foregroundMuted}
                    />
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "600" }}>
                        {c.title}
                      </Text>
                      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, lineHeight: 18 }}>
                        {c.hint}
                      </Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>

            <TextInput
              value={note}
              onChangeText={setNote}
              placeholder="Optional note (e.g. follow up next Tuesday)..."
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

            <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 10 }}>
              <DeskButton label="Cancel" theme={theme} onPress={onClose} disabled={sending} />
              <DeskButton
                label={sending ? "Sending..." : "Archive via orchestrator"}
                icon="Archive"
                primary
                disabled={sending}
                theme={theme}
                onPress={() => {
                  void onSubmit({
                    action: "archive_email",
                    itemId: target.itemId,
                    clientName: target.clientName,
                    clientSlug: target.clientSlug,
                    title: target.title,
                    account: target.account,
                    threadId: target.threadId,
                    agentId: target.agentId ?? undefined,
                    channel: "gmail",
                    disposition,
                    note: note.trim() || undefined,
                  });
                }}
              />
            </View>
          </View>
        ) : null}
    </DeskSheetModal>
  );
}

export interface RetagTarget {
  itemId: string;
  title: string;
  currentSlug: string;
  currentName: string;
  agentId?: string | null;
  threadId?: string | null;
}

/**
 * Re-tags any mistagged thread, email, WhatsApp, or open loop to the right client.
 * Saves to local overrides and updates the live Paseo agent's client label when present.
 */
export function RetagClientModal({
  target,
  clients,
  theme,
  saving,
  onClose,
  onSave,
}: {
  target: RetagTarget | null;
  clients: readonly ClientSummary[];
  theme: PluginHostProps["theme"];
  saving: boolean;
  onClose: () => void;
  onSave: (input: {
    itemId: string;
    agentId?: string;
    threadId?: string;
    clientSlug: string;
    clientName?: string;
  }) => Promise<void>;
}) {
  const [query, setQuery] = useState("");
  const [customName, setCustomName] = useState("");

  useEffect(() => {
    if (!target) return;
    setQuery("");
    setCustomName("");
  }, [target]);

  const dedupedClients = useMemo(() => {
    const seen = new Set<string>();
    const q = query.trim().toLowerCase();
    return clients.filter((c) => {
      const k = c.name.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      if (!q) return true;
      return k.includes(q) || c.slug.includes(q);
    });
  }, [clients, query]);

  return (
    <Modal
      open={Boolean(target)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="Change client tag"
      icon={<Icon name="Tag" size={16} color={theme.colors.accent} />}
    >
      <Modal.Content>
        {target ? (
          <View style={{ gap: 12 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 14, lineHeight: 20 }}>
              Move "{target.title}" from {target.currentName} to another client.
            </Text>

            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Search existing clients..."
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

            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {dedupedClients.slice(0, 14).map((c) => {
                const isCurrent = c.slug === target.currentSlug;
                return (
                  <Pressable
                    key={c.slug}
                    disabled={saving}
                    accessibilityRole="button"
                    accessibilityLabel={`Assign to ${c.name}`}
                    onPress={() =>
                      void onSave({
                        itemId: target.itemId,
                        agentId: target.agentId ?? undefined,
                        threadId: target.threadId ?? undefined,
                        clientSlug: c.slug,
                        clientName: c.name,
                      })
                    }
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 7,
                      minHeight: 42,
                      paddingHorizontal: 11,
                      borderRadius: 10,
                      backgroundColor: isCurrent ? theme.colors.accent : theme.colors.surface2,
                      borderWidth: 1,
                      borderColor: isCurrent ? theme.colors.accent : theme.colors.border,
                    }}
                  >
                    <ClientMonogram monogram={c.monogram} theme={theme} size={20} />
                    <Text
                      style={{
                        color: isCurrent ? "#FFFFFF" : theme.colors.foreground,
                        fontSize: 14,
                        fontWeight: "600",
                      }}
                    >
                      {c.name}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={{ gap: 8, paddingTop: 6, borderTopWidth: 1, borderColor: theme.colors.border }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, fontWeight: "600" }}>
                Or assign a custom client name
              </Text>
              <View style={{ flexDirection: "row", gap: 8 }}>
                <TextInput
                  value={customName}
                  onChangeText={setCustomName}
                  placeholder="New client name..."
                  placeholderTextColor={theme.colors.foregroundMuted}
                  style={{
                    flex: 1,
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
                <DeskButton
                  label={saving ? "Saving..." : "Save"}
                  primary
                  disabled={saving || !customName.trim()}
                  theme={theme}
                  onPress={() => {
                    const name = customName.trim();
                    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
                    void onSave({
                      itemId: target.itemId,
                      agentId: target.agentId ?? undefined,
                      threadId: target.threadId ?? undefined,
                      clientSlug: slug || "general",
                      clientName: name,
                    });
                  }}
                />
              </View>
            </View>
          </View>
        ) : null}
      </Modal.Content>
    </Modal>
  );
}

/**
 * Quick-filter Clients picker opened from the top toolbar button (keeps the main canvas uncrowded).
 */
export function ClientFilterModal({
  open,
  clients,
  selectedSlug,
  theme,
  onClose,
  onSelectFilter,
  onOpenSpace,
}: {
  open: boolean;
  clients: readonly ClientSummary[];
  selectedSlug: string;
  theme: PluginHostProps["theme"];
  onClose: () => void;
  onSelectFilter: (slug: string) => void;
  onOpenSpace: (slug: string) => void;
}) {
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (open) setQuery("");
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const seen = new Set<string>();
    return clients.filter((c) => {
      if (seen.has(c.slug)) return false;
      seen.add(c.slug);
      if (!q) return true;
      return c.name.toLowerCase().includes(q) || c.slug.includes(q);
    });
  }, [clients, query]);

  return (
    <Modal
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={`Filter by client (${clients.length})`}
      icon={<Icon name="Building2" size={16} color={theme.colors.accent} />}
    >
      <Modal.Content>
        <View style={{ gap: 10 }}>
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Find a client..."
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

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Show all clients"
            onPress={() => {
              onSelectFilter("all");
              onClose();
            }}
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              minHeight: 46,
              paddingHorizontal: 12,
              borderRadius: 10,
              backgroundColor: selectedSlug === "all" ? theme.colors.accent : theme.colors.surface2,
            }}
          >
            <Text
              style={{
                color: selectedSlug === "all" ? "#FFFFFF" : theme.colors.foreground,
                fontSize: 15,
                fontWeight: "600",
              }}
            >
              All clients
            </Text>
            <Text
              style={{
                color: selectedSlug === "all" ? "rgba(255,255,255,0.85)" : theme.colors.foregroundMuted,
                fontSize: 13,
              }}
            >
              {clients.length} active
            </Text>
          </Pressable>

          <View style={{ gap: 4 }}>
            {filtered.map((c) => {
              const active = selectedSlug === c.slug;
              return (
                <View
                  key={c.slug}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    minHeight: 48,
                    paddingHorizontal: 10,
                    borderRadius: 10,
                    backgroundColor: active ? theme.colors.surface2 : "transparent",
                    borderWidth: 1,
                    borderColor: active ? theme.colors.accent : "transparent",
                  }}
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Filter to ${c.name}`}
                    onPress={() => {
                      onSelectFilter(c.slug);
                      onClose();
                    }}
                    style={{
                      flex: 1,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 10,
                      minHeight: 44,
                    }}
                  >
                    <ClientMonogram monogram={c.monogram} theme={theme} size={26} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text
                        numberOfLines={1}
                        style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "600" }}
                      >
                        {c.name}
                      </Text>
                      <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
                        {c.needsYouCount} needs you · {c.inboxCount} inbox · {c.workingCount} working
                      </Text>
                    </View>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Open ${c.name} full space`}
                    onPress={() => {
                      onClose();
                      onOpenSpace(c.slug);
                    }}
                    style={{
                      minHeight: 36,
                      paddingHorizontal: 10,
                      borderRadius: 8,
                      backgroundColor: theme.colors.surface2,
                      justifyContent: "center",
                    }}
                  >
                    <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>
                      Space
                    </Text>
                  </Pressable>
                </View>
              );
            })}
          </View>
        </View>
      </Modal.Content>
    </Modal>
  );
}

/**
 * In-place Customize View sheet so users can control sidebar counters, thread tags,
 * and exactly what fields render inside each thread card without hunting through Settings.
 */
export function CustomizeViewModal({
  open,
  theme,
  onClose,
}: {
  open: boolean;
  theme: PluginHostProps["theme"];
  onClose: () => void;
}) {
  const settings = useSettings(deskDeviceSettings);
  const toast = useToast();
  const [optimistic, setOptimistic] = useState<Partial<DeskDeviceSettingsValues>>({});

  useEffect(() => {
    if (settings.status === "ready") {
      setOptimistic({});
    }
  }, [settings.status, settings.status === "ready" ? settings.revision : ""]);

  const baseValues: DeskDeviceSettingsValues =
    settings.status === "ready"
      ? { ...DEFAULT_DEVICE_PREFS, ...settings.values }
      : DEFAULT_DEVICE_PREFS;
  const values: DeskDeviceSettingsValues = { ...baseValues, ...optimistic };

  async function patch(next: Partial<DeskDeviceSettingsValues>) {
    setOptimistic((prev) => ({ ...prev, ...next }));
    if (settings.status === "ready" || settings.status === "invalid") {
      const ok = await settings.save({ ...values, ...next }, settings.revision);
      if (!ok) {
        setOptimistic({});
        toast.error(settings.saveError ?? "Could not save view preference.");
      }
      return;
    }
    if (settings.status === "error") {
      const resetOk = await settings.reset();
      if (resetOk) {
        await settings.reload();
        toast.show("Settings reset to defaults. Tap again to apply.", { variant: "info" });
      } else {
        setOptimistic({});
        toast.error(settings.error || "Could not load device settings.");
      }
      return;
    }
    setOptimistic({});
    toast.show("Settings are still loading. Try again in a moment.", { variant: "info" });
  }

  const viewModes: { id: DeskViewMode; label: string }[] = [
    { id: "split", label: "List / Split" },
    { id: "deck", label: "Deck" },
    { id: "kanban", label: "Kanban" },
    { id: "grid", label: "Grid" },
    { id: "canvas", label: "Canvas" },
  ];

  const chatPlacements: { id: ChatPlacement; label: string }[] = [
    { id: "inline", label: "Inline in card" },
    { id: "modal", label: "Floating sheet" },
    { id: "column", label: "3-Col dock" },
  ];

  const badgeModes: { id: SidebarBadgeMode; label: string }[] = [
    { id: "needs-you", label: "Needs you" },
    { id: "drafts-only", label: "Ready drafts" },
    { id: "needs-and-inbox", label: "Needs + Inbox" },
    { id: "off", label: "Off" },
  ];

  const workspaceBadgeModes: { id: WorkspaceBadgeMode; label: string }[] = [
    { id: "actionable-only", label: "Drafts & overdue" },
    { id: "off", label: "Off (cleanest)" },
    { id: "all", label: "All counts" },
  ];

  const chatFooterModes: { id: ChatFooterMode; label: string }[] = [
    { id: "actionable-only", label: "Auto (actionable)" },
    { id: "off", label: "Off" },
    { id: "all", label: "All threads" },
  ];

  const chatModes: { id: DefaultChatMode; label: string }[] = [
    { id: "closed", label: "Closed" },
    { id: "peek", label: "Peek" },
    { id: "live", label: "Live open" },
  ];

  const renderToggle = (t: {
    key: keyof DeskDeviceSettingsValues;
    label: string;
    hint: string;
  }) => {
    const on = Boolean(values[t.key]);
    return (
      <Pressable
        key={t.key}
        accessibilityRole="switch"
        accessibilityState={{ checked: on }}
        onPress={() => void patch({ [t.key]: !on })}
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          minHeight: 50,
          paddingHorizontal: 12,
          paddingVertical: 8,
          borderRadius: 11,
          backgroundColor: theme.colors.surface1,
          borderWidth: 1,
          borderColor: theme.colors.border,
        }}
      >
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ color: theme.colors.foreground, fontSize: 13.5, fontWeight: "600" }}>
            {t.label}
          </Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 16 }}>
            {t.hint}
          </Text>
        </View>
        <View
          style={{
            minWidth: 46,
            paddingHorizontal: 10,
            paddingVertical: 5,
            borderRadius: 999,
            alignItems: "center",
            backgroundColor: on ? theme.colors.accent : theme.colors.surface2,
          }}
        >
          <Text
            style={{
              color: on ? "#FFFFFF" : theme.colors.foregroundMuted,
              fontSize: 12,
              fontWeight: "600",
            }}
          >
            {on ? "On" : "Off"}
          </Text>
        </View>
      </Pressable>
    );
  };

  return (
    <DeskSheetModal
      open={open}
      onClose={onClose}
      title="Customize Decision Desk"
      icon={<Icon name="SlidersHorizontal" size={17} color={theme.colors.accent} />}
      theme={theme}
      maxWidth={740}
    >
      <View style={{ gap: 18 }}>
        {/* Live Interactive Preview */}
        <DeskSettingsLivePreview values={values} theme={theme} />

        {/* Section 1: Layout & Daily Forecast */}
        <View
          style={{
            gap: 10,
            padding: 12,
            borderRadius: 13,
            backgroundColor: theme.colors.surface0,
            borderWidth: 1,
            borderColor: theme.colors.border,
          }}
        >
          <Text style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "700" }}>
            1. Layout & Daily Forecast
          </Text>
          <View style={{ gap: 6 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12.5, fontWeight: "600" }}>
              Workspace view
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {viewModes.map((m) => {
                const active = values.viewMode === m.id;
                return (
                  <Pressable
                    key={m.id}
                    accessibilityRole="button"
                    onPress={() => void patch({ viewMode: m.id })}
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
                      {m.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {renderToggle({
            key: "showBriefUpFront",
            label: "Show day forecast up front",
            hint: "Shows your weather-style morning forecast expanded at the top of Needs you.",
          })}

          <View style={{ gap: 6 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12.5, fontWeight: "600" }}>
              Live agent chat layout
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {chatPlacements.map((p) => {
                const active = values.chatPlacement === p.id;
                return (
                  <Pressable
                    key={p.id}
                    accessibilityRole="button"
                    onPress={() => void patch({ chatPlacement: p.id })}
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
                      {p.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={{ gap: 6 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12.5, fontWeight: "600" }}>
              Embedded thread chat default
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {chatModes.map((m) => {
                const active = values.defaultChatMode === m.id;
                return (
                  <Pressable
                    key={m.id}
                    accessibilityRole="button"
                    onPress={() => void patch({ defaultChatMode: m.id })}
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
                      {m.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        </View>

        {/* Section 2: List Row Density */}
        <View
          style={{
            gap: 8,
            padding: 12,
            borderRadius: 13,
            backgroundColor: theme.colors.surface0,
            borderWidth: 1,
            borderColor: theme.colors.border,
          }}
        >
          <Text style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "700" }}>
            2. List Row Density
          </Text>
          {[
            {
              key: "showListOriginIcons" as const,
              label: "Origin & draft icons",
              hint: "Gmail, WhatsApp, Slack, Follow-up, and Draft icons on each row.",
            },
            {
              key: "showListClientName" as const,
              label: "Client & sender subtitle",
              hint: "Shows who sent it and which client it belongs to beneath the title.",
            },
            {
              key: "showListTimes" as const,
              label: "Ages & due dates",
              hint: "Shows 4h, 2d late, or due dates on the right edge of each row.",
            },
            {
              key: "showListTags" as const,
              label: "Extra metadata tags",
              hint: "Shows internal follow-up IDs and source labels inline on rows.",
            },
          ].map(renderToggle)}
        </View>

        {/* Section 3: Inside Each Card */}
        <View
          style={{
            gap: 8,
            padding: 12,
            borderRadius: 13,
            backgroundColor: theme.colors.surface0,
            borderWidth: 1,
            borderColor: theme.colors.border,
          }}
        >
          <Text style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "700" }}>
            3. Inside Each Card
          </Text>
          {[
            {
              key: "showRefresher" as const,
              label: "1-line plain summary",
              hint: "Shows what they asked directly below the card headline.",
            },
            {
              key: "showPreviewLinks" as const,
              label: "Visual proof links & attachments",
              hint: "2-column cards for share previews, PDFs, docs, and Figma links with Copy & Share.",
            },
            {
              key: "showDraftInline" as const,
              label: "Staged outgoing draft",
              hint: "Includes the ready-to-send reply draft on the card.",
            },
            {
              key: "autoShowHtml" as const,
              label: "Auto-expand HTML emails",
              hint: "Renders rich incoming email bodies inline automatically.",
            },
            {
              key: "showThreadTags" as const,
              label: "Extra card tags",
              hint: "Shows source and provider pills on desktop detail cards.",
            },
            {
              key: "showSourceDetailsByDefault" as const,
              label: "Expand technical metadata",
              hint: "Keeps thread ID, account, and follow-up ID open by default.",
            },
          ].map(renderToggle)}
        </View>

        {/* Section 4: Sidebar & Noise Filters */}
        <View
          style={{
            gap: 10,
            padding: 12,
            borderRadius: 13,
            backgroundColor: theme.colors.surface0,
            borderWidth: 1,
            borderColor: theme.colors.border,
          }}
        >
          <Text style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "700" }}>
            4. Sidebar & Noise Filters
          </Text>
          <View style={{ gap: 6 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12.5, fontWeight: "600" }}>
              Sidebar counter badge
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {badgeModes.map((m) => {
                const active = values.sidebarBadgeMode === m.id;
                return (
                  <Pressable
                    key={m.id}
                    accessibilityRole="button"
                    onPress={() => void patch({ sidebarBadgeMode: m.id })}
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
                      {m.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={{ gap: 6 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12.5, fontWeight: "600" }}>
              Workspace row badges
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {workspaceBadgeModes.map((m) => {
                const active = values.workspaceBadgeMode === m.id;
                return (
                  <Pressable
                    key={m.id}
                    accessibilityRole="button"
                    onPress={() => void patch({ workspaceBadgeMode: m.id })}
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
                      {m.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={{ gap: 6 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12.5, fontWeight: "600" }}>
              In-chat Decision Desk banner
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {chatFooterModes.map((m) => {
                const active = values.chatFooterMode === m.id;
                return (
                  <Pressable
                    key={m.id}
                    accessibilityRole="button"
                    onPress={() => void patch({ chatFooterMode: m.id })}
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
                      {m.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {[
            {
              key: "hideFyiInbox" as const,
              label: "Hide FYI noise in Inbox",
              hint: "Focuses Inbox on client requests, replies needed, and ready drafts.",
            },
            {
              key: "showInboxSidebarRow" as const,
              label: "Separate Inbox row in sidebar",
              hint: "Turn off to keep a single clean Decision Desk row in Paseo's sidebar.",
            },
            {
              key: "chatModalWide" as const,
              label: "Wide floating chat overlay",
              hint: "Expands pop-out agent chat with a light backdrop and minimize pill.",
            },
            {
              key: "enableKeyboardShortcuts" as const,
              label: "Keyboard shortcuts (J/K, A, E, 1-5)",
              hint: "Single-key triage navigation on desktop.",
            },
          ].map(renderToggle)}
        </View>
      </View>
    </DeskSheetModal>
  );
}

export function DeskSettingsLivePreview({
  values,
  theme,
}: {
  values: DeskDeviceSettingsValues;
  theme: PluginHostProps["theme"];
}) {
  return (
    <View
      style={{
        padding: 12,
        borderRadius: 13,
        backgroundColor: theme.colors.surface0,
        borderWidth: 1,
        borderColor: theme.colors.accent,
        gap: 8,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Text style={{ color: theme.colors.accent, fontSize: 11.5, fontWeight: "700" }}>
          LIVE PREVIEW
        </Text>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
          View: {values.viewMode === "split" ? "List / Split" : values.viewMode} · Chat: {values.chatPlacement}
        </Text>
      </View>

      {values.showBriefUpFront !== false ? (
        <View
          style={{
            paddingHorizontal: 9,
            paddingVertical: 6,
            borderRadius: 8,
            backgroundColor: theme.colors.surface1,
            borderWidth: 1,
            borderColor: theme.colors.border,
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
          }}
        >
          <Icon name="CloudSun" size={13} color={theme.colors.accent} />
          <Text numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600", flex: 1 }}>
            Clear after noon · 2 quick client calls, light tomorrow
          </Text>
        </View>
      ) : null}

      {/* Mini List Row Preview */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingHorizontal: 9,
          paddingVertical: 7,
          borderRadius: 9,
          backgroundColor: theme.colors.surface2,
        }}
      >
        <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: theme.colors.statusWarning }} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: 12.5, fontWeight: "600" }}>
            Confirm donor flyer v3 before blast
          </Text>
          {values.showListOriginIcons || values.showListClientName || values.showListTags ? (
            <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
              {[
                values.showListOriginIcons ? "WhatsApp" : null,
                values.showListClientName ? "Tarbiyah Academy" : null,
                values.showListTags ? "Follow-up · needs-me" : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </Text>
          ) : null}
        </View>
        {values.showListTimes ? (
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600" }}>
            1d
          </Text>
        ) : null}
      </View>

      {/* Mini Card Preview */}
      <View
        style={{
          padding: 9,
          borderRadius: 10,
          backgroundColor: theme.colors.surface1,
          borderWidth: 1,
          borderColor: theme.colors.border,
          gap: 5,
        }}
      >
        {values.showRefresher ? (
          <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 11.5 }}>
            Rasha asked if the donor flyer v3 is ready for today's email blast.
          </Text>
        ) : null}
        {values.showPreviewLinks ? (
          <View style={{ flexDirection: "row", gap: 6 }}>
            <View
              style={{
                flex: 1,
                paddingHorizontal: 7,
                paddingVertical: 4,
                borderRadius: 6,
                backgroundColor: "#173d2c",
              }}
            >
              <Text numberOfLines={1} style={{ color: "#a8f0c8", fontSize: 10.5, fontWeight: "700" }}>
                PREVIEW · Open · Copy
              </Text>
            </View>
            <View
              style={{
                flex: 1,
                paddingHorizontal: 7,
                paddingVertical: 4,
                borderRadius: 6,
                backgroundColor: "#4e221b",
              }}
            >
              <Text numberOfLines={1} style={{ color: "#fbc8be", fontSize: 10.5, fontWeight: "700" }}>
                PDF · 2.4 MB
              </Text>
            </View>
          </View>
        ) : null}
        {values.showDraftInline ? (
          <View
            style={{
              paddingHorizontal: 7,
              paddingVertical: 4,
              borderRadius: 6,
              backgroundColor: theme.colors.surface0,
              borderWidth: 1,
              borderColor: theme.colors.border,
            }}
          >
            <Text numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: 11, fontWeight: "600" }}>
              Draft ready · Tap to review & send
            </Text>
          </View>
        ) : null}
        {values.showThreadTags ? (
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10.5 }}>
            Tags: whatsapp · follow-up · client_request
          </Text>
        ) : null}
      </View>
    </View>
  );
}

function localYmdOffset(days: number): string {
  const now = new Date();
  const target = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
  const y = target.getFullYear();
  const m = String(target.getMonth() + 1).padStart(2, "0");
  const d = String(target.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function nextFridayYmd(): string {
  const now = new Date();
  const dow = now.getDay(); // 0=Sun .. 6=Sat
  const delta = dow < 5 ? 5 - dow : 7 - (dow - 5);
  return localYmdOffset(delta);
}

/**
 * 3-second "Park for later" capture sheet so mid-morning infra, tool, or research ideas
 * drop cleanly into open-loops (parked-until) without breaking deep work or spawning a thread.
 */
export function ParkIdeaModal({
  open,
  clients,
  theme,
  saving,
  onClose,
  onSubmit,
}: {
  open: boolean;
  clients: readonly ClientSummary[];
  theme: PluginHostProps["theme"];
  saving: boolean;
  onClose: () => void;
  onSubmit: (input: { summary: string; owner: string; dueDate: string; windowLabel: string }) => Promise<void>;
}) {
  const isBeforeAfternoonWindow = new Date().getHours() < 16;
  const presets = useMemo(
    () => [
      {
        id: "today-4pm",
        label: isBeforeAfternoonWindow ? "Today 4 PM" : "Tonight",
        dueDate: localYmdOffset(0),
      },
      {
        id: "tomorrow-am",
        label: "Tomorrow 9 AM",
        dueDate: localYmdOffset(1),
      },
      {
        id: "friday",
        label: "Friday",
        dueDate: nextFridayYmd(),
      },
    ],
    [isBeforeAfternoonWindow],
  );

  const [summary, setSummary] = useState("");
  const [owner, setOwner] = useState("wavedepth");
  const [presetId, setPresetId] = useState<string>(isBeforeAfternoonWindow ? "today-4pm" : "tomorrow-am");

  useEffect(() => {
    if (!open) return;
    setSummary("");
    setOwner("wavedepth");
    setPresetId(new Date().getHours() < 16 ? "today-4pm" : "tomorrow-am");
  }, [open]);

  const ownerOptions = useMemo(() => {
    const base = [
      { slug: "wavedepth", label: "wavedepth" },
      { slug: "infra", label: "Infra" },
      { slug: "personal", label: "Personal" },
    ];
    const seen = new Set(base.map((b) => b.slug));
    for (const c of clients) {
      if (base.length >= 6) break;
      const slug = c.slug.toLowerCase();
      if (seen.has(slug) || slug === "general") continue;
      seen.add(slug);
      base.push({ slug, label: c.name });
    }
    return base;
  }, [clients]);

  const selectedPreset = presets.find((p) => p.id === presetId) ?? presets[0]!;

  async function handleSave() {
    const clean = summary.trim();
    if (!clean || saving) return;
    await onSubmit({
      summary: clean,
      owner,
      dueDate: selectedPreset.dueDate,
      windowLabel: selectedPreset.label,
    });
  }

  return (
    <DeskSheetModal
      open={open}
      onClose={onClose}
      title="Park for later"
      icon="Bookmark"
      theme={theme}
      maxWidth={480}
    >
      <View style={{ gap: 14 }}>
        <TextInput
          value={summary}
          onChangeText={setSummary}
          placeholder="Drop the idea (infra, tool, research)..."
          autoFocus
          returnKeyType="done"
          onSubmitEditing={() => void handleSave()}
        />

        <View style={{ gap: 6 }}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "700" }}>
            Revisit at
          </Text>
          <View style={{ flexDirection: "row", flexWrap: "nowrap", gap: 6 }}>
            {presets.map((p) => {
              const active = presetId === p.id;
              return (
                <Pressable
                  key={p.id}
                  accessibilityRole="button"
                  onPress={() => setPresetId(p.id)}
                  style={{
                    flex: 1,
                    minHeight: 40,
                    paddingHorizontal: 8,
                    borderRadius: 10,
                    borderWidth: 1,
                    borderColor: active ? theme.colors.accent : theme.colors.border,
                    backgroundColor: active ? theme.colors.accent : theme.colors.surface0,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text
                    numberOfLines={1}
                    style={{
                      color: active ? "#FFFFFF" : theme.colors.foreground,
                      fontSize: 12.5,
                      fontWeight: "600",
                    }}
                  >
                    {p.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={{ gap: 6 }}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "700" }}>
            Bucket
          </Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {ownerOptions.map((opt) => {
              const active = owner === opt.slug;
              return (
                <Pressable
                  key={opt.slug}
                  accessibilityRole="button"
                  onPress={() => setOwner(opt.slug)}
                  style={{
                    minHeight: 34,
                    paddingHorizontal: 11,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: active ? theme.colors.accent : theme.colors.border,
                    backgroundColor: active ? theme.colors.surface2 : theme.colors.surface0,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text
                    style={{
                      color: active ? theme.colors.accent : theme.colors.foreground,
                      fontSize: 12.5,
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

        <View style={{ flexDirection: "row", gap: 8, paddingTop: 2 }}>
          <View style={{ flex: 1 }}>
            <DeskButton
              label="Cancel"
              fullWidth
              theme={theme}
              onPress={onClose}
            />
          </View>
          <View style={{ flex: 1.5 }}>
            <DeskButton
              label={saving ? "Parking..." : "Park it"}
              icon="Bookmark"
              primary
              fullWidth
              disabled={!summary.trim() || saving}
              theme={theme}
              onPress={() => void handleSave()}
            />
          </View>
        </View>
      </View>
    </DeskSheetModal>
  );
}
