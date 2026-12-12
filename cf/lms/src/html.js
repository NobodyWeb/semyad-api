// Minimal HTML tree: enough for the Semyad LMS panel (cards, tables, inputs, options).
// Same traversal rules as scrape/htmldoc.py so ported parsers behave identically.

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input",
  "link", "meta", "param", "source", "track", "wbr"]);
const RAW = new Set(["script", "style"]);

const ATTR = /([a-zA-Z_:@][\w:.@-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;

const ENTITIES = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'",
  nbsp: " ", zwnj: "\u200c", zwj: "\u200d", ndash: "–", mdash: "—",
};

export function decodeEntities(s) {
  if (!s || !s.includes("&")) return s || "";
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (m, code) => {
    if (code[0] === "#") {
      const n = code[1] === "x" || code[1] === "X"
        ? parseInt(code.slice(2), 16)
        : parseInt(code.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[code] ?? m;
  });
}

function parseAttrs(src) {
  const attrs = {};
  if (!src) return attrs;
  ATTR.lastIndex = 0;
  let m;
  while ((m = ATTR.exec(src))) {
    const name = m[1].toLowerCase();
    const raw = m[2] ?? m[3] ?? m[4] ?? "";
    const value = decodeEntities(raw);
    if (!(name in attrs)) attrs[name] = value;
  }
  return attrs;
}

function el(tag, attrs) {
  return { tag, attrs, children: [], parent: null, data: "" };
}

export function parse(html) {
  const root = el("#root", {});
  let cur = root;
  const re = /<!--[\s\S]*?-->|<![^>]*>|<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g;
  let pos = 0;
  let m;
  const pushText = (txt) => {
    if (txt && /\S/.test(txt)) {
      const node = el("#text", {});
      node.data = decodeEntities(txt);
      node.parent = cur;
      cur.children.push(node);
    }
  };
  while ((m = re.exec(html))) {
    pushText(html.slice(pos, m.index));
    pos = re.lastIndex;
    if (m[2] === undefined) continue; // comment / doctype
    const closing = m[1] === "/";
    const tag = m[2].toLowerCase();
    const selfClose = m[4] === "/";
    if (closing) {
      let n = cur;
      while (n !== root && n.tag !== tag) n = n.parent;
      if (n !== root) cur = n.parent;
      continue;
    }
    const node = el(tag, parseAttrs(m[3]));
    node.parent = cur;
    cur.children.push(node);
    if (VOID.has(tag) || selfClose) continue;
    if (RAW.has(tag)) {
      const close = html.toLowerCase().indexOf("</" + tag, re.lastIndex);
      const end = close === -1 ? html.length : close;
      const inner = html.slice(re.lastIndex, end);
      if (inner) {
        const t = el("#text", {});
        t.data = inner;
        t.parent = node;
        node.children.push(t);
      }
      const gt = close === -1 ? html.length : html.indexOf(">", end);
      pos = re.lastIndex = gt === -1 ? html.length : gt + 1;
      continue;
    }
    cur = node;
  }
  pushText(html.slice(pos));
  return root;
}

export function classes(node) {
  return (node.attrs?.class || "").split(/\s+/).filter(Boolean);
}

export function findAll(node, tag = null, cls = null) {
  const out = [];
  const walk = (n) => {
    if ((tag === null || n.tag === tag) && (!cls || classes(n).includes(cls))) out.push(n);
    for (const c of n.children) walk(c);
  };
  walk(node);
  return out;
}

export function find(node, tag = null, cls = null) {
  const all = findAll(node, tag, cls);
  return all.length ? all[0] : null;
}

// Python Node.text(): text nodes joined, <br> -> newline, script/style skipped,
// lines trimmed and empties dropped, joined with "\n".
export function text(node) {
  const parts = [];
  const walk = (n) => {
    if (n.tag === "#text") { parts.push(n.data); return; }
    if (n.tag === "script" || n.tag === "style") return;
    if (n.tag === "br") { parts.push("\n"); }
    for (const c of n.children) walk(c);
  };
  walk(node);
  const lines = parts.join("").split("\n").map((s) => s.trim());
  return lines.filter(Boolean).join("\n");
}

export function tableRows(table) {
  const head = find(table, "thead");
  const headers = head ? findAll(head, "th").map((th) => text(th)) : [];
  const body = find(table, "tbody") || table;
  const rows = [];
  for (const tr of findAll(body, "tr")) {
    if (head && tr.parent === head) continue;
    const cells = [];
    for (const td of tr.children) {
      if (td.tag !== "td" && td.tag !== "th") continue;
      cells.push({
        text: text(td),
        links: findAll(td, "a").map((a) => a.attrs.href || ""),
      });
    }
    if (cells.length) rows.push(cells);
  }
  return { headers, rows };
}

export function norm(s) {
  return (s || "").replace(/\u200c/g, " ").replace(/\s+/g, " ").trim();
}
