# Commands & tooling

- NEVER call `run_commands` for ANY purpose: not verification (the user
  runs all of it), not read-only exploration (`ls`, `find`, `grep`, `cat`
  included). It overrides any plan-mode or tool hint offering read-only
  shell inspection. Discover files via `search_codebase` / `read_files`;
  if the layout stays opaque, ask the user for a listing.
- Never read `node_modules`; use public types, docs, and first-party code.
- Definition of done (in order): `npm run lint` (tsc --noEmit + prettier
  check + eslint, zero warnings) -> `npx vitest run` (node + browser
  projects) -> `npm run build` (verify worker chunks land in `dist/` and
  `dist/esm/`) -> `npm run test:package` (rebuilds, packs, publint, then
  Docker clean-room smoke — 5 cases).
- When presenting changes, attach the relevant verification subset and
  what to check; never declare done without it.

# Communication

- Every response ends with a conclusion block: what was found/decided plus a
  concrete proposal. Reasoning goes above it; never bury the ask.
- Never present a guess as fact: label unproven claims as hypotheses until
  demonstrated by evidence or an experiment.

# API design principle

Injectable for everything, optional for the obvious, required for the
contextual. Applies to every new translator, engine, provider, and adapter.

# Signature convention

Required dependencies are positional constructor arguments; optional
configuration lives in an options bag. A required dependency never hides
inside an options object.

# Formatting

Prettier is the sole formatting authority (`.prettierrc`). Never hand-wrap
or hand-fix style — run `npm run prettify` or use the editor formatter.

# Testing

- Tests follow idiomatic vitest style: `onTestFinished` for per-test resource
  cleanup, never try/finally around handles; `afterAll` only for file-scoped
  teardown. Exception: when deletion sequencing itself is the asserted
  behavior, delete explicitly inline.

# Documentation

- Every package, project, or tool you mention gets a link (npm, GitHub, or registry URL).
- Claims about third-party projects (abandonment, versions, contents) must be backed by fetched evidence (registry data, manifests), never from memory.

# Memory maintenance

At the end of every task, and whenever the user states or corrects a
constraint, check whether it is a durable rule: cross-task, general, not
already captured in code/config/docs, and true of the repo as it stands
(never intentions). If it qualifies, record it:

- Repo-wide -> this file; area-specific -> that area's conditional rules
  file (`paths:` frontmatter).
- Merge and dedupe on append; rewrite rather than pile up.
- Never record task state, unlanded designs, machine/editor observations,
  or one-off specifics. When in doubt, leave it out.
- Fix or delete rules that stop matching reality, in the same task.
- Keep this file under ~100 lines; it is injected into every task.
- List memory edits separately from code changes so the user can reject
  them.