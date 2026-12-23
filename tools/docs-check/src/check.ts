import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { parseAllDocuments } from "yaml";
import { parseMarkdown, type ParsedMarkdown } from "./markdown.ts";

export interface Problem {
  readonly file: string;
  readonly line: number;
  readonly message: string;
}

export interface Result {
  readonly files: number;
  readonly links: number;
  readonly fences: number;
  readonly problems: readonly Problem[];
}

const SKIPPED_DIRECTORIES = new Set([".git", ".claude", ".agents", "node_modules", "dist", "coverage", ".wrangler"]);
const EXTERNAL = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

function findMarkdown(directory: string, found: string[] = []): string[] {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRECTORIES.has(entry.name)) findMarkdown(join(directory, entry.name), found);
    } else if (entry.isFile() && entry.name.endsWith(".md")) {
      found.push(join(directory, entry.name));
    }
  }
  return found.sort();
}

type Resolved =
  | { readonly kind: "file" | "directory"; readonly path: string }
  | { readonly kind: "missing" | "outside" | "special" };

/** Resolve symlinks, then require a regular file or directory inside `realBase`. */
function resolveTarget(path: string, realBase: string): Resolved {
  let real: string;
  try {
    real = realpathSync(path);
  } catch {
    return { kind: "missing" };
  }
  if (real !== realBase && !real.startsWith(realBase + sep)) return { kind: "outside" };
  const stats = statSync(real);
  if (stats.isDirectory()) return { kind: "directory", path: real };
  return stats.isFile() ? { kind: "file", path: real } : { kind: "special" };
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function checkFence(lang: string, body: string): string | undefined {
  if (lang === "yaml" || lang === "yml") {
    const failure = parseAllDocuments(body).flatMap((document) => document.errors)[0];
    return failure?.message.split("\n")[0];
  }
  if (lang === "json") {
    try {
      JSON.parse(body);
    } catch (error) {
      return error instanceof Error ? error.message : "invalid JSON";
    }
  }
  return undefined;
}

/** Check every Markdown file under `root` for broken links and unparsable config fences. */
export function checkDocs(root: string): Result {
  const base = resolve(root);
  const realBase = realpathSync(base);
  const problems: Problem[] = [];
  const parsed = new Map<string, ParsedMarkdown>();
  const load = (path: string): ParsedMarkdown => {
    let document = parsed.get(path);
    if (!document) {
      document = parseMarkdown(readFileSync(path, "utf8"));
      parsed.set(path, document);
    }
    return document;
  };

  const files = findMarkdown(base);
  let links = 0;
  let fences = 0;

  for (const file of files) {
    const name = relative(base, file).split(sep).join("/");
    const document = load(file);

    for (const fence of document.fences) {
      fences += 1;
      const failure = checkFence(fence.lang, fence.body);
      if (failure !== undefined) {
        problems.push({ file: name, line: fence.line, message: `${fence.lang} block does not parse: ${failure}` });
      }
    }

    // A SKILL.md points at its own references/ files with backticked paths.
    const targets = basename(file) === "SKILL.md" ? [...document.links, ...document.pointers] : document.links;
    for (const link of targets) {
      if (EXTERNAL.test(link.target)) continue;
      links += 1;

      const [location = "", ...rest] = link.target.split("#");
      const fragment = rest.join("#");
      const pathPart = decode(location.split("?")[0] ?? "");
      const target = pathPart === "" ? file : pathPart.startsWith("/") ? join(base, pathPart) : resolve(dirname(file), pathPart);

      if (target !== base && !target.startsWith(base + sep)) {
        problems.push({ file: name, line: link.line, message: `link leaves the repository: ${link.target}` });
        continue;
      }
      const found = resolveTarget(target, realBase);
      if (found.kind === "missing") {
        problems.push({ file: name, line: link.line, message: `missing file: ${link.target}` });
        continue;
      }
      if (found.kind === "outside") {
        problems.push({ file: name, line: link.line, message: `link resolves outside the repository: ${link.target}` });
        continue;
      }
      if (found.kind === "special") {
        problems.push({ file: name, line: link.line, message: `link is not a regular file or directory: ${link.target}` });
        continue;
      }
      if (fragment !== "" && found.kind === "file" && found.path.endsWith(".md")) {
        if (!load(found.path).anchors.has(decode(fragment).toLowerCase())) {
          problems.push({ file: name, line: link.line, message: `missing anchor: ${link.target}` });
        }
      }
    }
  }

  return { files: files.length, links, fences, problems };
}
