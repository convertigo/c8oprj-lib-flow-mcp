---
name: convertigo-flow-cli
description: Create or change a Convertigo Flow project as files on disk with the c8o command, without an MCP client. Use on the files of a Flow project (_flow/flows, _flow/blocks, .flow.svelte pages) when c8o is on the PATH, to check, sync, run and view it, and read its guides.
---

# Convertigo Flow with c8o

New project: `c8o create <Project>` says which files to write, then
`c8o guide example` shows a whole small application to imitate.
Existing project: read its files, then `c8o guide sources`.
Project files are authoritative. Commands: `c8o help`.

## The files

| What | File |
| --- | --- |
| Flow (FlowScript v3, `const _flow`, no `export`) | `_flow/flows/<Flow>.flow.js` |
| Project block | `_flow/blocks/<ns>/<name>.block.js`, its browser side `<name>.browser.js` |
| Page, layout, component | `.flow.svelte` under `_flow/frontbuilder/svelte/model/<App>/src/` |
| Theme | `.flow.css` under the same `src/` |
| Entity model | `_flow/data/model.yaml` |

The page speaks the language of the request.
The engine writes `_flow/schemas/**`, `c8oProject.yaml` and `_c8oProject/**`:
never edit them.

## The loop

1. Read and edit the project files.
2. `c8o check` validates the changed files and saves nothing; `c8o sync`
   validates and saves them (blocks, model, Flows, then pages). After a model
   change, `c8o sync --gateway` also creates the `EntityGateway` of its pages.
   `c8o sync` also publishes the Flow with its inputs and `_flow` accessibility:
   no `flow-sync-inputs` or `project-save` step.
3. Read every line of the answer:
   - `saved`: done. `saved, normalized by the engine`: read the file again
     before your next edit.
   - `REFUSED`, then `path:line: severity CODE (block.property): message` and
     `fix:`: nothing was saved. Fix the file and sync again before running it:
     `c8o run` reads the file on disk. `c8o call` keeps the last synced version.
   - `PENDING`: the file changed during the sync; sync it again.
   A Flow that uses a new block: sync them together; `check` does not see a
   block it has not saved.
4. `c8o run <Flow> key=value key:=<json>` tests in the engine without a session,
   the full result as JSON on stdout, notes on stderr. `c8o call <Flow> k=v`
   calls the Flow as an app client does. Trust its result. Sign in with the app's
   sign-in Flow, use `--as manager` / `--as contributor` for separate sessions,
   and free a licence session with `c8o session end --as <name>`.
   Use `--anonymous` for a public Flow without a session. Skip custom HTTP clients.
   `c8o session demo` lists the demo accounts;
   `c8o session demo <account> --as <name>` opens one without its password.
   Never guess passwords, create unrequested accounts or bypass authentication.
   If access fails, stop and report it.
   `c8o view` prints the viewer URL on its first line; open it with
   Playwright `browser_navigate`, not `mobile_builder_open`. For a signed-in page, sign in on the
   app's own sign-in page in the browser with an account the task gives;
   without one, say the signed-in view was not checked.
   Work and check there. Before giving an address, build and check its URL once.

Exit code: 0 ok, 1 refused, pending or failed, 2 usage or connection error.
Chain with `&&`; in a pipe, `set -o pipefail`. `--json` gives the whole result.

## Guides and tools

- `c8o guide` gives the tree of guides; `flow://guide/<path>` is
  `c8o guide <path>`, `flow://lib/...` is `c8o guide flow://lib/...`.
- For what the example does not show, one guide: `c8o guide entities` for
  stored data, `c8o guide sql` for direct SQL, `c8o guide authoring/source`
  for Flow accessibility, `c8o guide authoring/data` for HTTP errors,
  `c8o guide frontend-svelte/loop` for pages.
- Find blocks with `c8o blocks <word>` or `--namespace <ns>`; a library's
  blocks appear once the project references it.
- `c8o marketplace <word>`, `c8o import <entry>` (`c8o help import`):
  templates and libraries.
- `c8o block <ns.name>`: a block's contract. `c8o tools [word]` lists the
  engine tools, `c8o help <tool>` gives their arguments, and any tool a guide
  names runs as `c8o <tool> key=value` (the project is added).
- A guide step `code-set`, `code-patch`, `code-promote`,
  `flow-entity-model-set`, `frontend-svelte-mutate` or `authoring-mutate`:
  edit the file, then `c8o sync`. `flow-crud-upsert` and
  `flow-fullsync-scaffold` do not exist in this mode.
- "Through the MCP" in a specification means through `c8o`.
