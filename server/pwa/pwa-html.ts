import { ORIGIN_VISUALS } from "../../shared/origin-svg";

function escapeHtmlAttr(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function buildPwaManifest(): Record<string, unknown> {
  return {
    id: "/?source=pwa",
    name: "Decision Desk for Paseo",
    short_name: "Decision Desk",
    description:
      "Review drafts, unified inbox, working threads, open loops, and briefs with safe orchestrator approvals.",
    start_url: "/?source=pwa",
    scope: "/",
    display: "standalone",
    orientation: "any",
    theme_color: "#f8f7f4",
    background_color: "#f8f7f4",
    categories: ["productivity", "business"],
    icons: [
      {
        src: "/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any maskable",
      },
      {
        src: "/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any maskable",
      },
    ],
    shortcuts: [
      {
        name: "Needs you",
        short_name: "Needs",
        url: "/?section=needs-you",
        icons: [{ src: "/icon-192.png", sizes: "192x192", type: "image/png" }],
      },
      {
        name: "Inbox",
        short_name: "Inbox",
        url: "/?section=inbox",
        icons: [{ src: "/icon-192.png", sizes: "192x192", type: "image/png" }],
      },
    ],
  };
}

export function buildServiceWorkerScript(): string {
  return [
    'const STATIC_CACHE = "decision-desk-pwa-static-v2";',
    'const DATA_CACHE = "decision-desk-pwa-data-v2";',
    'const STATIC_ASSETS = ["/manifest.webmanifest", "/icon-192.png", "/icon-512.png", "/app.js"];',
    "",
    'self.addEventListener("install", (event) => {',
    "  event.waitUntil(",
    "    caches.open(STATIC_CACHE).then((cache) => cache.addAll(STATIC_ASSETS)).catch(() => {})",
    "  );",
    "  self.skipWaiting();",
    "});",
    "",
    'self.addEventListener("activate", (event) => {',
    "  event.waitUntil(",
    "    caches.keys().then((keys) =>",
    "      Promise.all(",
    "        keys",
    '          .filter((k) => k.startsWith("decision-desk-pwa-") && k !== STATIC_CACHE && k !== DATA_CACHE)',
    "          .map((k) => caches.delete(k))",
    "      )",
    "    )",
    "  );",
    "  self.clients.claim();",
    "});",
    "",
    'self.addEventListener("message", (event) => {',
    '  if (event.data && event.data.type === "PURGE_DATA_CACHE") {',
    "    event.waitUntil(caches.delete(DATA_CACHE));",
    "  }",
    "});",
    "",
    'self.addEventListener("fetch", (event) => {',
    "  const req = event.request;",
    "  const url = new URL(req.url);",
    "  if (url.origin !== self.location.origin) return;",
    "",
    '  if (req.method !== "GET") {',
    "    event.respondWith(",
    "      fetch(req).catch(() =>",
    "        new Response(",
    '          JSON.stringify({ ok: false, error: "Offline: action could not reach host." }),',
    '          { status: 503, headers: { "Content-Type": "application/json" } }',
    "        )",
    "      )",
    "    );",
    "    return;",
    "  }",
    "",
    '  if (url.pathname === "/api/snapshot") {',
    "    event.respondWith(",
    "      fetch(req)",
    "        .then((res) => {",
    '          const cc = (res.headers.get("Cache-Control") || "").toLowerCase();',
    '          if (res.status === 401 || res.status === 403 || cc.includes("no-store")) {',
    "            caches.delete(DATA_CACHE).catch(() => {});",
    "            return res;",
    "          }",
    "          if (res.ok) {",
    "            const copy = res.clone();",
    "            caches.open(DATA_CACHE).then((cache) => cache.put(req, copy)).catch(() => {});",
    "          }",
    "          return res;",
    "        })",
    "        .catch(async () => {",
    "          const cached = await caches.open(DATA_CACHE).then((c) => c.match(req));",
    "          if (cached) {",
    "            const headers = new Headers(cached.headers);",
    '            headers.set("X-Decision-Desk-Offline", "1");',
    "            return new Response(await cached.text(), { status: 200, headers });",
    "          }",
    "          return new Response(",
    '            JSON.stringify({ error: "Offline and no cached snapshot yet." }),',
    '            { status: 503, headers: { "Content-Type": "application/json" } }',
    "          );",
    "        })",
    "    );",
    "    return;",
    "  }",
    "",
    "  if (STATIC_ASSETS.includes(url.pathname)) {",
    "    event.respondWith(",
    "      fetch(req)",
    "        .then((res) => {",
    "          if (res.ok) {",
    "            const copy = res.clone();",
    "            caches.open(STATIC_CACHE).then((cache) => cache.put(req, copy)).catch(() => {});",
    "          }",
    "          return res;",
    "        })",
    "        .catch(() => caches.open(STATIC_CACHE).then((c) => c.match(req)))",
    "    );",
    "    return;",
    "  }",
    "",
    '  if (url.pathname === "/") {',
    "    event.respondWith(",
    "      fetch(req)",
    "        .then((res) => {",
    '          const cc = (res.headers.get("Cache-Control") || "").toLowerCase();',
    '          if (res.ok && !cc.includes("no-store")) {',
    "            const copy = res.clone();",
    "            caches.open(DATA_CACHE).then((cache) => cache.put(req, copy)).catch(() => {});",
    '          } else if (res.status === 401 || cc.includes("no-store")) {',
    "            caches.delete(DATA_CACHE).catch(() => {});",
    "          }",
    "          return res;",
    "        })",
    "        .catch(() => caches.open(DATA_CACHE).then((c) => c.match(req)))",
    "    );",
    "  }",
    "});",
  ].join("\n");
}

export function buildPwaLoginHtml(errorMessage?: string): string {
  const errBlock = errorMessage
    ? `<p class="err" role="alert">${escapeHtmlAttr(errorMessage)}</p>`
    : "";
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content" />
  <meta name="robots" content="noindex,nofollow" />
  <meta name="color-scheme" content="light dark" />
  <meta name="theme-color" media="(prefers-color-scheme: light)" content="#f8f7f4" />
  <meta name="theme-color" media="(prefers-color-scheme: dark)" content="#131312" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-title" content="Decision Desk" />
  <link rel="manifest" href="/manifest.webmanifest" />
  <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
  <title>Decision Desk Sign In</title>
  <style>
    :root { --bg:#f8f7f4; --card:#ffffff; --ink:#191815; --muted:#5d5951; --line:#e3dfd5; --accent:#225c44; --danger:#b42318; }
    * { box-sizing:border-box; }
    body { margin:0; min-height:100dvh; display:grid; place-items:center; padding:24px; background:var(--bg); color:var(--ink); font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif; }
    main { width:100%; max-width:400px; background:var(--card); border:1px solid var(--line); border-radius:18px; padding:24px; display:grid; gap:14px; }
    h1 { margin:0; font-size:22px; letter-spacing:-0.02em; }
    p { margin:0; color:var(--muted); font-size:15px; }
    label { display:grid; gap:6px; font-size:14px; font-weight:600; }
    input { min-height:46px; padding:10px 12px; border-radius:10px; border:1px solid var(--line); font-size:16px; color:var(--ink); background:var(--bg); }
    button { min-height:46px; border:0; border-radius:10px; background:var(--accent); color:#fff; font-size:15px; font-weight:600; cursor:pointer; }
    .err { color:var(--danger); font-weight:600; font-size:14px; }
  </style>
</head>
<body>
  <main>
    <h1>Decision Desk</h1>
    <p>Enter your companion access token from Paseo Settings > Plugins > Decision Desk > PWA.</p>
    ${errBlock}
    <form method="POST" action="/api/auth/login">
      <label>
        Access token
        <input name="token" type="password" autocomplete="current-password" required autofocus />
      </label>
      <div style="height:10px"></div>
      <button type="submit">Unlock Decision Desk</button>
    </form>
  </main>
</body>
</html>`;
}

export function buildPwaAppHtml(opts: { paseoUrl: string; authEnabled: boolean }): string {
  const safePaseoUrl = escapeHtmlAttr(opts.paseoUrl);

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content" />
  <meta name="robots" content="noindex,nofollow" />
  <meta name="color-scheme" content="light dark" />
  <meta name="theme-color" media="(prefers-color-scheme: light)" content="#f8f7f4" />
  <meta name="theme-color" media="(prefers-color-scheme: dark)" content="#131312" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-status-bar-style" content="default" />
  <meta name="apple-mobile-web-app-title" content="Decision Desk" />
  <link rel="manifest" href="/manifest.webmanifest" />
  <link rel="icon" type="image/png" sizes="192x192" href="/icon-192.png" />
  <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
  <title>Decision Desk</title>
  <style>
    :root {
      --bg: #f8f7f4;
      --surface: #ffffff;
      --surface2: #f1efe9;
      --ink: #191815;
      --muted: #5d5951;
      --line: #e3dfd5;
      --accent: #225c44;
      --accent-ink: #ffffff;
      --warn: #8a5300;
      --warn-bg: #fff5e5;
      --danger: #b42318;
      --danger-bg: #feeceb;
      --ok: #1f6b47;
      --ok-bg: #eaf6ef;
      --radius: 14px;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #131312;
        --surface: #1b1b19;
        --surface2: #242421;
        --ink: #efeee9;
        --muted: #b0aca2;
        --line: #2f2f2b;
        --accent: #3d9970;
        --accent-ink: #0c1712;
        --warn: #f4b740;
        --warn-bg: #2a2112;
        --danger: #ff7a70;
        --danger-bg: #2e1716;
        --ok: #59c18e;
        --ok-bg: #14271e;
      }
    }
    * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
    html, body {
      margin: 0;
      padding: 0;
      min-height: 100dvh;
      background: var(--bg);
      color: var(--ink);
      font: 16px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      -webkit-text-size-adjust: 100%;
      overscroll-behavior: none;
      overflow-x: hidden;
    }
    button, input, textarea, select {
      font: inherit;
      color: inherit;
    }
    input, textarea, select {
      font-size: 16px;
    }
    button, a, [role="button"], .tab, .row {
      touch-action: manipulation;
      user-select: none;
      -webkit-user-select: none;
      -webkit-touch-callout: none;
      transition: transform 120ms cubic-bezier(0.23, 1, 0.32, 1);
    }
    button:active:not(:disabled), .btn:active, .tab:active, .row:active {
      transform: scale(0.97);
    }
    .draft-box, .card {
      overscroll-behavior: contain;
    }
    .app {
      max-width: 1260px;
      margin: 0 auto;
      padding: calc(14px + env(safe-area-inset-top)) 16px calc(104px + env(safe-area-inset-bottom));
      display: grid;
      gap: 14px;
    }
    .topbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
    }
    .brand img {
      width: 34px;
      height: 34px;
      border-radius: 9px;
      border: 1px solid var(--line);
    }
    h1 {
      margin: 0;
      font-size: 22px;
      line-height: 1.2;
      letter-spacing: -0.02em;
    }
    .top-actions {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .btn {
      min-height: 44px;
      padding: 0 14px;
      border-radius: 10px;
      border: 1px solid var(--line);
      background: var(--surface);
      color: var(--ink);
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      text-decoration: none;
    }
    .btn:disabled { opacity: 0.52; cursor: not-allowed; }
    .btn-primary {
      background: var(--accent);
      border-color: var(--accent);
      color: var(--accent-ink);
    }
    .banner {
      padding: 10px 14px;
      border-radius: 12px;
      border: 1px solid var(--warn);
      background: var(--warn-bg);
      color: var(--warn);
      font-size: 14px;
      font-weight: 600;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .tabs {
      display: flex;
      gap: 8px;
      overflow-x: auto;
      padding-bottom: 2px;
      scrollbar-width: none;
    }
    .tabs::-webkit-scrollbar { display: none; }
    .tab {
      min-height: 44px;
      padding: 0 14px;
      border-radius: 999px;
      border: 1px solid var(--line);
      background: var(--surface);
      color: var(--ink);
      font-size: 14px;
      font-weight: 600;
      white-space: nowrap;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 7px;
      flex: 0 0 auto;
    }
    .tab[aria-selected="true"] {
      background: var(--accent);
      border-color: var(--accent);
      color: var(--accent-ink);
    }
    .count {
      font-size: 12px;
      padding: 1px 7px;
      border-radius: 999px;
      background: rgba(128,128,128,0.16);
    }
    .tab[aria-selected="true"] .count {
      background: rgba(0,0,0,0.24);
      color: var(--accent-ink);
    }
    .filters {
      display: flex;
      gap: 8px;
      flex-wrap: wrap;
      align-items: center;
    }
    .search {
      flex: 1 1 220px;
      min-height: 44px;
      padding: 0 14px;
      border-radius: 11px;
      border: 1px solid var(--line);
      background: var(--surface);
      font-size: 16px;
    }
    .select {
      min-height: 44px;
      padding: 0 12px;
      border-radius: 11px;
      border: 1px solid var(--line);
      background: var(--surface);
      font-size: 15px;
      max-width: 100%;
    }
    .layout {
      display: grid;
      grid-template-columns: 1fr;
      gap: 16px;
      align-items: start;
    }
    .back-btn {
      margin-bottom: 4px;
      width: fit-content;
    }
    @media (max-width: 919px) {
      .layout[data-mobile-pane="queue"] #detailPane { display: none; }
      .layout[data-mobile-pane="detail"] #queuePane { display: none; }
      body[data-mobile-pane="queue"] .mobile-bar { display: none !important; }
    }
    @media (min-width: 920px) {
      .app { padding: 24px 28px 48px; }
      .layout { grid-template-columns: minmax(300px, 370px) minmax(0, 1fr); gap: 20px; }
      .mobile-bar { display: none !important; }
      .back-btn { display: none !important; }
    }
    .queue {
      display: grid;
      gap: 8px;
    }
    .row {
      width: 100%;
      text-align: left;
      padding: 13px 14px;
      border-radius: var(--radius);
      border: 1px solid var(--line);
      background: var(--surface);
      cursor: pointer;
      display: grid;
      gap: 4px;
      min-height: 60px;
    }
    .row[aria-current="true"] {
      border-color: var(--accent);
      box-shadow: 0 0 0 1px var(--accent);
    }
    .row-top {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      font-size: 13px;
      color: var(--muted);
      font-weight: 600;
    }
    .row-title {
      font-size: 16px;
      font-weight: 600;
      color: var(--ink);
      overflow: hidden;
      text-overflow: ellipsis;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
    }
    .card {
      background: var(--surface);
      border: 1px solid var(--line);
      border-radius: 18px;
      padding: 18px;
      display: grid;
      gap: 14px;
    }
    .pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 4px 10px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 700;
      background: var(--surface2);
      color: var(--ink);
      width: fit-content;
    }
    .pill-ok { background: var(--ok-bg); color: var(--ok); }
    .pill-warn { background: var(--warn-bg); color: var(--warn); }
    .pill-danger { background: var(--danger-bg); color: var(--danger); }
    .card h2 { margin: 0; font-size: 20px; line-height: 1.3; letter-spacing: -0.015em; }
    .muted { color: var(--muted); font-size: 15px; margin: 0; }
    .draft-box {
      padding: 14px;
      border-radius: 12px;
      background: var(--surface2);
      border: 1px solid var(--line);
      white-space: pre-wrap;
      word-break: break-word;
      font-size: 16px;
      line-height: 1.5;
    }
    .actions {
      display: flex;
      gap: 8px;
      flex-wrap: wrap;
    }
    .mobile-bar {
      position: fixed;
      left: 0;
      right: 0;
      bottom: 0;
      z-index: 30;
      background: var(--surface);
      border-top: 1px solid var(--line);
      padding: 10px 14px calc(12px + env(safe-area-inset-bottom));
      display: grid;
      grid-template-columns: 1.4fr 1fr 1fr;
      gap: 8px;
    }
    .toast {
      position: fixed;
      top: calc(14px + env(safe-area-inset-top));
      right: 14px;
      z-index: 60;
      background: var(--ink);
      color: var(--bg);
      padding: 11px 15px;
      border-radius: 12px;
      font-size: 14px;
      font-weight: 600;
      max-width: 340px;
      box-shadow: 0 8px 24px rgba(0,0,0,0.2);
    }
    dialog {
      width: min(560px, calc(100vw - 24px));
      border: 1px solid var(--line);
      border-radius: 18px;
      background: var(--surface);
      color: var(--ink);
      padding: 20px;
      box-shadow: 0 20px 60px rgba(0,0,0,0.22);
    }
    dialog::backdrop { background: rgba(20,20,18,0.34); }
    .modal-body { display: grid; gap: 12px; }
    .modal-body h3 { margin: 0; font-size: 18px; }
    .modal-body label { display: grid; gap: 6px; font-size: 14px; font-weight: 600; }
    .modal-body textarea, .modal-body input[type="text"] {
      width: 100%;
      padding: 11px 12px;
      border-radius: 10px;
      border: 1px solid var(--line);
      background: var(--bg);
      font-size: 16px;
    }
    .modal-body textarea { min-height: 130px; resize: vertical; }
    .empty {
      padding: 26px 18px;
      border-radius: var(--radius);
      border: 1px dashed var(--line);
      text-align: center;
      color: var(--muted);
    }
    .origin-strip {
      display: inline-flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 4px;
      vertical-align: middle;
    }
    .origin-cluster {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      padding: 2px 5px;
      border-radius: 7px;
      background: var(--surface2);
      border: 1px solid var(--line);
    }
    .origin-chip {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 7px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 600;
      border: 1px solid var(--line);
      background: var(--surface2);
      color: var(--ink);
    }
    .origin-chip svg, .origin-cluster svg, .origin-draft svg {
      width: 13px;
      height: 13px;
      display: block;
      flex: 0 0 auto;
    }
    .origin-draft {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      padding: 2px 6px;
      border-radius: 7px;
      font-size: 10px;
      font-weight: 700;
      background: var(--accent-soft);
      color: var(--accent);
    }
    .hidden { display: none !important; }
  </style>
</head>
<body data-auth-enabled="${opts.authEnabled ? "1" : "0"}">
  <div class="app">
    <header class="topbar">
      <div class="brand">
        <img src="/icon-192.png" alt="Decision Desk icon" width="34" height="34" />
        <h1 id="heading">Decision Desk</h1>
      </div>
      <div class="top-actions">
        <button id="installBtn" class="btn hidden" type="button">Install app</button>
        ${safePaseoUrl ? `<a class="btn" href="${safePaseoUrl}" target="_blank" rel="noopener noreferrer">Open Paseo</a>` : ""}
        <button id="startTaskBtn" class="btn btn-primary" type="button">Start task</button>
        <button id="syncBtn" class="btn" type="button">Sync</button>
        ${opts.authEnabled ? `<button id="logoutBtn" class="btn" type="button">Lock</button>` : ""}
      </div>
    </header>

    <div id="offlineBanner" class="banner hidden" role="status">
      <span id="offlineText">Showing cached snapshot offline. Actions resume when reconnected.</span>
      <button id="retryBtn" class="btn" type="button">Retry</button>
    </div>

    <nav class="tabs" role="tablist" aria-label="Decision Desk sections" id="tabs"></nav>

    <section class="filters" aria-label="Search and client filter">
      <input id="searchInput" class="search" type="search" placeholder="Search threads, clients, drafts..." aria-label="Search Decision Desk" />
      <select id="clientSelect" class="select" aria-label="Filter by client">
        <option value="all">All clients</option>
      </select>
    </section>

    <main class="layout" id="mainLayout" data-mobile-pane="detail">
      <section class="queue" id="queuePane" aria-label="Item queue"></section>
      <section id="detailPane" aria-label="Selected item details"></section>
    </main>
  </div>

  <div id="mobileBar" class="mobile-bar hidden" aria-label="Quick actions"></div>
  <div id="toast" class="toast hidden" role="status" aria-live="polite"></div>

  <dialog id="relayDialog">
    <form method="dialog" class="modal-body" id="relayForm">
      <h3 id="relayTitle">Confirm action</h3>
      <p id="relaySubtitle" class="muted"></p>
      <div id="relayModeRow" class="actions hidden"></div>
      <label id="relayDraftWrap" class="hidden">
        Draft text
        <textarea id="relayDraftInput"></textarea>
      </label>
      <label>
        Note for orchestrator (optional)
        <input id="relayNoteInput" type="text" placeholder="Add quick context..." />
      </label>
      <div class="actions" style="justify-content:flex-end;">
        <button id="relayCancelBtn" class="btn" type="button">Cancel</button>
        <button id="relaySubmitBtn" class="btn btn-primary" type="submit">Send to orchestrator</button>
      </div>
    </form>
  </dialog>

  <script src="/app.js" defer></script>
</body>
</html>`;
}

export function buildPwaAppScript(): string {
  const originMetaJson = JSON.stringify(
    Object.fromEntries(
      Object.entries(ORIGIN_VISUALS).map(([k, v]) => [k, { label: v.label, svg: v.svg }]),
    ),
  );
  return (
    `const ORIGIN_META = ${originMetaJson};\n` +
    String.raw`(function () {
  const AUTH_ENABLED = document.body.getAttribute("data-auth-enabled") === "1";
  const ORIGIN_ORDER = ["gmail", "whatsapp", "slack", "imessage", "calendar", "paseo", "open-loop"];
  function normOrigin(raw) {
    const v = String(raw || "").trim().toLowerCase();
    if (!v) return null;
    if (v === "gmail" || v === "email" || v === "mail") return "gmail";
    if (v === "whatsapp" || v === "wa") return "whatsapp";
    if (v === "slack") return "slack";
    if (v === "imessage" || v === "imsg" || v === "sms") return "imessage";
    if (v === "calendar" || v === "cal") return "calendar";
    if (v === "paseo" || v === "agent") return "paseo";
    if (v === "open-loop" || v === "loop") return "open-loop";
    return null;
  }
  function makeSvgNode(kind) {
    const meta = ORIGIN_META[kind];
    if (!meta) return null;
    const holder = document.createElement("span");
    holder.innerHTML = meta.svg;
    return holder.firstElementChild;
  }
  function makeOriginStrip(entry, labeled) {
    const found = new Set();
    let hasDraft = false;
    if (entry.kind === "item") {
      const it = entry.data;
      for (const o of it.origins || []) {
        const m = normOrigin(o);
        if (m) found.add(m);
      }
      for (const raw of [it.draftChannel, it.trackedChannel, it.loopSource]) {
        const m = normOrigin(raw);
        if (m) found.add(m);
      }
      if (it.agentId) found.add("paseo");
      if (it.loopId) found.add("open-loop");
      hasDraft = Boolean(it.draft);
    } else if (entry.kind === "inbox") {
      const msg = entry.data;
      const m = normOrigin(msg.channel);
      if (m) found.add(m);
      if (msg.linkedAgentId) found.add("paseo");
      hasDraft = Boolean(msg.draft);
    }
    const places = ORIGIN_ORDER.filter((k) => found.has(k));
    if (places.length === 0 && !hasDraft) return null;
    const wrap = document.createElement("span");
    wrap.className = "origin-strip";
    wrap.title = places.map((k) => ORIGIN_META[k].label).concat(hasDraft ? ["Draft ready"] : []).join(" + ");
    if (labeled) {
      for (const k of places) {
        const chip = document.createElement("span");
        chip.className = "origin-chip";
        const svg = makeSvgNode(k);
        if (svg) chip.appendChild(svg);
        const txt = document.createElement("span");
        txt.textContent = ORIGIN_META[k].label;
        chip.appendChild(txt);
        wrap.appendChild(chip);
      }
      if (hasDraft) {
        const chip = document.createElement("span");
        chip.className = "origin-draft";
        const svg = makeSvgNode("draft");
        if (svg) chip.appendChild(svg);
        const txt = document.createElement("span");
        txt.textContent = "Draft ready";
        chip.appendChild(txt);
        wrap.appendChild(chip);
      }
      return wrap;
    }
    if (places.length > 0) {
      const cluster = document.createElement("span");
      cluster.className = "origin-cluster";
      for (const k of places.slice(0, 3)) {
        const svg = makeSvgNode(k);
        if (svg) cluster.appendChild(svg);
      }
      wrap.appendChild(cluster);
    }
    if (hasDraft) {
      const badge = document.createElement("span");
      badge.className = "origin-draft";
      const svg = makeSvgNode("draft");
      if (svg) badge.appendChild(svg);
      const txt = document.createElement("span");
      txt.textContent = "Draft";
      badge.appendChild(txt);
      wrap.appendChild(badge);
    }
    return wrap;
  }
  const params = new URLSearchParams(location.search);
  const state = {
    snapshot: null,
    section: params.get("section") || "needs-you",
    client: "all",
    query: "",
    selectedId: null,
    mobilePane: "queue",
    lastFocusedRowId: null,
    offline: false,
    handedOff: {},
    pendingRelay: null,
    submittingRelay: false,
    relayRequestSeq: 0,
    deferredInstall: null,
  };

  const els = {
    heading: document.getElementById("heading"),
    tabs: document.getElementById("tabs"),
    search: document.getElementById("searchInput"),
    client: document.getElementById("clientSelect"),
    layout: document.getElementById("mainLayout"),
    queue: document.getElementById("queuePane"),
    detail: document.getElementById("detailPane"),
    mobileBar: document.getElementById("mobileBar"),
    offlineBanner: document.getElementById("offlineBanner"),
    offlineText: document.getElementById("offlineText"),
    retryBtn: document.getElementById("retryBtn"),
    syncBtn: document.getElementById("syncBtn"),
    startTaskBtn: document.getElementById("startTaskBtn"),
    installBtn: document.getElementById("installBtn"),
    logoutBtn: document.getElementById("logoutBtn"),
    toast: document.getElementById("toast"),
    dialog: document.getElementById("relayDialog"),
    relayForm: document.getElementById("relayForm"),
    relayTitle: document.getElementById("relayTitle"),
    relaySubtitle: document.getElementById("relaySubtitle"),
    relayModeRow: document.getElementById("relayModeRow"),
    relayDraftWrap: document.getElementById("relayDraftWrap"),
    relayDraftInput: document.getElementById("relayDraftInput"),
    relayNoteInput: document.getElementById("relayNoteInput"),
    relayCancelBtn: document.getElementById("relayCancelBtn"),
    relaySubmitBtn: document.getElementById("relaySubmitBtn"),
  };

  let toastTimer = null;
  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.add("hidden"), 3000);
  }

  function purgeSwDataCache() {
    if (navigator.serviceWorker && navigator.serviceWorker.controller) {
      navigator.serviceWorker.controller.postMessage({ type: "PURGE_DATA_CACHE" });
    }
  }

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    state.deferredInstall = e;
    els.installBtn.classList.remove("hidden");
  });

  els.installBtn.addEventListener("click", async () => {
    if (!state.deferredInstall) return;
    state.deferredInstall.prompt();
    await state.deferredInstall.userChoice.catch(() => {});
    state.deferredInstall = null;
    els.installBtn.classList.add("hidden");
  });

  if (els.logoutBtn && AUTH_ENABLED) {
    els.logoutBtn.addEventListener("click", async () => {
      purgeSwDataCache();
      await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" }).catch(() => {});
      location.reload();
    });
  }

  window.addEventListener("online", () => {
    if (window.matchMedia) {
    const mq = window.matchMedia("(max-width: 919px)");
    const onBreakpointChange = () => {
      if (!state.snapshot) return;
      els.layout.setAttribute("data-mobile-pane", state.mobilePane);
      document.body.setAttribute("data-mobile-pane", state.mobilePane);
      const entries = currentEntries();
      const active = entries.find((e) => e.id === state.selectedId) || entries[0] || null;
      renderDetail(active, false);
    };
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", onBreakpointChange);
    } else if (typeof mq.addListener === "function") {
      mq.addListener(onBreakpointChange);
    }
  }

  fetchSnapshot();
  });
  window.addEventListener("offline", () => {
    state.offline = true;
    renderOfflineBanner();
  });

  function isNarrowViewport() {
    return window.innerWidth < 920;
  }

  function versionSigForItem(it) {
    return (it.draftId || "") + "|" + (it.timestamp || "") + "|" + (it.draft ? String(it.draft.length) : "0");
  }

  function versionSigForInbox(m) {
    return ((m.draft && m.draft.id) || "") + "|" + (m.receivedAt || "") + "|" + (m.draft && m.draft.bodyText ? String(m.draft.bodyText.length) : "0");
  }

  function suppressionKeysForItem(it) {
    const ver = versionSigForItem(it);
    const keys = [it.id + "@" + ver];
    if (it.draftId) keys.push("draft:" + it.draftId);
    if (it.sourceAccount && it.sourceThreadId && it.draftId) {
      keys.push("thread-draft:" + it.sourceAccount + ":" + it.sourceThreadId + ":" + it.draftId);
    } else if (it.sourceAccount && it.sourceThreadId) {
      keys.push("thread-ts:" + it.sourceAccount + ":" + it.sourceThreadId + ":" + (it.timestamp || ""));
    }
    return keys;
  }

  function suppressionKeysForInbox(m) {
    const ver = versionSigForInbox(m);
    const keys = [m.id + "@" + ver];
    if (m.draft && m.draft.id) keys.push("draft:" + m.draft.id);
    if (m.account && m.threadId && m.draft && m.draft.id) {
      keys.push("thread-draft:" + m.account + ":" + m.threadId + ":" + m.draft.id);
    } else if (m.account && m.threadId) {
      keys.push("thread-ts:" + m.account + ":" + m.threadId + ":" + (m.receivedAt || ""));
    }
    return keys;
  }

  function pruneExpiredSuppressions() {
    const now = Date.now();
    for (const k of Object.keys(state.handedOff)) {
      if (state.handedOff[k] <= now) delete state.handedOff[k];
    }
  }

  function isSuppressed(keys) {
    const now = Date.now();
    return keys.some((k) => (state.handedOff[k] || 0) > now);
  }

  function recordSuppression(cfg) {
    const expiresAt = Date.now() + 120000;
    if (cfg.itemId && cfg.versionSig) state.handedOff[cfg.itemId + "@" + cfg.versionSig] = expiresAt;
    if (cfg.draftId) state.handedOff["draft:" + cfg.draftId] = expiresAt;
    if (cfg.account && cfg.threadId && cfg.draftId) {
      state.handedOff["thread-draft:" + cfg.account + ":" + cfg.threadId + ":" + cfg.draftId] = expiresAt;
    } else if (cfg.account && cfg.threadId && cfg.timestamp) {
      state.handedOff["thread-ts:" + cfg.account + ":" + cfg.threadId + ":" + cfg.timestamp] = expiresAt;
    }
  }

  function renderOfflineBanner() {
    const isStale = state.offline || Boolean(state.snapshot && state.snapshot.stale);
    els.offlineBanner.classList.toggle("hidden", !isStale);
    if (isStale) {
      els.offlineText.textContent = state.offline
        ? "Showing cached snapshot offline. Actions pause until reconnected."
        : "Showing cached snapshot while refreshing.";
    }
  }

  async function fetchSnapshot() {
    try {
      const res = await fetch("/api/snapshot", { credentials: "same-origin" });
      if (res.status === 401) {
        purgeSwDataCache();
        location.reload();
        return;
      }
      if (!res.ok) throw new Error("Host unavailable");
      state.offline = res.headers.get("X-Decision-Desk-Offline") === "1";
      state.snapshot = await res.json();
      pruneExpiredSuppressions();
      render();
    } catch {
      state.offline = true;
      renderOfflineBanner();
      if (!state.snapshot) {
        els.queue.innerHTML = "";
        const empty = document.createElement("div");
        empty.className = "empty";
        empty.textContent = "Could not load Decision Desk snapshot. Check connection and retry.";
        els.queue.appendChild(empty);
      }
    }
  }

  function matchesFilters(text, clientSlug) {
    if (state.client !== "all" && clientSlug !== state.client) return false;
    const q = state.query.trim().toLowerCase();
    if (!q) return true;
    return text.toLowerCase().includes(q);
  }

  function currentEntries() {
    const snap = state.snapshot;
    if (!snap) return [];
    if (state.section === "inbox") {
      return (snap.inboxMessages || [])
        .filter((m) => (m.bucket !== "fyi" || Boolean(m.draft)) && !isSuppressed(suppressionKeysForInbox(m)))
        .filter((m) =>
          matchesFilters(
            m.clientName + " " + m.fromName + " " + m.subject + " " + m.snippet,
            m.clientSlug
          )
        )
        .map((m) => ({ kind: "inbox", id: m.id, data: m }));
    }
    if (state.section === "calendar") {
      return (snap.calendarProposals || [])
        .filter((p) =>
          matchesFilters(
            p.clientName + " " + p.title + " " + p.summary + " " + (p.proposedTime || ""),
            p.clientSlug
          )
        )
        .map((p) => ({ kind: "calendar", id: p.id, data: p }));
    }
    if (state.section === "briefs") {
      return (snap.briefs || [])
        .filter((b) =>
          matchesFilters(
            b.title + " " + (b.headline || "") + " " + (b.bullets || []).join(" "),
            "general"
          )
        )
        .map((b) => ({ kind: "brief", id: b.id, data: b }));
    }
    const items = (snap.items || []).filter((i) => !isSuppressed(suppressionKeysForItem(i)));
    const bucketFiltered = items.filter((i) => {
      if (state.section === "needs-you") return i.bucket === "needs-you";
      if (state.section === "working") return i.bucket === "working";
      if (state.section === "waiting") return i.bucket === "waiting" || i.bucket === "parked";
      if (state.section === "open-loops") return Boolean(i.loopId);
      return true;
    });
    return bucketFiltered
      .filter((i) =>
        matchesFilters(
          i.clientName + " " + i.title + " " + i.refresher + " " + (i.draft || ""),
          i.clientSlug
        )
      )
      .map((i) => ({ kind: "item", id: i.id, data: i }));
  }

  function openRelayModal(cfg) {
    if (state.offline) {
      showToast("Offline: reconnect before relaying actions.");
      return;
    }
    if (state.submittingRelay) return;
    state.pendingRelay = Object.assign({}, cfg);
    els.relayTitle.textContent = cfg.heading;
    els.relaySubtitle.textContent = cfg.subtitle;
    els.relayNoteInput.value = cfg.defaultNote || "";
    els.relayDraftWrap.classList.toggle("hidden", !cfg.showDraft);
    els.relayDraftInput.value = cfg.draft || "";

    els.relayModeRow.innerHTML = "";
    if (cfg.modes && cfg.modes.length > 0) {
      els.relayModeRow.classList.remove("hidden");
      for (const m of cfg.modes) {
        const btn = document.createElement("button");
        btn.type = "button";
        const isSel =
          state.pendingRelay.action === m.action &&
          state.pendingRelay.disposition === m.disposition;
        btn.className = "btn" + (isSel ? " btn-primary" : "");
        btn.textContent = m.label;
        btn.addEventListener("click", () => {
          if (state.submittingRelay) return;
          state.pendingRelay.action = m.action;
          state.pendingRelay.disposition = m.disposition;
          for (const child of els.relayModeRow.children) {
            child.classList.toggle("btn-primary", child === btn);
          }
        });
        els.relayModeRow.appendChild(btn);
      }
    } else {
      els.relayModeRow.classList.add("hidden");
    }
    els.relayCancelBtn.disabled = false;
    els.relaySubmitBtn.disabled = false;
    els.dialog.showModal();
  }

  els.dialog.addEventListener("cancel", (e) => {
    if (state.submittingRelay) {
      e.preventDefault();
    } else {
      state.pendingRelay = null;
    }
  });

  els.dialog.addEventListener("close", () => {
    if (!state.submittingRelay) {
      state.pendingRelay = null;
    }
  });

  els.relayCancelBtn.addEventListener("click", () => {
    if (state.submittingRelay) return;
    state.pendingRelay = null;
    els.dialog.close();
  });

  els.relayForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const cfg = state.pendingRelay;
    if (!cfg || state.submittingRelay) return;
    state.submittingRelay = true;
    const reqId = ++state.relayRequestSeq;
    els.relaySubmitBtn.disabled = true;
    els.relayCancelBtn.disabled = true;
    try {
      const payload = {
        action: cfg.action,
        itemId: cfg.itemId,
        clientName: cfg.clientName,
        clientSlug: cfg.clientSlug,
        title: cfg.title,
        note: els.relayNoteInput.value.trim() || undefined,
        editedDraft: cfg.showDraft ? els.relayDraftInput.value : undefined,
        account: cfg.account || undefined,
        threadId: cfg.threadId || undefined,
        draftId: cfg.draftId || undefined,
        agentId: cfg.agentId || undefined,
        channel: cfg.channel || undefined,
        disposition: cfg.disposition || undefined,
        relatedIds: cfg.relatedIds || undefined,
        loopId: cfg.loopId || undefined,
        trackedKey: cfg.trackedKey || undefined,
      };
      const res = await fetch("/api/relay", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "Relay failed");
      recordSuppression(cfg);
      if (reqId === state.relayRequestSeq) {
        if (isNarrowViewport()) {
          state.mobilePane = "queue";
        }
        state.pendingRelay = null;
        els.dialog.close();
      }
      showToast("Relayed to " + (json.orchestratorName || "orchestrator"));
      render();
      setTimeout(fetchSnapshot, 2200);
    } catch (err) {
      showToast(err && err.message ? err.message : "Could not relay action");
    } finally {
      if (reqId === state.relayRequestSeq) {
        state.submittingRelay = false;
        els.relaySubmitBtn.disabled = false;
        els.relayCancelBtn.disabled = false;
      }
    }
  });

  function makeBtn(label, cls, onClick, disabled) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn " + (cls || "");
    b.textContent = label;
    b.disabled = Boolean(disabled);
    b.addEventListener("click", onClick);
    return b;
  }

  function renderDetail(entry, shouldFocusHeading) {
    els.detail.innerHTML = "";
    els.mobileBar.innerHTML = "";
    els.mobileBar.classList.add("hidden");

    if (isNarrowViewport()) {
      const backBtn = makeBtn("Back to queue", "back-btn", () => {
        state.mobilePane = "queue";
        render();
        const rowEl = state.lastFocusedRowId
          ? els.queue.querySelector('[data-entry-id="' + CSS.escape(state.lastFocusedRowId) + '"]')
          : null;
        if (rowEl && typeof rowEl.focus === "function") rowEl.focus();
      });
      els.detail.appendChild(backBtn);
    }

    if (!entry) {
      const empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = "All clear in this view.";
      els.detail.appendChild(empty);
      return;
    }

    const card = document.createElement("article");
    card.className = "card";
    let headingEl = null;

    if (entry.kind === "item") {
      const it = entry.data;
      const isWorking = it.bucket === "working" || it.agentStatus === "running";
      const pill = document.createElement("span");
      pill.className =
        "pill " + (isWorking ? "pill-ok" : it.overdue ? "pill-danger" : "pill-warn");
      pill.textContent =
        it.clientName + " · " + (isWorking ? "Working" : it.draft ? "Draft ready" : it.bucket);
      card.appendChild(pill);

      headingEl = document.createElement("h2");
      headingEl.tabIndex = -1;
      headingEl.textContent = it.title;
      card.appendChild(headingEl);

      const originsEl = makeOriginStrip(entry, true);
      if (originsEl) card.appendChild(originsEl);

      const metaBits = [it.who, it.stateLabel, it.linkedAgentTitle ? "Agent: " + it.linkedAgentTitle : null].filter(Boolean);
      if (metaBits.length > 0) {
        const meta = document.createElement("p");
        meta.className = "muted";
        meta.style.fontWeight = "600";
        meta.textContent = metaBits.join(" · ");
        card.appendChild(meta);
      }

      const bodyAsk = it.ask || it.refresher;
      if (bodyAsk && bodyAsk !== it.title) {
        const p = document.createElement("p");
        p.className = "muted";
        p.textContent = bodyAsk;
        card.appendChild(p);
      }

      const nextAction = it.suggestedAction || it.question;
      if (!isWorking && nextAction) {
        const act = document.createElement("p");
        act.style.fontWeight = "600";
        act.textContent = "Next: " + nextAction;
        card.appendChild(act);
      }

      if (it.draft) {
        const box = document.createElement("div");
        box.className = "draft-box";
        box.textContent = it.draft;
        card.appendChild(box);
      }

      const actions = document.createElement("div");
      actions.className = "actions";
      const approveFn = () =>
        openRelayModal({
          heading: it.draft ? "Approve & send draft" : "Approve decision",
          subtitle: it.clientName + ": " + it.title,
          action: it.draft ? "approve_wait" : "approve",
          itemId: it.id,
          clientName: it.clientName,
          clientSlug: it.clientSlug,
          title: it.title,
          draft: it.draft,
          account: it.sourceAccount,
          threadId: it.sourceThreadId,
          draftId: it.draftId,
          agentId: it.agentId,
          channel: it.draftChannel || it.trackedChannel,
          relatedIds: it.dedupeKeys,
          loopId: it.loopId,
          trackedKey: it.trackedKey,
          versionSig: versionSigForItem(it),
          timestamp: it.timestamp,
          showDraft: false,
          modes: it.draft
            ? [
                { label: "Send & track reply", action: "approve_wait" },
                { label: "Send & archive", action: "approve_close" },
              ]
            : [],
        });
      const editFn = () =>
        openRelayModal({
          heading: "Edit draft or queue note",
          subtitle: it.clientName + ": " + it.title,
          action: "edit",
          itemId: it.id,
          clientName: it.clientName,
          clientSlug: it.clientSlug,
          title: it.title,
          draft: it.draft || "",
          account: it.sourceAccount,
          threadId: it.sourceThreadId,
          draftId: it.draftId,
          agentId: it.agentId,
          versionSig: versionSigForItem(it),
          timestamp: it.timestamp,
          showDraft: true,
        });
      const dismissFn = () =>
        openRelayModal({
          heading: it.sourceAccount && it.sourceThreadId ? "Archive email" : "Dismiss item",
          subtitle: it.clientName + ": " + it.title,
          action: it.sourceAccount && it.sourceThreadId ? "archive_email" : "dismiss",
          disposition: it.sourceAccount && it.sourceThreadId ? "waiting" : undefined,
          itemId: it.id,
          clientName: it.clientName,
          clientSlug: it.clientSlug,
          title: it.title,
          account: it.sourceAccount,
          threadId: it.sourceThreadId,
          agentId: it.agentId,
          relatedIds: it.dedupeKeys,
          loopId: it.loopId,
          trackedKey: it.trackedKey,
          versionSig: versionSigForItem(it),
          timestamp: it.timestamp,
          showDraft: false,
          modes:
            it.sourceAccount && it.sourceThreadId
              ? [
                  { label: "Archive & track reply", action: "archive_email", disposition: "waiting" },
                  { label: "Done", action: "archive_email", disposition: "done" },
                  { label: "Dismiss", action: "archive_email", disposition: "dismiss" },
                ]
              : [],
        });

      actions.appendChild(
        makeBtn(
          isWorking ? "Working..." : it.draft ? "Approve & send" : "Approve",
          "btn-primary",
          approveFn,
          isWorking || state.offline
        )
      );
      actions.appendChild(makeBtn("Edit", "", editFn, state.offline));
      actions.appendChild(
        makeBtn(
          it.sourceAccount && it.sourceThreadId ? "Archive email" : "Dismiss",
          "",
          dismissFn,
          state.offline
        )
      );
      card.appendChild(actions);

      if (state.section === "needs-you" && (!isNarrowViewport() || state.mobilePane === "detail")) {
        els.mobileBar.classList.remove("hidden");
        els.mobileBar.appendChild(
          makeBtn(isWorking ? "Working..." : "Approve", "btn-primary", approveFn, isWorking || state.offline)
        );
        els.mobileBar.appendChild(makeBtn("Edit", "", editFn, state.offline));
        els.mobileBar.appendChild(
          makeBtn(it.sourceAccount ? "Archive" : "Dismiss", "", dismissFn, state.offline)
        );
      }
    } else if (entry.kind === "inbox") {
      const m = entry.data;
      const pill = document.createElement("span");
      pill.className = "pill " + (m.draft ? "pill-ok" : "pill-warn");
      pill.textContent = m.clientName + " · " + m.channel + (m.draft ? " · Draft ready" : "");
      card.appendChild(pill);

      headingEl = document.createElement("h2");
      headingEl.tabIndex = -1;
      headingEl.textContent = m.subject;
      card.appendChild(headingEl);

      const meta = document.createElement("p");
      meta.className = "muted";
      meta.textContent = "From " + m.fromName + (m.fromAddress ? " (" + m.fromAddress + ")" : "");
      card.appendChild(meta);

      if (m.draft && m.draft.bodyText) {
        const box = document.createElement("div");
        box.className = "draft-box";
        box.textContent = "Staged outgoing draft:\n\n" + m.draft.bodyText;
        card.appendChild(box);
      }

      const body = document.createElement("div");
      body.className = "draft-box";
      body.textContent = m.bodyText || m.snippet || "";
      card.appendChild(body);

      const actions = document.createElement("div");
      actions.className = "actions";
      const primaryFn = () =>
        m.draft
          ? openRelayModal({
              heading: "Approve & send draft",
              subtitle: m.clientName + ": " + m.subject,
              action: "approve_wait",
              itemId: m.id,
              clientName: m.clientName,
              clientSlug: m.clientSlug,
              title: m.subject,
              draft: m.draft.bodyText,
              account: m.account,
              threadId: m.threadId,
              draftId: m.draft.id,
              channel: m.channel,
              versionSig: versionSigForInbox(m),
              timestamp: m.receivedAt,
              showDraft: false,
              modes: [
                { label: "Send & track reply", action: "approve_wait" },
                { label: "Send & archive", action: "approve_close" },
              ],
            })
          : openRelayModal({
              heading: "Start task from message",
              subtitle: m.clientName + ": " + m.subject,
              action: "start_task",
              itemId: m.id,
              clientName: m.clientName,
              clientSlug: m.clientSlug,
              title: m.subject,
              account: m.account,
              threadId: m.threadId,
              channel: m.channel,
              defaultNote: "Handle incoming " + m.channel + " from " + m.fromName,
              showDraft: false,
            });
      const archiveFn = () =>
        openRelayModal({
          heading: "Archive email",
          subtitle: m.clientName + ": " + m.subject,
          action: "archive_email",
          disposition: "waiting",
          itemId: m.id,
          clientName: m.clientName,
          clientSlug: m.clientSlug,
          title: m.subject,
          account: m.account,
          threadId: m.threadId,
          channel: m.channel,
          versionSig: versionSigForInbox(m),
          timestamp: m.receivedAt,
          showDraft: false,
          modes: [
            { label: "Archive & track reply", action: "archive_email", disposition: "waiting" },
            { label: "Done", action: "archive_email", disposition: "done" },
            { label: "Dismiss", action: "archive_email", disposition: "dismiss" },
          ],
        });
      actions.appendChild(
        makeBtn(m.draft ? "Approve & send" : "Start task", "btn-primary", primaryFn, state.offline)
      );
      if (m.channel === "gmail" && m.account && m.threadId) {
        actions.appendChild(makeBtn("Archive email", "", archiveFn, state.offline));
      }
      card.appendChild(actions);
    } else if (entry.kind === "calendar") {
      const p = entry.data;
      headingEl = document.createElement("h2");
      headingEl.tabIndex = -1;
      headingEl.textContent = p.title;
      card.appendChild(headingEl);
      const meta = document.createElement("p");
      meta.className = "muted";
      const timeLabel = p.proposedTime || p.dueDate || "Timing pending";
      meta.textContent = p.clientName + " · " + timeLabel + (p.who ? " · " + p.who : "");
      card.appendChild(meta);
      const body = document.createElement("p");
      body.textContent = p.summary;
      card.appendChild(body);
    } else if (entry.kind === "brief") {
      const b = entry.data;
      headingEl = document.createElement("h2");
      headingEl.tabIndex = -1;
      headingEl.textContent = b.title;
      card.appendChild(headingEl);
      const body = document.createElement("div");
      body.className = "draft-box";
      const bulletLines = b.bullets && b.bullets.length ? "\n\n- " + b.bullets.join("\n- ") : "";
      body.textContent = (b.headline || "") + bulletLines;
      card.appendChild(body);
    }

    els.detail.appendChild(card);
    if (shouldFocusHeading && headingEl) {
      headingEl.focus();
      window.scrollTo({ top: 0, behavior: "instant" });
    }
  }

  function render(shouldFocusDetail) {
    const snap = state.snapshot;
    if (!snap) return;
    renderOfflineBanner();

    els.layout.setAttribute("data-mobile-pane", state.mobilePane);
    document.body.setAttribute("data-mobile-pane", state.mobilePane);

    const hour = new Date().getHours();
    const greet = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
    els.heading.textContent = snap.userName ? greet + ", " + snap.userName : "Decision Desk";

    const tabDefs = [
      ["needs-you", "Needs you", snap.counts.needsYou],
      ["inbox", "Inbox", snap.counts.inboxActionable],
      ["working", "Working", snap.counts.working],
      ["waiting", "Waiting", snap.counts.waiting + snap.counts.parked],
      ["calendar", "Calendar", snap.counts.calendar],
      ["briefs", "Briefs", snap.counts.briefs],
      ["open-loops", "Open loops", snap.counts.openLoops],
    ];
    els.tabs.innerHTML = "";
    for (const [id, label, count] of tabDefs) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "tab";
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", String(state.section === id));
      const spanLabel = document.createElement("span");
      spanLabel.textContent = label;
      const spanCount = document.createElement("span");
      spanCount.className = "count";
      spanCount.textContent = String(count);
      b.appendChild(spanLabel);
      b.appendChild(spanCount);
      b.addEventListener("click", () => {
        state.section = id;
        state.selectedId = null;
        state.mobilePane = "queue";
        render();
      });
      els.tabs.appendChild(b);
    }

    const prevClient = state.client;
    els.client.innerHTML = "";
    const allOpt = document.createElement("option");
    allOpt.value = "all";
    allOpt.textContent = "All clients";
    els.client.appendChild(allOpt);
    for (const c of snap.clients || []) {
      const opt = document.createElement("option");
      opt.value = c.slug;
      opt.textContent = c.name + " (" + (c.needsYouCount + c.inboxCount) + ")";
      els.client.appendChild(opt);
    }
    els.client.value = prevClient;

    const entries = currentEntries();
    const active = entries.find((e) => e.id === state.selectedId) || entries[0] || null;
    state.selectedId = active ? active.id : null;

    els.queue.innerHTML = "";
    if (entries.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = "Nothing waiting here.";
      els.queue.appendChild(empty);
    } else {
      for (const entry of entries.slice(0, 60)) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "row";
        btn.setAttribute("data-entry-id", entry.id);
        btn.setAttribute("aria-current", String(Boolean(active && active.id === entry.id)));
        const top = document.createElement("div");
        top.className = "row-top";
        const left = document.createElement("span");
        const right = document.createElement("span");
        const title = document.createElement("div");
        title.className = "row-title";

        if (entry.kind === "item") {
          const strip = makeOriginStrip(entry, false);
          if (strip) left.appendChild(strip);
          const lbl = document.createElement("span");
          lbl.textContent = (strip ? " " : "") + entry.data.clientName;
          left.appendChild(lbl);
          right.textContent = entry.data.bucket === "working" ? "Working" : entry.data.dueDate || "";
          title.textContent = entry.data.title;
        } else if (entry.kind === "inbox") {
          const strip = makeOriginStrip(entry, false);
          if (strip) left.appendChild(strip);
          const lbl = document.createElement("span");
          lbl.textContent = (strip ? " " : "") + entry.data.clientName + " · " + entry.data.fromName;
          left.appendChild(lbl);
          right.textContent = entry.data.draft ? "Draft ready" : "";
          title.textContent = entry.data.subject;
        } else if (entry.kind === "calendar") {
          left.textContent = entry.data.clientName;
          right.textContent = entry.data.proposedTime || entry.data.dueDate || "";
          title.textContent = entry.data.title;
        } else {
          left.textContent = "Brief";
          right.textContent = "";
          title.textContent = entry.data.title;
        }
        top.appendChild(left);
        top.appendChild(right);
        btn.appendChild(top);
        btn.appendChild(title);
        btn.addEventListener("click", () => {
          state.selectedId = entry.id;
          state.lastFocusedRowId = entry.id;
          if (isNarrowViewport()) {
            state.mobilePane = "detail";
            render(true);
          } else {
            render(false);
          }
        });
        els.queue.appendChild(btn);
      }
    }

    renderDetail(active, Boolean(shouldFocusDetail));
  }

  els.search.addEventListener("input", () => {
    state.query = els.search.value;
    render();
  });
  els.client.addEventListener("change", () => {
    state.client = els.client.value;
    render();
  });
  els.retryBtn.addEventListener("click", () => fetchSnapshot());
  els.syncBtn.addEventListener("click", async () => {
    els.syncBtn.disabled = true;
    try {
      const res = await fetch("/api/sync", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ force: true }),
      });
      if (!res.ok) throw new Error("Sync failed");
      showToast("Synced feeds");
      await fetchSnapshot();
    } catch {
      showToast("Sync unavailable while offline");
    } finally {
      els.syncBtn.disabled = false;
    }
  });
  els.startTaskBtn.addEventListener("click", () => {
    openRelayModal({
      heading: "Start new task",
      subtitle: "Relays cleanly to your Paseo orchestrator.",
      action: "start_task",
      itemId: "pwa-task-" + Date.now(),
      clientName: state.client === "all" ? "General" : state.client,
      clientSlug: state.client === "all" ? "general" : state.client,
      title: "New task from Decision Desk PWA",
      showDraft: true,
      draft: "",
    });
  });

  if (window.matchMedia) {
    const mq = window.matchMedia("(max-width: 919px)");
    const onBreakpointChange = () => {
      if (!state.snapshot) return;
      els.layout.setAttribute("data-mobile-pane", state.mobilePane);
      document.body.setAttribute("data-mobile-pane", state.mobilePane);
      const entries = currentEntries();
      const active = entries.find((e) => e.id === state.selectedId) || entries[0] || null;
      renderDetail(active, false);
    };
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", onBreakpointChange);
    } else if (typeof mq.addListener === "function") {
      mq.addListener(onBreakpointChange);
    }
  }

  fetchSnapshot();
  setInterval(() => {
    if (!document.hidden && navigator.onLine) fetchSnapshot();
  }, 25000);
})();
`);
}
