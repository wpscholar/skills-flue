---
name: flue-project-setup
description: >-
  Scaffold, configure, or upgrade a Flue framework project. Use when starting a
  Flue app, editing flue.config.ts or vite.config.ts, wiring the app.ts / db.ts /
  cloudflare.ts entry modules, choosing a source root, running flue init or
  flue add, setting provider API keys, or migrating a Flue 1.0-beta project to
  Flue 2.
---

# Flue Project Setup

Flue is a Vite project. The `flue` CLI scaffolds, runs one agent, and fetches blueprints — it is **not** the build tool.

## Get current docs first

The installed CLI ships the docs for its own version, offline:

```bash
flue docs                      # list every page
flue docs read guide/project-layout
flue docs search "source root"
```

**Prefer this over the website.** It always matches the installed version, and parts of the published docs were stale as of Aug 2026:

- **Do not trust the `index.md` raw-markdown mirrors.** On several pages (`cli/overview`, `cli/run`, `cli/init`, `guide/subagents`) `<url>index.md` served a **May 2026 pre-v2 snapshot** while the rendered HTML page was current. That snapshot advertises `flue dev`, `flue build`, `flue connect` and `flue logs` — none of which exist.
- **`/docs/cli/run/` and `/docs/cli/init/`** were stale on the website too (removed workflow-era CLI, `defineConfig` from `@flue/cli/config`). The bundled 2.3.1 copies are correct; if the website disagrees with `flue docs`, `flue docs` wins.

## Scaffold

Requires **Node.js ≥ 22.19** (later majors such as 26 are fine).

```bash
npx flue init [dir]                          # interactive: prompts for target and server setup
npx flue init ./bot --target cloudflare      # no prompts; cloudflare implies --deploy
npx flue init --target node --deploy         # Node with vite.config.ts + src/app.ts (off by default on node)
```

Flags: `--target <node|cloudflare>`, `--deploy`, `--force` (overwrite existing skeleton files). `init` only writes files — run `npm install` after.

Manual: `npm install @flue/runtime @flue/cli @flue/vite hono vite` (Cloudflare adds `-D @cloudflare/vite-plugin wrangler` and needs `"type": "module"` in `package.json`).

## Source root — first match wins, layouts never merge

Resolution order: `.flue/` → `src/` (recommended) → project root. **If `.flue/` exists, `app.ts`, `db.ts`, `cloudflare.ts`, and the `'use agent'` scan all resolve from it** — `src/` is ignored entirely. Pick one.

| File | Required? | Purpose |
|---|---|---|
| `src/app.ts` | **Yes** | Route map; default export is the server (`Fetchable`). |
| `src/db.ts` | No | Persistence adapter. **Node target only** — a `db.ts` on Cloudflare is rejected at build time. |
| `src/cloudflare.ts` | No | Cloudflare only. Named exports become Worker exports (your own DO classes); the default export carries non-HTTP handlers (`scheduled`, queues, email) and must **not** define `fetch`. |
| `vite.config.ts` | No | Build config. |
| `flue.config.ts` | No | Project config; every field optional. |

## vite.config.ts

```ts
import { cloudflare } from '@cloudflare/vite-plugin'; // Cloudflare target only
import { flue, flueWorkerConfig } from '@flue/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [flue(), cloudflare({ config: flueWorkerConfig() })],
});
```

**`flue()` must come before `cloudflare()`**, and on Cloudflare pass `config: flueWorkerConfig()` — it injects the generated Worker entry (`main`), one Durable Object binding per agent, and `nodejs_compat`, and omitting it is a build error. The plugin also scans `'use agent'` modules and stamps each agent's durable identity as a string literal so minification can't corrupt it. Your `wrangler.jsonc` still owns the name, `compatibility_date` (≥ `2026-04-01`), `nodejs_compat`, and **Durable Object migrations** (`new_sqlite_classes` per agent class, e.g. `FlueTriageAgent`).

Commands: `vite dev` (port 5173), `vite build`, `vite preview`. There is no `flue dev` or `flue build`.

## flue.config.ts

```ts
import { defineConfig } from '@flue/runtime/config'; // NOT @flue/cli/config

export default defineConfig({ target: 'node' });
```

Fields: `target` ('node' | 'cloudflare', auto-detected from the plugin array), `app`, `db`, `cloudflare`, `agents` (glob narrowing the scan), `providers`, `tracing`. Unknown fields are an error. The file is loaded by Node itself (not Vite): erasable TypeScript only, no Vite aliases. Full table: `references/configuration.md`.

**`providers` is exhaustive.** `flue({ providers: ['anthropic'] })` trims the build, and any specifier naming another provider then fails at resolution. On Cloudflare include `'cloudflare'` if agents use `cloudflare/...` models (naming it on Node is a config error). Omit the field to keep all providers.

## Credentials

`.env` at the project root — `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY` (Google), `GROQ_API_KEY`, `CLOUDFLARE_API_KEY`. Shell-exported values always win.

- Node-target `vite dev` loads Vite's standard `.env` set. `flue run` loads only the root `.env` (`--env <path>` to override).
- **Built servers never load `.env`** — supply real environment variables. Cloudflare: `npx wrangler secret put`, and `.dev.vars` locally in `vite dev` (use `.dev.vars` or `.env`, not both — `.dev.vars` wins).
- Never commit `.env` or `.dev.vars*`.

## Blueprints

`flue add`/`flue update` fetch a **Markdown implementation guide for a coding agent** — they are not package installers.

```bash
flue add                                  # list the catalog
flue add channel slack --print | claude
flue add database postgres --print | claude
flue add sandbox e2b --print | claude
flue add tooling vitest-evals --print | claude
flue update channel slack --print | claude
```

Kinds: `channel`, `database`, `sandbox`, `tooling`. A provider docs URL in place of a name selects the build-from-scratch guide.

## Migrating from 1.0.0-beta

Read `references/migration-from-beta.md` before touching code. **Persisted state does not migrate** — the runtime rejects a beta database (schema v5 vs v8) before application code runs. Plan a drained deployment or export/re-seed.

## Anti-patterns

- Adding `db.ts` to a Cloudflare project (build error), or expecting it to be picked up by a `start()` script (pass `db:` directly).
- Putting `cloudflare()` before `flue()` in the plugin array.
- Mixing `.flue/` and `src/` and expecting both to be scanned.
- Trusting `/docs/cli/run/`, `/docs/cli/init/`, or any `index.md` mirror; importing `defineConfig` from `@flue/cli/config`.
- Committing `.flue-vite/` or `.flue-vite.wrangler.jsonc` — both are generated; gitignore them.
