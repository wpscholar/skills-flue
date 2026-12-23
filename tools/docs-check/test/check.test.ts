import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkDocs } from "../src/check.ts";
import { parseMarkdown, slugify } from "../src/markdown.ts";

describe("slugify", () => {
  it("matches GitHub anchors", () => {
    expect(slugify("Phase 1A: first self-PR")).toBe("phase-1a-first-self-pr");
    expect(slugify("Budget and lease protocol")).toBe("budget-and-lease-protocol");
    expect(slugify("A & B `code`")).toBe("a--b-code");
    expect(slugify("[Linked](x.md) heading")).toBe("linked-heading");
  });
});

describe("parseMarkdown", () => {
  it("ignores links inside code, and numbers duplicate headings", () => {
    const parsed = parseMarkdown(
      [
        "# Title",
        "## Same",
        "## Same",
        "See [a](a.md) and `[b](b.md)`.",
        "```",
        "[c](c.md)",
        "```",
        "[d]: d.md",
      ].join("\n"),
    );
    expect(parsed.links.map((link) => link.target)).toEqual(["a.md", "d.md"]);
    expect([...parsed.anchors]).toEqual(["title", "same", "same-1"]);
  });

  it("records fenced blocks with their language and line", () => {
    const parsed = parseMarkdown("text\n\n```YAML\na: 1\n```\n");
    expect(parsed.fences).toEqual([{ lang: "yaml", body: "a: 1", line: 3 }]);
  });
});

describe("checkDocs", () => {
  let root: string;
  const write = (path: string, content: string): void => {
    const full = join(root, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "docs-check-"));
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("passes valid links, anchors, directories and external URLs", () => {
    write("README.md", "# Root\n[doc](docs/a.md#the-heading) [dir](docs) [self](#root) [web](https://example.com/x) [abs](/docs/a.md)\n");
    write("docs/a.md", "## The heading\n[up](../README.md)\n");
    const result = checkDocs(root);
    expect(result.problems).toEqual([]);
    expect(result.files).toBe(2);
    expect(result.links).toBe(5);
  });

  it("reports missing files, anchors and links that leave the repository", () => {
    write("README.md", "[a](nope.md)\n[b](docs/a.md#absent)\n[c](../outside.md)\n[d](#nothing)\n");
    write("docs/a.md", "# Present\n");
    expect(checkDocs(root).problems).toEqual([
      { file: "README.md", line: 1, message: "missing file: nope.md" },
      { file: "README.md", line: 2, message: "missing anchor: docs/a.md#absent" },
      { file: "README.md", line: 3, message: "link leaves the repository: ../outside.md" },
      { file: "README.md", line: 4, message: "missing anchor: #nothing" },
    ]);
  });

  it("checks backticked reference pointers in SKILL.md only", () => {
    write("skills/a/SKILL.md", "See `references/ok.md#part` and `references/gone.md`.\n");
    write("skills/a/references/ok.md", "# Part\nNot a pointer: `references/example.md`\n");
    const result = checkDocs(root);
    expect(result.links).toBe(2);
    expect(result.problems).toEqual([
      { file: "skills/a/SKILL.md", line: 1, message: "missing file: references/gone.md" },
    ]);
  });

  it("parses fenced YAML and JSON", () => {
    write("a.md", "```yaml\nok: true\n```\n\n```json\n{\"ok\": true}\n```\n");
    expect(checkDocs(root).problems).toEqual([]);

    write("b.md", "```yaml\nkey: [unclosed\n```\n\n```json\n{oops}\n```\n");
    const problems = checkDocs(root).problems;
    expect(problems.map((problem) => [problem.file, problem.line])).toEqual([
      ["b.md", 1],
      ["b.md", 5],
    ]);
  });

  it("rejects a symlink that resolves outside the repository", () => {
    const outside = mkdtempSync(join(tmpdir(), "docs-check-outside-"));
    try {
      writeFileSync(join(outside, "secret.md"), "# Secret\n");
      write("README.md", "[a](escape.md) [b](escape-dir)\n");
      symlinkSync(join(outside, "secret.md"), join(root, "escape.md"));
      symlinkSync(outside, join(root, "escape-dir"));
      expect(checkDocs(root).problems.map((problem) => problem.message)).toEqual([
        "link resolves outside the repository: escape.md",
        "link resolves outside the repository: escape-dir",
      ]);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("follows a symlink that stays inside the repository", () => {
    write("README.md", "[a](alias.md#target)\n");
    write("real.md", "# Target\n");
    symlinkSync(join(root, "real.md"), join(root, "alias.md"));
    expect(checkDocs(root).problems).toEqual([]);
  });

  it("skips node_modules", () => {
    write("node_modules/pkg/README.md", "[bad](missing.md)\n");
    expect(checkDocs(root)).toMatchObject({ files: 0, problems: [] });
  });
});
