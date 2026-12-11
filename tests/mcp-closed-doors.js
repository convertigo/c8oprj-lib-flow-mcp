// The MCP keeps its doors closed (audit 11/12, A.7): internal operations are not callable by name, the raw resource
// route does not write frontend sources nor skip the engine validation, and engine-internal is not advertised.
var engineDir = arguments.length > 0 ? arguments[0] : "../lib_flow_engine/_flow";
var projectDir = arguments.length > 1 ? arguments[1] : ".";
var files = Packages.org.apache.commons.io.FileUtils, File = java.io.File;
var __flowEngineDir = String(new File(engineDir).getAbsolutePath());
var __flowProjectDir = String(new File(projectDir).getAbsolutePath());
var engine = eval(String(files.readFileToString(new File(engineDir, "Engine.js"), "UTF-8")));
var mcpFlowSource = String(files.readFileToString(new File(projectDir, "_flow/flows/McpServer.flow.js"), "UTF-8"));
var target = String(java.nio.file.Files.createTempDirectory("lib_flow_mcp_doors_").toAbsolutePath());
var checks = 0;
function assertTrue(condition, message) { checks++; if (!condition) throw new Error(message); }
function rpc(id, method, params) {
	var response = JSON.parse(engine.run(JSON.stringify({ flowSource: mcpFlowSource, includeTrace: false,
		input: { request: JSON.stringify({ jsonrpc: "2.0", id: id, method: method, params: params || {} }) } })));
	return response.result;
}
function call(id, name, args) {
	var result = rpc(id, "tools/call", { name: name, arguments: args || {} });
	assertTrue(result && result.result && result.result.structuredContent, name + ": " + JSON.stringify(result).substring(0, 400));
	return result.result.structuredContent;
}
function errorOf(content) { return content.error || content; }

["frontend-svelte-code-set", "frontend-svelte-palette", "code-dispatch", "flow-library-search", "flow-code-get"].forEach(function (name, index) {
	var refused = errorOf(call(10 + index, name, { projectDir: target }));
	assertTrue(refused.code === "UNKNOWN_TOOL" && /internal operation/.test(refused.message) && refused.hint,
		name + " must be refused with the public route: " + JSON.stringify(refused).substring(0, 300));
});
assertTrue(/code-set with sourceFile/.test(errorOf(call(20, "frontend-svelte-code-set", {})).hint), "the hint names code-set with sourceFile");
var token = errorOf(call(21, "flow-token-status", {}));
assertTrue(token.code !== "UNKNOWN_TOOL" && token.code !== "FLOW_MCP_TOOL_ERROR" || !/Unknown|internal/.test(String(token.message)),
	"the hidden token administration stays callable (its own WEB_ADMIN gate answers): " + JSON.stringify(token).substring(0, 300));

files.writeStringToFile(new File(target, "_flow/engine.yaml"), "version: 1\n", "UTF-8");
["_flow/frontbuilder/svelte/model/App/src/routes/+page.flow.svelte", "_flow/frontbuilder/svelte/model/App/src/app.flow.css"].forEach(function (path, index) {
	var refused = errorOf(call(30 + index, "flow-resource-patch", { projectDir: target, path: path, content: "<p>raw</p>\n",
		baseHash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855" }));
	assertTrue(refused.code === "RESOURCE_PATH_NOT_ALLOWED" && /code-set or code-patch with sourceFile/.test(refused.hint),
		path + " must be refused by the raw route: " + JSON.stringify(refused).substring(0, 300));
	assertTrue(!new File(target, path).exists(), path + " must not be written");
});
// a separator or a "." segment after the name is the same file for the engine: it is refused all the same
var page = "_flow/frontbuilder/svelte/model/App/src/routes/+page.flow.svelte";
[page + "/", page + "/.", page.replace(/\//g, "\\") + "\\", "_flow/frontbuilder/svelte/model/App/src/routes/+PAGE.FLOW.SVELTE"].forEach(function (path, index) {
	var refused = errorOf(call(35 + index, "flow-resource-patch", { projectDir: target, path: path, content: "<p>raw</p>\n",
		baseHash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855" }));
	assertTrue(refused.code === "RESOURCE_PATH_NOT_ALLOWED", JSON.stringify(path) + " must be refused: " + JSON.stringify(refused).substring(0, 300));
});
assertTrue(!new File(target, page).exists(), "the page must not be written");

// validate:false is not passed to the engine: a library that does not parse stays unwritten
var okSource = "(function () { return { a: 1 }; }())\n";
files.writeStringToFile(new File(target, "_flow/lib/ok.js"), okSource, "UTF-8");
var okHash = String(Packages.org.apache.commons.codec.digest.DigestUtils.sha256Hex(new java.lang.String(okSource).getBytes("UTF-8")));
var invalid = call(40, "flow-resource-patch", { projectDir: target, path: "_flow/lib/ok.js", content: "(function () { return {", validate: false,
	baseHash: okHash });
assertTrue(invalid.ok !== true, "validate:false must not skip the engine validation: " + JSON.stringify(invalid).substring(0, 300));
assertTrue(String(files.readFileToString(new File(target, "_flow/lib/ok.js"), "UTF-8")) === okSource, "the library must stay as it was");

var more = rpc(45, "tools/call", { name: "tools-more", arguments: { name: "frontend-svelte-code-set" } });
var moreError = errorOf(more.result.structuredContent);
assertTrue(/internal operation/.test(String(moreError.message)) && /code-set with sourceFile/.test(String(moreError.hint)),
	"tools-more names the public tool of an internal operation: " + JSON.stringify(moreError).substring(0, 300));

var list = rpc(50, "tools/list", { profile: "all" });
var patchTool = (list.result.tools || []).filter(function (tool) { return tool.name === "flow-resource-patch"; })[0];
assertTrue(patchTool && !patchTool.inputSchema.properties.scope && !patchTool.inputSchema.properties.files && !patchTool.inputSchema.properties.validate,
	"flow-resource-patch must not advertise engine-internal nor validate: " + JSON.stringify(patchTool && patchTool.inputSchema.properties).substring(0, 400));
print("mcp-closed-doors OK (" + checks + " checks)");
