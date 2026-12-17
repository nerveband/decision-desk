import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { DeskHostSettingsValues } from "../shared/contracts";
import type { HygieneRuleConfig } from "./html-sanitize";

export interface ClientAliasConfig {
  slug: string;
  name: string;
  monogram?: string;
}

export interface DeskRuntimeConfig {
  configLoaded: boolean;
  userName: string;
  orchestratorLabelKey: string;
  orchestratorLabelValue: string;
  openLoopsPath: string | null;
  stateJsonPath: string | null;
  routesYamlPath: string | null;
  decisionsJsonPath: string | null;
  inboxFeedPath: string | null;
  gmailTriageLogPath: string | null;
  proactiveQueuePath: string | null;
  calendarProposalsPath: string | null;
  campaignRadarPath: string | null;
  briefsPath: string | null;
  collectorHealthPath: string | null;
  refreshCommand: string | null;
  clientAliases: Record<string, ClientAliasConfig>;
  hiddenClients: string[];
  privacyBlockPatterns: string[];
  hygieneChecks: HygieneRuleConfig;
  pwa: {
    enabled: boolean;
    host: string;
    port: number;
    authToken: string;
    publicOrigin: string;
    paseoUrl: string;
  };
}

/** A hand-edited config with a number where text belongs must not throw; treat that field as unset. */
function dropMistypedStrings(cfg: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...cfg };
  const textKeys = [
    "userName", "orchestratorLabel", "openLoopsPath", "stateJsonPath", "routesYamlPath", "decisionsJsonPath",
    "inboxFeedPath", "gmailTriageLogPath", "proactiveQueuePath", "calendarProposalsPath", "campaignRadarPath",
    "briefsPath", "collectorHealthPath", "refreshCommand",
  ];
  for (const k of textKeys) if (k in out && typeof out[k] !== "string") delete out[k];
  const pwa = out.pwa;
  if (pwa && typeof pwa === "object" && !Array.isArray(pwa)) {
    const p = { ...(pwa as Record<string, unknown>) };
    for (const k of ["host", "authToken", "publicOrigin", "paseoUrl"]) if (k in p && typeof p[k] !== "string") delete p[k];
    out.pwa = p;
  } else delete out.pwa;
  return out;
}

export function expandTilde(filePath: string | null | undefined): string | null {
  const raw = (filePath ?? "").trim();
  if (!raw) return null;
  if (raw === "~") return os.homedir();
  if (raw.startsWith("~/")) return path.join(os.homedir(), raw.slice(2));
  return raw;
}

export function parseRoleLabel(expr: string): { key: string; value: string } {
  const cleaned = expr.trim() || "role=orchestrator";
  const eq = cleaned.indexOf("=");
  if (eq === -1) return { key: "role", value: cleaned };
  return {
    key: cleaned.slice(0, eq).trim() || "role",
    value: cleaned.slice(eq + 1).trim() || "orchestrator",
  };
}

interface LocalConfigFile {
  userName?: string;
  orchestratorLabel?: string;
  openLoopsPath?: string;
  stateJsonPath?: string;
  routesYamlPath?: string;
  decisionsJsonPath?: string;
  inboxFeedPath?: string;
  gmailTriageLogPath?: string;
  proactiveQueuePath?: string;
  calendarProposalsPath?: string;
  campaignRadarPath?: string;
  briefsPath?: string;
  collectorHealthPath?: string;
  refreshCommand?: string;
  clientAliases?: Record<string, ClientAliasConfig>;
  hiddenClients?: string[];
  privacyBlockPatterns?: string[];
  hygieneChecks?: {
    blockEmDash?: boolean;
    blockEmoji?: boolean;
    lowercaseTerms?: string[];
  };
  pwa?: {
    enabled?: boolean;
    host?: string;
    port?: number;
    authToken?: string;
    publicOrigin?: string;
    paseoUrl?: string;
  };
}

export async function loadRuntimeConfig(
  hostSettings: Partial<DeskHostSettingsValues> | null,
): Promise<DeskRuntimeConfig> {
  const defaultConfigPath = path.join(os.homedir(), ".config", "decision-desk", "config.json");
  const resolvedConfigPath =
    expandTilde(hostSettings?.configPath) ||
    expandTilde(process.env.DECISION_DESK_CONFIG) ||
    defaultConfigPath;

  let fileCfg: LocalConfigFile = {};
  let configLoaded = false;
  try {
    const raw = await fsp.readFile(resolvedConfigPath, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      fileCfg = dropMistypedStrings(parsed as Record<string, unknown>) as LocalConfigFile;
      configLoaded = true;
    }
  } catch {
    // Optional local config file; plugin works out of the box with pure Paseo data when absent
  }

  const pickPath = (
    settingVal: string | undefined,
    envKey: string,
    fileVal: string | undefined,
  ): string | null =>
    expandTilde(settingVal) || expandTilde(process.env[envKey]) || expandTilde(fileVal);

  const labelExpr =
    (hostSettings?.orchestratorLabel ?? "").trim() ||
    (process.env.DECISION_DESK_ORCHESTRATOR_LABEL ?? "").trim() ||
    (fileCfg.orchestratorLabel ?? "").trim() ||
    "role=orchestrator";
  const { key: orchestratorLabelKey, value: orchestratorLabelValue } = parseRoleLabel(labelExpr);

  const rawAliases =
    fileCfg.clientAliases && typeof fileCfg.clientAliases === "object"
      ? fileCfg.clientAliases
      : {};
  const clientAliases: Record<string, ClientAliasConfig> = {};
  for (const [k, v] of Object.entries(rawAliases)) {
    if (v && typeof v.slug === "string" && typeof v.name === "string") {
      clientAliases[k.toLowerCase()] = {
        slug: v.slug.toLowerCase(),
        name: v.name,
        monogram: typeof v.monogram === "string" ? v.monogram : undefined,
      };
    }
  }

  return {
    configLoaded,
    userName:
      (hostSettings?.userName ?? "").trim() ||
      (process.env.DECISION_DESK_USER_NAME ?? "").trim() ||
      (fileCfg.userName ?? "").trim(),
    orchestratorLabelKey,
    orchestratorLabelValue,
    openLoopsPath: pickPath(hostSettings?.openLoopsPath, "DECISION_DESK_OPEN_LOOPS_PATH", fileCfg.openLoopsPath),
    stateJsonPath: pickPath(hostSettings?.stateJsonPath, "DECISION_DESK_STATE_JSON_PATH", fileCfg.stateJsonPath),
    routesYamlPath: pickPath(hostSettings?.routesYamlPath, "DECISION_DESK_ROUTES_YAML_PATH", fileCfg.routesYamlPath),
    decisionsJsonPath: pickPath(hostSettings?.decisionsJsonPath, "DECISION_DESK_DECISIONS_PATH", fileCfg.decisionsJsonPath),
    inboxFeedPath: pickPath(hostSettings?.inboxFeedPath, "DECISION_DESK_INBOX_FEED_PATH", fileCfg.inboxFeedPath),
    gmailTriageLogPath: pickPath(hostSettings?.gmailTriageLogPath, "DECISION_DESK_TRIAGE_LOG_PATH", fileCfg.gmailTriageLogPath),
    proactiveQueuePath: pickPath(hostSettings?.proactiveQueuePath, "DECISION_DESK_PROACTIVE_PATH", fileCfg.proactiveQueuePath),
    calendarProposalsPath: pickPath(hostSettings?.calendarProposalsPath, "DECISION_DESK_CALENDAR_PATH", fileCfg.calendarProposalsPath),
    campaignRadarPath: pickPath(hostSettings?.campaignRadarPath, "DECISION_DESK_CAMPAIGN_PATH", fileCfg.campaignRadarPath),
    briefsPath: pickPath(hostSettings?.briefsPath, "DECISION_DESK_BRIEFS_PATH", fileCfg.briefsPath),
    collectorHealthPath: pickPath(hostSettings?.collectorHealthPath, "DECISION_DESK_HEALTH_PATH", fileCfg.collectorHealthPath),
    refreshCommand: pickPath(hostSettings?.refreshCommand, "DECISION_DESK_REFRESH_CMD", fileCfg.refreshCommand),
    clientAliases,
    hiddenClients: Array.isArray(fileCfg.hiddenClients)
      ? fileCfg.hiddenClients.map((s) => String(s).toLowerCase())
      : [],
    privacyBlockPatterns: Array.isArray(fileCfg.privacyBlockPatterns)
      ? fileCfg.privacyBlockPatterns.map((s) => String(s)).filter(Boolean)
      : [],
    hygieneChecks: {
      blockEmDash: Boolean(fileCfg.hygieneChecks?.blockEmDash),
      blockEmoji: Boolean(fileCfg.hygieneChecks?.blockEmoji),
      lowercaseTerms: Array.isArray(fileCfg.hygieneChecks?.lowercaseTerms)
        ? fileCfg.hygieneChecks.lowercaseTerms.map((s) => String(s)).filter(Boolean)
        : [],
    },
    pwa: {
      enabled:
        typeof hostSettings?.pwaEnabled === "boolean"
          ? hostSettings.pwaEnabled
          : process.env.DECISION_DESK_PWA_ENABLED === "1" ||
            process.env.DECISION_DESK_PWA_ENABLED === "true" ||
            Boolean(fileCfg.pwa?.enabled),
      host:
        (hostSettings?.pwaHost ?? "").trim() ||
        (process.env.DECISION_DESK_PWA_HOST ?? "").trim() ||
        (fileCfg.pwa?.host ?? "").trim() ||
        "127.0.0.1",
      port: (() => {
        const raw =
          hostSettings?.pwaPort ??
          (process.env.DECISION_DESK_PWA_PORT ? Number(process.env.DECISION_DESK_PWA_PORT) : undefined) ??
          fileCfg.pwa?.port ??
          6777;
        return Number.isInteger(raw) && raw >= 1024 && raw <= 65535 ? raw : 6777;
      })(),
      authToken:
        (hostSettings?.pwaAuthToken ?? "").trim() ||
        (process.env.DECISION_DESK_PWA_TOKEN ?? "").trim() ||
        (fileCfg.pwa?.authToken ?? "").trim(),
      publicOrigin:
        (hostSettings?.pwaPublicOrigin ?? "").trim() ||
        (process.env.DECISION_DESK_PWA_PUBLIC_ORIGIN ?? "").trim() ||
        (fileCfg.pwa?.publicOrigin ?? "").trim(),
      paseoUrl:
        (hostSettings?.pwaPaseoUrl ?? "").trim() ||
        (process.env.DECISION_DESK_PWA_PASEO_URL ?? "").trim() ||
        (fileCfg.pwa?.paseoUrl ?? "").trim(),
    },
  };
}
