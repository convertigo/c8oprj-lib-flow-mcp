import assert from "node:assert/strict";
import test from "node:test";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const provider = process.env.FLOW_FRONTBUILDER_RESOURCE_ROOT!;
const guides = process.env.FLOW_GUIDE_TEST_ROOT || resolve(import.meta.dirname, "../../_flow/resources/guide");
const { layoutPageFixture: mountPage } = await import(pathToFileURL(resolve(provider, "src-builder/generatedLayoutFixture.ts")).href);
const { describeDocument, loadDocument } = await import(pathToFileURL(resolve(provider, "src-builder/frontDocument.ts")).href);
const { generateSvelteProject } = await import(pathToFileURL(resolve(provider, "src-builder/generateSvelteProject.ts")).href);
const { compile, parse } = createRequire(resolve(provider, "package.json"))("svelte/compiler");
const engine = process.env.FLOW_ENGINE_RESOURCE_ROOT!;
const entity = ["lib_flow_entity", "c8oprj-lib-flow-entity"]
  .map(name => resolve(import.meta.dirname, "../../..", name))
  .find(path => existsSync(path));
const blankLayout = '<script module>export const _flow = {sourceVersion: 2};</script><FlowComponent $$id="root"><Structure><PageContent $$id="content" /></Structure></FlowComponent>';
const blankPage = '<script module>export const _flow = {sourceVersion: 2};</script><FlowComponent $$id="home"><Structure><Text $$id="homeText" text="Home" /></Structure></FlowComponent>';

// The engine refuses a property the widget does not have when the page is saved (blocks/frontend/svelte/source.block.js);
// the provider alone mounts it without a word. Every page mounted here is held to that rule.
function unknownProperties(doc: any, source: string) {
  const widgets = new Map((describeDocument(doc).palette as Array<Record<string, any>>).filter(item => item.tag && item.properties)
    .map(item => [String(item.tag), Object.keys(item.properties)]));
  const unknown: string[] = [];
  const visit = (node: any) => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!node || typeof node !== "object") return;
    const accepted = node.type === "Component" ? widgets.get(node.name) : undefined;
    if (accepted) for (const attribute of node.attributes) {
      const name = String(attribute.name || "");
      if (name && name !== "id" && !name.startsWith("$$") && !accepted.includes(name)) unknown.push(`<${node.name}> ${name}`);
    }
    Object.values(node).forEach(visit);
  };
  visit(parse(source, { modern: true }).fragment);
  return { unknown, widgets };
}

async function layoutPageFixture(t: any, layout: string, page: string, ...rest: any[]) {
  const f = await mountPage(t, layout, page, ...rest);
  for (const source of [layout, page]) assert.deepEqual(unknownProperties(f.doc, source).unknown, []);
  return f;
}

test("a property the widget does not have is seen, as the engine refuses it", async t => {
  const page = '<script module>export const _flow = {sourceVersion: 2};</script><FlowComponent $$id="home"><Structure><Text $$id="t" as="h1" text="Home" /></Structure></FlowComponent>';
  const { doc } = await mountPage(t, blankLayout, page, {});
  const { unknown, widgets } = unknownProperties(doc, page);
  assert.ok(widgets.size > 40, "the widgets of the palette: " + widgets.size);
  assert.deepEqual(unknown, ["<Text> as"]);
});

function tableNamed(document: Document, name: string) {
  const table = Array.from(document.querySelectorAll("table"))
    .find(table => table.querySelector("caption")?.textContent?.trim() === name);
  assert.ok(table, `Missing table with accessible caption: ${name}`);
  return table;
}

// A guide and its sub-guides (<guide>-*.md), entry first: split guides keep their examples in the family.
async function family(guide: string) {
  if (guide === 'entities') {
    const paths = ['entities.md', 'entities/widgets/snippets.md', 'entities/widgets/stat.md', 'entities/widgets/view.md', 'entities/widgets/deadlines.md'];
    return (await Promise.all(paths.map(file => readFile(resolve(guides, file), 'utf8')))).join('\n\n');
  }
  const subs = (await readdir(guides)).filter(file => file.startsWith(guide + "-") && file.endsWith(".md")).sort();
  async function drawers(folder: string): Promise<string[]> {
    if (!existsSync(folder)) return [];
    const entries = await readdir(folder, {withFileTypes:true});
    const nested = await Promise.all(entries.map(entry => entry.isDirectory() ? drawers(join(folder, entry.name))
      : Promise.resolve(entry.name.endsWith('.md') ? [join(folder, entry.name)] : [])));
    return nested.flat();
  }
  const roots = (await readdir(guides, {withFileTypes:true})).filter(entry => entry.isDirectory() &&
    (entry.name === guide || entry.name.startsWith(guide + '-')));
  const files = [guide + '.md', ...subs].map(file => resolve(guides, file)).concat(
    (await Promise.all(roots.map(entry => drawers(resolve(guides, entry.name))))).flat());
  const texts = await Promise.all(files.map(file => readFile(file, "utf8")));
  return texts.join("\n\n");
}

async function example(guide: string, id: string) {
  const text = await family(guide);
  const examples = Array.from(text.matchAll(/```svelte\n([\s\S]*?)```/g), match => match[1]);
  const source = examples.find(source => source.includes(`<FlowComponent $$id="${id}"`));
  assert.ok(source, `${guide} must show the complete ${id} example`);
  return source;
}

for (const guide of ["frontend-svelte", "multipage-roles"]) {
  test(`${guide}: the documented layout refreshes the session after sign-in and sign-out navigation`, async t => {
    const layout = await example(guide, "sessionLayout");
    assert.doesNotMatch(layout, /<Navigate\b/, "Session refresh must not redirect on every navigation");
    const answers = { ".CurrentUser": { authenticated: false, user: null } } as Record<string, unknown>;
    const f = await layoutPageFixture(t, layout, blankPage, answers);
    assert.deepEqual(f.doc.diagnostics.filter((d: any) => d.level === "error"), []);
    assert.equal(f.calls.filter((call: string) => call === ".CurrentUser").length, 1);
    answers[".CurrentUser"] = { authenticated: true, user: { firstName: "Alice", role: "MANAGER" } };
    await f.navigate("/mine");
    assert.match(f.text(), /Alice/);
    assert.equal(f.calls.filter((call: string) => call === ".CurrentUser").length, 2, "A mounted layout must reload on navigation");
    answers[".CurrentUser"] = { authenticated: false, user: null };
    await f.navigate("/");
    assert.doesNotMatch(f.text(), /Alice/);
    assert.equal(f.calls.filter((call: string) => call === ".CurrentUser").length, 3);
    assert.deepEqual(f.errors, []);
  });
}

test("the documented login Form compiles with Children, bound State and visible Status", async t => {
  const page = await example("frontend-svelte", "loginPage");
  const f = await layoutPageFixture(t, blankLayout, page, { ".SignIn": { user: "demo@acme.test" } });
  assert.deepEqual(f.doc.diagnostics.filter((d: any) => d.level === "error"), []);
  assert.match(page, /<Form[^>]*>[\s\S]*<Children>[\s\S]*bind:value=\{page\.email\}[\s\S]*bind:value=\{page\.password\}/);
  assert.match(page, /<Status[^>]*actionId="loginCall"/);
  assert.deepEqual(f.errors, []);
});

test("the page of the example guide searches with its Flow, shows the items, the empty list and the refusal", async t => {
  const page = await example("example", "toolsPage");
  const flow = /```javascript\n([\s\S]*?)```/.exec(await family("example"))![1];
  const inputs = Array.from(flow.slice(flow.indexOf("inputs:"), flow.indexOf("function ")).matchAll(/^    (\w+): \{/gm), match => match[1]);
  const answers = { ".SearchTools": { items: [{ id: 1, name: "Band saw", room: "Wood", free: 2 }], total: 1, free: 1 } } as Record<string, unknown>;
  const f = await layoutPageFixture(t, blankLayout, page, answers);
  assert.deepEqual(f.doc.diagnostics, []);
  assert.equal(f.calls.filter((call: string) => call === ".SearchTools").length, 1, "the page loads the list once");
  assert.match(f.text(), /Tools found\s*1\s*1 free now/, "the figure and its hint in one text");
  assert.match(f.text(), /Band saw\s*Wood\s*2/);
  const pause = () => new Promise(done => f.dom.window.setTimeout(done, 70));
  const document = f.dom.window.document;
  const input = document.querySelector("input") as HTMLInputElement;
  input.value = "drill";
  input.dispatchEvent(new f.dom.window.Event("input", { bubbles: true }));
  answers[".SearchTools"] = { items: [], total: 0, free: 0 };
  (document.querySelector('button[type="submit"]') as HTMLButtonElement).click();
  await pause();
  assert.deepEqual(Object.keys(f.requests.at(-1).parameters).sort(), inputs.sort(), "the page sends the inputs the Flow declares");
  assert.equal(f.requests.at(-1).parameters.text, "drill");
  assert.match(f.text(), /Tools found\s*0\s*0 free now[\s\S]*No tool matches\./);
  assert.deepEqual(f.errors, []);
  answers[".SearchTools"] = { error: { code: "TEXT_TOO_LONG", message: "Search with 40 characters at most." } };
  (document.querySelector('button[type="submit"]') as HTMLButtonElement).click();
  await pause();
  assert.match(f.text(), /Search with 40 characters at most\./, "a refusal shows its sentence");
  assert.match(f.text(), /Tools found\s*0/, "a refusal keeps the page readable: " + f.text());
  assert.deepEqual(f.errors, ["Flow search:onsubmit stopped at action searchTools: Search with 40 characters at most."]);
  const down = await layoutPageFixture(t, blankLayout, page, { ".SearchTools": { error: { code: "DOWN", message: "The workshop is closed." } } });
  assert.match(down.text(), /The workshop is closed\./, "a refusal of the first call is shown");
  assert.doesNotMatch(down.text(), /No tool matches|Tools found/, "without an answer, the page says nothing of the list");
});

test("the documented server table sends paging, filter and sort parameters to the Flow", async t => {
  const page = await example("frontend-svelte", "serverBookings");
  const rows = (start: number) => Array.from({ length: 10 }, (_, index) => ({ id: start + index, room: `Room ${start + index}` }));
  const answers = { ".ListBookings": { items: rows(1), total: 25 } } as Record<string, unknown>;
  const f = await layoutPageFixture(t, blankLayout, page, answers);
  assert.deepEqual(f.doc.diagnostics.filter((d: any) => d.level === "error"), []);
  const parameters = () => JSON.parse(JSON.stringify(f.requests.at(-1).parameters));
  assert.deepEqual(parameters(), { offset: 0, limit: 10, query: "", sortKey: "", sortDirection: "none" });
  const palette = describeDocument(f.doc).palette as Array<Record<string, any>>;
  const table = palette.find(item => item.id === "svelte.dataTable")!;
  assert.match(table.properties.serverSide.description, /@event\.value\.offset/);
  assert.match(table.events.change.description, /zero-based/);
  assert.deepEqual(Object.keys(table.events.change.schema.properties), ["query", "sortKey", "sortDirection", "offset", "pageSize"]);
  const pause = () => new Promise(done => f.dom.window.setTimeout(done, 70));
  answers[".ListBookings"] = { items: rows(11), total: 25 };
  (f.dom.window.document.querySelector('button[aria-label="Next page"]') as HTMLButtonElement).click();
  await pause();
  assert.deepEqual(parameters(), { offset: 10, limit: 10, query: "", sortKey: "", sortDirection: "none" });
  assert.match(f.text(), /11–20 of 25/);
  assert.match(f.text(), /Room 11/);
  assert.doesNotMatch(f.text(), /Room 1\b/);
  const input = f.dom.window.document.querySelector('input[type="search"]') as HTMLInputElement;
  input.value = "Alice";
  input.dispatchEvent(new f.dom.window.Event("input", { bubbles: true }));
  await pause();
  assert.deepEqual(parameters(), { offset: 0, limit: 10, query: "Alice", sortKey: "", sortDirection: "none" });
  // the sort button of a header is named by its column; the header carries aria-sort
  const roomSort = Array.from(f.dom.window.document.querySelectorAll("th button")).find(button => button.textContent?.trim().startsWith("Room")) as HTMLButtonElement;
  assert.ok(roomSort, "a sort button named by the Room column");
  roomSort.click();
  await pause();
  assert.deepEqual(parameters(), { offset: 0, limit: 10, query: "Alice", sortKey: "room", sortDirection: "asc" });
  assert.equal(roomSort.closest("th")?.getAttribute("aria-sort"), "ascending");
  assert.deepEqual(f.errors, []);
});

for (const role of ["MEMBER", "LIBRARIAN"]) {
  test(`the documented loan page has accessible names and row permissions for ${role}`, async t => {
    const page = await example("multipage-roles", "libraryPage");
    const library = { role, loans: [{ id: "loan-1", title: "Germinal" }], books: [
      { id: "book-1", title: "Bel-Ami", available: true, canBorrow: role === "MEMBER" },
      { id: "book-2", title: "Germinal", available: false, canBorrow: false }
    ] };
    const answers = { ".LibraryPage": library, ".BorrowBook": { ok: true } };
    const f = await layoutPageFixture(t, blankLayout, page, answers);
    assert.deepEqual(f.doc.diagnostics, []);
    const document = f.dom.window.document;
    assert.equal(document.querySelector("h1")?.textContent, "Prêts");
    const caption = role === "LIBRARIAN" ? "Tous les prêts" : "Mes prêts";
    const loans = tableNamed(document, caption);
    assert.match(loans.textContent!, /Germinal/);
    const books = tableNamed(document, "Catalogue");
    const rows = Array.from(books.querySelectorAll("tbody tr"));
    const available = rows.find(row => row.textContent!.includes("Bel-Ami"))!;
    const unavailable = rows.find(row => row.textContent!.includes("Germinal"))!;
    const borrowActions = (root: ParentNode) => Array.from(root.querySelectorAll("button, a"))
      .filter(action => action.textContent?.trim() === "Emprunter");
    assert.equal(borrowActions(available).length, role === "MEMBER" ? 1 : 0);
    assert.equal(borrowActions(unavailable).length, 0);
    assert.equal(borrowActions(document).length, role === "MEMBER" ? 1 : 0);
    if (role === "MEMBER") {
      library.books[0].available = false;
      library.books[0].canBorrow = false;
      (borrowActions(available)[0] as HTMLButtonElement).click();
      await new Promise(done => f.dom.window.setTimeout(done, 70));
      const request = f.requests.find((r: any) => r.requestable === ".BorrowBook")!;
      assert.deepEqual(JSON.parse(JSON.stringify(request.parameters)), { bookId: "book-1" });
      assert.equal(f.calls.filter((call: string) => call === ".LibraryPage").length, 2);
      assert.equal(borrowActions(document).length, 0);
    }
    assert.deepEqual(f.errors, []);
  });
}

test("the documented loan page displays a server refusal and stops before refreshing", async t => {
  const page = await example("multipage-roles", "libraryPage");
  const message = "Limite de 3 prêts en cours atteinte";
  const loans = ["Germinal", "Candide", "Le Petit Prince"].map((title, id) => ({ id: String(id), title }));
  const f = await layoutPageFixture(t, blankLayout, page, {
    ".LibraryPage": { role: "MEMBER", loans, books: [{ id: "book-1", title: "Bel-Ami", available: true, canBorrow: true }] },
    ".BorrowBook": { error: { code: "LOAN_LIMIT", message, status: 409 } }
  });
  const document = f.dom.window.document;
  const button = Array.from(document.querySelectorAll("button")).find(button => button.textContent?.trim() === "Emprunter")!;
  button.click();
  await new Promise(done => f.dom.window.setTimeout(done, 70));
  assert.match(f.text(), new RegExp(message));
  assert.deepEqual(f.calls, [".LibraryPage", ".BorrowBook"]);
  assert.equal(tableNamed(document, "Mes prêts").querySelectorAll("tbody tr").length, 3);
  assert.ok(f.errors.some((error: string) => error.includes(message)));
});

test('the documented natural Svelte page binds input, updates state and renders keyed items', async t => {
  const source = await example('frontend-svelte', 'naturalSvelte');
  const f = await layoutPageFixture(t, blankLayout, source, {});
  assert.deepEqual(f.doc.diagnostics.filter((d: any) => d.level === 'error'), []);
  assert.equal(f.dom.window.document.querySelector('h1')?.textContent, 'Hello Ada');
  assert.equal(f.dom.window.document.querySelector('li')?.textContent, 'Guide');
  f.dom.window.document.querySelector('button')!.click();
  const input = f.dom.window.document.querySelector('input')!;
  input.value = 'Lin'; input.dispatchEvent(new f.dom.window.Event('input', {bubbles:true}));
  await new Promise(done => f.dom.window.setTimeout(done, 40));
  assert.equal(f.dom.window.document.querySelector('h1')?.textContent, 'Hello Lin');
  assert.match(f.text(), /Count: 1/);
  assert.deepEqual(f.errors, []);
});

test('the documented layout containers keep their slots, properties and rendered contents', async t => {
  const source = await example('frontend-svelte', 'layoutBasics');
  const f = await layoutPageFixture(t, blankLayout, source, {});
  assert.deepEqual(f.doc.diagnostics.filter((d: any) => d.level === 'error'), []);
  assert.match(f.text(), /Library.*Available resources.*2 resources.*Refresh.*Guide.*Examples/);
  const nodes = (items: any[]): any[] => items.flatMap(node => [node, ...nodes(node.children || [])]);
  const byId = new Map(nodes(f.doc.pageNodes).map(node => [node.id, node]));
  for (const [id, tag] of [['frame','PageShell'],['column','ColumnLayout'],['heading','PageHeader'],['toolbar','RowLayout'],['cards','GridLayout'],['first','Card'],['second','Card']]) {
    assert.equal(byId.get(id)?.tag, tag);
  }
  assert.equal(byId.get('toolbar').props.justify.value, 'space-between');
  assert.equal(byId.get('cards').props.minColumnWidth, '220px');
  assert.deepEqual(f.errors, []);
});


// Exact entity-guide fences are loaded as Flow documents, with their real native
// library descriptors. No implicit provider discovery or modified guide snippets.
const entityExamples = [
  { guide: "entities", id: "selectionExample", project: "EquipmentApp", route: "", layout: false },
  { guide: "entities", id: "myDossiers", project: "EquipmentApp", route: "mine", layout: false },
  { guide: "entities", id: "kpiDashboard", project: "EquipmentApp", route: "kpis", layout: false },
  { guide: "entities", id: "dossierView", project: "EquipmentApp", route: "dossiers/[id]", layout: false },
  { guide: "entities", id: "deadlineQueue", project: "EquipmentApp", route: "relances", layout: false },
  { guide: "multipage-entities", id: "sessionLayout", project: "BookingApp", route: "", layout: true },
  { guide: "multipage-entities", id: "bookingEditor", project: "BookingApp", route: "mine", layout: false },
];
const walk = (nodes: any[]): any[] => nodes.flatMap(node => [node, ...walk(node.children || [])]);

async function entityGuideFixture(t: test.TestContext, plan: typeof entityExamples[number]) {
  assert.ok(engine, "FLOW_ENGINE_RESOURCE_ROOT must identify the Engine provider");
  assert.ok(entity, "A side-by-side lib_flow_entity checkout is required for native widget contracts");
  const root = await mkdtemp(join(tmpdir(), "flow-entity-guide-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const routes = join(root, "_flow/frontbuilder/svelte/model", plan.project, "src/routes");
  for (const page of ["home", "mine", "manage", "journal"]) {
    const filename = join(routes, page === "home" ? "" : page, "+page.flow.svelte");
    await mkdir(dirname(filename), { recursive: true });
    await writeFile(filename, `<script module>export const _flow = {sourceVersion: 2, page: {id: "${page}"}};</script><FlowComponent $$id="${page}"><Structure><Text $$id="${page}Text" text="${page}" /></Structure></FlowComponent>`);
  }
  await writeFile(join(routes, "+layout.flow.svelte"), blankLayout);
  let source = "";
  // Fences belonging to one recipe coexist: in particular the real layout
  // and booking editor must keep layout.session and page.session independent.
  for (const companion of entityExamples.filter(item => item.guide === plan.guide)) {
    const code = await example(companion.guide, companion.id);
    const filename = companion.layout ? join(routes, "+layout.flow.svelte") : join(routes, companion.route, "+page.flow.svelte");
    await mkdir(dirname(filename), {recursive:true});
    await writeFile(filename, code);
    if (companion.id === plan.id) source = code;
  }
  const config = {
    resourceRoot: provider,
    projectRoot: root,
    projectName: plan.project,
    referenceRoots: [resolve(engine, ".."), entity],
    discoverImplicitProviders: false,
  };
  const doc = await loadDocument(join(routes, "+page.flow.svelte"), {}, config);
  assert.deepEqual(doc.diagnostics.filter((d: any) => d.level === "error"), [], `${plan.guide}/${plan.id} must load with all route and library contracts`);
  const built = await generateSvelteProject(root, doc.model, { resourceRoot: provider });
  if(plan.id === "kpiDashboard") assert.ok(built.written.some(name => name.endsWith("/entity-kpi.js")), "KPI resource is copied with the native components");
  const generated = new Map<string, string>();
  for (const page of ["home", "mine", "manage", "journal"]) {
    const route = page === "home" ? "" : page + "/";
    const name = route + "+page.svelte";
    const code = await readFile(join(built.generatedRoot, "src/routes", name), "utf8");
    assert.doesNotThrow(() => compile(code, { filename: name, generate: "client" }), `${plan.guide}/${plan.id}: ${name}`);
    generated.set(name, code);
  }
  if(plan.route && !["mine","manage","journal"].includes(plan.route)) {
    const name=plan.route+"/+page.svelte", code=await readFile(join(built.generatedRoot,"src/routes",name),"utf8");
    assert.doesNotThrow(()=>compile(code,{filename:name,generate:"client"}));generated.set(name,code);
  }
  const layout = await readFile(join(built.generatedRoot, "src/routes/+layout.svelte"), "utf8");
  assert.doesNotThrow(() => compile(layout, { filename: "+layout.svelte", generate: "client" }));
  generated.set("+layout.svelte", layout);
  return { doc, source, generated };
}

test("all Svelte fences in both entity guides have an explicit compilation proof", async () => {
  for (const guide of ["entities", "multipage-entities"]) {
    const text = await family(guide);
    const fences = Array.from(text.matchAll(/```svelte\n([\s\S]*?)```/g), match => match[1]);
    const ids = fences.map(source => source.match(/<FlowComponent\b[^>]*\$\$id="([^"]+)"/)?.[1]);
    assert.ok(ids.every(Boolean), `${guide}: each fence must remain a complete Flow component`);
    // CRM fences are compiled by the dedicated dashboard/list test below.
    const crmIds=guide==="multipage-entities"?["crmDashboard","crmCompanies"]:[];
    assert.deepEqual(ids, [...entityExamples.filter(plan => plan.guide === guide).map(plan => plan.id),...crmIds], `${guide}: add a compilation plan whenever a Svelte fence is added`);
  }
});

for (const plan of entityExamples) {
  test(`${plan.guide}: exact ${plan.id} fence loads and generates compilable Svelte with entity references`, async t => {
    const { doc, source, generated } = await entityGuideFixture(t, plan);
    if(plan.id === "myDossiers") {
      assert.equal((source.match(/<EntityStat\b/g) || []).length, 2, "The counter example keeps its two entity counters");
      assert.match(source, /filter=\{\{statut:"aRelancer"\}\}/);
      assert.match(generated.get(plan.route+"/+page.svelte")!, /EntityStat/);
    } else if(plan.id === "kpiDashboard") {
      assert.match(source, /compare=\{true\}/);
      assert.match(source, /allValues=\{true\}/);
      assert.match(generated.get(plan.route+"/+page.svelte")!, /allValues=\{true\}/);
      assert.match(source, /mode:"rolling",days:30/);
      assert.match(source, /<OnSaved>/);assert.match(source, /<OnDeleted>/);
      assert.match(generated.get(plan.route+"/+page.svelte")!, /EntityBreakdown/);
    } else if(plan.id === "deadlineQueue") {
      assert.match(source, /orderBy="dateEcheance" direction="asc"/);
      const code=generated.get(plan.route+"/+page.svelte")!;
      assert.match(code, /EntityTable/);assert.match(code, /EntityStat/);
      assert.match(code, /orderBy=/);assert.match(code, /dateEcheance/);
    } else if(plan.id === "dossierView") {
      assert.match(source, /<EntityView/);assert.match(source, /routeId="@route.params.id"/);assert.match(source, /related=/);
      assert.match(generated.get(plan.route+"/+page.svelte")!, /EntityView/);
    } else if (!plan.layout) {
      const tags = source.match(/<Entity(?:Table|Form)\b[^>]*>/g) || [];
      assert.equal(tags.length, 2, "The selection/editor example keeps both native entity widgets");
      for (const tag of tags) {
        assert.doesNotMatch(tag, /targetProject=/, "The nominal guide uses the serving application's gateway without transport configuration");
        assert.doesNotMatch(tag, /\sscope=/, "A display filter is never confused with the policy scope");
      }
      const code = generated.get(plan.route ? plan.route + "/+page.svelte" : "+page.svelte")!;
      assert.doesNotMatch(code, /targetProject=/, "The generated native widgets retain their local-project default");
      assert.match(code, /onselect=\{/);
      if (plan.id === "bookingEditor") {
        assert.match(code, /onsaved=\{/);
        assert.match(code, /ondeleted=\{/);
        assert.match(code, /oncancel=\{/);
        assert.match(code, /refreshKey=/);
        assert.match(code, /row=/);
        assert.match(source, /<Toolbar><If[^>]+test=\{context\.permissions\.create\}/, "The New command follows effective capabilities");
        assert.match(code, /#snippet (?:flowSnippet_)?toolbar\(context\)/, "Permissions use the generic lexical snippet argument");
        assert.match(code, /context\.permissions\.create/);
      }
    } else {
      // The shared layout fixture has only a home route. Preserve the exact
      // documented mine link here and check the logout/navigation contract on
      // the real multi-route document rather than deleting that link for a mock.
      const logout = doc.model.backendCalls.find((call: any) => call.requestable === ".Logout");
      assert.ok(logout, "The layout calls the application logout Flow");
      assert.deepEqual(logout.parameters?.__disableAutologin, { mode: "literal", value: true }, "Logout must prevent automatic sign-in replay with a literal true");
      assert.ok(doc.model.clientActions.some((action: any) => action.kind === "backendCall" && action.backendCall === logout.id));
      assert.ok(doc.model.clientActions.some((action: any) => action.kind === "navigate" && action.page === "home"));
      const nodes = walk(doc.model.components.flatMap((component: any) => component.nodes || []));
      const signout = nodes.find((node: any) => node.id === "signout");
      assert.ok(signout);
      assert.deepEqual(walk(signout.children || []).filter((node: any) => ["logoutCall", "goHome"].includes(node.id)).map((node: any) => node.id), ["logoutCall", "goHome"], "Return home only after the logout call in the ordinary chain");
      const refresh = nodes.find((node: any) => node.id === "refreshSession");
      assert.ok(refresh);
      assert.ok(walk(refresh.children || []).some((node: any) => node.id === "loadSession"));
      assert.ok(!walk(refresh.children || []).some((node: any) => node.id === "goHome" || String(node.type || node.tag).toLowerCase() === "navigate"), "Session refresh never redirects every navigation");
      assert.match(generated.get("+layout.svelte")!, /afterNavigate\(/);
    }
  });
}

test('CRM dashboard and company list recipes compile with entity options and icon dependencies',async t=>{
  const root=await mkdtemp(join(tmpdir(),'flow-crm-guide-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const routes=join(root,'model/App/src/routes');await mkdir(routes,{recursive:true});
  for(const id of ['dashboard','companies','contacts','deals','company','deal','newCompany','newDeal']){
    const folder=join(routes,id);await mkdir(folder,{recursive:true});
    await writeFile(join(folder,'+page.flow.svelte'),`<script module>export const _flow={sourceVersion:2,page:{id:"${id}"}};</script><FlowComponent $$id="${id}"><Structure><Text text="${id}" /></Structure></FlowComponent>`);
  }
  const {generateFixtureProject}=await import(pathToFileURL(resolve(provider,'src-builder/testGeneration.ts')).href);
  let count=0;
  for(const guide of ['entities/widgets/table','multipage-entities/pages']){
    const text=await readFile(resolve(guides,guide+'.md'),'utf8');
    const recipe=text.split('## Dashboard and list')[1];assert.ok(recipe);
    for(const match of recipe.matchAll(/```svelte\n([\s\S]*?)```/g)){
      const file=join(routes,'+page.flow.svelte');await writeFile(file,match[1]);
      // The recipe's home id is also supplied by a placeholder route; omit that placeholder for this load.
      const pageId=/page:\s*\{\s*id:\s*"([^"]+)"/.exec(match[1])?.[1];
      if(pageId==='companies' || pageId==='crmCompanies'){assert.equal((match[1].match(/Search company names/g) || []).length,1);assert.doesNotMatch(match[1],/searchHelp/);}
      const placeholder=pageId && join(routes,pageId,'+page.flow.svelte');
      const saved=placeholder && existsSync(placeholder)?await readFile(placeholder,'utf8'):undefined;
      if(saved)await rm(placeholder!);
      try{
        const doc=await loadDocument(file,{}, {projectRoot:root,projectName:'App',resourceRoot:provider,referenceRoots:[resolve(engine,'..'),entity!],discoverImplicitProviders:false});
        assert.deepEqual(doc.diagnostics.filter((d:any)=>d.level==='error'),[],guide);
        const generated=await generateFixtureProject(root,doc.model,{resourceRoot:provider});
        for(const name of ['EntityTable','EntityBreakdown','EntityStat','Icon']){
          const source=generated.written.find((f:string)=>f.endsWith('/'+name+'.svelte'));
          if(source){const code=await readFile(join(generated.generatedRoot,source),'utf8');assert.doesNotThrow(()=>compile(code,{filename:name+'.svelte',generate:'client'}));}
        }
        count++;
      }finally{if(saved)await writeFile(placeholder!,saved);}
    }
  }
  assert.equal(count,4);
});
