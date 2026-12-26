// The Flow of flow://guide/example, the whole application a new project imitates, is compiled and run as it is written:
// its answer, its filter and its refusal. Its page is mounted by tests/support/frontend-guide-examples.mts.
// Args: root of lib_flow_mcp, _flow of lib_flow_engine.
var root = new java.io.File(String(arguments[0])).getCanonicalFile(), engineDir = new java.io.File(String(arguments[1])).getCanonicalFile();
var __flowEngineDir = String(engineDir.getAbsolutePath());
var temporary = java.nio.file.Files.createTempDirectory("flow-example-guide-").toFile();
var __flowProjectDir = String(temporary.getAbsolutePath());
var files = Packages.org.apache.commons.io.FileUtils;
var checks = 0;
function assert(ok, message) { checks++; if (!ok) throw new Error(message); }
function read(file) { return String(files.readFileToString(file, "UTF-8")); }
try {
	var engine = eval(read(new java.io.File(engineDir, "Engine.js")));
	function api(name, request) { return JSON.parse(String(engine[name](JSON.stringify(request)))); }
	var guide = read(new java.io.File(root, "_flow/resources/guide/example.md"));
	var code = /```javascript\n([\s\S]*?)```/.exec(guide)[1];
	var name = /`_flow\/flows\/(\w+)\.flow\.js`/.exec(guide)[1];
	assert(code.indexOf("function " + name + "(") > 0, "the file of the Flow has the name of its function: " + name);
	var valid = api("flowSourceValidate", { name: name, code: code });
	assert(valid.ok, "the example compiles: " + JSON.stringify(valid));
	function run(input) { return api("flowCodeRun", { name: name, code: code, input: input, includeTrace: false }); }
	var all = run({});
	assert(all.ok && all.result.total === 3 && all.result.items.map(function (item) { return item.name; }).join() === "Bench grinder,Band saw,Hand drill", "without input, the defaults list everything, sorted by room then name: " + JSON.stringify(all));
	var saw = run({ text: " SAW " });
	assert(saw.ok && saw.result.total === 1 && saw.result.items[0].name === "Band saw", "the search ignores case and spaces: " + JSON.stringify(saw));
	var metal = run({ room: "Metal" });
	assert(metal.ok && metal.result.total === 1 && metal.result.items[0].room === "Metal", "the room filters: " + JSON.stringify(metal));
	var refused = JSON.stringify(run({ text: new Array(42).join("x") }));
	assert(refused.indexOf("TEXT_TOO_LONG") !== -1, "a text too long is refused by its code: " + refused);
	// the loop of the distinct values, put in the Flow where the guide says
	var loop = /```javascript\n(  const rooms = [\s\S]*?)```/.exec(guide)[1];
	code = code.replace("  const items = tools", function (line) { return loop + line; }).replace("total: items.length }", "total: items.length, rooms }");
	var rooms = run({});
	assert(rooms.ok && rooms.result.rooms.join() === "Wood,Metal", "the distinct values: " + JSON.stringify(rooms));
	print("example-guide OK: " + checks + " checks");
} finally {
	files.deleteQuietly(temporary);
}
