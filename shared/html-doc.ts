/**
 * Pure theme-aware HTML document builder for Paseo's sandboxed HtmlFrame.
 * Kept in shared/ so client/ stays 100% pure React Native primitives.
 */
export interface HtmlDocTheme {
  surfaceBg: string;
  surfaceRaised: string;
  textColor: string;
  mutedColor: string;
  borderColor: string;
  accentColor: string;
}

export function buildSandboxedHtmlDocument(bodyHtml: string, palette: HtmlDocTheme): string {
  const css = [
    ":root{color-scheme:light dark;}",
    "*{box-sizing:border-box;}",
    `html,body{margin:0;padding:0;background:${palette.surfaceBg};color:${palette.textColor};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:14.5px;line-height:1.5;-webkit-font-smoothing:antialiased;word-break:break-word;overflow-wrap:anywhere;}`,
    "body{padding:10px 12px;}",
    "@media (max-width:520px){html,body{font-size:13.5px;line-height:1.45;}body{padding:9px 10px;}p{margin:0 0 8px 0;}}",
    "p{margin:0 0 10px 0;}",
    "p:last-child{margin-bottom:0;}",
    `a{color:${palette.accentColor};text-decoration:underline;word-break:break-all;}`,
    `blockquote{margin:10px 0;padding:8px 12px;border-left:3px solid ${palette.borderColor};color:${palette.mutedColor};background:${palette.surfaceRaised};border-radius:0 8px 8px 0;}`,
    "ul,ol{margin:0 0 10px 0;padding-left:20px;}",
    "li{margin-bottom:4px;}",
    `hr{border:0;border-top:1px solid ${palette.borderColor};margin:12px 0;}`,
    "table{max-width:100%;border-collapse:collapse;font-size:14px;}",
    `td,th{padding:6px 8px;border:1px solid ${palette.borderColor};vertical-align:top;}`,
    `pre,code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px;background:${palette.surfaceRaised};border-radius:6px;}`,
    "code{padding:2px 5px;}",
    "pre{padding:10px;overflow-x:auto;}",
    "img{max-width:100%;height:auto;border-radius:8px;}",
  ].join("");

  return `<style>${css}</style><div class="desk-html-body">${bodyHtml}</div>`;
}

export function escapePlainTextToHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\n{2,}/g, "</p><p>")
    .replace(/\n/g, "<br/>");
}
