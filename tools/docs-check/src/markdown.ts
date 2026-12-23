export interface Link {
  readonly target: string;
  readonly line: number;
}

export interface Fence {
  readonly lang: string;
  readonly body: string;
  readonly line: number;
}

export interface ParsedMarkdown {
  readonly links: readonly Link[];
  /** Backticked `references/...` paths, which skills use in place of links. */
  readonly pointers: readonly Link[];
  readonly anchors: ReadonlySet<string>;
  readonly fences: readonly Fence[];
}

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)/;
const HEADING = /^ {0,3}#{1,6}\s+(.*?)(?:\s+#+)?\s*$/;
const INLINE_LINK = /\]\(\s*(<[^>]+>|[^\s)]+)/g;
const REFERENCE_POINTER = /`(references\/[^`\s]+)`/g;
const REFERENCE_DEFINITION = /^ {0,3}\[[^\]]+\]:\s*(<[^>]+>|\S+)/;
const HTML_ANCHOR = /<a\s[^>]*?(?:id|name)=["']([^"']+)["']/gi;

/** Turn a heading into the anchor GitHub generates for it. */
export function slugify(heading: string): string {
  return heading
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/[`*~]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, "")
    .trim()
    .replace(/\s/g, "-");
}

function stripInlineCode(text: string): string {
  return text.replace(/(`+)[^`]*?\1/g, (span) => " ".repeat(span.length));
}

function unwrap(target: string): string {
  return target.startsWith("<") ? target.slice(1, -1) : target;
}

/** Collect links, heading anchors and fenced blocks, ignoring code. */
export function parseMarkdown(text: string): ParsedMarkdown {
  const links: Link[] = [];
  const pointers: Link[] = [];
  const anchors = new Set<string>();
  const fences: Fence[] = [];
  const seen = new Map<string, number>();

  let open: { marker: string; lang: string; line: number; body: string[] } | undefined;

  const lines = text.split(/\r?\n/);
  lines.forEach((raw, index) => {
    const line = index + 1;

    if (open) {
      const closer = new RegExp(`^ {0,3}${open.marker.startsWith("`") ? "`" : "~"}{${String(open.marker.length)},}\\s*$`);
      if (closer.test(raw)) {
        fences.push({ lang: open.lang, body: open.body.join("\n"), line: open.line });
        open = undefined;
      } else {
        open.body.push(raw);
      }
      return;
    }

    const fence = FENCE_OPEN.exec(raw);
    if (fence?.[1] !== undefined) {
      open = { marker: fence[1], lang: (fence[2] ?? "").toLowerCase(), line, body: [] };
      return;
    }

    const heading = HEADING.exec(raw);
    if (heading?.[1] !== undefined) {
      const base = slugify(heading[1]);
      const count = seen.get(base) ?? 0;
      seen.set(base, count + 1);
      anchors.add(count === 0 ? base : `${base}-${String(count)}`);
    }

    for (const match of raw.matchAll(HTML_ANCHOR)) {
      if (match[1] !== undefined) anchors.add(match[1]);
    }

    for (const match of raw.matchAll(REFERENCE_POINTER)) {
      if (match[1] !== undefined) pointers.push({ target: match[1], line });
    }

    const prose = stripInlineCode(raw);
    for (const match of prose.matchAll(INLINE_LINK)) {
      if (match[1] !== undefined) links.push({ target: unwrap(match[1]), line });
    }
    const definition = REFERENCE_DEFINITION.exec(prose);
    if (definition?.[1] !== undefined) links.push({ target: unwrap(definition[1]), line });
  });

  if (open) fences.push({ lang: open.lang, body: open.body.join("\n"), line: open.line });

  return { links, pointers, anchors, fences };
}
