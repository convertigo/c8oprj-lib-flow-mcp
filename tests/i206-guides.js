const assert = require("node:assert/strict");
const { readFileSync, readdirSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");

function guide(path) {
  const text = readFileSync(join(__dirname, "../_flow/resources/guide", path), "utf8");
  assert.ok(text.length <= 12000, path + " exceeds the guide budget");
  return text.replace(/\s+/g, " ");
}

test("a detail page behind a session guard loads when it mounts", () => {
  const actions = guide("frontend-svelte/actions.md");
  const routeBinding = /<EntityView\b[^>]*\brouteId="@route\.params\.id"/;
  assert.doesNotMatch(actions, /`OnAfterNavigate`[^.]*\bfirst display\b/);
  assert.match(actions, routeBinding);
  const mount = actions.match(/<OnMount\b[^>]*>(.*?)<\/OnMount>/)?.[1] ?? "";
  assert.match(mount, /<CallSequence\b[^>]*\$\$out="page\.record"/);
  assert.match(guide("entities/widgets/view.md"), routeBinding);
});

test("EntityForm leaves the trimmed note validation to the server", () => {
  const form = guide("entities/widgets/form.md");
  assert.match(form, /\brequired:\s*false\b/);
  assert.match(form, /`beforeSave`.*?\btrim\(\)/);
});

test("the Flow result proof names the execution tools for both modes", () => {
  const sections = guide("authoring/blocks.md").split(" ## ");
  const tools = ["requestable-execute", "code-run", "c8o call"];
  assert.ok(sections.some(section => tools.every(tool => section.includes(tool))),
    "one section should explain the MCP and file-mode execution tools together");
});

function checkProofInstructions(section, file) {
  const proof = /\b(proof|prov(?:e|ing)|test(?:ing)?|verif(?:y|ication)|check)\b/i;
  const server = /__sequence|\/projects\/|\.bin\b|\b(?:requester|requestable|localhost|(?:the|this|Convertigo) server)\b/i;
  const client = /\b(?:endpoint\.current|curl|fetch)\b/i;
  const heading = section.split("\n", 1)[0];
  for (const paragraph of section.split(/\n\s*\n/)) {
    if (!client.test(paragraph) || !(proof.test(heading) || proof.test(paragraph) || server.test(paragraph))) continue;
    for (const sentence of paragraph.replace(/\s+/g, " ").split(/[.!?]\s+/)) {
      if (client.test(sentence)) {
        assert.match(sentence, /\b(?:do not|never|avoid|skip|without)\b[^,;]*?\b(?:endpoint\.current|curl|fetch)\b/i,
          file + ": " + sentence);
      }
    }
  }
}

test("guides and skills do not recommend HTTP clients or self-calls for proof", () => {
  for (const directory of ["guide", "skills"]) {
    const root = join(__dirname, "../_flow/resources", directory);
    for (const file of readdirSync(root, { recursive: true }).filter(name => name.endsWith(".md"))) {
      const sections = readFileSync(join(root, file), "utf8").split(/^#{1,6} /m);
      for (const section of sections) checkProofInstructions(section, file);
    }
  }
});

test("the CLI skill does not present --json as proof of cookies", () => {
  const skill = readFileSync(join(__dirname, "../_flow/resources/skills/convertigo-flow-cli/SKILL.md"), "utf8");
  for (const sentence of skill.replace(/\s+/g, " ").split(/[.!?]\s+/)) {
    if (sentence.includes("--json") && /\bcookies?\b/i.test(sentence)) assert.match(sentence, /\b(?:not|never|avoid)\b/i);
  }
});

// The Playwright of Tigo's runtimes leaves browser_run_code_unsafe out, and printed cookies land in the model's context:
// the skill signs in on the page itself.
test("the CLI skill signs in on the page, with neither a cookie export nor a Playwright tool the runtimes leave out", () => {
  const skill = readFileSync(join(__dirname, "../_flow/resources/skills/convertigo-flow-cli/SKILL.md"), "utf8");
  assert.doesNotMatch(skill, /browser_run_code_unsafe|session cookie|addCookies/);
  assert.match(skill.replace(/\s+/g, " "), /sign in on the app's own sign-in page in the browser/);
});

test("the first throw example also shows how to return exact public error fields", () => {
  const data = guide("authoring/data.md");
  const firstThrow = data.match(/\bthrow\s+\{[^}]+\}.*?(?=`response\.| ## |$)/)?.[0] ?? "";
  assert.match(firstThrow, /\benvelope\b/);
  assert.match(firstThrow, /return\s+\{\s*error:\s*\{\s*code:\s*"[^"]+",\s*message:\s*"[^"]+"\s*\}\s*\}/);
});

test("the CLI skill opens with create and the example, then a sources example that publishes and calls its public Flow", () => {
  const skill = readFileSync(join(__dirname, "../_flow/resources/skills/convertigo-flow-cli/SKILL.md"), "utf8");
  assert.ok(Buffer.byteLength(skill) < 4500, "CLI skill exceeds its byte budget");
  // a new project first: its creation, then the application to imitate (26/12: 14 to 17 requests of reading before the first file)
  assert.deepEqual(Array.from(skill.matchAll(/`(c8o [^`]+)`/g), match => match[1]).slice(0, 3),
    ["c8o create <Project>", "c8o guide example", "c8o guide sources"]);
  const example = guide("sources.md").split(" ## ")[1] ?? "";
  const name = example.match(/_flow\/flows\/(\w+)\.flow\.js/)?.[1];
  assert.ok(name, "missing Flow filename");
  assert.match(example, /_flow\/resources\/sql\//);
  assert.match(example, /sourceVersion:\s*3\b/);
  assert.match(example, /accessibility:\s*"public"/);
  assert.ok(example.includes("function " + name + "("));
  assert.match(example, /return\s+\{[^}]+\}/);
  // c8o sync validates the files before it saves them: the example needs no separate c8o check (CLI 0.7.0)
  assert.match(example, new RegExp("\\bc8o sync\\b.*?\\bc8o call " + name + "\\b"));
});

test("numeric output guidance checks a large decimal as a JSON number", () => {
  const outputs = guide("authoring/data.md").split("## Output schemas")[1]?.split(" ## ")[0] ?? "";
  assert.match(outputs, /flow:\/\/guide\/rhino-block-api/);
  assert.match(outputs, /BigDecimal/);
  assert.match(outputs, /double precision/i);
  assert.match(outputs, /`null`/);
  assert.match(outputs, /\.\w+\s*===\s*\d{10,}\.\d+\b/);
});

test("an exact error body is a result: a return commits a transaction scope and does not stop a calling Flow", () => {
  const data = guide("authoring/data.md");
  const after = data.split(/return \{ error: \{ code: "BAD_INPUT"[^`]*`\./)[1]?.split("`response.error(")[0] ?? "";
  assert.match(after, /`return` commits a `sql\.transaction` scope \(only `throw` rolls back\) and does not stop a calling Flow\./);
});

test("SQL decimals are exact text, a Java BigDecimal a JSON number", () => {
  const outputs = guide("authoring/data.md").split("## Output schemas")[1]?.split(" ## ")[0] ?? "";
  assert.match(outputs, /Java `BigDecimal`/);
  assert.match(outputs, /`lib_flow_sql` int64 and decimals stay exact text/);
});

test("the complete Flow example of the authoring guide is public and says that the default is private", () => {
  const section = guide("authoring.md").split("## A complete Flow")[1] ?? "";
  assert.match(section, /const _flow = \{[^}\n]*accessibility: "public"/);
  assert.match(section, /private/);
});

test("the expressions guide says that round works on the decimal as written", () => {
  const text = guide("authoring/expressions.md");
  assert.match(text, /round\(1\.005, 2\)` is 1\.01/);
  assert.match(text, /half away from zero/);
});

test("the sources guide names the SVG elements of the markup contract, and the refusal of the others", () => {
  // Tigo test of 30/11: the agent read four guides to learn whether <svg> was accepted, and none said it; a review of
  // 01/12: "the SVG that Svelte compiles" promised more than the contract (feTurbulence is refused)
  const text = guide("frontend-svelte/sources.md").replace(/\s+/g, " ");
  assert.match(text, /A page source is Svelte, within Flow's markup contract: the HTML below and these SVG elements create native elements/);
  // Nicolas, 01/12: what is outside the contract is a component of its own, with a clean interface for Flow
  assert.match(text, /Another element is refused with `FLOW_SOURCE_NODE_UNSUPPORTED`, even when Svelte compiles it: free Svelte goes in a Svelte UI block \(`flow:\/\/guide\/frontend-svelte\/components`\), a widget whose declared props and events are its whole interface with Flow, never a piece of the application\./);
  assert.match(guide("frontend-svelte/components.md"), /\*\*Svelte UI block:\*\* Svelte code described by an `export const _meta` header/);
  // the list is the provider's own (nativeMarkup.ts svgTags), element for element
  const markup = readFileSync(join(process.env.FLOW_FRONTBUILDER_RESOURCE_ROOT || join(__dirname, "../../lib_flow_frontbuilder_svelte/_flow/frontbuilder/svelte"),
    "src-builder/nativeMarkup.ts"), "utf8");
  const svgTags = markup.match(/svgTags = new Set\(\(([\s\S]*?)\)\.split/)[1].match(/'([^']*)'/g).join("").replace(/'/g, "").trim().split(/\s+/);
  const paragraph = text.split("A page source is Svelte, within")[1].split("FLOW_SOURCE_NODE_UNSUPPORTED")[0];
  const named = paragraph.split("(`viewBox`")[1].split("):")[1].match(/`(\w+)`/g).map(tag => tag.replace(/`/g, ""));
  assert.deepEqual(named, svgTags);
});

// PCA bricks of 01/12, lib_flow_entity 0.5.5: the export writes enum labels on request, and a test fixes the day of the rules.
test("the entity guides say enumLabels for an export and config.entities.today for a test at a fixed date", () => {
  assert.match(guide("entities/exports.md"), /`enumLabels: true` writes the label of each enum value instead of its code/);
  const format = guide("entities/model/format.md");
  assert.match(format, /For a test at a fixed date, `today: "2024-03-20"` under `config\.entities` in `_flow\/engine\.yaml` is the day the entity rules compare with/);
  assert.match(format, /Remove it after the test: without it, each rule reads the clock of its time zone\./);
});
