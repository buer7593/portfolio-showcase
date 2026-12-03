const MAX_MARKDOWN_BYTES = 2 * 1024 * 1024;

function escapeHtml(value) {
  return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function safeLink(raw) {
  const value = String(raw || "").trim();
  if (/^(?:https?:|\/)/iu.test(value) && !/^\/\//u.test(value)) return value;
  return "";
}

function decodeMarkdown(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  if (data.byteLength > MAX_MARKDOWN_BYTES) throw new Error("Markdown 文件不能超过2MB");
  try { return new TextDecoder("utf-8", { fatal: true }).decode(data); }
  catch { throw new Error("Markdown 文件必须是有效 UTF-8"); }
}

function renderSafeMarkdown(text) {
  const source = String(text || "").replaceAll("\u0000", "");
  const lines = source.split(/\r?\n/u);
  return lines.map((line) => {
    const heading = /^(#{1,6})\s+(.+)$/u.exec(line);
    let body = escapeHtml(heading ? heading[2] : line);
    body = body.replace(/\[([^\]]{1,500})\]\(([^)\s]{1,2000})\)/gu, (_all, label, href) => {
      const safe = safeLink(href);
      return safe ? `<a href="${escapeHtml(safe)}" rel="noopener noreferrer">${label}</a>` : label;
    });
    body = body.replace(/`([^`]{1,2000})`/gu, "<code>$1</code>");
    if (heading) return `<h${heading[1].length}>${body}</h${heading[1].length}>`;
    if (/^[-*]\s+/u.test(line)) return `<li>${body.replace(/^[-*]\s+/u, "")}</li>`;
    return body ? `<p>${body}</p>` : "";
  }).join("\n");
}

function readMarkdownAttachment({ bytes, authorized, assetId, downloadUrl = "" }) {
  if (authorized !== true) throw new Error("无权阅读此 Markdown 文件");
  const markdown = decodeMarkdown(bytes);
  return Object.freeze({ assetId: String(assetId || ""), html: renderSafeMarkdown(markdown), downloadUrl: safeLink(downloadUrl), modelCalls: 0 });
}

function appendSafeMarkdown(container, text, documentRef = document) {
  container.replaceChildren();
  for (const line of String(text || "").split(/\r?\n/u)) {
    const heading = /^(#{1,6})\s+(.+)$/u.exec(line);
    const listItem = /^[-*]\s+/u.test(line);
    const node = documentRef.createElement(heading ? `h${heading[1].length}` : listItem ? "li" : "p");
    const value = heading ? heading[2] : line.replace(/^[-*]\s+/u, "");
    let cursor = 0;
    for (const match of value.matchAll(/\[([^\]]{1,500})\]\(([^)\s]{1,2000})\)/gu)) {
      node.append(documentRef.createTextNode(value.slice(cursor, match.index)));
      const href = safeLink(match[2]);
      if (href) {
        const anchor = documentRef.createElement("a");
        anchor.textContent = match[1];
        anchor.href = href;
        anchor.rel = "noopener noreferrer";
        node.append(anchor);
      } else {
        node.append(documentRef.createTextNode(match[1]));
      }
      cursor = match.index + match[0].length;
    }
    node.append(documentRef.createTextNode(value.slice(cursor)));
    container.append(node);
  }
  return container;
}

export { MAX_MARKDOWN_BYTES, appendSafeMarkdown, decodeMarkdown, readMarkdownAttachment, renderSafeMarkdown, safeLink };
