// node --test cli/c8o.test.mjs : c8o against a fake Flow MCP endpoint (answers shaped like the real ones).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, statSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const C8O = join(dirname(fileURLToPath(import.meta.url)), "c8o.mjs");
const calls = [], appCalls = [];
let server, serverReady, url;
const viewerRunning = new Set();
const unavailableRequestable = { error: { code: "-1", message: "Unable to execute the requested requestable.",
  details: "", context: "", exception: "", stacktrace: "", attr: { project: "P", sequence: "new_flow", type: "c8o" } } };

const TOOLS = [
  { name: "flow-source-sync", description: "Checks and saves changed source files. More.", inputSchema: { type: "object", required: ["project"],
    properties: { project: { type: "string", description: "Project." }, paths: { type: "array" }, dryRun: { type: "boolean" } } } },
  { name: "code-run", description: "Runs a Flow.", inputSchema: { type: "object", properties: { project: { type: "string" }, name: { type: "string" } } } },
  { name: "numeric-tool", inputSchema: { type: "object", properties: {
    count: { type: "integer" }, rate: { type: "number" },
    nullableFlag: { type: ["boolean", "null"] }, nullableCount: { type: ["null", "integer"] },
    nullableRate: { type: ["number", "null"] }, nullableText: { type: ["string", "null"] },
    mixed: { type: ["boolean", "integer", "null"] },
  } } },
  { name: "flow-resource-search", description: "Searches guides.", inputSchema: { type: "object", properties: { query: { type: "string" } } } },
  { name: "echo-secret", description: "Echoes.", inputSchema: { type: "object", properties: {} } },
  { name: "tools-more", description: "The tools outside this list.", inputSchema: { type: "object", properties: { name: { type: "string" } } } },
  { name: "flow-project-bootstrap", description: "Creates a project.", inputSchema: { type: "object", properties: { project: { type: "string" } } } },
];
const SKILL = "---\nname: convertigo-flow-cli\ndescription: Build or change a Flow project with c8o.\n---\n\n# Convertigo Flow with c8o\n";
const MORE = [{ name: "scheduler-list", description: "Lists jobs." }, { name: "scheduler-apply", description: "Preview or save jobs." }];
const MORE_SCHEMA = {
  "scheduler-list": { type: "object", properties: { project: { type: "string", description: "Project." } } },
  "scheduler-apply": { type: "object", properties: {
    project: { type: "string" }, dryRun: { type: "boolean", default: true }, enabled: { type: "boolean", default: true },
    name: { type: "string" },
  } },
};

const SQL_PROVIDER = { block: "sql.query", project: "lib_flow_sql" };
const SQL_GUIDE = "flow://lib/lib_flow_sql/sql";
const diag = { severity: "error", code: "INVALID_EXPRESSION", line: 7, block: "if", property: "condition",
  message: "Unknown expression function: date.add", expression: "!date.add({})", hint: "Call date.add on its own line." };
const ok = (extra = {}) => ({ result: { content: [{ type: "text", text: "OK. app.x. keys: ok, name. Use structuredContent for data." }],
  structuredContent: { ok: true, ...extra } } });
const SYNC = {
  isError: true,
  content: [{ type: "text", text: "Error [FLOWSCRIPT_VALIDATION_FAILED]: at line 7. See structuredContent.error." }],
  structuredContent: { ok: false, dryRun: false, summary: { checked: 4, applied: 3, refused: 2, rewritten: 1 },
    results: [
      { path: "_flow/blocks/app/x.block.js", type: "block", applied: true, rewritten: true, note: "The engine normalized this file.",
        response: ok({ warnings: ["Move structural endpoints to config."] }) },
      { path: "_flow/flows/w.flow.js", type: "flow", applied: true,
        response: { result: { content: [{ type: "text", text: "OK. warnings=1: Put the related writes in one sql.transaction. keys: ok, qname. Use structuredContent for data." }],
          structuredContent: { ok: true } } } },
      { path: "_flow/flows/p.flow.js", type: "flow", applied: true, note: "Changed on disk during the sync: sync it again.", response: ok() },
      { path: "_flow/flows/a.flow.js", type: "flow", note: "Not saved.",
        response: { result: { isError: true, content: [{ type: "text", text: "Error [FLOWSCRIPT_VALIDATION_FAILED]: at line 7" }],
          structuredContent: { ok: false, error: { code: "FLOWSCRIPT_VALIDATION_FAILED", diagnostics: [diag] } } } } },
      { path: "_flow/data/model.yaml", type: "model", note: "Not saved.",
        response: { result: { isError: true, content: [{ type: "text", text: "Error [ENTITY_MODEL_INVALID]" }],
          structuredContent: { ok: false, error: { code: "ENTITY_MODEL_INVALID", proposedPatch: { type: "int64" }, diagnostics: [{
            severity: "error", code: "ENTITY_MODEL_INVALID", path: "entities.Deal.fields.amount.type", message: "unknown type" }] } } } } },
      { path: "_flow/flows/b.flow.js", type: "flow", note: "Not saved.",
        response: { result: { isError: true, content: [{ type: "text", text: "Error [FLOWSCRIPT_V3_UNSUPPORTED]: line 5" }],
          structuredContent: { ok: false, error: { code: "FLOWSCRIPT_V3_UNSUPPORTED", details: [{ severity: "error",
            code: "FLOWSCRIPT_V3_UNSUPPORTED", line: 5, message: "Outside the FlowScript v3 subset.", hint: "Use a v3 form." }] } } } } },
    ] },
};

function answer(name, args) {
  if (name === "flow-source-sync" && args.dryRun && args.project === "Dirty") return { content: [{ type: "text", text: "1 changed source." }],
    structuredContent: { ok: true, dryRun: true, results: [{ path: "_flow/flows/w.flow.js", type: "flow", response: ok() }], summary: { checked: 1, applied: 0, refused: 0, rewritten: 0 } } };
  // relayed to the Convertigo MCP: the fields of js/marketplace.js
  if (name === "marketplace-list") return { content: [{ type: "text", text: "OK. keys: entries. Use structuredContent for data." }],
    structuredContent: { returned: 1, total: 1, hasMore: false, capabilities: [{ capability: "CSV export", words: ["csv"], libraries: ["lib_csv_response: A sequence that answers CSV."] }],
      entries: [{ name: "lib_csv_response", description: "CSV responses.", status: "available", topics: ["library"] }], suggestions: [], warnings: [] } };
  if (name === "marketplace-import") return { content: [{ type: "text", text: "OK." }], structuredContent: { status: "ready", importKind: args.importedProjectName ? "starter" : "library",
    importedProjectName: args.importedProjectName || args.project, library: args.project, projectDir: "/ws/projects/" + (args.importedProjectName || args.project),
    importStatus: args.importedProjectName === "Existing" ? "already-loaded" : "imported", imported: true, referenceAdded: !!args.targetProject, referenceName: args.project, warnings: [] } };
  if (name === "flow-source-sync") {
    if (args.dryRun) return { content: [{ type: "text", text: "No changed source since the last sync." }],
      structuredContent: { ok: true, dryRun: true, results: [], summary: { checked: 0, applied: 0, refused: 0, rewritten: 0 } } };
    if (args.project === "Nothing") return { isError: true, content: [], structuredContent: { ok: false, dryRun: false,
      summary: { checked: 1, applied: 0, refused: 1, rewritten: 0 }, results: [SYNC.structuredContent.results[3]] } };
    return SYNC;
  }
  if (name === "code-run" && args.name === "empty") return { content: [] };
  if (name === "code-run" && args.name === "drafts") return { content: [], structuredContent: { ok: true, qname: "P.drafts", result: 1,
    next: "UNSAVED SOURCES: flow-app-progress lists them.", unsavedSources: { count: 2 } } };
  if (name === "code-run") return { content: [{ type: "text", text: "OK. keys: ok, result, qname. Use structuredContent for data." }],
    structuredContent: { ok: true, qname: "P.f", revision: "abc", result: { echo: args.input }, accessibilityNote: "f is public.",
      unsavedSources: { count: 0 } } };
  if (name === "frontend-svelte-action") {
    if (args.actionId === "dev.ensure") { viewerRunning.add(args.project); return { content: [], structuredContent: { status: "starting", pending: true } }; }
    if (args.project === "Exited" && !viewerRunning.has(args.project)) return { content: [], structuredContent: { generated: false, status: "exited",
      stopReason: "process-exited", next: "dev.ensure(wait:true)" } };
    if (args.project === "Timeout") return { isError: true, content: [{ type: "text", text: "Error [FRONTEND_DEV_READY_TIMEOUT]" }],
      structuredContent: { ok: false, status: "starting", pending: true, generated: false, next: "dev.ensure(wait:true)",
        error: { code: "FRONTEND_DEV_READY_TIMEOUT", message: "Dev server is still preparing after 90000 ms." } } };
    if (args.project === "Slow") return { content: [], structuredContent: { ok: true, status: "starting", pending: true, generated: false } };
    if (args.project === "Stopped" && !viewerRunning.has(args.project)) return { content: [], structuredContent: { generated: false, status: "stopped",
      stopReason: "not-started", next: "dev.ensure(wait:true)" } };
    return { content: [{ type: "text", text: "OK. keys: ok, openUrl. Use structuredContent for data." }],
      structuredContent: args.wait === "nourl" ? { ok: true, pending: true } : { ok: true, openUrl: "http://127.0.0.1:1/app/", status: "ready", args } };
  }
  if (name === "flow-resource-get" && args.uri === "flow://skills/convertigo-flow-cli/SKILL")
    return { content: [{ type: "text", text: SKILL }] };
  // the closing lines as _flow/lib/mcp.js writes them
  if (name === "flow-resource-get" && args.uri === "flow://guide/closing") return { content: [{ type: "text", text: "# Closing\nCall `flow-block-get` first." +
    "\nRelated blocks: `http.get` (contract: `flow-block-get`).\nRelated components: `Text` (contract: `code-get` with `contractBlocks`).\n" }] };
  if (name === "flow-resource-get") return { content: [{ type: "text", text: "# Guide " + args.uri + "\nkeys: kept as written" }] };
  if (name === "flow-catalog" && args.namespace === "sql") return ok({
    blocks: [], workspaceProviders: [SQL_PROVIDER], workspaceGuides: [SQL_GUIDE],
  }).result;
  if (name === "flow-catalog") return ok(args.cursor ?
    { blocks: [{ block: "json.parse", desc: "Parse JSON." }] } :
    { blocks: [{ block: "json.object", desc: "Create an object." }], nextCursor: "next" }).result;
  if (name === "flow-block-get" && args.name === "json.object") return ok({ block: { name: "json.object", properties: { value: { type: "object" } } } }).result;
  if (name === "flow-block-get") return { isError: true, content: [{ type: "text", text: "Error [UNKNOWN_BLOCK]: Unknown Flow block." }],
    structuredContent: { error: { code: "UNKNOWN_BLOCK", ...(args.name === "sql.query" ?
      { details: { workspaceProviders: [SQL_PROVIDER], workspaceGuides: [SQL_GUIDE] } } :
      { hint: "Inspect json.object." }) } } };
  if (name === "flow-project-bootstrap") return { content: [{ type: "text", text: "OK. keys: ok, project, projectDir, created. Use structuredContent for data." }],
    structuredContent: { ok: true, project: args.project, projectDir: ".", created: args.project !== "Known", devStarting: args.ui === true,
      ...(args.project === "Known" ? { configAdded: ["frontends"], warnings: [{ code: "CONFIG_KEPT", message: "The existing configuration was kept for config." }] } : {}),
      ...(args.ui ? { studioTarget: { sourcePath: `_flow/frontbuilder/svelte/model/${args.project}/src/routes/+page.flow.svelte` } } : {}),
      next: "Project is ready. Continue with project configuration or code-set." } };
  if (name === "scheduler-list") return { content: [{ type: "text", text: "OK. keys: ok, jobs. Use structuredContent for data." }],
    structuredContent: { ok: true, jobs: [{ name: "daily", project: args.project }] } };
  if (name === "scheduler-apply") return ok({ saved: args.dryRun === false }).result;
  if (name === "numeric-tool") return ok().result;
  if (name === "flow-resource-search") return { content: [{ type: "text", text: "count=1. Use structuredContent for data." }],
    structuredContent: { count: 1, hadProject: "project" in args } };
  if (name === "echo-secret") return { content: [{ type: "text", text: "header was Bearer secret-value" }] };
  if (name === "tools-more") {
    if (!args.name) return { content: [], structuredContent: { ok: true, tools: MORE } };
    if (!args.arguments) return { content: [], structuredContent: { ok: true, tool: { name: args.name,
      description: args.name === "scheduler-apply" ? "Preview or save jobs. Preview is the default." : undefined,
      inputSchema: MORE_SCHEMA[args.name] } } };
    return answer(args.name, args.arguments);
  }
  return { isError: true, content: [{ type: "text", text: "Unknown tool" }] };
}

async function startServer() {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", d => body += d);
    req.on("end", () => {
      if (req.url === "/demo-session") {  // the bench relay: demo accounts opened without their password
        res.setHeader("Content-Type", "application/json");
        if (req.method === "GET") { res.end(JSON.stringify({ accounts: ["m@example.com"] })); return; }
        const form = Object.fromEntries(new URLSearchParams(body));
        appCalls.push({ url: req.url, cookie: req.headers.cookie || "", form });
        if (form.user !== "m@example.com") { res.statusCode = 404; res.end(JSON.stringify({ error: { code: "DEMO_ACCOUNT_UNKNOWN", accounts: ["m@example.com"] } })); return; }
        res.setHeader("Set-Cookie", "JSESSIONID=s" + appCalls.length + "; Path=/convertigo");
        res.end(JSON.stringify({ user: form.user, signedIn: true }));
        return;
      }
      if (req.url.startsWith("/app/")) {  // the project's HTTP endpoint (c8o call), with a cookie session
        const form = Object.fromEntries(new URLSearchParams(body));
        appCalls.push({ url: req.url, method: req.method, hasCookie: Object.hasOwn(req.headers, "cookie"), cookie: req.headers.cookie || "", form });
        res.setHeader("Content-Type", "application/json");
        const removeSession = Object.hasOwn(form, "__removeSession") && form.__removeSession !== "false";
        if (removeSession && req.headers.cookie) { res.setHeader("Set-Cookie", "JSESSIONID=; Max-Age=0; Path=/"); res.end("{}"); return; }
        if (form.__sequence === "public") {
          if (!removeSession) {
            res.setHeader("Set-Cookie", ["JSESSIONID=s" + appCalls.length + "; Path=/convertigo", "theme=light; Expires=Wed, 21 Oct 2037 07:28:00 GMT"]);
          }
          res.end(JSON.stringify({ message: form.message }));
          return;
        }
        if (form.__sequence === "missing") {
          res.statusCode = 404;
          res.setHeader("Content-Type", "text/plain");
          res.end("not found\n");
          return;
        }
        if (form.__sequence === "new_flow") { res.end(JSON.stringify(unavailableRequestable)); return; }
        if (form.__sequence === "login") { res.setHeader("Set-Cookie", "JSESSIONID=s" + appCalls.length + "; Path=/convertigo; HttpOnly"); res.end(JSON.stringify({ ok: true })); return; }
        if (/JSESSIONID=s\d+/.test(req.headers.cookie || "")) { res.end(JSON.stringify({ user: "manager", n: form.n, list: form.list })); return; }
        res.end(JSON.stringify({ error: { message: "session required" } }));
        return;
      }
      const m = JSON.parse(body);
      calls.push({ url: req.url, headers: req.headers, body: m });
      if (m.params?.arguments?.name === "slow" || m.params?.arguments?.project === "SlowSync") { setTimeout(() => res.end(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { content: [] } })), 3000); return; }
      if (m.params?.arguments?.name === "broken") { res.statusCode = 500; res.end("<html>oops</html>"); return; }
      if (m.params?.arguments?.name === "both") { res.end(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: {}, error: { code: 1 } })); return; }
      const result = m.method === "tools/list" ? { tools: TOOLS }
        : m.method === "initialize" && req.headers.authorization === "Bearer init-quoted-value"  // an engine that quotes the token
          ? null
        : m.method === "initialize" ? { protocolVersion: "2025-06-18", serverInfo: { name: "convertigo-flow-mcp", version: "9.9.9" }, capabilities: {} }
        : answer(m.params.name, m.params.arguments);
      res.setHeader("Content-Type", "application/json");
      if (result === null) { res.end(JSON.stringify({ jsonrpc: "2.0", id: m.id, error: { code: -32001, message: "refused " + req.headers.authorization } })); return; }
      res.end(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }));
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  url = `http://127.0.0.1:${server.address().port}/flow`;
}
after(() => server?.close());

const freshTmp = () => mkdtempSync(join(tmpdir(), "c8o-tmp-"));
// cwd: a fresh folder by default, in no project (the repository is one: c8o would take lib_flow_mcp from it)
async function c8o(args, env = {}, cwd = freshTmp()) {
  if (env.C8O_URL !== "") await (serverReady ??= startServer());
  return new Promise(resolve => {
    const p = spawn(process.execPath, [C8O, ...args], { cwd, env: { PATH: process.env.PATH, HOME: mkdtempSync(join(tmpdir(), "c8o-home-")),
      TMPDIR: freshTmp(), C8O_URL: url, C8O_PROJECT: "P", C8O_CONFIG: "/nonexistent", ...env } });
    let out = "", err = "";
    p.stdout.on("data", d => out += d); p.stderr.on("data", d => err += d);
    p.on("close", code => resolve({ code, out, err }));
  });
}
const last = () => calls[calls.length - 1];

test("help needs no endpoint", async () => {
  const r = await c8o(["help"], { C8O_URL: "" });
  assert.equal(r.code, 0);
  assert.match(r.out, /c8o check \[path\.\.\.\]/);
  assert.match(r.out, /2 usage, connection or protocol error/);
  assert.equal((await c8o(["--version"], { C8O_URL: "" })).out.trim(), "0.8.0");
});

test("help lists each local command and its options without an endpoint", async () => {
  const options = {
    check: ["--gateway"], sync: ["--gateway"], run: ["--input"], call: ["--input", "--as", "--end", "--anonymous", "--json"],
    session: ["--as", "--url"], view: [], block: [], blocks: ["--namespace"], guide: [], tools: [],
    skill: ["--install"], help: [], version: [],
  };
  for (const [command, flags] of Object.entries(options)) {
    const r = await c8o(["help", command], { C8O_URL: "" });
    assert.equal(r.code, 0, r.err);
    const lines = r.out.trim().split("\n").map(line => line.trim());
    const usages = lines.filter(line => line.startsWith("c8o "));
    assert.equal(usages.length, command === "session" ? 3 : 1, r.out);
    assert.ok(usages.every(line => line.startsWith(`c8o ${command} `)), r.out);
    for (const flag of flags) assert.ok(r.out.includes(flag), r.out);
  }
});

test("help returns JSON for a local command without an endpoint", async () => {
  const r = await c8o(["help", "call", "--json"], { C8O_URL: "" });
  assert.equal(r.code, 0, r.err);
  const help = JSON.parse(r.out);
  assert.equal(help.name, "call");
  assert.match(help.usage, /c8o call <flow>/);
  assert.match(help.usage, /--end/);
  assert.match(help.usage, /--json/);
  const anonymous = help.usage.replace(/\s+/g, " ").split("--anonymous")[1].split("--json prints")[0];
  assert.match(anonymous, /setCookie: \[\] proves that no session stayed/);
  assert.match(anonymous, /nothing to set in the Flow/);
});

test("sync: refused, pending, normalized and warned files; file:line diagnostics; exit 1", async () => {
  const r = await c8o(["sync"]);
  assert.equal(r.code, 1);
  assert.match(r.out, /^_flow\/flows\/a\.flow\.js:7: error INVALID_EXPRESSION \(if\.condition\): Unknown expression function: date\.add$/m);
  assert.match(r.out, /^ {2}expression: !date\.add\(\{\}\)$/m);
  assert.match(r.out, /^ {2}fix: Call date\.add on its own line\.$/m);
  assert.match(r.out, /^_flow\/flows\/b\.flow\.js:5: error FLOWSCRIPT_V3_UNSUPPORTED: Outside the FlowScript v3 subset\.$/m);
  assert.match(r.out, /^_flow\/flows\/p\.flow\.js: PENDING/m);
  assert.match(r.out, /^_flow\/blocks\/app\/x\.block\.js: saved, normalized by the engine: read it again \(block\)$/m);
  assert.match(r.out, /warning: Move structural endpoints to config\./);
  assert.match(r.out, /^ {2}warnings=1: Put the related writes in one sql\.transaction\.$/m);
  assert.match(r.out, /4 checked, 3 saved, 2 refused, 1 normalized\./);
  assert.match(r.out, /^_flow\/data\/model\.yaml: error ENTITY_MODEL_INVALID \(entities\.Deal\.fields\.amount\.type\): unknown type$/m);
  assert.match(r.out, /^ {2}proposed patch: \{"type":"int64"\}$/m);
  assert.match(r.out, /model\.yaml[^]*?not saved: the engine keeps the last synced version\./);
  assert.match(r.out, /a\.flow\.js[^]*?not saved: code-run \(c8o run\) reads the file from disk, c8o call and the pages keep the last synced version\./);
  assert.doesNotMatch(r.out, /structuredContent|keys: ok/);
  assert.deepEqual(last().body.params.arguments, { project: "P", dryRun: false });
  assert.equal(last().headers["x-convertigo-source-mode"], "sources");
  assert.equal(last().headers["x-convertigo-no-log"], "true");
  assert.equal(last().headers.authorization, undefined);
  assert.match(last().url, /^\/flow\?jsonOnly=true$/);
});

test("check: dry run with normalized paths; options are checked per command", async () => {
  let r = await c8o(["check", "./_flow/flows/a.flow.js", "/project/_flow/data/model.yaml", "--gateway"]);
  assert.equal(r.code, 0);
  assert.match(r.out, /No changed source since the last sync\./);
  assert.deepEqual(last().body.params.arguments,
    { project: "P", dryRun: true, paths: ["_flow/flows/a.flow.js", "_flow/data/model.yaml"], gateway: true });
  const n = calls.length;
  for (const bad of [["sync", "--project", "--json"], ["sync", "paths=_flow/x"], ["run", "f", "g"], ["run"], ["view", "--gateway"], ["sync", "--nope"], ["block"]]) {
    r = await c8o(bad);
    assert.equal(r.code, 2, bad.join(" "));
  }
  assert.equal(calls.length, n, "a usage error never calls the engine");
});

test("run: JSON result alone on stdout, notes on stderr, k=v over --input", async () => {
  const r = await c8o(["run", "f", "--input", '{"a":1,"b":"x"}', "b=y", "n:=3", "flag:=true"]);
  assert.equal(r.code, 0);
  assert.deepEqual(last().body.params.arguments, { project: "P", name: "f", input: { a: 1, b: "y", n: 3, flag: true },
    detail: "full", includeFullResult: true, allowHugeResult: true });  // never the engine's shortened result
  assert.deepEqual(JSON.parse(r.out), { echo: { a: 1, b: "y", n: 3, flag: true } });
  assert.equal(r.err.trim(), "accessibilityNote: f is public.");
  const drafts = await c8o(["run", "drafts"]);   // unsaved sources: the count and where to read the list
  assert.equal(drafts.out.trim(), "1");
  assert.equal(drafts.err.trim(), 'next: UNSAVED SOURCES: flow-app-progress lists them.\nunsavedSources: {"count":2}');
});

test("view: the URL first, extra arguments passed; no URL is a failure", async () => {
  let r = await c8o(["view", "wait:=false"]);
  assert.equal(r.code, 0);
  assert.equal(r.out.split("\n")[0], "http://127.0.0.1:1/app/");
  const sent = last().body.params.arguments;
  assert.ok(sent.timeoutMs > 0 && sent.timeoutMs <= 90_000, "dev.sync waits within the shell limit");
  delete sent.timeoutMs;
  assert.deepEqual(sent, { actionId: "dev.sync", wait: false, project: "P" });
  r = await c8o(["view", "wait=nourl"], { C8O_VIEW_WAIT_MS: "1000" });
  assert.equal(r.code, 1);
  // a stopped or exited viewer: started in the background (dev.ensure, wait false), then dev.sync waits for it
  for (const [projectName, status] of [["Stopped", "stopped"], ["Exited", "exited"]]) {
    const n = calls.length;
    r = await c8o(["view", "--project", projectName]);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out.split("\n")[0], "http://127.0.0.1:1/app/");
    assert.deepEqual(calls.slice(n).map(c => c.body.params.arguments.actionId), ["dev.sync", "dev.ensure", "dev.sync"]);
    assert.equal(calls[n + 1].body.params.arguments.wait, false);
    assert.equal(r.err, `c8o: the viewer was ${status}; started it again.\n`);
  }
  // still starting at the deadline: asked again while time is left, then "not ready", never a killed command
  const n = calls.length;
  r = await c8o(["view", "--project", "Slow"], { C8O_VIEW_WAIT_MS: "18000" });
  assert.equal(r.code, 1);
  assert.equal(r.err, "not ready: the viewer is still starting (c8o view again in a moment).\n");
  assert.ok(calls.length - n >= 2 && calls.length - n <= 3, String(calls.length - n));
  // the engine's own readiness deadline (an error with pending) is "not ready" too, not a failure to report
  r = await c8o(["view", "--project", "Timeout"], { C8O_VIEW_WAIT_MS: "1000" });
  assert.equal(r.code, 1);
  assert.equal(r.err, "not ready: the viewer is still starting (c8o view again in a moment).\n");
});

test("deadline: past C8O_TIMEOUT_MS the command says what the engine may still do, and what to run next", async () => {
  let r = await c8o(["run", "slow"], { C8O_TIMEOUT_MS: "1000" });
  assert.equal(r.code, 2);
  assert.equal(r.err, "c8o: No answer from the engine within 1 s: the Flow may still be running in the engine: check its effect before running it again.\n");
  // a sync past the deadline: the engine may still save, so the next c8o call starts a new context
  const t = freshTmp();
  r = await c8o(["sync", "--project", "SlowSync"], { C8O_TIMEOUT_MS: "1000", TMPDIR: t });
  assert.equal(r.code, 2);
  assert.match(r.err, /within 1 s: the sync goes on in the engine: run c8o check in a moment/);
  assert.ok(readdirSync(join(t, "c8o-" + userInfo().uid)).some(f => f.startsWith("generation-")), "a new generation");
  r = await c8o(["run", "empty"]);
  assert.equal(r.code, 1, "a run without a result is no success");
  assert.equal(r.err, "c8o: the engine answered without a result.\n");
});

test("guide: served as written, a file path of the guide folder read as its URI", async () => {
  const r = await c8o(["guide", "/c8o/guide/entities/model.md"]);
  assert.equal(r.out, "# Guide flow://guide/entities/model\nkeys: kept as written\n");
  await c8o(["guide"]);
  assert.equal(last().body.params.arguments.uri, "flow://guide/start");
});

test("blocks reuses the catalog filters and displays unknown-block guidance", async () => {
  const start = calls.length;
  const listed = await c8o(["blocks", "object", "--namespace", "json"]);
  assert.equal(listed.code, 0);
  assert.match(listed.out, /json\.object: Create an object\.\njson\.parse: Parse JSON\.\n$/);
  const byWord = await c8o(["blocks", "object"]);
  assert.equal(byWord.code, 0, byWord.err);
  assert.match(byWord.out, /json\.parse: Parse JSON\.\nPage widgets \(Text, Input, Button\.\.\.\) are not listed here: c8o block <Widget> gives a widget's contract\.\n$/);
  assert.doesNotMatch((await c8o(["blocks"])).out, /Page widgets/);
  assert.deepEqual(calls.slice(start, start + 2).map(c => c.body.params), [
    { name: "flow-catalog", arguments: { project: "P", detail: "summary", query: "object", namespace: "json" } },
    { name: "flow-catalog", arguments: { project: "P", detail: "summary", query: "object", namespace: "json", cursor: "next" } },
  ]);
  const unknown = await c8o(["block", "json.value"]);
  assert.equal(unknown.code, 1);
  assert.match(unknown.err, /Inspect json\.object/);
  const known = await c8o(["block", "json.object"]);
  assert.equal(known.code, 0, known.err);
  assert.ok(known.out.includes('{"block":{"name":"json.object","properties":{"value":{"type":"object"}}}}'), known.out);
  const reference = "c8o flow-project-reference project=NoSql reference=lib_flow_sql";
  for (const command of [["blocks", "--namespace", "sql"], ["block", "sql.query"]]) {
    const args = [...command, "--project", "NoSql"];
    const isBlock = command[0] === "block";
    const result = await c8o(args);
    assert.equal(result.code, isBlock ? 1 : 0);
    const output = isBlock ? result.err : result.out;
    assert.match(output, /sql\.query: provided by lib_flow_sql/);
    assert.ok(output.includes(reference) && output.includes(SQL_GUIDE));
    const report = JSON.parse((await c8o([...args, "--json"])).out);
    const discovery = isBlock ? report.structuredContent.error.details : report;
    assert.deepEqual(discovery.workspaceProviders, [SQL_PROVIDER]);
    assert.deepEqual(discovery.workspaceGuides, [SQL_GUIDE]);
    assert.deepEqual(discovery.referenceCommands, [reference]);
  }
});

test("marketplace: the libraries of a capability word, then the entries; --topic filters", async () => {
  const start = calls.length;
  const r = await c8o(["marketplace", "csv"]);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, "capability CSV export: lib_csv_response\nlib_csv_response [available] (library): CSV responses.\n");
  await c8o(["marketplace", "--topic", "starter"]);
  assert.deepEqual(calls.slice(start).map(c => c.body.params), [
    { name: "marketplace-list", arguments: { limit: 20, search: "csv" } },
    { name: "marketplace-list", arguments: { limit: 20, topics: "starter" } },
  ]);
});

test("import: a template as a new project; a library into a project synced first, refused otherwise", async () => {
  let start = calls.length;
  const template = await c8o(["import", "template_ngxBuilderIonic", "--name", "Hello"]);
  assert.equal(template.code, 0, template.err);
  assert.equal(template.out, "Hello: imported from the marketplace (template_ngxBuilderIonic), starter, in /ws/projects/Hello.\nIts files are in that folder (--project Hello to work on it).\n");
  // then the baseline of the new project: its first c8o sync checks only the files changed after the import
  assert.deepEqual(calls.slice(start).map(c => c.body.params), [
    { name: "marketplace-import", arguments: { project: "template_ngxBuilderIonic", importedProjectName: "Hello" } },
    { name: "flow-source-sync", arguments: { project: "Hello", paths: [], dryRun: true } }]);
  // an existing project (already-loaded) keeps its sync state: its files may hold edits not synced yet
  start = calls.length;
  assert.equal((await c8o(["import", "template_ngxBuilderIonic", "--name", "Existing"])).code, 0);
  assert.deepEqual(calls.slice(start).map(c => c.body.params.name), ["marketplace-import"]);
  start = calls.length;
  const library = await c8o(["import", "lib_csv_response"]);
  assert.equal(library.code, 0, library.err);
  assert.match(library.out, /^lib_csv_response: imported from the marketplace, library, in \/ws\/projects\/lib_csv_response\.\nP: references lib_csv_response now \(lib_csv_response\); the import saved P: read c8oProject\.yaml again before editing it\.\n$/);
  assert.deepEqual(calls.slice(start).map(c => c.body.params), [
    { name: "flow-source-sync", arguments: { project: "P", dryRun: true } },
    { name: "marketplace-import", arguments: { project: "lib_csv_response", targetProject: "P" } }]);
  start = calls.length;
  const dirty = await c8o(["import", "lib_csv_response", "--into", "Dirty"]);
  assert.equal(dirty.code, 1);
  assert.equal(dirty.err, "Dirty: its files differ from the last c8o sync (_flow/flows/w.flow.js). The import saves Dirty from memory, which would overwrite them: c8o sync first, then c8o import lib_csv_response.\n");
  assert.deepEqual(calls.slice(start).map(c => c.body.params.name), ["flow-source-sync"], "nothing imported");
  const both = await c8o(["import", "x", "--name", "A", "--into", "B"]);
  assert.equal(both.code, 2);
});

test("tools behind tools-more: listed, described and called through tools-more with the project", async () => {
  let r = await c8o(["tools", "scheduler-list"]);
  assert.equal(r.out.trim(), "scheduler-list: Lists jobs.");
  r = await c8o(["tools", "scheduler-list", "--json"]);
  assert.deepEqual(JSON.parse(r.out).map(t => t.name), ["scheduler-list"]);
  r = await c8o(["help", "scheduler-list"]);
  assert.equal(r.code, 0);
  assert.match(r.out, /^ {2}project \(string\): Project\.$/m);
  r = await c8o(["help", "flow-source-sync", "--json"]);
  assert.equal(r.code, 0);
  assert.equal(JSON.parse(r.out).name, "flow-source-sync");
  r = await c8o(["help", "unknown-name"]);
  assert.equal(r.code, 2);
  assert.match(r.err, /Unknown command or tool: unknown-name/);
  r = await c8o(["scheduler-list"]);
  assert.equal(r.code, 0);
  assert.deepEqual(last().body.params, { name: "tools-more", arguments: { name: "scheduler-list", arguments: { project: "P" } } });
  assert.match(r.out, /"name": "daily"/);
  r = await c8o(["flow-resource-search", "query=date", "--json"]);
  assert.deepEqual(last().body.params.arguments, { query: "date" });
  assert.equal(JSON.parse(r.out).structuredContent.hadProject, false);
  r = await c8o(["code-set", "x=1"]);
  assert.equal(r.code, 2);
  assert.match(r.err, /Unknown command or tool: code-set/);
});

test("scheduler help uses the detailed description and shows boolean defaults", async () => {
  const r = await c8o(["help", "scheduler-apply"]);
  assert.equal(r.code, 0);
  assert.match(r.out, /\bdryRun \(boolean, default: true\)/);
  assert.match(r.out, /\benabled \(boolean, default: true\)/);
  assert.match(r.out, /^scheduler-apply: Preview or save jobs\. Preview is the default\./m);
});

test("scheduler key=value uses the advertised types and preserves explicit JSON", async () => {
  const r = await c8o(["scheduler-apply", "dryRun=false", 'enabled:="true"', "name=42", "--json"]);
  assert.equal(r.code, 0);
  assert.deepEqual(last().body.params.arguments.arguments, { dryRun: false, enabled: "true", name: "42", project: "P" });
  assert.equal(JSON.parse(r.out).structuredContent.saved, true);
  const invalid = await c8o(["scheduler-apply", "dryRun=no"]);
  assert.equal(invalid.code, 2);
  assert.match(invalid.err, /dryRun.*boolean.*dryRun:=<json>/);
  assert.equal(last().body.params.arguments.arguments, undefined);
});

test("numeric key=value accepts finite numbers and rejects invalid integers and numbers", async () => {
  for (const [key, value] of [
    ["count", "1.0000000000000001"], ["count", "1.5"], ["count", "1.0"], ["count", "1e3"],
    ["count", "9007199254740992"], ["rate", ""], ["rate", "1e999"],
  ]) {
    const invalid = await c8o(["numeric-tool", key + "=" + value]);
    assert.equal(invalid.code, 2);
    assert.ok(invalid.err.includes(key + ":=<json>"));
  }
  const r = await c8o(["numeric-tool", "count=-3", "rate=1.25e-2"]);
  assert.equal(r.code, 0);
  assert.deepEqual(last().body.params.arguments, { count: -3, rate: 0.0125 });
});

test("key=value coerces nullable scalars and preserves other unions as strings", async () => {
  const r = await c8o(["numeric-tool", "nullableFlag=false", "nullableCount=+0012",
    "nullableRate=1e3", "nullableText=0012", "mixed=false"]);
  assert.equal(r.code, 0);
  assert.deepEqual(last().body.params.arguments, {
    nullableFlag: false, nullableCount: 12, nullableRate: 1000, nullableText: "0012", mixed: "false",
  });
});

test("skill: printed as served, or installed in a skills folder", async () => {
  let r = await c8o(["skill"]);
  assert.equal(r.code, 0);
  assert.equal(r.out, SKILL);
  assert.deepEqual(last().body.params.arguments, { uri: "flow://skills/convertigo-flow-cli/SKILL", format: "text" });
  const dir = mkdtempSync(join(tmpdir(), "c8o-skills-"));
  r = await c8o(["skill", "--install", dir]);
  assert.equal(r.code, 0);
  assert.equal(r.out.trim(), join(dir, "convertigo-flow-cli", "SKILL.md"));
  assert.equal(readFileSync(join(dir, "convertigo-flow-cli", "SKILL.md"), "utf8"), SKILL);
  r = await c8o(["skill", "x=1"]);
  assert.equal(r.code, 2);
});

test("call: a cookie session kept between calls, named sessions, ended by __removeSession", async () => {
  const tmp = freshTmp();
  let r = await c8o(["call", "whoami"], { TMPDIR: tmp });
  assert.equal(r.code, 1);
  assert.match(r.err, /session required/);
  r = await c8o(["call", "login", "user=m@example.com", "--as", "m"], { TMPDIR: tmp });
  assert.equal(r.code, 0);
  assert.equal(appCalls[appCalls.length - 1].url, "/app/P/.json");
  assert.deepEqual(appCalls[appCalls.length - 1].form, { __sequence: "login", user: "m@example.com" });
  r = await c8o(["session", "show", "--as", "m"], { TMPDIR: tmp });
  assert.equal(r.out.trim(), "session cookies: JSESSIONID");
  r = await c8o(["call", "whoami", "--as", "m", "n:=3", "list:=[1,2]"], { TMPDIR: tmp });
  assert.equal(r.code, 0);
  assert.deepEqual(JSON.parse(r.out), { user: "manager", n: "3", list: "[1,2]" });
  assert.match(appCalls[appCalls.length - 1].cookie, /^JSESSIONID=s\d+$/);
  r = await c8o(["call", "whoami"], { TMPDIR: tmp });  // another session: not signed in
  assert.equal(r.code, 1);
  r = await c8o(["session", "end", "--as", "m"], { TMPDIR: tmp });
  assert.equal(r.out.trim(), "session ended");
  assert.equal(appCalls[appCalls.length - 1].form.__removeSession, "true");
  assert.match(appCalls[appCalls.length - 1].cookie, /^JSESSIONID=s\d+$/);
  r = await c8o(["session", "show", "--as", "m"], { TMPDIR: tmp });
  assert.equal(r.out.trim(), "no session");
  r = await c8o(["call", "login", "--as", "m", "--end"], { TMPDIR: tmp });
  assert.equal(appCalls[appCalls.length - 1].form.__removeSession, "true");
  r = await c8o(["session", "show", "--as", "m"], { TMPDIR: tmp });
  assert.equal(r.out.trim(), "no session");
});

test("call --anonymous --json: defaults to a stateless POST without touching the jar", async () => {
  const tmp = freshTmp();
  const env = { TMPDIR: tmp };
  const args = ["call", "public", "message=hello", "--as", "m", "--anonymous", "--json"];
  let r = await c8o(args, env);
  assert.equal(r.code, 0, r.err);
  assert.equal(appCalls.at(-1).form.__removeSession, "true");
  assert.deepEqual(readdirSync(tmp), []);

  r = await c8o(["call", "login", "--as", "m"], env);
  assert.equal(r.code, 0, r.err);
  const dir = join(tmp, "c8o-" + userInfo().uid);
  const [name] = readdirSync(dir);
  const file = join(dir, name);
  const before = readFileSync(file);
  const inode = statSync(file).ino;

  r = await c8o(args, env);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.err, "");
  assert.equal(appCalls.at(-1).method, "POST");
  assert.equal(appCalls.at(-1).hasCookie, false);
  assert.equal(appCalls.at(-1).form.__removeSession, "true");
  assert.deepEqual(JSON.parse(r.out), { status: 200, setCookie: [], body: { message: "hello" } });
  assert.deepEqual(readdirSync(dir), [name]);
  assert.deepEqual(readFileSync(file), before);
  assert.equal(statSync(file).ino, inode);

  for (const explicit of [
    ["__removeSession=false"],
    ["--input", '{"__removeSession":false}'],
  ]) {
    r = await c8o([...args, ...explicit], env);
    assert.equal(r.code, 0, r.err);
    assert.equal(appCalls.at(-1).form.__removeSession, "false");
    assert.equal(appCalls.at(-1).hasCookie, false);
    assert.deepEqual(JSON.parse(r.out), { status: 200, setCookie: ["JSESSIONID", "theme"], body: { message: "hello" } });
    assert.deepEqual(readFileSync(file), before);
    assert.equal(statSync(file).ino, inode);
  }
  r = await c8o([...args, "--end", "__removeSession=false"], env);
  assert.equal(r.code, 0, r.err);
  assert.equal(appCalls.at(-1).form.__removeSession, "true");
  assert.equal(appCalls.at(-1).hasCookie, false);
  assert.deepEqual(readFileSync(file), before);
  r = await c8o(args.filter(arg => arg !== "--anonymous"), env);
  assert.equal(r.code, 0, r.err);
  assert.equal(appCalls.at(-1).hasCookie, true);
  assert.equal(Object.hasOwn(appCalls.at(-1).form, "__removeSession"), false);
});

test("call --json: HTTP 200 application errors and HTTP 404 text are both on stdout with exit 1", async () => {
  let r = await c8o(["call", "whoami", "--anonymous", "--json"]);
  assert.equal(r.code, 1);
  assert.equal(r.err, "");
  assert.deepEqual(JSON.parse(r.out), { status: 200, setCookie: [], body: { error: { message: "session required" } } });

  r = await c8o(["call", "missing", "--json"]);
  assert.equal(r.code, 1);
  assert.equal(r.err, "");
  assert.deepEqual(JSON.parse(r.out), { status: 404, setCookie: [], body: "not found\n" });
});

test("call: an unavailable requestable in an existing named session suggests signing in again", async () => {
  const env = { TMPDIR: freshTmp() };
  const open = await c8o(["call", "login", "--as", "reviewer"], env);
  assert.equal(open.code, 0, open.err);
  const args = ["call", "new_flow", "--as", "reviewer"];
  const hint = "c8o: Check the Flow name and that the Flow is public. A session keeps the project version from its first call: if this Flow was added later, run c8o session end --as reviewer, then sign in again.\n";
  const before = appCalls.length;
  let r = await c8o(args, env);
  assert.equal(r.code, 1);
  assert.equal(r.out, "");
  assert.equal(appCalls.length, before + 1);
  assert.equal(r.err, JSON.stringify(unavailableRequestable, null, 2) + "\n" + hint);

  r = await c8o([...args, "--json"], env);
  assert.equal(r.code, 1);
  assert.deepEqual(JSON.parse(r.out), { status: 200, setCookie: [], body: unavailableRequestable });
  assert.equal(r.err, hint);
  assert.equal(appCalls.length, before + 2);

  for (const [otherwise, otherEnv] of [
    [args, { TMPDIR: freshTmp() }],
    [[...args, "--anonymous"], env],
    [["call", "missing", "--as", "reviewer"], env],
  ]) {
    r = await c8o([...otherwise, "--json"], otherEnv);
    assert.equal(r.code, 1);
    assert.equal(r.err, "");
  }

  // the default kept session (no --as) gets the same hint, without --as in the command
  const plain = { TMPDIR: freshTmp() };
  assert.equal((await c8o(["call", "login"], plain)).code, 0);
  r = await c8o(["call", "new_flow", "--json"], plain);
  assert.equal(r.code, 1);
  assert.equal(r.err, hint.replace(" --as reviewer", ""));
});

// A server session keeps, per context, the project copy of its first call: after a sync that saved, c8o names a new one.
const lastApp = () => appCalls[appCalls.length - 1];

test("call after a sync that saved: a new __context, the same for the next calls, another one after the next sync", async () => {
  const env = { TMPDIR: freshTmp() };
  assert.equal((await c8o(["call", "login"], env)).code, 0);
  assert.equal((await c8o(["sync"], env)).code, 1);  // the fixture saves 3 files and refuses 2
  let r = await c8o(["call", "whoami", "n=1"], env);
  assert.equal(r.code, 0, r.err);
  const first = lastApp().form.__context;
  assert.match(first, /^c8o-[\w-]+$/);
  assert.deepEqual(lastApp().form, { __sequence: "whoami", n: "1", __context: first });
  await c8o(["call", "whoami"], env);
  assert.equal(lastApp().form.__context, first);
  await c8o(["sync"], env);
  await c8o(["call", "whoami"], env);
  assert.match(lastApp().form.__context, /^c8o-[\w-]+$/);
  assert.notEqual(lastApp().form.__context, first);
  // a __context given by the caller is kept, and --anonymous has no context to leave
  await c8o(["call", "whoami", "__context=mine"], env);
  assert.equal(lastApp().form.__context, "mine");
  await c8o(["call", "public", "--anonymous"], env);
  assert.equal(Object.hasOwn(lastApp().form, "__context"), false);
});

test("call without a sync that saved: no __context (no sync, check, nothing saved, session opened after the sync)", async () => {
  const env = { TMPDIR: freshTmp() };
  assert.equal((await c8o(["call", "login"], env)).code, 0);
  await c8o(["call", "whoami"], env);
  assert.equal(Object.hasOwn(lastApp().form, "__context"), false);
  await c8o(["check"], env);
  await c8o(["sync", "--project", "Nothing"], env);
  await c8o(["call", "whoami"], env);
  assert.equal(Object.hasOwn(lastApp().form, "__context"), false);
  await c8o(["call", "whoami", "--project", "Nothing"], env);
  assert.equal(lastApp().url, "/app/Nothing/.json");
  assert.equal(Object.hasOwn(lastApp().form, "__context"), false);
  // the sync of P that saves: the session opened before it changes context, one opened after it does not
  await c8o(["sync"], env);
  await c8o(["call", "whoami"], env);
  assert.match(lastApp().form.__context, /^c8o-/);
  assert.equal((await c8o(["call", "login", "--as", "late"], env)).code, 0);
  await c8o(["call", "whoami", "--as", "late"], env);
  assert.equal(Object.hasOwn(lastApp().form, "__context"), false);
});

test("call in a new __context keeps the session's cookies", async () => {
  const env = { TMPDIR: freshTmp() };
  assert.equal((await c8o(["call", "login"], env)).code, 0);
  await c8o(["call", "whoami"], env);
  const cookie = lastApp().cookie;
  assert.match(cookie, /^JSESSIONID=s\d+$/);
  await c8o(["sync"], env);
  const r = await c8o(["call", "whoami"], env);
  assert.deepEqual(JSON.parse(r.out), { user: "manager" });  // still signed in
  assert.match(lastApp().form.__context, /^c8o-/);
  assert.equal(lastApp().cookie, cookie);
  assert.equal((await c8o(["session", "show"], env)).out.trim(), "session cookies: JSESSIONID");
  await c8o(["call", "whoami"], env);
  assert.equal(lastApp().cookie, cookie);
});

test("call after a sync that saved: each named session has its context, in its own HTTP session", async () => {
  const env = { TMPDIR: freshTmp() };
  const seen = {};
  for (const as of ["manager", "contributor"]) assert.equal((await c8o(["call", "login", "--as", as], env)).code, 0);
  await c8o(["sync"], env);
  for (const as of ["manager", "contributor", "manager"]) {
    await c8o(["call", "whoami", "--as", as], env);
    assert.match(lastApp().form.__context, /^c8o-/);
    assert.match(lastApp().cookie, /^JSESSIONID=s\d+$/);
    if (seen[as]) assert.deepEqual({ cookie: lastApp().cookie, context: lastApp().form.__context }, seen[as]);
    seen[as] = { cookie: lastApp().cookie, context: lastApp().form.__context };
  }
  // the engine names a context <HTTP session>_<name>: two sessions never share one
  assert.notEqual(seen.manager.cookie, seen.contributor.cookie);
});

test("session demo: accounts listed, a session opened without a password, an unknown account refused", async () => {
  const tmp = freshTmp();
  let r = await c8o(["session", "demo"], { TMPDIR: tmp });
  assert.equal(r.out.trim(), "demo accounts: m@example.com");
  r = await c8o(["session", "demo", "m@example.com", "--as", "m"], { TMPDIR: tmp });
  assert.equal(r.code, 0);
  assert.equal(r.out.trim(), "session opened: m@example.com (--as m)");
  assert.deepEqual(appCalls[appCalls.length - 1].form, { user: "m@example.com" });
  r = await c8o(["call", "whoami", "--as", "m"], { TMPDIR: tmp });
  assert.equal(r.code, 0);
  r = await c8o(["session", "demo", "x@example.com", "--as", "x"], { TMPDIR: tmp });
  assert.equal(r.code, 1);
  assert.match(r.err, /no demo session for x@example\.com \(demo accounts: m@example\.com\)\. Never guess a password/);
  r = await c8o(["session", "demo"], { TMPDIR: tmp, C8O_URL: url.replace("/flow", "/mcp-elsewhere") });
  assert.equal(r.code, 2);
  assert.match(r.err, /provides no demo session/);
});

test("session cookie: the session's cookies for Playwright's addCookies, with their path; none without a session", async () => {
  const tmp = freshTmp();
  let r = await c8o(["session", "cookie", "--as", "m"], { TMPDIR: tmp, C8O_BROWSER_URL: "http://127.0.0.1:19600" });
  assert.equal(r.code, 1);
  assert.match(r.err, /no session --as m: open one first/);
  await c8o(["session", "demo", "m@example.com", "--as", "m"], { TMPDIR: tmp });
  r = await c8o(["session", "cookie", "--as", "m"], { TMPDIR: tmp });  // the relay's endpoint says nothing of the browser
  assert.equal(r.code, 2);
  assert.match(r.err, /--url <viewer URL>/);
  r = await c8o(["session", "cookie", "--as", "m"], { TMPDIR: tmp, C8O_BROWSER_URL: "http://127.0.0.1:19600" });
  assert.equal(r.code, 0);
  const [cookie, ...more] = JSON.parse(r.out);
  assert.equal(more.length, 0);
  assert.deepEqual({ ...cookie, value: "*" }, { name: "JSESSIONID", value: "*", domain: "127.0.0.1", path: "/convertigo",
    httpOnly: true, secure: false, sameSite: "Lax" });
  assert.match(r.err, /addCookies/);
  r = await c8o(["session", "cookie", "--as", "m", "--url", "https://viewer.example.com:8443/convertigo/gw/x/"], { TMPDIR: tmp });
  assert.equal(JSON.parse(r.out)[0].domain, "viewer.example.com");
  assert.equal(JSON.parse(r.out)[0].secure, true);
  r = await c8o(["call", "whoami", "--as", "m"], { TMPDIR: tmp });  // the session itself is unchanged
  assert.equal(r.code, 0);
  r = await c8o(["session", "end", "--as", "m"], { TMPDIR: tmp });
  r = await c8o(["session", "cookie", "--as", "m"], { TMPDIR: tmp, C8O_BROWSER_URL: "http://127.0.0.1:19600" });
  assert.equal(r.code, 1);
});

test("the tool list is cached per user and identity", async () => {
  const tmp = freshTmp();
  await c8o(["tools"], { TMPDIR: tmp });
  const n = calls.filter(c => c.body.method === "tools/list").length;
  await c8o(["scheduler-list"], { TMPDIR: tmp });
  assert.equal(calls.filter(c => c.body.method === "tools/list").length, n);
});

test("headers of a host: the file's, C8O_HEADERS over them, on each engine call; the CLI's own are kept", async () => {
  const dir = mkdtempSync(join(tmpdir(), "c8o-cfg-")), file = join(dir, "c8o.json");
  writeFileSync(file, JSON.stringify({ project: "P", headers: { "X-Convertigo-Conversation-Id": "conv-file",
    "X-Convertigo-Viewer-Debug-Port": 9333, "x-convertigo-source-mode": "full", "X-Convertigo-No-Log": "false" } }));
  let r = await c8o(["view"], { C8O_CONFIG: file, C8O_HEADERS: JSON.stringify({ "X-Convertigo-Conversation-Id": "conv-env" }) });
  assert.equal(r.code, 0, r.err);
  const sent = last().headers;
  assert.equal(sent["x-convertigo-conversation-id"], "conv-env");
  assert.equal(sent["x-convertigo-viewer-debug-port"], "9333");
  assert.equal(sent["x-convertigo-source-mode"], "sources");
  assert.equal(sent["x-convertigo-no-log"], "true");
  // the tool list depends on them (profile, tool set): another cache entry
  const tmp = freshTmp();
  await c8o(["tools"], { TMPDIR: tmp, C8O_HEADERS: JSON.stringify({ "X-Convertigo-Agent-Profile": "a" }) });
  const n = calls.filter(c => c.body.method === "tools/list").length;
  await c8o(["tools"], { TMPDIR: tmp, C8O_HEADERS: JSON.stringify({ "X-Convertigo-Agent-Profile": "b" }) });
  assert.equal(calls.filter(c => c.body.method === "tools/list").length, n + 1);
  for (const bad of ["[1]", "{not json", JSON.stringify({ "Bad Name": "x" }), JSON.stringify({ "X-A": "one\ntwo" }), JSON.stringify({ "X-A": {} })]) {
    r = await c8o(["view"], { C8O_HEADERS: bad });
    assert.equal(r.code, 2, bad);
    assert.match(r.err, /C8O_HEADERS/, bad);
  }
});

test("version: the CLI alone without an endpoint, then the engine's; --version is the CLI's", async () => {
  let r = await c8o(["version"], { C8O_URL: "" });
  assert.equal(r.code, 0);
  assert.equal(r.out, "0.8.0\n");
  const before = calls.length;
  r = await c8o(["--version"]);
  assert.equal(r.out, "0.8.0\n");
  assert.equal(calls.length, before, "--version calls nothing");
  r = await c8o(["version"]);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.out.trim().split("\n"), ["0.8.0", "engine convertigo-flow-mcp 9.9.9"]);
  assert.equal(last().body.method, "initialize");
  r = await c8o(["version"], { C8O_URL: "http://127.0.0.1:9/flow" });
  assert.equal(r.code, 2);
  assert.equal(r.out, "0.8.0\n");
  assert.match(r.err, /Cannot reach the engine/);
});

test("version: the token is masked in an engine error about it", async () => {
  const f = join(mkdtempSync(join(tmpdir(), "c8o-tok-")), "token");
  writeFileSync(f, "init-quoted-value\n");
  const r = await c8o(["version"], { C8O_TOKEN_FILE: f });
  assert.equal(r.code, 2);
  assert.match(r.err, /refused Bearer <token>/);
  assert.doesNotMatch(r.out + r.err, /init-quoted-value/);
});

// Windows has no uid: userInfo().uid is -1 there (and a stat uid 0), which the POSIX check of the private folder took for
// another user's folder: a sync that saved was reported as failed, and a session call failed before its request.
test("Windows (no uid): sessions, generations and the tool cache in the profile's folder; a saved sync and a session call succeed", async () => {
  const dir = mkdtempSync(join(tmpdir(), "c8o-win-")), preload = join(dir, "no-uid.cjs"), local = join(dir, "LocalAppData");
  writeFileSync(preload, 'const os = require("node:os"); const info = os.userInfo;\n'
    + "os.userInfo = options => Object.assign(info.call(os, options), { uid: -1, gid: -1 });\n"
    + 'require("node:module").syncBuiltinESMExports();\n');
  const env = { TMPDIR: freshTmp(), NODE_OPTIONS: "--require " + preload, LOCALAPPDATA: local };
  assert.equal((await c8o(["call", "login"], env)).code, 0);
  let r = await c8o(["sync"], env);
  assert.equal(r.code, 1, r.err);  // the fixture refuses 2 of its files: not an error of the folder
  assert.doesNotMatch(r.err, /not private/);
  r = await c8o(["call", "whoami"], env);
  assert.equal(r.code, 0, r.err);
  assert.match(lastApp().form.__context, /^c8o-/);
  assert.equal((await c8o(["tools"], env)).code, 0);
  const files = readdirSync(join(local, "c8o"));
  for (const prefix of ["session-", "generation-", "tools-"]) assert.ok(files.some(f => f.startsWith(prefix)), prefix + " in " + files.join());
});

test("token file: sent as a bearer header, masked in any output", async () => {
  const f = join(mkdtempSync(join(tmpdir(), "c8o-tok-")), "token");
  writeFileSync(f, "secret-value\n");
  let r = await c8o(["view"], { C8O_TOKEN_FILE: f });
  assert.equal(last().headers.authorization, "Bearer secret-value");
  r = await c8o(["echo-secret"], { C8O_TOKEN_FILE: f });
  assert.match(r.out, /Bearer <token>/);
  r = await c8o(["echo-secret", "--json"], { C8O_TOKEN_FILE: f });
  assert.doesNotMatch(r.out + r.err, /secret-value/);
});

test("connection refused and protocol errors: exit 2 with a short message", async () => {
  let r = await c8o(["view"], { C8O_URL: "http://127.0.0.1:9/flow" });
  assert.equal(r.code, 2);
  assert.match(r.err, /^c8o: Cannot reach the engine/);
  r = await c8o(["run", "broken"]);
  assert.equal(r.code, 2);
  assert.match(r.err, /^c8o: No JSON-RPC answer from the engine \(HTTP 500\)/);
  r = await c8o(["run", "both"]);
  assert.equal(r.code, 2);
});

// A host such as Tigo runs its agent in the workspace, not in a project, and gives it its MCP token in a variable.
function workspace() {
  const ws = mkdtempSync(join(tmpdir(), "c8o-ws-"));
  for (const name of ["Demo", "Other"]) {
    mkdirSync(join(ws, name, "_flow", "flows"), { recursive: true });
    writeFileSync(join(ws, name, "c8oProject.yaml"), "convertigo: 8.5.0.m006\n\u2193" + name + " [core.Project]:\n  version: 1.0.0\n");
  }
  return ws;
}

test("sync from the workspace: the project of each file, its path in that project", async () => {
  const ws = workspace();
  // the fake engine answers a sync with a refused file (exit 1): what matters here is what c8o sent
  let r = await c8o(["sync", "Demo/_flow/flows/a.flow.js", join(ws, "Demo", "_flow", "data", "model.yaml")], {}, ws);
  assert.notEqual(r.code, 2, r.err);
  assert.deepEqual(last().body.params.arguments,
    { project: "Demo", dryRun: false, paths: ["_flow/flows/a.flow.js", "_flow/data/model.yaml"] });
  // from inside the project, a relative path is the same file
  r = await c8o(["check", "a.flow.js"], {}, join(ws, "Demo", "_flow", "flows"));
  assert.deepEqual(last().body.params.arguments, { project: "Demo", dryRun: true, paths: ["_flow/flows/a.flow.js"] });
  const n = calls.length;
  for (const bad of [["sync", "Demo/_flow/flows/a.flow.js", "Other/_flow/flows/b.flow.js"],
    ["sync", "Demo/_flow/flows/a.flow.js", "--project", "Other"], ["sync", join(tmpdir(), "nowhere", "a.flow.js")]]) {
    r = await c8o(bad, {}, ws);
    assert.equal(r.code, 2, bad.join(" "));
  }
  assert.match(r.err, /is in no project/);
  assert.equal(calls.length, n, "a usage error never calls the engine");
});

test("options before the command, --name=value, and the folder of a new project from the agent's", async () => {
  const ws = workspace();
  for (const args of [["--project", "Other", "blocks", "object"], ["--project=Other", "blocks", "object"], ["blocks", "object", "--project=Other"],
    ["--json", "--project", "Other", "blocks", "object"]]) {
    const start = calls.length;
    const r = await c8o(args, {}, ws);
    assert.equal(r.code, 0, args.join(" ") + ": " + r.err);
    assert.equal(calls[start].body.params.arguments.project, "Other", args.join(" "));
  }
  let r = await c8o(["blocks", "--json=x"], {}, ws);
  assert.equal(r.code, 2);
  assert.match(r.err, /--json takes no value/);
  r = await c8o(["--namespace", "json", "blocks"], {}, ws);
  assert.equal(r.code, 2, "only the options of every command go before it");
  // the engine says "." (the project itself): from the workspace it is the project's folder, from inside it "."
  r = await c8o(["flow-project-bootstrap", "project=Demo"], {}, ws);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /"projectDir": "Demo"/);
  r = await c8o(["flow-project-bootstrap", "project=Demo"], {}, join(ws, "Demo"));
  assert.match(r.out, /"projectDir": "\."/);
  r = await c8o(["flow-project-bootstrap", "project=Demo"], {}, join(ws, "Demo", "_flow"));
  assert.match(r.out, /"projectDir": "\.\."/);
  r = await c8o(["flow-project-bootstrap", "project=Elsewhere"], {}, ws);
  assert.match(r.out, /"projectDir": "\."/, "a project not on this machine: the engine's answer");
  r = await c8o(["flow-project-bootstrap", "project=Demo", "--json"], {}, ws);
  assert.equal(JSON.parse(r.out).structuredContent.projectDir, ".", "--json: the engine's answer");
  r = await c8o(["blocks", "--project="], {}, ws);
  assert.equal(r.code, 2);
  assert.match(r.err, /--project needs a value/);
});

test("guide: the closing lines name the command that gives a contract; the text of the guide is kept", async () => {
  const lines = readFileSync(join(dirname(C8O), "../_flow/lib/mcp.js"), "utf8");
  for (const line of ["(contract: `flow-block-get`).", "(contract: `code-get` with `contractBlocks`)."])
    assert.ok(lines.includes(line), "the server still writes: " + line);
  const r = await c8o(["guide", "closing"]);
  assert.equal(r.out.trim(), "# Closing\nCall `flow-block-get` first.\nRelated blocks: `http.get` (contract: `c8o block <name>`)." +
    "\nRelated components: `Text` (contract: `c8o block <Name>`).");
});

test("create: the files to write from the agent's folder, and the next commands; nothing of the MCP's words", async () => {
  const ws = workspace();
  let start = calls.length, r = await c8o(["create", "Demo"], {}, ws);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(calls[start].body.params, { name: "flow-project-bootstrap", arguments: { project: "Demo", ui: true } });
  assert.match(r.out, /^Demo: created in Demo, its viewer is starting\.$/m);
  assert.match(r.out, /^  Demo\/_flow\/frontbuilder\/svelte\/model\/Demo\/src\/routes\/\+page\.flow\.svelte /m);
  assert.match(r.out, /^  Demo\/_flow\/flows\/<Flow>\.flow\.js$/m);
  assert.match(r.out, /^  c8o guide example /m);
  assert.match(r.out, /^  c8o sync --project Demo /m);
  assert.match(r.out, /^  c8o run <Flow> key=value --project Demo  then c8o view --project Demo,/m, "each command works from any folder");
  assert.match(r.out, /^  c8o frontend-svelte-action actionId=build --project Demo  before you give the user the address/m);
  assert.doesNotMatch(r.out, /code-set|revision|studioTarget/);
  start = calls.length;
  r = await c8o(["create", "Demo", "--no-page"], {}, ws);
  assert.equal(calls[start].body.params.arguments.ui, false);
  assert.doesNotMatch(r.out, /home page|c8o view|actionId=build/);
  r = await c8o(["create", "Elsewhere"], {}, ws);
  assert.match(r.out, /not under this folder/);
  assert.match(r.out, /^  <its folder>\/_flow\/flows\/<Flow>\.flow\.js$/m, "no path that would be of another project");
  assert.match(r.out, /^  c8o sync --project Elsewhere /m);
  r = await c8o(["create", "Demo"], {}, join(ws, "Demo"));
  assert.match(r.out, /^  _flow\/flows\/<Flow>\.flow\.js$/m);
  assert.match(r.out, /^  c8o sync  validates/m, "in the folder of the project, no option");
  r = await c8o(["create", "Known"], {}, ws);
  assert.match(r.out, /^Known: exists already, its files are kept; added to its _flow\/engine\.yaml: frontends\.$/m);
  assert.match(r.out, /^warning: The existing configuration was kept for config\.$/m);
  r = await c8o(["create", "Demo", "--json"], {}, ws);
  assert.equal(JSON.parse(r.out).structuredContent.projectDir, ".", "--json: the engine's answer");
  r = await c8o(["create"], {}, ws);
  assert.equal(r.code, 2);
});

test("run: the option, then the project of the working directory, then C8O_PROJECT", async () => {
  const ws = workspace();
  await c8o(["run", "hello"], { C8O_PROJECT: "" }, join(ws, "Other", "_flow"));
  assert.equal(last().body.params.arguments.project, "Other");
  await c8o(["run", "hello"], {}, join(ws, "Other", "_flow"));
  assert.equal(last().body.params.arguments.project, "Other", "the folder an agent works in wins over the configuration");
  await c8o(["run", "hello", "--project", "Demo"], {}, join(ws, "Other", "_flow"));
  assert.equal(last().body.params.arguments.project, "Demo");
  await c8o(["run", "hello"], {}, ws);
  assert.equal(last().body.params.arguments.project, "P");
  // a generic tool takes the project of the folder too
  await c8o(["scheduler-list"], { C8O_PROJECT: "" }, join(ws, "Demo"));
  assert.deepEqual(last().body.params.arguments, { name: "scheduler-list", arguments: { project: "Demo" } });
  const r = await c8o(["run", "hello"], { C8O_PROJECT: "" }, ws);
  assert.equal(r.code, 2);
  assert.match(r.err, /No project/);
});

test("token variable of the host: sent as a bearer header before the token file, masked in any output", async () => {
  const f = join(mkdtempSync(join(tmpdir(), "c8o-tok-")), "token");
  writeFileSync(f, "file-value\n");
  await c8o(["view"], { CONVERTIGO_MCP_TOKEN: "variable-value", C8O_TOKEN_FILE: f });
  assert.equal(last().headers.authorization, "Bearer variable-value");
  const r = await c8o(["echo-secret", "--json"], { CONVERTIGO_MCP_TOKEN: "variable-value" });
  assert.doesNotMatch(r.out + r.err, /variable-value/);
  await c8o(["view"], { CONVERTIGO_MCP_TOKEN: "", C8O_TOKEN_FILE: f });
  assert.equal(last().headers.authorization, "Bearer file-value");
});
