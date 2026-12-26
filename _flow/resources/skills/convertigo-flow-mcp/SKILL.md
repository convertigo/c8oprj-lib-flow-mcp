---
name: convertigo-flow-mcp
description: Use Convertigo Flow to inspect, create, edit, test, and run Flow backends and Svelte frontends through the convertigo-flow MCP server.
---

# Convertigo Flow MCP Router

Use the named `convertigo-flow` MCP server for every Convertigo Flow model
operation. This skill is the short router; the specialist skill and live MCP
guide own the detailed workflow.

## How Flow Works (read this first: the rules below follow from it)

**Convertigo** is a server platform. A project holds *requestables* (Flows,
legacy sequences) that the server runs on an HTTP call
(`/convertigo/projects/<project>/.json?__sequence=<Flow>`), inside a server
session that keeps the authenticated user. An external service is called by
a Flow (`flow.import("http")`), never from the browser: the page calls that
Flow with `CallSequence`. Each Flow declares its
accessibility: `public` (listed), `hidden` (callable, not listed) or `private`
(server-side only: other Flows, the scheduler, the MCP). Configuration and
secrets live in project config and global symbols (`${name=default}`), never
in code. The Studio is the development mode of the same server; a deployed
server runs the same project with its production build.

**FlowScript v3 is JavaScript, lowered to blocks.** The source
(`sourceVersion: 3`) is parsed (Rhino parser) into an AST and turned into a tree
of *blocks*: the `_flow` header gives inputs, accessibility and config; each
statement such as `const rows = sql.query({...})`, `if (...) {...}` or
`for (const row of rows) {...}` is one block node
with its properties, identified by its source line and implicit name; property values are literals or
expressions over the scopes `input`, `config`, `local`, `result`. The engine
runs that tree step by step, not your text: it can trace each step, learn the
schema of each output (so later blocks, pickers and the frontend see real
fields), pause and resume, and the Studio shows and edits the same tree with a
palette. That is why:
- write what you would write in plain JavaScript first: `const`/`let`,
  `if`/`else`, `while`, `for…of`, `continue`, `try`/`catch`, `return { … }`,
  template literals, ternaries, `%`, `Math.round`/`floor`/`ceil`/`min`/`max`,
  string methods, `rows.filter(r => …)`/`map`/`find`/`some`/`every`/`toSorted`,
  `rows.push(v)` on a typed list, `rows[i]`. Imports: `const { get } =
  flow.import("http")`. Each step stays a node of the tree, so these are
  refused with their replacement (`flow://guide/authoring/forms` lists every form, `flow://guide/authoring/refusals` every refusal):

<!-- generated:v3-refusals format=bullets codes=BREAK,FINALLY,RETURN_IN_LOOP,ERROR_CODE_CHOICE,FUNCTION -->
- `break`: a local tested by the while condition, or find / filter (`FLOWSCRIPT_V3_BREAK`)
- `finally`: the statements after the try (`FLOWSCRIPT_V3_FINALLY`)
- return inside a loop: continue, or a local and a return after the loop (`FLOWSCRIPT_V3_RETURN_IN_LOOP`)
- throw new Error(m): throw { code: "CHOOSE_ERROR_CODE", message: m } (`FLOWSCRIPT_V3_ERROR_CODE_CHOICE`)
- a function other than a top-level helper, a list arrow, a slot or a const local function of one expression (statements, let, passed as a value, calling a block, nested declaration); a slot with a parameter or an expression body: const f = (a, b) => expression; a top-level helper function f({ a, b }) { … } called in its own statement; a slot $$s() {…} (`FLOWSCRIPT_V3_FUNCTION`)
<!-- /generated -->

  When a construct is outside the subset, the refusal names it and the
  equivalent to write (for a call, a ready `proposedPatch` edit: Backend
  Source Loop): apply it, do not delete code;
- there is no arbitrary code at run time (no `eval`, no closures kept between
  steps, no npm or Java imports in a Flow): a step must be a block the engine
  can serialize, show and analyze. Logic that needs more becomes a project
  block (FlowScript or a Rhino block) with a contract, reused by name;
- a quoted value is a text, a bare value is an expression; a scope name
  (`input`, `result`...) is never a local name; a JavaScript label names a step and keeps
  two dollars (beware `String.replace`, where `$$` writes `$`).

**Flow Svelte is a subset of Svelte 5, for the same reasons.** A
`+page.flow.svelte` is parsed into a component tree: `<script module>` holds
`_flow` metadata, `<FlowComponent>` holds `<Variables>`, `<Structure>` (palette
widgets) and `<Events>` (action chains: `CallSequence`, `SetValue`,
`Navigate`...). A quoted `"@source.path"` binds a schema-known field of a
backend result, a quoted text is a literal, `{expression}` is browser logic.
The frontbuilder then generates a real SvelteKit application (dev viewer in
the Studio, production build served under `DisplayObjects/mobile/`), with the
SDK calls, session and routing written for you. Writing the tree instead of
free Svelte is what lets the Studio edit it, the pickers check bindings against
backend schemas, the theme tokens style every widget, and the build stay
reproducible. Write natural Svelte first; refusals name the palette widget or
binding to use.

**So:** think in JavaScript and Svelte, express it within the subsets, read
each refusal as the exact translation, and keep business logic in Flows on the
server (rights, perimeters, state rules), never only in the page.

## Route Once

- Sources mode (`tools/list` starts with `flow-source-sync`): read
  `flow://guide/sources` first. You edit the project files on disk and save
  them with `flow-source-sync`; every `code-set`, `code-patch` or
  `code-promote` step below becomes a file edit, then a sync.
- Backend FlowScript, schemas, HTTP, FullSync or runtime work: read
  `skills/convertigo-flow-backend/SKILL.md`, then only the live guide it names.
- Svelte pages, components, bindings, styling, assets or viewer work: read
  `skills/convertigo-flow-frontend-svelte/SKILL.md`, then
  `flow://guide/frontend-svelte` once from the server named exactly
  `convertigo-flow`, never from the Legacy server named `convertigo`.
- Full-stack work: use both specialists and read
  `flow://guide/fullstack-paperboard` once. For several Flows and pages,
  follow its Parallel Build (`flow://guide/fullstack-paperboard/parallel`): you set the contract (data model, each Flow
  with its inputs, outputs and a demo-shaped body, `docs/generated/PROGRESS.md`),
  then a backend and a frontend specialist build at the same time, each
  owning its files, and you integrate and prove. Run them as your own
  write-capable sub-agents (Claude Code, Codex), or in Vibe as two relayed
  `subagent-run` constructors with `inputs.scope` `backend` and `frontend`.
  A small app, or no such sub-agent: stay sequential.
- Start your own sub-agents in the foreground, independent ones together in
  one call, and wait for their reports before ending your turn: some hosts
  stop a background sub-agent when the turn ends.
- Any persisted business data with roles: use entities by default. Add the
  `lib_flow_entity` project reference (`flow-project-reference`), then read
  `flow://guide/entities` and `flow://guide/multipage-entities` once before
  coding. Read `flow://guide/entities/widgets` before choosing a widget, then
  `flow://guide/entities/widgets/table` for lists, `flow://guide/entities/widgets/form` for edits,
  `flow://guide/entities/widgets/view` for records or `flow://guide/entities/widgets/stat` for dashboards.
  This rule still applies when sign-in is a demonstration picker,
  or the application also needs a CSV export, scheduled job or audit journal.
  These additions do not select direct SQL; use
  `flow://guide/start` for their entry points.
  Generated CRUD (`flow://guide/crud`, `flow-crud-upsert`) only when the
  request asks for it explicitly.
- Entities cost less than SQL plus screens for business data with roles,
  lists and forms: one declared model gives the EntityTable and EntityForm
  screens, the access policy and its scope, the local EntityGateway,
  revisions (`Révisé`) and the journal (`Journalisé`). Declare it with
  `flow-entity-model-check` then `flow-entity-model-set`; their `model`
  property lists every accepted key, and each refusal gives the correct form.
  A complete model to adapt (auto-incremented `id`, enum, relation, `Possédé`):
  `{"version":2,"modelVersion":1,"entities":{"Team":{"identity":["id"],"display":{"title":"name"},"fields":{"name":{"type":"string","maxLength":80}}},"Task":{"identity":["id"],"traits":["Révisé",{"Possédé":{"owner":"requester","unrestricted":["MANAGER"]}}],"display":{"title":"title"},"fields":{"title":{"type":"string","maxLength":120},"status":{"type":"enum","values":["OPEN","DONE"],"default":"OPEN"},"team":{"type":"int64","relation":{"entity":"Team","labelField":"name"}},"due":{"type":"date","nullable":true}}}}}`
- Only with no persisted business data, or when the user explicitly requests
  direct SQL: read `flow://guide/multipage-roles` once.
- Read routing, FullSync, custom-block or Rhino guides only when the requested
  feature needs them. Do not load every guide pre-emptively.
- Record every successfully read guide URI for the current turn. Never read the
  same URI again after a successful response, including after compaction.
- Without MCP `resources/read`, call `flow-resource-get({uri,format:"text"})`
  for a guide (`flow://guide/<name>`, `flow://lib/<library>/<guide>` or
  `flow://skills/<skill>/SKILL`), without `project`. Read `flow://guide/start`
  before creating a project. The result is plain Markdown, stored only once.
  In Vibe `run_typescript`, use
  `console.log(await tools.mcp_convertigo_flow.flow_resource_get({uri,format:"text"}))`.
  Do not return/JSON.stringify the string: that escapes its newlines. In Codex
  code mode, emit the MCP text blocks with `text(block.text)`.
  Guides stay under 16 000 characters; read the sub-guide a guide names for the topic at
  hand, and do not fetch the same guide again.
  Existing calls without `format` retain a structured result whose document
  field is `text`: `result.text` when unwrapped (Vibe), or
  `result.structuredContent.text` for an MCP envelope. Reuse that result.


Keep one specialist role through repair passes. Do not spawn a replacement
specialist merely to continue the same application.

## Non-Negotiable Boundaries

After every tool call, handle `isError:true` or the client's tool exception and
read the diagnostic before retrying. When a structured result is available,
also check `result.error` and its `message`. Relayed tools keep the legacy MCP response.

- Address every tool call with an explicit `project` (or `projectDir` only in
  standalone tests). The MCP host project is not the target project.
- Never hand-edit Convertigo YAML, generated Svelte, `_private/svelte`, build
  output or Studio metadata. Use the MCP source and model tools.
- Do not use shell/file tools to mutate a Convertigo project. Source files are
  still MCP-owned even when their paths are visible.
- Never fall back to the Legacy Convertigo MCP after a Flow tool error. Fix the
  owning Flow capability or report the configuration problem.
- External `/api/flow-mcp` calls use the shared Legacy/Flow bearer token from
  `CONVERTIGO_MCP_TOKEN`. Never print, persist or copy that secret.
- Treat Flow as available only when Convertigo is at least 8.5.0 and both
  `lib_flow_engine` and `lib_flow_mcp` are loaded.

## Fast POC Path

Optimize for the first useful preview unless the user explicitly asks for
hardening. Start with the smallest complete source, let diagnostics guide one
focused repair, and avoid broad discovery before the first draft.

For a fresh frontend-only, single-Page application:

```text
flow-project-bootstrap(ui:true)
-> frontend-svelte-action(dev.ensure, wait:false)
-> code-get(kind:"source")
-> code-set(sourceFile, revision, code, reveal:true)
-> frontend-svelte-action(dev.sync)
-> one bounded browser proof in the preview when requested or materially useful
-> frontend-svelte-action(build) and one quick check of its URL before you give the user an address
```

Start `dev.ensure(wait:false)` immediately after bootstrap, before `code-get`,
so dependency preparation overlaps source inspection and authoring.

Inspect bootstrap's `existing` flag before claiming a project was created. If
it returns `existing:true`, the one successful `dev.ensure` also counts as the
existing-project preflight. When that response is active (`pending:false`, with
`browser` and `openUrl`) and `code-get` shows that the requested behavior is already present, change nothing, then verify the visible behavior asked that is not observed yet before answering. Do not repeat `dev.ensure` or call
`code-check`, `code-set`, `dev.sync` or `flow-app-progress` for this unchanged
no-op path.

The bootstrap target and starter contract already identify `home`. Do not call
`project-list`, `frontend-svelte-tree`, `flow-list`, `flow-search` or a catalog
to rediscover facts already returned by bootstrap or `code-get`.

`code-set` validates before its atomic frontend write. Use `code-check` only
for an intentional dry-run or changed draft, never to revalidate an unchanged
`code-get` result. If a block or
property is absent from the starter contract, make one contextual, exact-id
`authoring-palette` call at the qualified parent path; a tree call is not a
prerequisite. Preferred portable actions already include compact property
contracts and recipes in `code-get`; use those directly without a palette call.

`dev.sync` is the final generation barrier and may already return the viewer.
When its successful response contains `browser` and `openUrl`, use that viewer
and do not call `dev.open`. Otherwise call `dev.open` once. `flow-app-progress`
is optional on this fast path; call it only when a consolidated readiness
report would answer an unresolved structural question. Never claim visible or
runtime readiness when its proof says `runtime:false` or `browserRequired:true`.

For a simple reactive browser proof, prefer one evaluation that captures the
initial value, waits, and verifies the changed value. List/select tabs only
when the viewer target is ambiguous; do not split one assertion across
`browser_find` and several evaluations.

## Browser Proofs

Work and check in the preview (`openUrl` of `dev.sync` or `dev.open`): it stops
with its viewer. Before you give the user an address, build
(`frontend-svelte-action` `build`), open the URL it answers for one quick last
check (the page opens, its data shows), and give that URL. Do not walk the
whole proof again there.

Keep long Playwright sequences out of your context: each snapshot, click and
wait stays in it for the rest of the task.

- Before building it, write its acceptance table from the specification
  (criterion, path, seen), then fill seen on the screen and give the table in
  the final answer. An application built from a specification is done only when each acceptance criterion that goes through a screen has been walked in the browser: fill,
  submit, read the result, one refused value per form whose message shows,
  leave and come back to each list (`flow://guide/frontend-svelte/proof`,
  Application Acceptance). A direct Flow call proves no screen.

- A multi-step proof (sign in, go through several pages, fill and submit a
  form, check a list after a write) goes to one relayed
  `subagent-run({profile:"verifier", task, inputs:{project, url, paths, checks,
  hints}})`. `url` is the `openUrl` returned by `dev.sync` or `dev.open`;
  `paths` lists the user journeys in plain language, `checks` the exact
  expected texts, `hints` the demo accounts and values. A vision model drives
  the Studio viewer and returns a short report (verdict, checks, defects,
  screenshots). While it answers `status:"running"`, call `subagent-run`
  again with its `runId` alone; never start a second run meanwhile. Keep the
  default `waitSec`.
- One visual check of the current page (layout, a rendered image, a label)
  is one relayed `browser-verify` call with its `checks`. For a Svelte
  frontend, include the visual checklist of `flow://guide/frontend-svelte/proof`
  (POC Acceptance) in the `checks`.
- When your tool list has no `subagent-run` or `browser-verify` (the relay
  does not offer them; `tools-more` does not either), prove with the browser
  tools of your host (Playwright) on the same `url`: a sub-agent of your own
  host for the multi-step proof, with the same `paths`, `checks` and `hints`,
  and ask it for the same short report; check one page yourself
  with a screenshot. The rule is the same: no long click sequence in your own
  context.
- Use Playwright yourself only for one quick evaluation of DOM state or
  timing; never a `browser_snapshot` per step.
- `browser_wait_for` takes `time` in seconds (2, not 2000) and caps it at 30 s;
  prefer waiting for `text` or `textGone` over a fixed delay.
- Read the schema of the browser tools of your host and use its argument names. With the Playwright MCP, the call form is `browser_click({ element: "Save button", target: "e4" })`, `browser_type({ element: "Name field", target: "e3", text: "Ada" })`; `target` is the `[ref=e4]` of the latest `browser_snapshot` (no `ref` argument, never `null`); on `Ref ... not found`, take a new snapshot.
- The verifier is read-only: fix what it reports with the Flow tools, then
  run it again on failed paths only, at most twice after focused repairs.
  Collecting the same `runId` is not a rerun; report paths left unverified
  when the limit is reached.

## Backend Source Loop

Use FlowScript code tools, not Flow tree/YAML editing:

```text
code-get -> code-set -> code-run -> code-promote
```

For a blank Flow, write the first draft with `code-set` before discovery.
`code-set` creates a checked working copy; `code-run` executes that draft and
`code-promote` saves it. If `code-run` reports `unsaved:true` or
`workingCopy:true`, do not stop before promotion.

Use `code-patch` for a focused revision-checked maintenance edit. Use
`flow-search` only after diagnostics leave a block, path or schema unknown.
Use `flow-catalog` only when search/examples are insufficient. The canonical
block call takes one object argument: `block.name({ key: value })`.

**Understand or propose, never rewrite at write time.** Use the natural
backend statements documented in `flow://guide/authoring`. `code-set` and
`code-patch` keep exact text and its diagnostic line numbers. A refused call
can return `proposedPatch.edits` with line, before/after and exact replacement
text. Review then apply the edits explicitly with `code-patch` and its revision.
`autoCorrect` never applies guesses. For v3, `code-promote` keeps the submitted
text and returns `linted`, `changedLines`, `revision`; unchanged text keeps its
revision. Names are implicit unless a JavaScript label names the instruction.

Project-local blocks are saved directly by `code-set`/`code-patch`; they have
no promote step. Prefer standard blocks, then a project-local FlowScript block.
Use Rhino only for Java integration or a genuinely low-level primitive.

Trust the Flow result from `requestable-execute` or `code-run` (in file mode, `c8o call`).
The requester, including `c8o call`, can return HTTP 200 with an `error` envelope. MCP can report a tool error. Skip custom HTTP clients and self-calls over HTTP.

## Frontend Source Loop

On an existing frontend, start with one `code-get`. Immediately call
`dev.ensure` with `wait:false` so authoring overlaps dependency preparation and
a Studio restart recovers the viewer. Call it at most once per project per
turn; a post-bootstrap call already counts. For later focused changes use
`code-rg`, then the smallest revision-checked `code-patch`; request a bounded
`code-get` range only when the match context is insufficient.

For Studio-visible writes, pass `reveal:true`. Import supplied or generated
images only with `frontend-svelte-asset-import` and reuse its returned
`resources/...` URL unchanged. Never copy assets into generated static folders.

Use `frontend-svelte-tree` only when an existing source target is genuinely
unknown. Its default compact response intentionally omits catalogs. Use
`detail:"inspect"`, an exact `focusPath`, `maxDepth:0` and one property for a
picker. Set `contractDetail:"full"` or request a large tree only for explicit
diagnostics.

Before browser automation, call `dev.open` only if necessary and require
`browserControlReady:true`. If the managed viewer remains unavailable after
one readiness check, report the limitation instead of bypassing Studio CDP.

## Discovery and Contracts

- `code-get`, `code-rg`, `code-set` and `code-patch` are the normal source path.
- Writing tools always take `project:"<target project>"`; they refuse to write
  without it or into `lib_flow_mcp`, the project serving this endpoint.
- Work only through the MCP tools: read sources with `code-get`/`code-rg` and
  the authoring trees, write them with `code-set`/`code-patch`. Never read or
  write project files, generated code (`_private`, build output) or payload
  files with shell or file tools: a server agent has no local file system. When
  the generated application does not do what the source says, report it as a
  friction with the source and the observed behavior instead of reading the
  generated code.
- `authoring-palette` is contextual discovery for one parent path.
- **Catalog versus palette.** Both read the same block contracts but answer
  two questions. `flow-catalog` is a flat search of the blocks a project sees
  (`query`, `namespace`, `provider`, `detail` from `summary` to `full`), with
  `workspaceProviders` for matching blocks of workspace libraries not
  referenced yet: use it to find a block to write in FlowScript, then
  `flow-block-get` for its contract. `authoring-palette` lists what can be
  inserted at one `parentPath` of `authoring-tree` (Svelte components and
  actions, engine configuration, Catalog items), filtered for that slot, each
  item with a ready `apply` (an `authoring-mutate` call) to execute unchanged:
  use it for tree insertions, mostly frontend. For FlowScript, the code
  diagnostics and `proposedPatch` come first.
- The contract of a block (inputs, outputs, errors, examples) comes from
  `flow-block-get({ project, name })` or `authoring-palette`, never from
  library sources or other folders: do not `grep`, `sed` or `cat` a library
  or workspace folder to learn how to call a block. A diagnostic on a block
  call gives that call in `contract`; the library guide
  (`flow://lib/<library>/<guide>`) gives its configuration.
- This endpoint also relays Convertigo MCP tools that apply to Flow projects:
  `scheduler-list`/`scheduler-apply` (schedule a Flow), `requestable-execute`
  (run a Flow or transaction with `authenticatedUser` for this call only, or sign in with
  `before` for session data as in `flow://guide/authoring/blocks`), `log-view`,
  `project-list-symbols`, `project-save` (saves the frontend sources
  and tags of a project), `marketplace-*`,
  `project-security-audit`, `image-describe`, `rag-query` and read-only
  `databaseobject-*`, `browser-verify` (a vision model checks a page of the
  viewer: the way to prove the rendering for a model without vision) and
  `subagent-run` with `profile:"verifier"` (a vision sub-agent walks
  multi-step paths in the viewer and reports, see Browser Proofs) or
  `profile:"constructor"` (a write-capable Flow sub-agent for one side of a
  parallel build). Use them instead of a workaround.
- Flow libraries are not on the marketplace yet: the ones you can use are
  already in this workspace (`flow-catalog`, `project-list`). Do not search or
  import the marketplace for Flow capabilities.
- `flow-output-schema` and `flow-node-output-schema` inspect or adopt verified
  contracts; do not adopt stale learned schemas.
- `flow-resource-*` is for bounded non-FlowScript project resources, never for
  canonical Flow Svelte sources.

For public request inputs, declare explicit `_flow.inputs`; add `_flow.outputs`
only after reviewing a verified static or learned result contract. Keep domain
service details in reusable typed sub-blocks and structural constants in
`config.*`, not hidden in Rhino or duplicated across application Flows.

## Completion

When `tools/list` advertises `report-create`, report at most one concise, reproducible
product friction per turn through that relayed tool. Missing capabilities and workarounds
count even without a tool error. Omit secrets and personal data. The legacy
endpoint owns feedback consent and storage: never enable reporting or bypass a
refusal. If unavailable, describe the friction in the final answer instead of
writing an agent-local feedback file.

POC completion means the requested business path runs and the representative
visible behavior is proved in the preview. Build only to give an address (Browser
Proofs) or when asked. Do not add exhaustive browser matrices, schema adoption
or unrelated hardening unless requested. Report remaining mocks, unavailable browser control or runtime warnings honestly.

An application handed to users (acceptance criteria, e-mail links, a URL to
share) is a delivery. Its definition of done adds the production build
(`frontend-svelte-action` `build`, served under `DisplayObjects/mobile/`, user
links on that URL), the demo sign-in off by default behind `config.demo.login`,
`corsOrigin` left on the same-origin default, and database passwords through
symbol references (`flow://guide/start`).

Native bean writes refuse invalid scalar values; inspect `fixes` and `normalizations` (property, before, after) before continuing. Never rely on an invalid value becoming zero, false or the first enum constant.

Entity backend access: model-set scaffolds the unique private app.entityAccess
without overwriting existing sources, and a project-local EntityGateway (hidden,
signed-in sessions) only with gateway: true, for EntityTable/EntityForm pages. Reads
require an authenticated user by default; publicRead explicitly opens anonymous
entities. Writes stay denied until the application policy opens them. Optional
model ACLs only add denials. Public custom facades use checkAccess:true; trusted
entity primitives default to false. Gateway operations are list/read/count/
options/describe/create/update/delete (save classifies create/update); never
initialize or demoReset. EntityTable/EntityForm call this application's local
EntityGateway by default; targetProject is optional, only for another application.
Use describe capabilities for custom commands (Toolbar context.permissions.create),
ordinary select/saved/deleted events for editing and refresh, and ownershipFilter
only as an extra display filter, never a substitute for server scope. The form
uses create/update, never upsert. See flow://guide/entities/policy, One access policy.

A refusal by a policy, model ACL or authorization slot, including on a relation target needed by options or validation, triggers no DDL (a refused target only omits labels); a refusal depending on data or a hook can occur after schema creation.

Entity data operations support HSQLDB and PostgreSQL only; MariaDB is not qualified
for Entity CRUD. initialize/demoReset are exported blocks (private:false).
Initialization callers need their application guard. A reset Flow must be private;
an HTTP entry point verifies ADMIN then uses requestable.call. Demo reset runs
only in Studio, or when the server symbol lib_flow_entity.demoReset.enabled is
true (false by default). A project demo login flag does not enable reset.
Trusted owner creation
prefers the session, else an explicit owner. describe is metadata-only, with an
explicit UI projection and no unreadable relation metadata. SQL names/DDL stay
out of public errors; the authenticated MCP author can use code-run with
entity.initialize({dryRun:true}) for the additive plan. See Backend preview boundary.

Project `docs/` is not published over HTTP; keep notes and handoffs in `docs/generated/`.
