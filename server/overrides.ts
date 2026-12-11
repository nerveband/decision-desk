import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { CanvasNote } from "../shared/contracts";

export interface ClientOverrideEntry {
  slug: string;
  name?: string;
  updatedAt: string;
}

export interface CanvasPoint {
  x: number;
  y: number;
}

export interface StoredCanvasLayout {
  id: string;
  name: string;
  positions: Record<string, CanvasPoint>;
  notes: CanvasNote[];
  updatedAt: string;
}

export interface CanvasStateData {
  activeLayoutId: string | null;
  activeLayoutName: string;
  revision: number;
  positions: Record<string, CanvasPoint>;
  notes: CanvasNote[];
  savedLayouts: Array<{
    id: string;
    name: string;
    updatedAt: string;
    cardCount: number;
    noteCount: number;
  }>;
  rejectedStale?: boolean;
}

export interface DeskOverridesFile {
  clients: Record<string, ClientOverrideEntry>;
  canvasPositions?: Record<string, CanvasPoint>;
  canvasNotes?: CanvasNote[];
  canvasActiveLayoutId?: string | null;
  canvasActiveLayoutName?: string;
  canvasRevision?: number;
  canvasLayouts?: StoredCanvasLayout[];
}

const DEFAULT_OVERRIDES_PATH = path.join(os.homedir(), ".config", "decision-desk", "overrides.json");
let overridesWriteChain: Promise<void> = Promise.resolve();

function withOverridesLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = overridesWriteChain.then(fn, fn);
  overridesWriteChain = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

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
      canvasNotes: Array.isArray(parsed?.canvasNotes) ? parsed.canvasNotes : [],
      canvasActiveLayoutId:
        typeof parsed?.canvasActiveLayoutId === "string" ? parsed.canvasActiveLayoutId : null,
      canvasActiveLayoutName:
        typeof parsed?.canvasActiveLayoutName === "string" && parsed.canvasActiveLayoutName.trim()
          ? parsed.canvasActiveLayoutName.trim()
          : "Workspace",
      canvasRevision:
        typeof parsed?.canvasRevision === "number" && Number.isFinite(parsed.canvasRevision)
          ? Math.max(0, Math.floor(parsed.canvasRevision))
          : 0,
      canvasLayouts: Array.isArray(parsed?.canvasLayouts) ? parsed.canvasLayouts : [],
    };
  } catch {
    return {
      clients: {},
      canvasPositions: {},
      canvasNotes: [],
      canvasActiveLayoutId: null,
      canvasActiveLayoutName: "Workspace",
      canvasRevision: 0,
      canvasLayouts: [],
    };
  }
}

async function writeOverridesFile(file: DeskOverridesFile): Promise<void> {
  const targetPath = resolveOverridesPath();
  await fsp.mkdir(path.dirname(targetPath), { recursive: true, mode: 0o700 });
  const uniqueSuffix = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  const tmpPath = `${targetPath}.${uniqueSuffix}.tmp`;
  try {
    await fsp.writeFile(tmpPath, `${JSON.stringify(file, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    await fsp.rename(tmpPath, targetPath);
  } catch (err) {
    try {
      await fsp.unlink(tmpPath);
    } catch {
      // Ignore cleanup errors
    }
    throw err;
  }
  try {
    await fsp.chmod(targetPath, 0o600);
  } catch {
    // Ignore on platforms without POSIX chmod
  }
}

function toCanvasState(file: DeskOverridesFile, rejectedStale = false): CanvasStateData {
  const layouts = file.canvasLayouts ?? [];
  return {
    activeLayoutId: file.canvasActiveLayoutId ?? null,
    activeLayoutName: file.canvasActiveLayoutName || "Workspace",
    revision: file.canvasRevision ?? 0,
    positions: file.canvasPositions ?? {},
    notes: file.canvasNotes ?? [],
    savedLayouts: layouts.map((l) => ({
      id: l.id,
      name: l.name,
      updatedAt: l.updatedAt,
      cardCount: Object.keys(l.positions ?? {}).length,
      noteCount: (l.notes ?? []).length,
    })),
    ...(rejectedStale ? { rejectedStale: true } : {}),
  };
}

export async function loadClientOverrides(): Promise<Record<string, ClientOverrideEntry>> {
  const file = await readOverridesFile();
  return file.clients;
}

export async function loadCanvasState(): Promise<CanvasStateData> {
  const file = await readOverridesFile();
  return toCanvasState(file);
}

export async function saveClientOverride(input: {
  keys: readonly string[];
  slug: string;
  name?: string;
}): Promise<Record<string, ClientOverrideEntry>> {
  return withOverridesLock(async () => {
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
  });
}

function sanitizePositions(
  base: Record<string, CanvasPoint>,
  incoming?: Record<string, CanvasPoint>,
  reset = false,
): Record<string, CanvasPoint> {
  const next: Record<string, CanvasPoint> = reset ? {} : { ...base };
  for (const [id, pt] of Object.entries(incoming ?? {})) {
    if (!id.trim()) continue;
    if (Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
      next[id] = {
        x: Math.round(Math.max(0, Math.min(6000, pt.x))),
        y: Math.round(Math.max(0, Math.min(6000, pt.y))),
      };
    }
  }
  return next;
}

function sanitizeNotes(notes: readonly CanvasNote[]): CanvasNote[] {
  return notes.slice(0, 60).map((n) => ({
    id: n.id.trim() || `note-${Date.now()}`,
    text: n.text.slice(0, 2000),
    x: Math.round(Math.max(0, Math.min(6000, Number.isFinite(n.x) ? n.x : 40))),
    y: Math.round(Math.max(0, Math.min(6000, Number.isFinite(n.y) ? n.y : 40))),
    color: n.color ?? "sand",
    width: Math.round(Math.max(180, Math.min(480, Number.isFinite(n.width) ? n.width : 240))),
    updatedAt: n.updatedAt || new Date().toISOString(),
  }));
}

export async function updateCanvasState(input: {
  positions?: Record<string, CanvasPoint>;
  notes?: CanvasNote[];
  reset?: boolean;
  saveLayoutAs?: string;
  loadLayoutId?: string;
  deleteLayoutId?: string;
  expectedLayoutId?: string | null;
  expectedRevision?: number;
}): Promise<CanvasStateData> {
  return withOverridesLock(async () => {
    const file = await readOverridesFile();
    const now = new Date().toISOString();
    const layouts = [...(file.canvasLayouts ?? [])];
    const currentLayoutId = file.canvasActiveLayoutId ?? null;
    const currentRevision = file.canvasRevision ?? 0;

    if (input.deleteLayoutId) {
      file.canvasLayouts = layouts.filter((l) => l.id !== input.deleteLayoutId);
      if (file.canvasActiveLayoutId === input.deleteLayoutId) {
        file.canvasActiveLayoutId = null;
        file.canvasActiveLayoutName = "Workspace";
      }
      file.canvasRevision = currentRevision + 1;
      await writeOverridesFile(file);
      return toCanvasState(file);
    }

    if (input.loadLayoutId) {
      const found = layouts.find((l) => l.id === input.loadLayoutId);
      if (found) {
        file.canvasPositions = { ...found.positions };
        file.canvasNotes = [...found.notes];
        file.canvasActiveLayoutId = found.id;
        file.canvasActiveLayoutName = found.name;
        file.canvasRevision = currentRevision + 1;
        await writeOverridesFile(file);
      }
      return toCanvasState(file);
    }

    // Guard against delayed autosaves clobbering a newly loaded layout
    if (
      !input.saveLayoutAs &&
      input.expectedLayoutId !== undefined &&
      input.expectedLayoutId !== currentLayoutId
    ) {
      return toCanvasState(file, true);
    }
    if (
      !input.saveLayoutAs &&
      typeof input.expectedRevision === "number" &&
      input.expectedRevision < currentRevision &&
      input.notes !== undefined
    ) {
      return toCanvasState(file, true);
    }

    if (input.positions !== undefined || input.reset) {
      file.canvasPositions = sanitizePositions(
        file.canvasPositions ?? {},
        input.positions,
        Boolean(input.reset),
      );
    }
    if (input.notes !== undefined) {
      file.canvasNotes = sanitizeNotes(input.notes);
    }

    if (input.saveLayoutAs && input.saveLayoutAs.trim()) {
      const name = input.saveLayoutAs.trim().slice(0, 64);
      const slugId =
        name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "") || `layout-${Date.now()}`;
      const existingIdx = layouts.findIndex((l) => l.id === slugId);
      const snapshotLayout: StoredCanvasLayout = {
        id: slugId,
        name,
        positions: { ...(file.canvasPositions ?? {}) },
        notes: [...(file.canvasNotes ?? [])],
        updatedAt: now,
      };
      if (existingIdx >= 0) {
        layouts[existingIdx] = snapshotLayout;
      } else {
        layouts.unshift(snapshotLayout);
      }
      file.canvasLayouts = layouts.slice(0, 20);
      file.canvasActiveLayoutId = slugId;
      file.canvasActiveLayoutName = name;
    } else if (file.canvasActiveLayoutId) {
      // Auto-sync live edits back into the active named layout too
      const idx = layouts.findIndex((l) => l.id === file.canvasActiveLayoutId);
      if (idx >= 0) {
        layouts[idx] = {
          ...layouts[idx],
          positions: { ...(file.canvasPositions ?? {}) },
          notes: [...(file.canvasNotes ?? [])],
          updatedAt: now,
        };
        file.canvasLayouts = layouts;
      }
    }

    file.canvasRevision = currentRevision + 1;
    await writeOverridesFile(file);
    return toCanvasState(file);
  });
}
