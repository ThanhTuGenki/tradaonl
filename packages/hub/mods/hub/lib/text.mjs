// Stored text can come from anywhere. Before it is printed to a terminal or
// written to a log line, control characters (C0, DEL, C1), line and paragraph
// separators and Unicode bidi controls become spaces, so it cannot rewrite the
// screen or forge log lines.
function unsafe(c) {
  return (
    c <= 0x1f ||
    (c >= 0x7f && c <= 0x9f) ||
    c === 0x200e || c === 0x200f ||
    c === 0x2028 || c === 0x2029 ||
    (c >= 0x202a && c <= 0x202e) ||
    (c >= 0x2066 && c <= 0x2069)
  );
}

export function printable(s) {
  let out = "";
  for (const ch of String(s)) out += unsafe(ch.codePointAt(0)) ? " " : ch;
  return out;
}
