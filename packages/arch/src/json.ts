/** JSON with every object or array that fits in `width` columns on one line, so hand-edited config and agent output diff well. */
export function prettyJson(value: unknown, width = 150): string {
  return `${format(value, "", 0, width)}\n`;
}

function oneLine(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(oneLine).join(", ")}]`;
  const entries = Object.entries(value).filter(([, v]) => v !== undefined);
  return entries.length ? `{ ${entries.map(([k, v]) => `${JSON.stringify(k)}: ${oneLine(v)}`).join(", ")} }` : "{}";
}

function format(value: unknown, indent: string, used: number, width: number): string {
  const flat = oneLine(value);
  if (value === null || typeof value !== "object" || indent.length + used + flat.length <= width) return flat;
  const inner = `${indent}  `;
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    return `[\n${value.map((v) => inner + format(v, inner, 0, width)).join(",\n")}\n${indent}]`;
  }
  const entries = Object.entries(value).filter(([, v]) => v !== undefined);
  const body = entries.map(([k, v]) => `${inner}${JSON.stringify(k)}: ${format(v, inner, JSON.stringify(k).length + 2, width)}`);
  return `{\n${body.join(",\n")}\n${indent}}`;
}
