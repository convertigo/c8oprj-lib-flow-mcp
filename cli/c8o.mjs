#!/usr/bin/env node
// c8o: command line for a Convertigo Flow project edited as files on disk (prototype).
// A thin client of the Flow MCP endpoint in sources mode: each command is a tools/call (plus a cached tool list for
// generic tools), printed as plain text. No dependency: Node 18+ (global fetch).
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, renameSync, statSync, existsSync } from "node:fs";
import { tmpdir, homedir, userInfo } from "node:os";
import { join, resolve, dirname, relative, isAbsolute, sep } from "node:path";

const VERSION = "0.8.0";
const COMMON_OPTIONS = "Options: --json (the whole result as JSON), --project <name>, -- (end of options).";
const COMMAND_USAGE = `  c8o create <Project>         create a project with its home page, and say which files to write and what to run next
                               --no-page for Flows only
  c8o check [path...]          validate the changed files (or the given ones) without saving them
                               --gateway also checks the data model, if present
  c8o sync [path...]           validate and save them; --gateway also creates the EntityGateway of the data model
  c8o run <flow> [k=v...]      run a Flow in the engine, without a user session (a test run, private Flows too); k:=<json> for a typed value, --input '<json>' for the whole input
                               (k=v wins over --input); the whole result is printed as JSON on stdout (never shortened:
                               pipe it to node or jq), notes on stderr
  c8o call <flow> [k=v...]     call a Flow over HTTP as a browser does (POST .json), in a session kept between calls
                               (cookie jar): sign in with the app's own sign-in Flow first; --as <name> keeps several
                               sessions (a manager, a contributor); --end ends the session with this call
                               after a c8o sync that saved a file, a session calls in a new context (__context): it
                               sees the change and stays signed in
                               --anonymous skips sending and saving cookies and defaults to __removeSession=true:
                               with --json, setCookie: [] proves that no session stayed; nothing to set in the Flow
                               --json prints status, received cookie names (setCookie), and body on stdout, including
                               HTTP and application errors
                               k:=<json> for a typed value, --input '<json>' for the whole input (k=v wins)
  c8o session end|show         end the session (__removeSession, frees its licence session) or show its cookies' names
                               (--as <name> selects the session)
  c8o session demo [<account>] list the demo accounts of this server, or open a session of one without its password
                               (--as <name>), when the server provides them; never guess a password
  c8o session cookie           the session's cookies for the browser, as JSON for Playwright's addCookies (--as <name>,
                               --url <viewer URL> when the browser reaches the server at another address)
  c8o view [k=v...]            build the frontend (dev.sync) and print the viewer URL on the first line; a stopped
                               viewer is started first; "not ready" means c8o view again in a moment
  c8o block <ns.name>          contract of a block (library or project), or of a page widget: c8o block Text
  c8o blocks [word]            list matching blocks; --namespace <ns> filters the catalog
  c8o marketplace [word]       search the marketplace of Convertigo projects (templates, legacy libraries; a capability
                               word such as csv, pdf or chart lists the libraries that provide it); --topic starter|library
                               Flow libraries are not there: they are in the workspace (c8o blocks)
  c8o import <entry>           import a marketplace entry: a template as a new project (--name <Project>), or a library
                               referenced by --into <project> (default: the project); the import saves that project:
                               refused while its files differ from the last c8o sync
  c8o guide [path|uri]         a guide as the engine serves it: c8o guide example, a small whole application to imitate
                               (default: start, with the tree of guides; aliases and flow://lib/... resolved); a file path .../guide/<path>.md reads that guide
  c8o tools [word]             list the engine tools
  c8o skill [--install <dir>]  the skill of this command, as this engine serves it; --install writes
                               <dir>/convertigo-flow-cli/SKILL.md (a skills folder: ~/.codex/skills, ~/.claude/skills...)
  c8o version                  print the CLI version, then the engine's when one is configured (--version: the CLI)
  c8o help <command or tool>   usage of a local command or arguments of an engine tool
  c8o <tool> [k=v | k:=json]   call any tool of c8o tools; the project is added when the tool takes one`;
const USAGE = `c8o ${VERSION}: edit the project files, then check, sync, run and view them.

${COMMAND_USAGE}

${COMMON_OPTIONS}
Exit code: 0 ok, 1 refused, pending or failed, 2 usage, connection or protocol error.
In a pipe the shell reports the last command: use set -o pipefail to keep c8o's status.
Paths are project-relative: _flow/flows/<Flow>.flow.js, _flow/blocks/<ns>/<name>.block.js, _flow/data/model.yaml,
.flow.svelte and .flow.css under _flow/frontbuilder/svelte/model/<App>/src/.`;

// Options and key=value arguments each command accepts (positional: number allowed).
const COMMANDS = {
  create: { pos: 1, min: 1, flags: [], bool: ["no-page"], kv: false },
  check: { pos: Infinity, flags: ["gateway"], kv: false },
  sync: { pos: Infinity, flags: ["gateway"], kv: false },
  run: { pos: 1, min: 1, flags: ["input"], kv: true },
  call: { pos: 1, min: 1, flags: ["input", "as"], bool: ["end", "anonymous"], kv: true },
  session: { pos: 2, min: 1, flags: ["as", "url"], kv: false },
  view: { pos: 0, flags: [], kv: true },
  block: { pos: 1, min: 1, flags: [], kv: false },
  blocks: { pos: 1, flags: ["namespace"], kv: false },
  marketplace: { pos: 1, flags: ["topic"], kv: false },
  import: { pos: 1, min: 1, flags: ["name", "into"], kv: false },
  guide: { pos: 1, flags: [], kv: false },
  tools: { pos: 1, flags: [], kv: false },
  skill: { pos: 0, flags: ["install"], kv: false },
  version: { pos: 0, flags: [], kv: false },
  help: { pos: 1, flags: [], kv: false },
};
const GENERIC = { pos: 0, flags: ["args"], kv: true };

class Usage extends Error {}
class Protocol extends Error {}

function config() {
  const files = [process.env.C8O_CONFIG, "/c8o/c8o.json", join(homedir(), ".c8o.json")].filter(Boolean);
  let cfg = {};
  for (const f of files) {
    try { cfg = JSON.parse(readFileSync(f, "utf8")); break; } catch { /* next */ }
  }
  const url = process.env.C8O_URL || cfg.url;
  if (!url) throw new Usage("No endpoint: set C8O_URL or write " + CONFIG_FILES + " {\"url\":..., \"project\":...}.");
  // the token of the host: the variable it gives its agent and its MCP servers (Tigo: CONVERTIGO_MCP_TOKEN, renewed with
  // the process), then the file of the configuration
  let token = (process.env.CONVERTIGO_MCP_TOKEN || "").trim();
  const tokenFile = process.env.C8O_TOKEN_FILE || cfg.tokenFile;
  if (!token && tokenFile) token = readFileSync(tokenFile, "utf8").trim();
  // the project's own HTTP endpoint (c8o call): configured, or next to the MCP endpoint (.../api/flow-mcp -> .../projects,
  // the bench relay's /flow -> /app)
  const app = process.env.C8O_APP_URL || cfg.app || (/\/api\/flow-mcp\/?$/.test(url) ? url.replace(/\/api\/flow-mcp\/?$/, "/projects")
    : /\/flow\/?$/.test(url) ? url.replace(/\/flow\/?$/, "/app") : "");
  // where the browser reaches the server (c8o session cookie): configured, or the app's own server
  const browser = process.env.C8O_BROWSER_URL || cfg.browser || (/\/projects\/?$/.test(app) ? app : "");
  // headers a host adds to each call of the engine (conversation, viewer port, provider...): "headers" of the file,
  // C8O_HEADERS (a JSON object) over them
  const headers = { ...headerMap(cfg.headers, "\"headers\" of the configuration"), ...headerMap(process.env.C8O_HEADERS, "C8O_HEADERS") };
  return { url, app, browser, demo: cfg.demo || "", project: process.env.C8O_PROJECT || cfg.project || "", token, headers };
}

const CONFIG_FILES = "a configuration file (C8O_CONFIG, /c8o/c8o.json or ~/.c8o.json)";
// The CLI's own headers: the source mode, the log switch and the token of a host are not replaced.
const OWN_HEADERS = new Set(["content-type", "accept", "authorization", "x-convertigo-source-mode", "x-convertigo-no-log"]);
function headerMap(value, origin) {
  if (value === undefined || value === null || value === "") return {};
  let map = value;
  if (typeof value === "string") {
    try { map = JSON.parse(value); } catch { map = null; }
  }
  if (!map || typeof map !== "object" || Array.isArray(map)) throw new Usage(origin + " needs a JSON object of header names and texts.");
  const out = {};
  for (const [name, text] of Object.entries(map)) {
    if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/.test(name) || !["string", "number", "boolean"].includes(typeof text) || /[\r\n\0]/.test(String(text))) {
      throw new Usage(origin + ": " + name + " needs a header name and a text on one line.");
    }
    if (!OWN_HEADERS.has(name.toLowerCase())) out[name] = String(text);
  }
  return out;
}

function parseArgs(argv, spec) {
  const pos = [], kv = {}, flags = {};
  const plainKeys = new Set();
  let rest = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!rest && a === "--") { rest = true; continue; }
    if (!rest && a.startsWith("--")) {
      const eq = a.indexOf("=");   // --project=P as --project P
      const name = eq > 2 ? a.slice(2, eq) : a.slice(2);
      const inline = eq > 2 ? a.slice(eq + 1) : null;
      if (name === "json" || (name === "gateway" && spec.flags.includes("gateway")) || (spec.bool || []).includes(name)) {
        if (inline !== null) throw new Usage("--" + name + " takes no value");
        flags[name] = true; continue;
      }
      if (name === "project" || spec.flags.includes(name)) {
        if (inline === "") throw new Usage("--" + name + " needs a value");
        if (inline !== null) { flags[name] = inline; continue; }
        if (i + 1 >= argv.length || argv[i + 1].startsWith("--")) throw new Usage(a + " needs a value");
        flags[name] = argv[++i];
        continue;
      }
      throw new Usage("Unknown option --" + name + ". See c8o help.");
    }
    const m = !rest && /^([A-Za-z_][\w.-]*)(:?=)([\s\S]*)$/.exec(a);
    if (m) {
      if (!spec.kv) throw new Usage(`${m[1]}${m[2]}… is not an argument of this command. See c8o help.`);
      if (m[2] === ":=") {
        try { kv[m[1]] = JSON.parse(m[3]); } catch { throw new Usage(`${m[1]}:= needs JSON, got: ${m[3]}`); }
        plainKeys.delete(m[1]);
      } else {
        kv[m[1]] = m[3];
        plainKeys.add(m[1]);
      }
      continue;
    }
    pos.push(a);
  }
  if (pos.length > spec.pos) throw new Usage(`Too many arguments: ${pos.slice(spec.pos).join(" ")}. See c8o help.`);
  if (pos.length < (spec.min || 0)) throw new Usage("Missing argument. See c8o help.");
  for (const k of ["input", "args"]) {
    if (flags[k] === undefined) continue;
    try { flags[k] = JSON.parse(flags[k]); } catch { throw new Usage(`--${k} needs JSON`); }
    if (!flags[k] || typeof flags[k] !== "object" || Array.isArray(flags[k])) throw new Usage(`--${k} needs a JSON object`);
  }
  return { pos, kv, flags, plainKeys };
}

// A command answers within the shell limit of an agent (Vibe stops a command after 120 s): past this delay the engine
// may go on, and the message says what to run next instead of a killed command without a word. C8O_TIMEOUT_MS changes it.
// The delay is the command's, not each call's: a command that chains calls (import, a generic tool) stops in time too.
const TIMEOUT_MS = Number(process.env.C8O_TIMEOUT_MS) > 0 ? Number(process.env.C8O_TIMEOUT_MS) : 100_000;
const STARTED = Date.now();
const left = ms => Math.max(1000, Math.min(ms || TIMEOUT_MS, TIMEOUT_MS - (Date.now() - STARTED)));
function late(e, hint) {
  if (e?.name !== "TimeoutError" && e?.name !== "AbortError") return false;
  throw new Protocol(`No answer from the engine within ${Math.round((Date.now() - STARTED) / 1000)} s${hint ? ": " + hint : "."}`);
}

let rpcId = 0;
async function rpc(cfg, method, params, opts = {}) {
  const ms = left(opts.ms);
  const url = new URL(cfg.url);
  url.searchParams.set("jsonOnly", "true");
  const headers = { ...cfg.headers, "Content-Type": "application/json", Accept: "application/json, text/event-stream",
    "X-Convertigo-Source-Mode": "sources", "X-Convertigo-No-Log": "true" };
  if (cfg.token) headers.Authorization = "Bearer " + cfg.token;
  const id = ++rpcId;
  let res;
  try {
    res = await fetch(url, { method: "POST", headers, redirect: "error",
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }), signal: AbortSignal.timeout(ms) });
  } catch (e) {
    late(e, opts.hint);
    throw new Protocol("Cannot reach the engine (" + (e.cause?.code || e.name) + ").");
  }
  let text;
  try { text = await res.text(); } catch (e) { late(e, opts.hint); throw e; }
  let data = null;
  try { data = JSON.parse(text); } catch {
    for (const line of text.split(/\r?\n/)) if (line.startsWith("data:")) { try { data = JSON.parse(line.slice(5)); } catch { /* next */ } }
  }
  const valid = data && data.jsonrpc === "2.0" && (("result" in data) !== ("error" in data))
    && ("result" in data ? res.ok && data.id === id : data.id === id || data.id === null);
  if (!valid) throw new Protocol(`No JSON-RPC answer from the engine (HTTP ${res.status}).`);
  return data;
}

// The tools: the default list and the ones behind tools-more, cached per endpoint, project and identity.
function cachePath(cfg) {
  const key = createHash("sha256").update([cfg.url, cfg.project, cfg.token, JSON.stringify(Object.entries(cfg.headers || {}).sort())].join("\n"))
    .digest("hex").slice(0, 16);
  return "tools-" + key + ".json";
}

async function tools(cfg, fresh) {
  const name = cachePath(cfg);
  if (!fresh) {
    try {
      const c = JSON.parse(readFileSync(join(privateDir(), name), "utf8"));
      if (Date.now() - c.at < 600_000 && Array.isArray(c.tools)) return c.tools;
    } catch { /* refresh */ }
  }
  const core = await rpc(cfg, "tools/list", {});
  if (core.error || !Array.isArray(core.result?.tools)) throw new Protocol("tools/list failed: " + (core.error?.message || "no list"));
  const list = core.result.tools.filter(t => t.name !== "tools-more").map(t => ({ name: t.name, description: t.description || "",
    inputSchema: t.inputSchema }));
  if (core.result.tools.some(t => t.name === "tools-more")) {
    const more = await call(cfg, "tools-more", {});
    const extra = more.result?.structuredContent?.tools;
    if (failed(more) || !Array.isArray(extra)) throw new Protocol("tools-more failed: " + (texts(more).join(" ") || "no list"));
    for (const t of extra) {
      const name = typeof t === "string" ? t : t?.name;
      if (name && !list.some(x => x.name === name)) list.push({ name, description: (typeof t === "object" && t.description) || "", more: true });
    }
  }
  try {
    const file = join(privateDir(), name);
    const tmp = file + "." + process.pid;
    writeFileSync(tmp, JSON.stringify({ at: Date.now(), tools: list }), { mode: 0o600 });
    renameSync(tmp, file);
  } catch { /* no cache */ }
  return list;
}

async function findTool(cfg, name) {
  return (await tools(cfg)).find(t => t.name === name) || (await tools(cfg, true)).find(t => t.name === name);
}

async function call(cfg, name, args, opts) {
  return rpc(cfg, "tools/call", { name, arguments: args }, opts);
}

// --- rendering -------------------------------------------------------------------------------------------------------

const NOISE = [/\s*keys: [^\n]*?Use structuredContent for data\.?/g, /\s*See structuredContent(\.[\w.]+)?\.?/g,
  /\s*Use structuredContent for data\.?/g];
function clean(t) {
  let s = String(t || "");
  for (const r of NOISE) s = s.replace(r, "");
  s = s.trim();
  return /^OK\.?$/.test(s) ? "" : s;
}

function failed(data) {
  const r = data?.result;
  return !!(data?.error || r?.isError === true || r?.structuredContent?.ok === false);
}

function texts(data) {
  if (data?.error) return [clean(data.error.message || JSON.stringify(data.error))];
  const lines = (data?.result?.content || []).filter(c => c.type === "text").map(c => clean(c.text)).filter(Boolean);
  const hint = data?.result?.structuredContent?.error?.hint;
  if (hint && !lines.join("\n").includes(hint)) lines.push(hint);
  return lines;
}

function show(v) {
  return typeof v === "string" ? v : JSON.stringify(v);
}

function structured(data, printed, indent = 2) {
  const sc = data?.result?.structuredContent;
  if (!sc || typeof sc !== "object") return "";
  const rest = {}, blocks = [];
  const shown = printed.join("\n");
  for (const [k, v] of Object.entries(sc)) {
    if (k === "ok" && v === true) continue;
    if (k === "unsavedSources" && v && v.count === 0) continue;
    if (typeof v === "string" && v.length > 20 && shown.includes(v)) continue;   // already in the text
    if (k === "error" && v && typeof v === "object" && printed.length) {          // the text says the message
      const { message, code, hint, ...more } = v;
      if (Object.keys(more).length) rest.error = more;
      continue;
    }
    if (typeof v === "string" && v.includes("\n") && v.length > 80) blocks.push(`--- ${k} ---\n${v.replace(/\n$/, "")}`);
    else rest[k] = v;
  }
  return [Object.keys(rest).length ? JSON.stringify(rest, null, indent) : "", ...blocks].filter(Boolean).join("\n");
}

function generic(data, indent) {
  const t = texts(data);
  return [...t, structured(data, t, indent)].filter(Boolean).join("\n");
}

function referenceCommands(projectName, providers) {
  const quote = value => /^[\w.-]+$/.test(value) ? value : "'" + value.replaceAll("'", "'\\''") + "'";
  return [...new Set(providers.map(provider => provider.project))].map(reference =>
    `c8o flow-project-reference project=${quote(projectName)} reference=${quote(reference)}`);
}

// The catalog lists the blocks of Flows, not the widgets of a page, whose contract c8o block gives too (ds4-B-flow, 10/12:
// "c8o blocks text" found text.* blocks, then the agent read the library's sources for the Text widget): said after a
// search by word in the whole catalog only
const WIDGET_HINT = "Page widgets (Text, Input, Button...) are not listed here: c8o block <Widget> gives a widget's contract.";

function workspaceBlockLines(providers, guides, commands) {
  return [
    ...providers.map(provider => `${provider.block}: provided by ${provider.project}`),
    ...commands,
    ...guides.map(uri => `Read ${uri}`),
  ];
}

// The diagnostics of an error, where the server puts them (mcp.js errorDiagnosticLines).
function errorOf(response) {
  const sc = response?.result?.structuredContent;
  return (sc && typeof sc.error === "object" && sc.error) || (response?.error && typeof response.error === "object" ? response.error : null);
}
function diagnostics(response) {
  const sc = response?.result?.structuredContent || {};
  const error = errorOf(response) || {}, details = error.details;
  const list = Array.isArray(error.diagnostics) ? error.diagnostics : Array.isArray(details) ? details
    : details && Array.isArray(details.diagnostics) ? details.diagnostics : Array.isArray(sc.diagnostics) ? sc.diagnostics : [];
  return list.filter(d => d && typeof d === "object");
}

function diagnosticLines(path, d) {
  const where = [d.block && d.block + (d.property ? "." + d.property : ""), typeof d.path === "string" ? d.path : ""].filter(Boolean).join(", ");
  const out = [`${path}${d.line ? ":" + d.line + (d.column ? ":" + d.column : "") : ""}: ${d.severity || "error"}${d.code ? " " + d.code : ""}${where ? " (" + where + ")" : ""}: ${d.message || ""}`];
  if (d.expression && !String(d.message || "").includes(d.expression)) out.push(`  expression: ${d.expression}`);
  for (const k of ["expected", "candidates", "allowed"]) if (d[k] !== undefined) out.push(`  ${k}: ${show(d[k])}`);
  if (d.hint) out.push(`  fix: ${d.hint}`);
  if (d.proposedPatch) out.push(`  proposed patch: ${show(d.proposedPatch)}`);
  return out;
}

const PENDING = /changed on disk during the sync/i;

function renderSync(data, dry) {
  const sc = data?.result?.structuredContent;
  if (!sc || !Array.isArray(sc.results)) return { text: generic(data), bad: failed(data) };
  const out = [];
  let bad = false;
  for (const e of sc.results) {
    const refused = failed(e.response), pending = !refused && PENDING.test(e.note || "");
    bad = bad || refused || pending;
    const state = refused ? "REFUSED" : pending ? "PENDING (changed on disk during the sync: sync it again)"
      : dry ? "valid" : e.applied ? (e.rewritten ? "saved, normalized by the engine: read it again" : "saved") : "checked";
    out.push(`${e.path}: ${state}${e.type ? " (" + e.type + ")" : ""}`);
    const ds = diagnostics(e.response);
    for (const d of ds) out.push(...diagnosticLines(e.path, d));
    const error = errorOf(e.response) || {};
    if (refused) {
      if (!ds.length) texts(e.response).forEach(t => out.push("  " + t.replace(/\n/g, "\n  ")));
      else {
        if (error.hint && !ds.some(d => d.hint === error.hint)) out.push("  fix: " + error.hint);
        const patch = error.proposedPatch || (error.details && !Array.isArray(error.details) && error.details.proposedPatch);
        if (patch && !ds.some(d => d.proposedPatch)) out.push("  proposed patch: " + show(patch));
        const fields = error.details && !Array.isArray(error.details) && (error.details.errors || error.details.fields);
        if (fields) out.push("  fields: " + show(fields));
      }
      out.push(e.type === "flow" ? "  not saved: code-run (c8o run) reads the file from disk, c8o call and the pages keep the last synced version."
        : "  not saved: the engine keeps the last synced version.");
    } else {
      // warnings and notes of the validator or the writer, never lost: the text minus the plain OK line
      const seen = new Set(ds.map(d => d.message));
      for (const t of texts(e.response)) {
        const s = t.replace(/^OK\.(\s+[\w.-]+\.)?\s*/, "").trim();
        if (s && !seen.has(s)) out.push("  " + s.replace(/\n/g, "\n  "));
      }
      const w = e.response?.result?.structuredContent?.warnings;
      if (Array.isArray(w)) for (const x of w) {
        const s = typeof x === "string" ? x : x.message || JSON.stringify(x);
        if (!out.some(l => l.includes(s))) out.push("  warning: " + s);
      }
      if (e.note && !e.rewritten && !pending) out.push("  note: " + e.note);
    }
  }
  const s = sc.summary || {};
  if (!sc.results.length) out.push("No changed source since the last sync.");
  else out.push(`${s.checked || 0} checked, ${dry ? "dry run, nothing saved" : (s.applied || 0) + " saved"}, ${s.refused || 0} refused${s.rewritten ? ", " + s.rewritten + " normalized" : ""}.`);
  return { text: out.join("\n"), bad };
}

// --- output ----------------------------------------------------------------------------------------------------------

let secret = "";
function emit(stream, text) {
  if (!text) return;
  if (secret) text = text.split(secret).join("<token>");
  stream.write(text.endsWith("\n") ? text : text + "\n");
}
for (const s of [process.stdout, process.stderr]) s.on("error", e => { if (e.code === "EPIPE") process.exit(process.exitCode || 0); });

// --- sessions (c8o call) ---------------------------------------------------------------------------------------------

// The folder of the tool cache, the sessions and the generations: on POSIX, one in the temporary directory that only
// this user opens. Windows has no uid (userInfo().uid is -1, a stat uid is 0) nor POSIX modes: there it is a folder of the
// user's profile (LOCALAPPDATA), which the profile's ACLs keep to the user.
function privateDir() {
  const uid = userInfo().uid;
  if (uid < 0) {
    const dir = join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "c8o");
    mkdirSync(dir, { recursive: true });
    return dir;
  }
  const dir = join(tmpdir(), "c8o-" + uid);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const st = statSync(dir);
  if (st.uid !== uid || (st.mode & 0o077)) throw new Protocol("The folder " + dir + " is not private.");
  return dir;
}

function jarFile(cfg, name) {
  const key = createHash("sha256").update([cfg.app, cfg.project, name || "default"].join("\n")).digest("hex").slice(0, 16);
  return join(privateDir(), "session-" + key + ".json");
}

// { cookies: {name: value}, paths: {name: path}, generations: {project: generation at the session's opening} }
// (0.4: a plain {name: value} map)
function readJar(file) {
  let j = {};
  try { j = JSON.parse(readFileSync(file, "utf8")) || {}; } catch { /* no session */ }
  if (typeof j !== "object") j = {};
  return j.cookies && typeof j.cookies === "object" ? { cookies: j.cookies, paths: j.paths || {}, generations: j.generations || {} }
    : { cookies: j, paths: {}, generations: {} };
}

// The generation of a project: changed by each c8o sync that saves a file. A server session keeps, per context, the
// project copy of its first call (Engine.getDocument): a session opened before the current generation calls in a
// context named after it (__context), which takes a new copy and keeps the HTTP session and its authentication.
function generationFile(cfg, projectName) {
  const key = createHash("sha256").update([cfg.app, projectName].join("\n")).digest("hex").slice(0, 16);
  return join(privateDir(), "generation-" + key + ".json");
}

function readGeneration(cfg, projectName) {
  try {
    const id = JSON.parse(readFileSync(generationFile(cfg, projectName), "utf8")).id;
    return typeof id === "string" && /^[\w-]+$/.test(id) ? id : "";
  } catch { return ""; }
}

function newGeneration(cfg, projectName) {
  // never the name of an earlier generation, even when the file was lost: a context of that name may still be open
  const file = generationFile(cfg, projectName), tmp = file + "." + process.pid;
  writeFileSync(tmp, JSON.stringify({ id: Date.now().toString(36) + "-" + randomBytes(3).toString("hex") }), { mode: 0o600 });
  renameSync(tmp, file);
}

function writeJar(file, jar) {
  const tmp = file + "." + process.pid;
  writeFileSync(tmp, JSON.stringify(jar), { mode: 0o600 });
  renameSync(tmp, file);
}

function demoUrl(cfg) {
  return process.env.C8O_DEMO_URL || cfg.demo || (/\/app\/?$/.test(cfg.app || "") ? cfg.app.replace(/\/app\/?$/, "/demo-session") : "");
}

async function appPost(cfg, file, form, target, hint) {
  if (!cfg.app && !target) throw new Usage("No HTTP endpoint of the project: set C8O_APP_URL or \"app\" in " + CONFIG_FILES + ".");
  const jar = file ? readJar(file) : null;
  const headers = { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json, */*" };
  const cookie = jar && Object.entries(jar.cookies).map(([k, v]) => k + "=" + v).join("; ");
  if (cookie) headers.Cookie = cookie;
  // a session opened by this request starts with the current project version
  else if (jar && cfg.project) jar.generations = { [cfg.project]: readGeneration(cfg, cfg.project) };
  let res;
  try {
    res = await fetch(target || cfg.app.replace(/\/$/, "") + "/" + encodeURIComponent(cfg.project || project(cfg, {})) + "/.json",
      { method: "POST", headers, body: new URLSearchParams(form).toString(), redirect: "manual", signal: AbortSignal.timeout(left()) });
  } catch (e) {
    late(e, hint);
    throw new Protocol("Cannot reach the project endpoint (" + (e.cause?.code || e.name) + ").");
  }
  // Node 18 can expose a combined header. Split at cookie pairs, keeping Expires dates intact.
  const received = res.headers.getSetCookie?.() ?? (res.headers.get("set-cookie") || "").split(/,(?=\s*[^=;,\s]+=)/);
  const setCookie = [];
  for (const c of received) {
    const [pair, ...attrs] = c.split(";");
    const at = pair.indexOf("=");
    if (at < 1) continue;
    const k = pair.slice(0, at).trim();
    if (!k) continue;
    setCookie.push(k);
    if (!jar) continue;
    const v = pair.slice(at + 1).trim();
    const gone = attrs.some(a => /^\s*max-age=0\s*$/i.test(a) || (/^\s*expires=/i.test(a) && Date.parse(a.split("=")[1]) < Date.now()));
    const path = attrs.map(a => /^\s*path=(.*)$/i.exec(a)).find(Boolean);
    if (gone || !v) { delete jar.cookies[k]; delete jar.paths[k]; }
    else { jar.cookies[k] = v; jar.paths[k] = path ? path[1].trim() || "/" : "/"; }
  }
  if (jar) writeJar(file, jar);
  let text;
  try { text = await res.text(); } catch (e) { late(e, hint); throw e; }
  return { status: res.status, setCookie, sentCookies: Boolean(cookie), text };
}

// The answer of a tool of the Convertigo MCP that this endpoint relays (marketplace-list, marketplace-import): its fields,
// at the top of structuredContent or under result.
function relayed(data) {
  const sc = data?.result?.structuredContent;
  if (!sc || typeof sc !== "object") return {};
  return sc.entries || sc.status || !sc.result || typeof sc.result !== "object" ? sc : sc.result;
}

// The answer of marketplace-list: the libraries of a capability word first, then a line per entry (name, status,
// topics, what it is for), the suggestions and warnings of the engine.
function marketplaceLines(sc, args) {
  const out = [];
  const names = list => (Array.isArray(list) ? list : []).map(l => (l && typeof l === "object" ? l.name : l)).filter(Boolean);
  // a capability: {capability, words, libraries: ["<name>: <use>"], native}; the entries give the use, the warnings the native way
  for (const c of Array.isArray(sc.capabilities) ? sc.capabilities : []) {
    const libs = names(c.libraries).map(l => String(l).split(":")[0].trim()).filter(Boolean);
    out.push(`capability ${c.capability || c.name}: ${libs.join(", ") || "no library"}`);
  }
  for (const e of Array.isArray(sc.entries) ? sc.entries : []) {
    const topics = names(e.topics);
    out.push(`${e.name}${e.status ? " [" + e.status + "]" : ""}${topics.length ? " (" + topics.join(", ") + ")" : ""}${e.description ? ": " + e.description : ""}`);
    if (e.use) out.push("  use: " + e.use);
  }
  for (const s of Array.isArray(sc.suggestions) ? sc.suggestions : []) out.push(`suggestion: ${s.name}${s.reason ? " — " + s.reason : ""}`);
  for (const w of Array.isArray(sc.warnings) ? sc.warnings : []) out.push("warning: " + show(w));
  if (!out.length) out.push(`Nothing in the marketplace${args.search ? " for " + args.search : ""}${args.topics ? " (topic " + args.topics + ")" : ""}.`);
  if (sc.hasMore === true) out.push("More entries: a more precise word, or --json.");
  return out;
}

// The answer of marketplace-import: what was imported and where, the reference added, what to read again.
function importLines(data, into) {
  const sc = relayed(data);
  if (failed(data) || typeof sc.status !== "string") return { text: generic(data) || "No answer of marketplace-import.", bad: true };
  const out = [];
  const name = sc.importedProjectName || sc.project || "";
  const warn = (Array.isArray(sc.warnings) ? sc.warnings : []).map(w => "warning: " + show(w));
  if (sc.status !== "ready") {
    out.push(`${name}: ${sc.status}${sc.importMessage ? ". " + sc.importMessage : ""}`, ...warn);
    return { text: out.join("\n"), bad: true };
  }
  const how = sc.importStatus === "already-loaded" ? "already in the workspace" : "imported from the marketplace" + (sc.library && sc.library !== name ? " (" + sc.library + ")" : "");
  out.push(`${name}: ${how}${sc.importKind ? ", " + sc.importKind : ""}${sc.projectDir ? ", in " + sc.projectDir : ""}.`);
  if (into) {
    out.push(sc.referenceAdded ? `${into}: references ${name} now (${sc.referenceName || "reference added"}); the import saved ${into}: read c8oProject.yaml again before editing it.`
      : sc.referenceAlready ? `${into}: already references ${name}.` : `${into}: no reference added.`);
  } else if (sc.importKind === "starter" || sc.importStatus === "imported") {
    out.push(`Its files are in that folder (--project ${name} to work on it).`);
  }
  out.push(...warn);
  return { text: out.join("\n"), bad: false };
}

// --- commands --------------------------------------------------------------------------------------------------------

// The project of a directory: the c8oProject.yaml nearest above it, named by its "↓<name> [core.Project]" line.
function projectOf(dir) {
  for (let d = resolve(dir); ; d = dirname(d)) {
    const file = join(d, "c8oProject.yaml");
    if (existsSync(file)) {
      const name = /^↓([^\s[]+) \[core\.Project\]/m.exec(readFileSync(file, "utf8").slice(0, 4096));
      if (name) return { name: name[1], dir: d };
    }
    if (dirname(d) === d) return null;
  }
}

// The option, then the project the working directory is in, then the configuration (C8O_PROJECT): an agent that made a
// second project and works in its folder runs that one, as the Legacy c8o does.
function project(cfg, flags, optional) {
  const p = flags.project || projectOf(process.cwd())?.name || cfg.project;
  if (!p && !optional) throw new Usage("No project: add --project <name>, set C8O_PROJECT, or work in the project's directory.");
  return p || "";
}

// The files of a check or a sync, as the engine reads them: relative to their project directory. A file in a project (a
// c8oProject.yaml above it, wherever the working directory is) names that project: the files of one sync are in one
// project, an explicit --project is the same. A relative path in no project is read in the project of the command, as
// before (./ and the bench's /project/ removed); an absolute path in no project is refused.
function sourcePaths(cfg, flags, pos) {
  let owner = null;
  const paths = pos.map(p => {
    const found = projectOf(dirname(resolve(p)));
    if (!found) {
      if (isAbsolute(p) && !p.startsWith("/project/")) throw new Usage(p + " is in no project (no c8oProject.yaml above it).");
      return p.replace(/^\.\//, "").replace(/^\/project\//, "");
    }
    if (owner && owner !== found.name) throw new Usage("One project per sync: " + owner + " and " + found.name + ".");
    owner = found.name;
    return relative(found.dir, resolve(p)).split(sep).join("/");
  });
  if (owner && flags.project && flags.project !== owner) throw new Usage(pos.join(" ") + " is in " + owner + ", not " + flags.project + ".");
  return { project: owner || project(cfg, flags), paths };
}

function guideUri(arg) {
  if (!arg) return "flow://guide/start";
  if (/^[a-z]+:\/\//.test(arg)) return arg;
  return "flow://guide/" + arg.replace(/^.*\/guide\//, "").replace(/^\/+/, "").replace(/\.md$/, "");
}

function schemaLines(t, schema) {
  const req = new Set(schema?.required || []);
  const out = [`${t.name}: ${t.description || ""}`];
  for (const [k, p] of Object.entries(schema?.properties || {})) {
    const qualifiers = [p.type || "any"];
    if (req.has(k)) qualifiers.push("required");
    if (Object.hasOwn(p, "default")) qualifiers.push("default: " + JSON.stringify(p.default));
    out.push(`  ${k} (${qualifiers.join(", ")})${p.description ? ": " + p.description : ""}`);
  }
  return out.join("\n");
}

function findSchema(v, depth = 0) {
  if (!v || typeof v !== "object" || depth > 4) return null;
  if (v.inputSchema && typeof v.inputSchema === "object") return v.inputSchema;
  if (v.type === "object" && v.properties) return v;
  for (const x of Object.values(v)) { const s = findSchema(x, depth + 1); if (s) return s; }
  return null;
}

async function toolDetails(cfg, tool) {
  if (!tool.more) return tool;
  const details = (await call(cfg, "tools-more", { name: tool.name })).result?.structuredContent;
  return { ...tool, description: details?.tool?.description || tool.description,
    inputSchema: findSchema(details) };
}

function typedValue(key, value, type) {
  if (Array.isArray(type) && type.length === 2 && type.includes("null")) {
    type = type.find(item => item !== "null");
  }
  if (type === "boolean") {
    if (value === "true" || value === "false") return value === "true";
  } else if (type === "integer") {
    const number = Number(value);
    if (/^[+-]?\d+$/.test(value) && Number.isSafeInteger(number)) return number;
  } else if (type === "number") {
    if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value)) {
      const number = Number(value);
      if (Number.isFinite(number)) return number;
    }
  } else {
    return value;
  }
  throw new Usage(`${key}= expects a ${type} value. Use ${key}:=<json> to supply an explicit JSON value.`);
}

// The options of every command before it, as git -C: c8o --project P guide x is c8o guide x --project P (ds6-A-flow,
// 10/12: five "Too many arguments" before the agent went to the project's folder).
function commandFirst(argv) {
  let i = 0;
  while (i < argv.length && (argv[i] === "--json" || argv[i].startsWith("--project=") || (argv[i] === "--project" && i + 1 < argv.length)))
    i += argv[i] === "--project" ? 2 : 1;
  return i && i < argv.length ? [argv[i], ...argv.slice(0, i), ...argv.slice(i + 1)] : argv;
}

// The engine answers projectDir relative to the project ("."): the text output says, from the agent's folder, where the
// files of the project are when a project of that name is on this machine, in that folder, under it or above it
// (ds6-A-flow, 10/12: bootstrapped from the workspace, the agent searched for them). --json keeps the engine's answer.
function localProjectDir(data, name) {
  const sc = data?.result?.structuredContent;
  if (!sc || typeof sc.projectDir !== "string" || !name || isAbsolute(sc.projectDir)) return;
  for (const dir of [join(process.cwd(), name), process.cwd()]) {
    const found = projectOf(dir);
    if (found && found.name === name) {
      sc.projectDir = relative(process.cwd(), found.dir).split(sep).join("/") || ".";
      return;
    }
  }
}

// The engine's answer to flow-project-bootstrap speaks of code-set and revisions, for a client without the files. Here
// the agent writes files: which ones, from its folder, and the commands that come next.
function createdLines(sc) {
  const name = sc.project, inside = sc.projectDir === "." && projectOf(process.cwd())?.name === name, away = sc.projectDir === "." && !inside;
  const prefix = away ? "<its folder>/" : inside ? "" : sc.projectDir + "/";
  const at = inside ? "" : " --project " + name;  // the commands work from any folder: an agent's shell may come back to its own
  const page = sc.studioTarget?.sourcePath, added = sc.created ? [] : sc.configAdded || [];
  const out = [sc.created ? `${name}: created${inside || away ? "" : " in " + sc.projectDir}${sc.devStarting ? ", its viewer is starting" : ""}.`
    : `${name}: exists already, its files are kept${added.length ? "; added to its _flow/engine.yaml: " + added.join(", ") : ""}.`];
  if (away) out.push("Its files are not under this folder: find them on the machine of the engine.");
  out.push("Files to write:");
  if (page) out.push(`  ${prefix}${page}  (the home page, there already)`);
  out.push(`  ${prefix}_flow/flows/<Flow>.flow.js`);
  out.push("Next:", "  c8o guide example  a small whole application to imitate: a Flow, its page and its test",
    `  c8o sync${at}  validates and saves the files you wrote; a refusal says the line and the fix`,
    `  c8o run <Flow> key=value${at}  then ${page ? `c8o view${at}, the preview where you work and check the page` : `c8o call <Flow> key=value${at}, as a client`}`,
    ...(page ? [`  c8o frontend-svelte-action actionId=build${at}  before you give the user the address: check once the one it answers, it lasts`] : []),
    "Data to keep between calls: c8o guide entities. Open another guide only for what the example does not show.");
  for (const w of sc.warnings || []) out.push("warning: " + (w.message || show(w)));
  return out.join("\n");
}

async function main(argv) {
  const [cmd, ...rest] = commandFirst(argv);
  if (!cmd || cmd === "-h" || cmd === "--help" || (cmd === "help" && !rest.length)) { emit(process.stdout, USAGE); return 0; }
  if (cmd === "--version") { emit(process.stdout, VERSION); return 0; }
  if (cmd === "version") {
    emit(process.stdout, VERSION);
    let cfg;
    try { cfg = config(); } catch (e) { if (e instanceof Usage) return 0; throw e; }  // no endpoint: the CLI alone
    secret = cfg.token;  // masked before the first call: an engine error may quote what it received
    const init = await rpc(cfg, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "c8o", version: VERSION } });
    const info = init.result?.serverInfo;
    if (!info?.version) throw new Protocol("The engine did not give its version" + (init.error?.message ? ": " + init.error.message : "."));
    emit(process.stdout, "engine " + (info.name || "") + " " + info.version);
    return 0;
  }
  const { pos, kv, flags, plainKeys } = parseArgs(rest, COMMANDS[cmd] || GENERIC);
  const json = data => emit(process.stdout, JSON.stringify(data?.result ?? data, null, 2));
  if (cmd === "help" && Object.hasOwn(COMMANDS, pos[0])) {
    const lines = COMMAND_USAGE.split(/\n(?=  c8o )/).filter(usage => usage.startsWith(`  c8o ${pos[0]} `));
    const usage = lines.join("\n") + "\n\n" + COMMON_OPTIONS;
    if (flags.json) json({ name: pos[0], usage });
    else emit(process.stdout, usage);
    return 0;
  }
  const cfg = config();
  secret = cfg.token;
  switch (cmd) {
    case "create": {
      const data = await call(cfg, "flow-project-bootstrap", { project: pos[0], ui: !flags["no-page"] },
        { hint: `the engine may still be creating ${pos[0]}: look for its folder before you create it again.` });
      const sc = data?.result?.structuredContent;
      if (flags.json) json(data);
      else if (failed(data) || !sc) emit(process.stderr, generic(data) || "c8o: the engine answered without a result.");
      else {
        localProjectDir(data, sc.project);
        emit(process.stdout, createdLines(sc));
      }
      return failed(data) || !sc ? 1 : 0;
    }
    case "check":
    case "sync": {
      const files = sourcePaths(cfg, flags, pos);
      const args = { project: files.project, dryRun: cmd === "check" };
      if (pos.length) args.paths = files.paths;
      if (flags.gateway) args.gateway = true;
      let data;
      try {
        data = await call(cfg, "flow-source-sync", args, { hint: cmd === "sync"
          ? "the sync goes on in the engine: run c8o check in a moment, it lists the files still to sync (c8o check <path> checks only the files you name)."
          : "the engine may still be busy with a sync: run c8o check again in a moment, or c8o check <path> for the files you changed." });
      } catch (e) {
        // the engine may save files after the deadline: the next c8o call starts a new context, as after a sync that saved
        if (cmd === "sync" && e instanceof Protocol) newGeneration(cfg, args.project);
        throw e;
      }
      const saved = data?.result?.structuredContent?.results;
      if (cmd === "sync" && Array.isArray(saved) && saved.some(e => e.applied && !failed(e.response))) newGeneration(cfg, args.project);
      const r = renderSync(data, cmd === "check");
      if (flags.json) json(data); else emit(process.stdout, r.text);
      return r.bad || failed(data) ? 1 : 0;
    }
    case "run": {
      const input = Object.assign({}, flags.input || {}, kv);
      // the whole result: the engine shortens a large one for a model's context (resultCompacted), which broke the
      // checks an agent pipes into node or jq (i199, L3: 200 categories); a shell reads what it asks for
      const data = await call(cfg, "code-run", { project: project(cfg, flags), name: pos[0], input,
        detail: "full", includeFullResult: true, allowHugeResult: true },
        { hint: "the Flow may still be running in the engine: check its effect before running it again." });
      if (flags.json) { json(data); return failed(data) ? 1 : 0; }
      const sc = data?.result?.structuredContent;
      if (failed(data) || !sc) { emit(process.stderr, generic(data) || "c8o: the engine answered without a result."); return 1; }
      emit(process.stdout, JSON.stringify("result" in sc ? sc.result : null, null, 2));
      // next is shown only with unsaved sources: it says where their list is
      const notes = Object.entries(sc).filter(([k, v]) => !["ok", "result", "qname", "revision"].includes(k)
        && !(k === "next" && !(sc.unsavedSources?.count > 0)) && !(k === "unsavedSources" && v && v.count === 0)).map(([k, v]) => `${k}: ${show(v)}`);
      emit(process.stderr, notes.join("\n"));
      return 0;
    }
    case "call": {
      const form = { __sequence: pos[0] };
      for (const [k, v] of Object.entries(Object.assign({}, flags.input || {}, kv)))
        form[k] = v !== null && typeof v === "object" ? JSON.stringify(v) : String(v);
      if (flags.end || (flags.anonymous && !Object.hasOwn(form, "__removeSession"))) form.__removeSession = "true";
      const file = flags.anonymous ? null : jarFile(cfg, flags.as);
      const projectName = project(cfg, flags);
      if (file && !Object.hasOwn(form, "__context")) {
        // The former context is left to its timeout: __removeContext removes the context of its own request only,
        // so closing it would need one more run of a Flow in it.
        const jar = readJar(file), generation = readGeneration(cfg, projectName);
        if (generation && Object.keys(jar.cookies).length && jar.generations[projectName] !== generation) form.__context = "c8o-" + generation;
      }
      const r = await appPost(Object.assign({}, cfg, { project: projectName }), file, form, undefined,
        "the Flow may still be running in the engine: check its effect before calling it again.");
      if (file && flags.end) writeJar(file, { cookies: {}, paths: {} });
      let body = r.text, output = r.text, bad = r.status >= 400;
      try {
        body = JSON.parse(r.text);
        if (!flags.json) output = JSON.stringify(body, null, 2);
        bad = bad || (body && typeof body === "object" && !Array.isArray(body) && ("error" in body || "errors" in body));
      } catch { /* not JSON: printed as is */ }
      if (flags.json) {
        json({ status: r.status, setCookie: r.setCookie, body });
      } else {
        emit(bad ? process.stderr : process.stdout, (r.status >= 400 ? "HTTP " + r.status + "\n" : "") + output);
      }
      if (!flags.anonymous && !flags.end && r.sentCookies && r.status === 200 && body?.error?.code === "-1"
          && body.error.message === "Unable to execute the requested requestable.") {
        const shellArg = value => /^[\w.-]+$/.test(value) ? value : "'" + value.replaceAll("'", "'\\''") + "'";
        const end = `c8o session end${flags.as ? " --as " + shellArg(flags.as) : ""}${flags.project ? " --project " + shellArg(flags.project) : ""}`;
        emit(process.stderr, `c8o: Check the Flow name and that the Flow is public. A session keeps the project version from its first call: if this Flow was added later, run ${end}, then sign in again.`);
      }
      return bad ? 1 : 0;
    }
    case "session": {
      const file = jarFile(cfg, flags.as);
      if (pos[0] === "show") {
        const names = Object.keys(readJar(file).cookies);
        emit(process.stdout, names.length ? "session cookies: " + names.join(", ") : "no session");
        return 0;
      }
      if (pos[0] === "demo") {
        const url = demoUrl(cfg);
        if (!url) throw new Usage("This server provides no demo session. Never guess a password: report it.");
        if (!pos[1]) {
          let res;
          try { res = await fetch(url, { signal: AbortSignal.timeout(60_000) }); } catch (e) { throw new Protocol("Cannot reach the demo sessions (" + (e.cause?.code || e.name) + ")."); }
          if (!res.ok) throw new Usage("This server provides no demo session. Never guess a password: report it.");
          const j = await res.json();
          emit(process.stdout, (j.accounts || []).length ? "demo accounts: " + j.accounts.join(", ") : "no demo account");
          return 0;
        }
        const r = await appPost(Object.assign({}, cfg, { project: project(cfg, flags) }), file, { user: pos[1] }, url);
        let j = {};
        try { j = JSON.parse(r.text); } catch { /* reported below */ }
        if (r.status !== 200 || !j.signedIn) {
          emit(process.stderr, "c8o: no demo session for " + pos[1] + (j.error?.accounts ? " (demo accounts: " + j.error.accounts.join(", ") + ")" : "") + ". Never guess a password: report it.");
          return 1;
        }
        emit(process.stdout, "session opened: " + pos[1] + (flags.as ? " (--as " + flags.as + ")" : ""));
        return 0;
      }
      if (pos[0] === "cookie") {
        if (pos.length > 1) throw new Usage("c8o session cookie [--as <name>] [--url <viewer URL>]");
        const jar = readJar(file);
        if (!Object.keys(jar.cookies).length) {
          emit(process.stderr, "c8o: no session" + (flags.as ? " --as " + flags.as : "") + ": open one first (c8o session demo <account>, or c8o call <sign-in Flow>).");
          return 1;
        }
        let origin;
        try { origin = new URL(flags.url || cfg.browser); } catch {
          throw new Usage("Where does the browser reach the server? Add --url <viewer URL> (the first line of c8o view).");
        }
        const cookies = Object.entries(jar.cookies).map(([name, value]) => ({ name, value, domain: origin.hostname,
          path: jar.paths[name] || "/", httpOnly: true, secure: origin.protocol === "https:", sameSite: "Lax" }));
        emit(process.stdout, JSON.stringify(cookies));
        emit(process.stderr, "c8o: in the browser, run (browser_run_code_unsafe): async (page) => { await page.context().addCookies(<this JSON>); }, then open or reload the page.");
        return 0;
      }
      if (pos.length > 1) throw new Usage("c8o session end|show|cookie [--as <name>]");
      if (pos[0] !== "end") throw new Usage("c8o session end|show|cookie|demo [--as <name>]");
      if (!Object.keys(readJar(file).cookies).length) { emit(process.stdout, "no session"); return 0; }
      // the engine removes the session at the end of any request that carries __removeSession (GenericServlet)
      await appPost(Object.assign({}, cfg, { project: project(cfg, flags) }), file, { __removeSession: "true" });
      writeJar(file, { cookies: {}, paths: {} });
      emit(process.stdout, "session ended");
      return 0;
    }
    case "view": {
      // within the shell limit: dev.sync waits for a starting viewer at most timeoutMs, then c8o view asks again
      const deadline = Date.now() + (Number(process.env.C8O_VIEW_WAIT_MS) || 95_000);
      const args = { actionId: "dev.sync", ...kv, project: project(cfg, flags) };
      const once = a => {
        const timeoutMs = Math.max(1000, Math.min(90_000, deadline - Date.now() - 5000));
        return call(cfg, "frontend-svelte-action", { timeoutMs, ...a }, { ms: timeoutMs + 20_000,
          hint: "the viewer may still be starting: run c8o view again in a moment." });
      };
      let data = await once(args);
      // not running: stopped after 2 min without a page open (i195), or exited by itself
      const stopped = d => !failed(d) && !d?.result?.structuredContent?.openUrl && ["stopped", "exited"].includes(d?.result?.structuredContent?.status);
      if (args.actionId === "dev.sync" && stopped(data)) {
        // started in the background: dev.sync then waits for it, within the deadline
        const ensure = await once({ actionId: "dev.ensure", wait: false, project: args.project });
        if (failed(ensure)) { emit(process.stderr, generic(ensure)); return 1; }
        emit(process.stderr, `c8o: the viewer was ${data.result.structuredContent.status}; started it again.`);
        data = await once(args);
      }
      // still starting: pending without a URL, or the engine's own readiness deadline (FRONTEND_DEV_READY_TIMEOUT)
      const starting = d => { const sc = d?.result?.structuredContent || {};
        return !sc.openUrl && sc.pending === true && (!failed(d) || sc.error?.code === "FRONTEND_DEV_READY_TIMEOUT"); };
      while (args.actionId === "dev.sync" && starting(data) && deadline - Date.now() > 15_000) {
        await new Promise(r => setTimeout(r, 2000));   // an answer without waiting (wait false, opening): no busy loop
        data = await once(args);
      }
      if (flags.json) { json(data); return failed(data) || !data?.result?.structuredContent?.openUrl ? 1 : 0; }
      const sc = data?.result?.structuredContent || {};
      if (starting(data)) { emit(process.stderr, "not ready: the viewer is still starting (c8o view again in a moment)."); return 1; }
      if (failed(data) || !sc.openUrl) { emit(process.stderr, generic(data) || "No viewer URL."); return 1; }
      const extra = Object.fromEntries(Object.entries(sc).filter(([k]) => !["ok", "openUrl"].includes(k)));
      emit(process.stdout, [sc.openUrl, Object.keys(extra).length ? JSON.stringify(extra, null, 2) : ""].filter(Boolean).join("\n"));
      return 0;
    }
    case "block": {
      const projectName = project(cfg, flags);
      const data = await call(cfg, "flow-block-get", { project: projectName, name: pos[0] });
      const details = data.result?.structuredContent?.error?.details;
      const providers = details?.workspaceProviders || [];
      if (providers.length) {
        const commands = referenceCommands(projectName, providers);
        if (flags.json) {
          details.referenceCommands = commands;
          json(data);
        } else {
          emit(process.stderr, [...texts(data), ...workspaceBlockLines(providers, details.workspaceGuides || [], commands)].join("\n"));
        }
      } else if (flags.json) json(data);
      else if (failed(data)) emit(process.stderr, generic(data));
      else emit(process.stdout, generic(data, 0));   // a contract is read whole: compact JSON
      return failed(data) ? 1 : 0;
    }
    case "blocks": {
      const args = { project: project(cfg, flags), detail: "summary" };
      if (pos.length) args.query = pos[0];
      if (flags.namespace) args.namespace = flags.namespace;
      const blocks = [];
      const providers = new Map(), guides = new Set();
      do {
        const data = await call(cfg, "flow-catalog", args);
        if (failed(data)) {
          if (flags.json) json(data); else emit(process.stderr, generic(data));
          return 1;
        }
        const page = data.result?.structuredContent;
        if (!Array.isArray(page?.blocks) || (page.nextCursor && page.nextCursor === args.cursor))
          throw new Protocol("Invalid block catalog page.");
        for (const block of page.blocks) blocks.push(block);
        for (const provider of page.workspaceProviders || []) providers.set(`${provider.project}:${provider.block}`, provider);
        for (const guide of page.workspaceGuides || []) guides.add(guide);
        args.cursor = page.nextCursor;
      } while (args.cursor);
      const workspaceProviders = [...providers.values()], workspaceGuides = [...guides];
      const commands = referenceCommands(args.project, workspaceProviders);
      if (flags.json) json({ blocks, workspaceProviders, workspaceGuides, referenceCommands: commands });
      else emit(process.stdout, [
        ...blocks.map(block => [block.block, block.desc].filter(Boolean).join(": ")),
        ...workspaceBlockLines(workspaceProviders, workspaceGuides, commands),
        ...(pos[0] && !flags.namespace ? [WIDGET_HINT] : []),
      ].join("\n"));
      return 0;
    }
    case "marketplace": {
      const args = { limit: 20 };
      if (pos.length) args.search = pos[0];
      if (flags.topic) args.topics = flags.topic;
      const data = await call(cfg, "marketplace-list", args);
      if (flags.json) { json(data); return failed(data) ? 1 : 0; }
      if (failed(data)) { emit(process.stderr, generic(data)); return 1; }
      emit(process.stdout, marketplaceLines(relayed(data), args).join("\n"));
      return 0;
    }
    case "import": {
      const args = { project: pos[0] };
      let into = "";
      if (flags.name) {
        if (flags.into) throw new Usage("--name imports a template as a new project, --into references a library: give one of them.");
        args.importedProjectName = flags.name;
      } else {
        into = flags.into || project(cfg, flags, true);
      }
      if (into) {
        // the import saves the project that references the library, from memory: file edits not synced would be lost
        const state = await call(cfg, "flow-source-sync", { project: into, dryRun: true });
        const pending = state?.result?.structuredContent?.results;
        if (failed(state) || !Array.isArray(pending) || pending.length) {
          emit(process.stderr, `${into}: ${Array.isArray(pending) && pending.length ? "its files differ from the last c8o sync (" + pending.map(e => e.path).join(", ") + ")" : "its state is unknown (" + (texts(state).join(" ") || "no answer") + ")"}. ` +
            `The import saves ${into} from memory, which would overwrite them: c8o sync first, then c8o import ${pos[0]}.`);
          return 1;
        }
        args.targetProject = into;
      }
      const name = args.importedProjectName || args.project;
      const data = await call(cfg, "marketplace-import", args, { hint: `the import may go on in the engine: c8o project-list filter=${name} lists it once imported; wait for it, never import it again.` });
      const r = importLines(data, into);
      if (flags.json) json(data); else emit(r.bad ? process.stderr : process.stdout, r.text);
      // a project just created: its files are the engine's, so its first c8o sync checks only what changes after; never
      // an existing one (already-loaded), whose files may hold edits not synced yet
      if (args.importedProjectName && !r.bad && relayed(data).importStatus === "imported")
        await call(cfg, "flow-source-sync", { project: args.importedProjectName, paths: [], dryRun: true }).catch(() => null);
      return r.bad ? 1 : 0;
    }
    case "guide": {
      const data = await call(cfg, "flow-resource-get", { uri: guideUri(pos[0]), format: "text" });
      if (flags.json) json(data);
      else if (failed(data)) emit(process.stderr, texts(data).join("\n"));
      else emit(process.stdout, (data.result?.content || []).filter(c => c.type === "text").map(c => c.text).join("\n\n")
        // the closing lines the server writes name the contract tools of an MCP client
        .replace(/ \(contract: `flow-block-get`\)\.$/m, " (contract: `c8o block <name>`).")
        .replace(/ \(contract: `code-get` with `contractBlocks`\)\.$/m, " (contract: `c8o block <Name>`)."));
      return failed(data) ? 1 : 0;
    }
    case "skill": {
      const data = await call(cfg, "flow-resource-get", { uri: "flow://skills/convertigo-flow-cli/SKILL", format: "text" });
      if (failed(data)) { emit(process.stderr, texts(data).join("\n")); return 1; }
      let text = (data.result?.content || []).filter(c => c.type === "text").map(c => c.text).join("\n\n");
      if (!/^---\r?\nname: convertigo-flow-cli\r?\n/.test(text)) throw new Protocol("The engine serves no convertigo-flow-cli skill.");
      if (!text.endsWith("\n")) text += "\n";
      if (!flags.install) { emit(process.stdout, text); return 0; }
      const dir = join(flags.install, "convertigo-flow-cli");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "SKILL.md"), text);
      emit(process.stdout, join(dir, "SKILL.md"));
      return 0;
    }
    case "tools": {
      const word = (pos[0] || "").toLowerCase();
      const lines = (await tools(cfg)).map(t => `${t.name}: ${String(t.description || "").split(/(?<=\.)\s/)[0]}`)
        .filter(l => !word || l.toLowerCase().includes(word));
      if (flags.json) json((await tools(cfg)).filter(t => !word || (t.name + " " + t.description).toLowerCase().includes(word)));
      else emit(process.stdout, lines.join("\n"));
      return 0;
    }
    case "help": {
      const t = await findTool(cfg, pos[0]);
      if (!t) throw new Usage(`Unknown command or tool: ${pos[0]}. See c8o help and c8o tools.`);
      const details = await toolDetails(cfg, t);
      if (flags.json) json({ name: t.name, description: t.description, inputSchema: details.inputSchema || null });
      else emit(process.stdout, schemaLines(details, details.inputSchema));
      return 0;
    }
    default: {
      const t = await findTool(cfg, cmd);
      if (!t) throw new Usage(`Unknown command or tool: ${cmd}. See c8o help and c8o tools.`);
      const args = Object.assign({}, flags.args || {}, kv);
      const { inputSchema } = await toolDetails(cfg, t);
      const properties = inputSchema?.properties;
      for (const key of plainKeys) args[key] = typedValue(key, args[key], properties?.[key]?.type);
      if (properties?.project && args.project === undefined && project(cfg, flags, true)) args.project = project(cfg, flags);
      const hint = `the engine may still be working on ${t.name}: check its effect before calling it again.`;
      const data = t.more ? await call(cfg, "tools-more", { name: t.name, arguments: args }, { hint }) : await call(cfg, cmd, args, { hint });
      if (t.name === "flow-project-bootstrap" && !flags.json) localProjectDir(data, data?.result?.structuredContent?.project || args.project);
      if (flags.json) json(data); else emit(failed(data) ? process.stderr : process.stdout, generic(data));
      return failed(data) ? 1 : 0;
    }
  }
}

main(process.argv.slice(2)).then(code => { process.exitCode = code; }, e => {
  emit(process.stderr, "c8o: " + (e?.message || e));
  process.exitCode = 2;
});
