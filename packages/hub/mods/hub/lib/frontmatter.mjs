// Tiny YAML subset: `key: value` (string or boolean) and lists as `key:` + `  - item` lines.

const needsQuote = (s) =>
  s === "" || s !== s.trim() || /^(true|false)$/.test(s) || /^["[]/.test(s) || /: |\n|^- /.test(s) || s.endsWith(":");

const fmt = (v) => (typeof v === "boolean" ? String(v) : needsQuote(String(v)) ? JSON.stringify(String(v)) : String(v));

function parseScalar(raw) {
  const s = raw.trim();
  if (s === "true") return true;
  if (s === "false") return false;
  if (s.startsWith('"')) {
    try { return JSON.parse(s); } catch { /* fall through to the raw text */ }
  }
  return s;
}

export function serializeFrontmatter(data, body = "") {
  let out = "---\n";
  for (const [k, v] of Object.entries(data)) {
    if (v === null || v === undefined) continue;
    if (Array.isArray(v)) {
      out += v.length ? `${k}:\n${v.map((x) => `  - ${fmt(x)}\n`).join("")}` : `${k}: []\n`;
    } else out += `${k}: ${fmt(v)}\n`;
  }
  return `${out}---\n${body}`;
}

export function parseFrontmatter(text) {
  const lines = text.split("\n");
  if (lines[0] !== "---") return { data: {}, body: text };
  const end = lines.indexOf("---", 1);
  if (end === -1) throw new Error("unterminated frontmatter (no closing ---)");
  const data = {};
  let list = null;
  for (const line of lines.slice(1, end)) {
    const item = /^\s+-\s?(.*)$/.exec(line);
    if (item && list) { list.push(parseScalar(item[1])); continue; }
    const kv = /^([A-Za-z0-9_-]+):(.*)$/.exec(line);
    if (!kv) continue;
    const rest = kv[2].trim();
    if (rest === "") { list = []; data[kv[1]] = list; }
    else { list = null; data[kv[1]] = rest === "[]" ? [] : parseScalar(rest); }
  }
  return { data, body: lines.slice(end + 1).join("\n") };
}
