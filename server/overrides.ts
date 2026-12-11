import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export interface ClientOverrideEntry {
  slug: string;
  name?: string;
  updatedAt: string;
}

export interface CanvasPoint {
  x: number;
  y: number;
}

export interface DeskOverridesFile {
  clients: Record<string, ClientOverrideEntry>;
  canvasPositions?: Record<string, CanvasPoint>;
}

const DEFAULT_OVERRIDES_PATH = path.join(os.homedir(), ".config", "decision-desk", "overrides.json");

export function resolveOverridesPath(): string {
  return process.env.DECISION_DESK_OVERRIDES_PATH?.trim() || DEFAULT_OVERRIDES_PATH;
}

async function readOverridesFile(): Promise<DeskOverridesFile> {
  try {
    const raw = await fsp.readFile(resolveOverridesPath(), "utf8");
    const parsed = JSON.parse(raw) as Partial<DeskOverridesFile>;
    return {
      clients:
        parsed && typeof parsed.clients === "object" && parsed.clients !== null
          ? parsed.clients
          : {},
      canvasPositions:
        parsed && typeof parsed.canvasPositions === "object" && parsed.canvasPositions !== null
          ? parsed.canvasPositions
          : {},
    };
  } catch {
    return { clients: {}, canvasPositions: {} };
  }
}

async function writeOverridesFile(file: DeskOverridesFile): Promise<void> {
  const targetPath = resolveOverridesPath();
  await fsp.mkdir(path.dirname(targetPath), { recursive: true, mode: 0o700 });
  const tmpPath = `${targetPath}.tmp`;
  await fsp.writeFile(tmpPath, `${JSON.stringify(file, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  await fsp.rename(tmpPath, targetPath);
  try {
    await fsp.chmod(targetPath, 0o600);
  } catch {
    // Ignore on platforms without POSIX chmod
  }
}

export async function loadClientOverrides(): Promise<Record<string, ClientOverrideEntry>> {
  const file = await readOverridesFile();
  return file.clients;
}

export async function loadCanvasPositions(): Promise<Record<string, CanvasPoint>> {
  const file = await readOverridesFile();
  return file.canvasPositions ?? {};
}

export async function saveClientOverride(input: {
  keys: readonly string[];
  slug: string;
  name?: string;
}): Promise<Record<string, ClientOverrideEntry>> {
  const file = await readOverridesFile();
  const now = new Date().toISOString();
  const cleanSlug = input.slug.trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-") || "general";
  const entry: ClientOverrideEntry = {
    slug: cleanSlug,
    ...(input.name?.trim() ? { name: input.name.trim() } : {}),
    updatedAt: now,
  };

  for (const rawKey of input.keys) {
    const k = rawKey.trim().toLowerCase();
    if (k) file.clients[k] = entry;
  }

  await writeOverridesFile(file);
  return file.clients;
}

export async function saveCanvasPositions(
  positions: Record<string, CanvasPoint>,
  reset = false,
): Promise<Record<string, CanvasPoint>> {
  const file = await readOverridesFile();
  const next: Record<string, CanvasPoint> = reset ? {} : { ...(file.canvasPositions ?? {}) };
  for (const [id, pt] of Object.entries(positions)) {
    if (!id.trim()) continue;
    if (Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
      next[id] = {
        x: Math.round(Math.max(0, Math.min(4000, pt.x))),
        y: Math.round(Math.max(0, Math.min(4000, pt.y))),
      };
    }
  }
  file.canvasPositions = next;
  await writeOverridesFile(file);
  return next;
}
