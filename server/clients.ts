import type { ClientAliasConfig } from "./config";
import type { RouteEntry } from "./parsers";

export interface ClientIdentity {
  slug: string;
  name: string;
  monogram: string;
  hidden: boolean;
}

function titleCase(slug: string): string {
  return slug
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function makeMonogram(name: string): string {
  const parts = name.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase() || "WK";
}

export function matchesPrivacyPattern(text: string, patterns: readonly string[]): boolean {
  if (!text || patterns.length === 0) return false;
  const lower = text.toLowerCase();
  return patterns.some((pat) => {
    const p = pat.trim().toLowerCase();
    return p.length > 0 && lower.includes(p);
  });
}

export function resolveClientIdentity(input: {
  rawClient?: string | null;
  cwd?: string | null;
  title?: string | null;
  routes?: readonly RouteEntry[];
  aliases?: Readonly<Record<string, ClientAliasConfig>>;
  hiddenClients?: readonly string[];
}): ClientIdentity {
  const aliases = input.aliases ?? {};
  const hiddenSet = new Set((input.hiddenClients ?? []).map((s) => s.toLowerCase()));

  const buildFromSlug = (slugInput: string): ClientIdentity => {
    const key = slugInput.trim().toLowerCase();
    const alias = aliases[key];
    if (alias) {
      const slug = alias.slug.toLowerCase();
      return {
        slug,
        name: alias.name,
        monogram: alias.monogram ?? makeMonogram(alias.name),
        hidden: hiddenSet.has(key) || hiddenSet.has(slug),
      };
    }
    if (/^\d{7,}$/.test(key)) {
      return {
        slug: "direct",
        name: "Direct Messages",
        monogram: "DM",
        hidden: hiddenSet.has("direct"),
      };
    }
    const cleanSlug = key.replace(/[^a-z0-9-]+/g, "-") || "general";
    const name = titleCase(cleanSlug);
    return {
      slug: cleanSlug,
      name,
      monogram: makeMonogram(name),
      hidden: hiddenSet.has(key) || hiddenSet.has(cleanSlug),
    };
  };

  const raw = (input.rawClient ?? "").trim();
  if (raw) {
    return buildFromSlug(raw);
  }

  // Match cwd against user-provided routes.yaml
  const cwd = (input.cwd ?? "").trim();
  if (cwd && input.routes) {
    const normCwd = cwd.replace(/^~/, "");
    for (const route of input.routes) {
      if (!route.project) continue;
      const proj = route.project.replace(/^\/Users\/[^/]+/, "").replace(/^\/home\/[^/]+/, "");
      if ((proj && normCwd.includes(proj)) || cwd.startsWith(route.project)) {
        return buildFromSlug(route.client);
      }
    }
  }

  // Check title prefix like "Acme: ..." or "[Auto-Draft] acme: ..."
  const title = (input.title ?? "").trim();
  const prefixMatch = title.match(/^(?:\[Auto-Draft\]\s*)?([a-zA-Z0-9_-]{2,24}):/);
  if (prefixMatch) {
    const prefixKey = prefixMatch[1].toLowerCase();
    if (aliases[prefixKey]) {
      return buildFromSlug(prefixKey);
    }
  }

  // Fallback to workspace basename
  if (cwd) {
    const base = cwd.replace(/\/+$/, "").split("/").pop();
    if (base && base !== "~") {
      return buildFromSlug(base);
    }
  }

  return {
    slug: "general",
    name: "Workspace",
    monogram: "WK",
    hidden: false,
  };
}
