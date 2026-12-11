import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export interface ClientOverrideEntry {
  slug: string;
  name?: string;
  updatedAt: string;
}

export interface DeskOverridesFile {
  clients: Record<string, ClientOverrideEntry>;
}

const DEFAULT_OVERRIDES_PATH = path.join(os.homedir(), ".config", "decision-desk", "overrides.json");

export function resolveOverridesPath(): string {
  return process.env.DECISION_DESK_OVERRIDES_PATH?.trim() || DEFAULT_OVERRIDES_PATH;
}

export async function loadClientOverrides(): Promise<Record<string, ClientOverrideEntry>> {
  try {
    const raw = await fsp.readFile(resolveOverridesPath(), "utf8");
    const parsed = JSON.parse(raw) as Partial<DeskOverridesFile>;
    if (parsed && typeof parsed.clients === "object" && parsed.clients !== null) {
      return parsed.clients;
    }
  } catch {
    // Optional overrides file
  }
  return {};
}

export async function saveClientOverride(input: {
  keys: readonly string[];
  slug: string;
  name?: string;
}): Promise<Record<string, ClientOverrideEntry>> {
  const existing = await loadClientOverrides();
  const now = new Date().toISOString();
  const cleanSlug = input.slug.trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-") || "general";
  const entry: ClientOverrideEntry = {
    slug: cleanSlug,
    ...(input.name?.trim() ? { name: input.name.trim() } : {}),
    updatedAt: now,
  };

  for (const rawKey of input.keys) {
    const k = rawKey.trim().toLowerCase();
    if (k) existing[k] = entry;
  }

  const targetPath = resolveOverridesPath();
  await fsp.mkdir(path.dirname(targetPath), { recursive: true, mode: 0o700 });
  const tmpPath = `${targetPath}.tmp`;
  await fsp.writeFile(tmpPath, `${JSON.stringify({ clients: existing }, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  await fsp.rename(tmpPath, targetPath);
  try {
    await fsp.chmod(targetPath, 0o600);
  } catch {
    // Ignore on platforms without POSIX chmod
  }
  return existing;
}
