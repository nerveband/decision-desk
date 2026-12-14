import type { DeskOrigin, InboxChannel } from "./contracts";

export type OriginBadgeKind =
  | "gmail"
  | "whatsapp"
  | "slack"
  | "imessage"
  | "calendar"
  | "paseo"
  | "open-loop"
  | "draft";

export interface OriginVisualMeta {
  kind: OriginBadgeKind;
  label: string;
  shortLabel: string;
  accentLight: string;
  accentDark: string;
  tintLight: string;
  tintDark: string;
  svg: string;
  svgDark?: string;
}

/**
 * Self-contained inline SVGs validated against Paseo's `findSvgIconProblem`:
 * no <script>, <style>, <foreignObject>, external hrefs, or event handlers.
 */
export const ORIGIN_VISUALS: Record<OriginBadgeKind, OriginVisualMeta> = {
  gmail: {
    kind: "gmail",
    label: "Gmail",
    shortLabel: "Gmail",
    accentLight: "#C5221F",
    accentDark: "#F28B82",
    tintLight: "rgba(217, 48, 37, 0.10)",
    tintDark: "rgba(242, 139, 130, 0.16)",
    svg: [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none">',
      '<rect x="2" y="4.5" width="20" height="15" rx="2.6" fill="#FFFFFF" stroke="#D93025" stroke-width="1.6"/>',
      '<path d="M3.2 6.4L12 13.1L20.8 6.4" stroke="#EA4335" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>',
      '<path d="M5.5 18.6V10.4L12 15.1L18.5 10.4V18.6" stroke="#C5221F" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
      "</svg>",
    ].join(""),
  },
  whatsapp: {
    kind: "whatsapp",
    label: "WhatsApp",
    shortLabel: "WA",
    accentLight: "#16803C",
    accentDark: "#4ADE80",
    tintLight: "rgba(37, 211, 102, 0.12)",
    tintDark: "rgba(74, 222, 128, 0.16)",
    svg: [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none">',
      '<path d="M12 2.75C6.9 2.75 2.75 6.85 2.75 11.9C2.75 13.7 3.28 15.38 4.2 16.8L3 21.25L7.6 20.07C8.95 20.82 10.43 21.22 12 21.22C17.1 21.22 21.25 17.07 21.25 11.97C21.25 6.87 17.1 2.75 12 2.75Z" fill="#25D366"/>',
      '<path d="M9.45 7.95C9.22 7.45 8.98 7.44 8.76 7.43H8.17C7.96 7.43 7.62 7.51 7.34 7.82C7.06 8.13 6.26 8.88 6.26 10.4C6.26 11.92 7.37 13.38 7.52 13.59C7.68 13.8 9.66 17 12.82 18.23C15.44 19.25 15.97 19.05 16.54 19C17.11 18.95 18.37 18.25 18.63 17.52C18.89 16.79 18.89 16.17 18.81 16.04C18.73 15.91 18.52 15.83 18.21 15.67C17.9 15.52 16.38 14.77 16.09 14.66C15.81 14.56 15.6 14.51 15.39 14.82C15.18 15.13 14.59 15.83 14.41 16.04C14.23 16.24 14.05 16.27 13.74 16.11C13.43 15.96 12.44 15.63 11.27 14.59C10.36 13.78 9.74 12.78 9.56 12.47C9.38 12.16 9.54 12 9.7 11.84C9.84 11.7 10.01 11.48 10.17 11.3C10.32 11.12 10.37 10.99 10.48 10.78C10.58 10.57 10.53 10.39 10.45 10.24C10.37 10.08 9.77 8.59 9.45 7.95Z" fill="#FFFFFF"/>',
      "</svg>",
    ].join(""),
  },
  slack: {
    kind: "slack",
    label: "Slack",
    shortLabel: "Slack",
    accentLight: "#611F69",
    accentDark: "#E879F9",
    tintLight: "rgba(97, 31, 105, 0.10)",
    tintDark: "rgba(232, 121, 249, 0.15)",
    svg: [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none">',
      '<path d="M6.2 14.5A1.9 1.9 0 1 1 4.3 12.6H6.2V14.5ZM7.2 14.5A1.9 1.9 0 1 1 11 14.5V19.3A1.9 1.9 0 1 1 7.2 19.3V14.5Z" fill="#E01E5A"/>',
      '<path d="M9.5 6.2A1.9 1.9 0 1 1 11.4 4.3V6.2H9.5ZM9.5 7.2A1.9 1.9 0 1 1 9.5 11H4.7A1.9 1.9 0 1 1 4.7 7.2H9.5Z" fill="#36C5F0"/>',
      '<path d="M17.8 9.5A1.9 1.9 0 1 1 19.7 11.4H17.8V9.5ZM16.8 9.5A1.9 1.9 0 1 1 13 9.5V4.7A1.9 1.9 0 1 1 16.8 4.7V9.5Z" fill="#2EB67D"/>',
      '<path d="M14.5 17.8A1.9 1.9 0 1 1 12.6 19.7V17.8H14.5ZM14.5 16.8A1.9 1.9 0 1 1 14.5 13H19.3A1.9 1.9 0 1 1 19.3 16.8H14.5Z" fill="#ECB22E"/>',
      "</svg>",
    ].join(""),
  },
  imessage: {
    kind: "imessage",
    label: "iMessage",
    shortLabel: "iMsg",
    accentLight: "#0066CC",
    accentDark: "#60A5FA",
    tintLight: "rgba(0, 122, 255, 0.11)",
    tintDark: "rgba(96, 165, 250, 0.16)",
    svg: [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none">',
      '<path d="M12 3.4C6.75 3.4 2.5 7.05 2.5 11.55C2.5 14.08 3.84 16.34 5.95 17.84C5.76 19.16 5.05 20.38 4.4 21.05C6.15 20.9 7.82 20.22 9.04 19.36C9.98 19.58 10.97 19.7 12 19.7C17.25 19.7 21.5 16.05 21.5 11.55C21.5 7.05 17.25 3.4 12 3.4Z" fill="#007AFF"/>',
      '<circle cx="8.4" cy="11.55" r="1.15" fill="#FFFFFF"/>',
      '<circle cx="12" cy="11.55" r="1.15" fill="#FFFFFF"/>',
      '<circle cx="15.6" cy="11.55" r="1.15" fill="#FFFFFF"/>',
      "</svg>",
    ].join(""),
  },
  calendar: {
    kind: "calendar",
    label: "Calendar",
    shortLabel: "Cal",
    accentLight: "#0F766E",
    accentDark: "#5EEAD4",
    tintLight: "rgba(15, 118, 110, 0.10)",
    tintDark: "rgba(94, 234, 212, 0.15)",
    svg: [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none">',
      '<rect x="3" y="4.5" width="18" height="16.5" rx="3" stroke="#0F766E" stroke-width="2" fill="rgba(15,118,110,0.08)"/>',
      '<path d="M3 9.5H21" stroke="#0F766E" stroke-width="2"/>',
      '<path d="M8 2.8V6.2M16 2.8V6.2" stroke="#0F766E" stroke-width="2" stroke-linecap="round"/>',
      '<rect x="7.5" y="13" width="3.2" height="3.2" rx="0.7" fill="#0F766E"/>',
      '<rect x="13.3" y="13" width="3.2" height="3.2" rx="0.7" fill="#0F766E"/>',
      "</svg>",
    ].join(""),
    svgDark: [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none">',
      '<rect x="3" y="4.5" width="18" height="16.5" rx="3" stroke="#5EEAD4" stroke-width="2" fill="rgba(94,234,212,0.12)"/>',
      '<path d="M3 9.5H21" stroke="#5EEAD4" stroke-width="2"/>',
      '<path d="M8 2.8V6.2M16 2.8V6.2" stroke="#5EEAD4" stroke-width="2" stroke-linecap="round"/>',
      '<rect x="7.5" y="13" width="3.2" height="3.2" rx="0.7" fill="#5EEAD4"/>',
      '<rect x="13.3" y="13" width="3.2" height="3.2" rx="0.7" fill="#5EEAD4"/>',
      "</svg>",
    ].join(""),
  },
  paseo: {
    kind: "paseo",
    label: "Paseo agent",
    shortLabel: "Agent",
    accentLight: "#4338CA",
    accentDark: "#A5B4FC",
    tintLight: "rgba(67, 56, 202, 0.10)",
    tintDark: "rgba(165, 180, 252, 0.16)",
    svg: [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none">',
      '<rect x="3.2" y="5.2" width="17.6" height="13.6" rx="3.4" fill="rgba(79,70,229,0.12)" stroke="#4F46E5" stroke-width="1.9"/>',
      '<path d="M8 10L10.5 12L8 14" stroke="#4F46E5" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
      '<path d="M12.5 14H16.2" stroke="#4F46E5" stroke-width="2" stroke-linecap="round"/>',
      "</svg>",
    ].join(""),
    svgDark: [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none">',
      '<rect x="3.2" y="5.2" width="17.6" height="13.6" rx="3.4" fill="rgba(165,180,252,0.14)" stroke="#A5B4FC" stroke-width="1.9"/>',
      '<path d="M8 10L10.5 12L8 14" stroke="#A5B4FC" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
      '<path d="M12.5 14H16.2" stroke="#A5B4FC" stroke-width="2" stroke-linecap="round"/>',
      "</svg>",
    ].join(""),
  },
  "open-loop": {
    kind: "open-loop",
    label: "Follow-up",
    shortLabel: "Follow-up",
    accentLight: "#8A5A19",
    accentDark: "#FBBF24",
    tintLight: "rgba(180, 120, 30, 0.12)",
    tintDark: "rgba(251, 191, 36, 0.16)",
    svg: [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none">',
      '<path d="M17.2 4.5L20 7.3L17.2 10.1" stroke="#A16207" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
      '<path d="M4.5 11.5V9.8C4.5 8.42 5.62 7.3 7 7.3H19.5" stroke="#A16207" stroke-width="2" stroke-linecap="round"/>',
      '<path d="M6.8 19.5L4 16.7L6.8 13.9" stroke="#A16207" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
      '<path d="M19.5 12.5V14.2C19.5 15.58 18.38 16.7 17 16.7H4.5" stroke="#A16207" stroke-width="2" stroke-linecap="round"/>',
      "</svg>",
    ].join(""),
    svgDark: [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none">',
      '<path d="M17.2 4.5L20 7.3L17.2 10.1" stroke="#FBBF24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
      '<path d="M4.5 11.5V9.8C4.5 8.42 5.62 7.3 7 7.3H19.5" stroke="#FBBF24" stroke-width="2" stroke-linecap="round"/>',
      '<path d="M6.8 19.5L4 16.7L6.8 13.9" stroke="#FBBF24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
      '<path d="M19.5 12.5V14.2C19.5 15.58 18.38 16.7 17 16.7H4.5" stroke="#FBBF24" stroke-width="2" stroke-linecap="round"/>',
      "</svg>",
    ].join(""),
  },
  draft: {
    kind: "draft",
    label: "Draft ready",
    shortLabel: "Draft",
    accentLight: "#1D6144",
    accentDark: "#6EE7B7",
    tintLight: "rgba(34, 92, 68, 0.13)",
    tintDark: "rgba(110, 231, 183, 0.18)",
    svg: [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none">',
      '<path d="M12 20H20.5" stroke="#1D6144" stroke-width="2" stroke-linecap="round"/>',
      '<path d="M16.2 3.8C17 3 18.3 3 19.1 3.8L20.2 4.9C21 5.7 21 7 20.2 7.8L9.1 18.9L4 20L5.1 14.9L16.2 3.8Z" fill="rgba(34,92,68,0.16)" stroke="#1D6144" stroke-width="1.9" stroke-linejoin="round"/>',
      "</svg>",
    ].join(""),
    svgDark: [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none">',
      '<path d="M12 20H20.5" stroke="#6EE7B7" stroke-width="2" stroke-linecap="round"/>',
      '<path d="M16.2 3.8C17 3 18.3 3 19.1 3.8L20.2 4.9C21 5.7 21 7 20.2 7.8L9.1 18.9L4 20L5.1 14.9L16.2 3.8Z" fill="rgba(110,231,183,0.18)" stroke="#6EE7B7" stroke-width="1.9" stroke-linejoin="round"/>',
      "</svg>",
    ].join(""),
  },
};

const ORIGIN_ORDER: OriginBadgeKind[] = [
  "gmail",
  "whatsapp",
  "slack",
  "imessage",
  "calendar",
  "paseo",
  "open-loop",
];

function channelFromString(raw: string | null | undefined): OriginBadgeKind | null {
  const v = (raw ?? "").trim().toLowerCase();
  if (!v) return null;
  if (v === "gmail" || v === "email" || v === "mail") return "gmail";
  if (v === "whatsapp" || v === "wa") return "whatsapp";
  if (v === "slack") return "slack";
  if (v === "imessage" || v === "imsg" || v === "sms" || v === "messages") return "imessage";
  if (v === "calendar" || v === "cal") return "calendar";
  if (v === "paseo" || v === "agent") return "paseo";
  if (v === "open-loop" || v === "loop") return "open-loop";
  return null;
}

export interface ResolveOriginBadgesInput {
  origins?: readonly DeskOrigin[];
  channel?: InboxChannel | string | null;
  draftChannel?: string | null;
  trackedChannel?: string | null;
  loopSource?: string | null;
  hasAgent?: boolean;
  hasLoop?: boolean;
  hasDraft?: boolean;
}

/**
 * Resolves a clean, deduplicated, ordered list of channel/place icons plus
 * whether the item spans multiple places or carries a staged draft.
 */
export function resolveOriginBadges(input: ResolveOriginBadgesInput): {
  places: OriginBadgeKind[];
  hasDraft: boolean;
  isMultiPlace: boolean;
  summary: string;
} {
  const found = new Set<OriginBadgeKind>();
  for (const o of input.origins ?? []) {
    const mapped = channelFromString(o);
    if (mapped) found.add(mapped);
  }
  for (const raw of [input.channel, input.draftChannel, input.trackedChannel, input.loopSource]) {
    const mapped = channelFromString(raw);
    if (mapped) found.add(mapped);
  }
  if (input.hasAgent) found.add("paseo");
  if (input.hasLoop) found.add("open-loop");

  const places = ORIGIN_ORDER.filter((k) => found.has(k));
  const hasDraft = Boolean(input.hasDraft);
  const isMultiPlace = places.length > 1;
  const parts = places.map((k) => ORIGIN_VISUALS[k].label);
  if (hasDraft) parts.push("Draft ready");
  return {
    places,
    hasDraft,
    isMultiPlace,
    summary: parts.length > 0 ? parts.join(" + ") : "Decision Desk",
  };
}
