var engineDir = arguments.length > 0 ? arguments[0] : "../lib_flow_engine/_flow";
var projectDir = arguments.length > 1 ? arguments[1] : ".";
var engineFile = new java.io.File(engineDir, "Engine.js");
var source = String(Packages.org.apache.commons.io.FileUtils.readFileToString(engineFile, "UTF-8"));
var __flowEngineDir = String(new java.io.File(engineDir).getAbsolutePath());
var __flowProjectDir = String(new java.io.File(projectDir).getAbsolutePath());
// The smoke also generates frontends, which a Convertigo engine on the classpath (a server image, not the Studio)
// runs only when its server_build setting allows the builds of the web Studio; reading and editing the sources does not
// need it.
try {
	var smokeEngineProperties = Packages.com.twinsoft.convertigo.engine.EnginePropertiesManager;
	smokeEngineProperties.setProperty(smokeEngineProperties.PropertyName.SERVER_BUILD, "studio");
} catch (e) {
	// no Convertigo engine: Node.js always runs
}
var engine = eval(source);
var smokeVerbose = java.lang.Boolean.getBoolean("flow.smoke.verbose") ||
	String(java.lang.System.getenv("FLOW_SMOKE_VERBOSE") || "").toLowerCase() === "true";

function debugPrint(value) {
	if (smokeVerbose) {
		print(value);
	}
}

function assertTrue(condition, message) {
	if (!condition) {
		throw new Error(message);
	}
}

// Every Flow Svelte source declares the v2 dialect in its module header.
var FLOW_V2_HEADER = "<script module>\n  export const _flow = { sourceVersion: 2 };\n</script>\n";

var fullSyncSchemaAttachSource = String(Packages.org.apache.commons.io.FileUtils.readFileToString(
	new java.io.File(projectDir, "_flow/blocks/frontend/fullsync/schema.attach.block.js"), "UTF-8"));
var isolatedFullSyncSchemaAttach = eval(fullSyncSchemaAttachSource.substring(fullSyncSchemaAttachSource.indexOf("(function")));
var normalizedFullSyncSchema = isolatedFullSyncSchemaAttach.normalizeFullSyncSchema({
	type: "object",
	properties: {
		couchdb_output: {
			type: "object",
			properties: {
				rows: {
					type: "object",
					properties: {
						item: {
							type: "array",
							items: { type: "object", properties: { doc: { type: "object", properties: { name: { type: "object", properties: { text: { type: "string" }, attr: { type: "object" } } } } } } }
						},
						attr: { type: "object" }
					}
				},
				_c8oMeta: { type: "object" }
			}
		}
	}
});
assertTrue(normalizedFullSyncSchema.properties.rows.type === "array" &&
	normalizedFullSyncSchema.properties.rows.items.properties.doc.properties.name.type === "string" &&
	normalizedFullSyncSchema.properties._c8oMeta === undefined,
	"FullSync schema attachment did not normalize the XML transaction envelope to the PouchDB client contract");
var assetImportSource = String(Packages.org.apache.commons.io.FileUtils.readFileToString(
	new java.io.File(projectDir, "_flow/blocks/frontend/asset/import.block.js"), "UTF-8"));
var isolatedAssetImport = eval(assetImportSource.substring(assetImportSource.indexOf("(function")));
var assetImportRoot = Packages.java.nio.file.Files.createTempDirectory("flow-asset-import-");
var assetImportInput = assetImportRoot.resolve("generated.png");
Packages.java.nio.file.Files.writeString(assetImportInput, "png");
var assetImportResult = isolatedAssetImport.run({
	props: function () {
		return {
			project: "AssetProject",
			projectDir: String(assetImportRoot),
			sourceFile: String(assetImportInput),
			assetPath: "resources/hero.png"
		};
	},
	write: function () {}
}, {});
assertTrue(assetImportResult.ok === true && assetImportResult.url === "resources/hero.png" &&
	assetImportResult.written === true && Packages.java.nio.file.Files.isRegularFile(assetImportRoot.resolve("resources/hero.png")),
	"Frontend asset import did not copy the image to the canonical resources URL");
var assetTraversalRejected = false;
try {
	isolatedAssetImport.run({
		props: function () {
			return { projectDir: String(assetImportRoot), sourceFile: String(assetImportInput), assetPath: "resources/../escape.png" };
		},
		write: function () {}
	}, {});
} catch (_expectedAssetTraversal) {
	assetTraversalRejected = true;
}
assertTrue(assetTraversalRejected, "Frontend asset import accepted a traversal outside resources/");
Packages.org.apache.commons.io.FileUtils.deleteDirectory(assetImportRoot.toFile());
var capturedFullSyncSchemaMutation = null;
var capturedFullSyncTreeRequest = null;
var capturedFullSyncSchemaRequest = null;
var resolvedFullSyncSchemaAttachment = isolatedFullSyncSchemaAttach.run({
	props: function () {
		return {
			sourceFile: "routes/+page.flow.svelte",
			actionId: "rootCategories",
			requestable: ".ReadCategories",
			projectDir: "/tmp/project",
			input: { _use_limit: 1 },
			out: "local.schemaAttachment"
		};
	},
	authoringTreeSource: function (request) {
		capturedFullSyncTreeRequest = request;
		var target = {
			type: "FullSyncView",
			sourceMutationPath: "frontAst.slots.structure.children[0]",
			definition: {
				id: "rootCategories"
			}
		};
		for (var depth = 0; depth < 24; depth++) {
			target = { type: "Children", children: [target] };
		}
		return { children: [target] };
	},
	requestableSchema: function (request) {
		capturedFullSyncSchemaRequest = request;
		return { ok: true, schema: { type: "object", properties: {} }, learned: true };
	},
	authoringMutateSource: function (request) {
		capturedFullSyncSchemaMutation = request;
		return { ok: true };
	},
	write: function () {}
}, {});
assertTrue(resolvedFullSyncSchemaAttachment.ok === true &&
	capturedFullSyncTreeRequest.internalDeep === true &&
	capturedFullSyncTreeRequest.maxDepth === 64 &&
	capturedFullSyncSchemaMutation.mutation.path === "frontAst.slots.structure.children[0].props.outputSchema" &&
	capturedFullSyncSchemaRequest.input._use_limit === 1 &&
	capturedFullSyncSchemaMutation.mutation.value.properties.rows.type === "array",
	"FullSync schema attachment did not resolve and execute a missing mutation path from the stable action id");
isolatedFullSyncSchemaAttach.run({
	props: function () {
		return {
			sourceFile: "routes/+page.flow.svelte",
			path: "frontAst.slots.structure.children[0].props.outputSchema",
			requestable: ".ReadProduct",
			projectDir: "/tmp/project",
			sampleDocId: "product-42",
			out: "local.schemaAttachment"
		};
	},
	requestableSchema: function (request) {
		capturedFullSyncSchemaRequest = request;
		return { ok: true, schema: { type: "object", properties: {} }, learned: true };
	},
	authoringMutateSource: function () {
		return { ok: true };
	},
	write: function () {}
}, {});
assertTrue(capturedFullSyncSchemaRequest.input._use_docid === "product-42",
	"FullSync schema attachment did not map sampleDocId to the safe Get request variable");
var fullSyncScaffoldSource = String(Packages.org.apache.commons.io.FileUtils.readFileToString(
	new java.io.File(projectDir, "_flow/blocks/project/fullsync/scaffold.block.js"), "UTF-8"));
var isolatedFullSyncScaffold = eval(fullSyncScaffoldSource.substring(fullSyncScaffoldSource.indexOf("(function")));
assertTrue(isolatedFullSyncScaffold.canonicalVariableName("getView", "include_docs") === "_use_include_docs" &&
	isolatedFullSyncScaffold.canonicalVariableName("getView", "_use_startkey") === "_use_startkey" &&
	isolatedFullSyncScaffold.canonicalVariableName("getDocumentAttachment", "attname") === "_use_attname" &&
	isolatedFullSyncScaffold.canonicalVariableName("putDocumentAttachment", "attbase64") === "_use_attbase64" &&
	isolatedFullSyncScaffold.canonicalVariableName("postBulkDocuments", "documents") === "documents",
	"FullSync scaffold did not normalize CouchDB read and attachment variables to Convertigo _use_ names");
var isolatedPostDocument = isolatedFullSyncScaffold.newTransaction("postDocument");
assertTrue(String(isolatedPostDocument.getClass().getName()) === "com.twinsoft.convertigo.beans.transactions.couchdb.PostDocumentTransaction" &&
	isolatedFullSyncScaffold.configureTransaction(isolatedPostDocument, "postDocument", {
		policy: "override",
		aclPolicy: "fromKeyC8oAcl",
		useHash: true
	}) === true &&
	String(isolatedPostDocument.getPolicy().name()) === "override" &&
	String(isolatedPostDocument.getFullSyncAclPolicy().name()) === "fromKeyC8oAcl" &&
	isolatedPostDocument.isUseHash() === true,
	"FullSync scaffold did not configure PostDocument policy, ACL and hashing through official DBO setters");
var isolatedGetAttachment = isolatedFullSyncScaffold.newTransaction("getDocumentAttachment");
var isolatedPutAttachment = isolatedFullSyncScaffold.newTransaction("putDocumentAttachment");
assertTrue(String(isolatedGetAttachment.getClass().getName()) === "com.twinsoft.convertigo.beans.transactions.couchdb.GetDocumentAttachmentTransaction" &&
	String(isolatedPutAttachment.getClass().getName()) === "com.twinsoft.convertigo.beans.transactions.couchdb.PutDocumentAttachmentTransaction" &&
	isolatedFullSyncScaffold.defaultVariables("putDocumentAttachment", {}).some(function (variable) {
		return variable.name === "_use_attbase64";
	}),
	"FullSync scaffold did not instantiate attachment transactions with their standard request variables");
var isolatedListener = new Packages.com.twinsoft.convertigo.beans.couchdb.FullSyncListener();
assertTrue(isolatedFullSyncScaffold.configureListener(isolatedListener, {
	targetSequence: "FlowFullSyncSmoke.OnMessage",
	targetView: "FlowFullSyncSmoke.retaildb.design.children_byFather",
	chunk: 25,
	enabled: false
}) === true &&
	String(isolatedListener.getTargetSequence()) === "FlowFullSyncSmoke.OnMessage" &&
	String(isolatedListener.getTargetView()) === "FlowFullSyncSmoke.retaildb.design.children_byFather" &&
	Number(isolatedListener.getChunk()) === 25 &&
	isolatedListener.isEnabled() === false,
	"FullSync scaffold did not configure a disabled FullSync listener targeting a Flow and view");
assertTrue(isolatedFullSyncScaffold.designMismatches({
	_id: "_design/catalog",
	_rev: "1-live",
	views: { categories: { map: "function (doc) { emit(doc.type, doc); }" } }
}, {
	_id: "_design/catalog",
	views: { categories: { map: "function (doc) { emit(doc.type, doc); }" } }
}).length === 0 &&
	isolatedFullSyncScaffold.designMismatches({
		_id: "_design/catalog",
		views: { categories: { map: "stale" } }
	}, {
		_id: "_design/catalog",
		views: { categories: { map: "expected" } }
	})[0] === "views.categories.map",
	"FullSync readiness should compare the saved design contract with the live document while ignoring remote metadata");
var fullSyncViewWarnings = isolatedFullSyncScaffold.designWarnings([{
	name: "catalog",
	views: {
		itemsByParent: { map: "function (doc) { emit(String(doc.parents), doc); }" }
	}
}]);
assertTrue(fullSyncViewWarnings.length === 1 &&
	fullSyncViewWarnings[0].code === "FULLSYNC_VIEW_KEY_COERCION" &&
	fullSyncViewWarnings[0].field === "parents",
	"FullSync scaffold did not flag view keys that collapse multi-valued relations");

var mcpLibSource = String(Packages.org.apache.commons.io.FileUtils.readFileToString(
	new java.io.File(projectDir, "_flow/lib/mcp.js"), "UTF-8"));
var mcpLib = eval(mcpLibSource);
var leanAuthoringTreeArgs = mcpLib.prepareToolArguments(null, {
	params: { name: "authoring-tree", arguments: { projectDir: projectDir } }
}, { resolveProject: false });
var explicitCatalogTreeArgs = mcpLib.prepareToolArguments(null, {
	params: {
		name: "authoring-tree",
		arguments: {
			projectDir: projectDir,
			includeFrontendCatalog: true,
			includeFlowCatalog: true
		}
	}
}, { resolveProject: false });
assertTrue(leanAuthoringTreeArgs.includeFrontendCatalog === false &&
	leanAuthoringTreeArgs.includeFlowCatalog === false &&
	explicitCatalogTreeArgs.includeFrontendCatalog === true &&
	explicitCatalogTreeArgs.includeFlowCatalog === true,
	"MCP authoring-tree should omit eager catalogs by default and preserve explicit inspection");
// an unfocused tree past 150 000 characters is outlined to its first two levels (L31F, 20/11)
var hugeTree = { ok: true, children: [{ name: "catalog", kind: "catalog", path: "catalog", children: [] }] };
for (var hugeIndex = 0; hugeIndex < 3000; hugeIndex++) {
	hugeTree.children[0].children.push({ name: "b" + hugeIndex, kind: "block", path: "catalog.b" + hugeIndex,
		summary: new Array(60).join("x"), children: [{ name: "leaf", kind: "field", path: "catalog.b" + hugeIndex + ".leaf" }] });
}
var outlinedTree = mcpLib.boundedUnfocusedTree({ includeFlowCatalog: true }, hugeTree);
assertTrue(outlinedTree.responseDetail === "outline" && outlinedTree.children[0].childCount === 3000 &&
	!outlinedTree.children[0].children[0].children && outlinedTree.children[0].children[0].childCount === 1 &&
	outlinedTree.warnings.some(function (warning) { return warning.code === "TREE_RESPONSE_OUTLINED"; }) &&
	mcpLib.boundedUnfocusedTree({ focusPath: "catalog" }, hugeTree) === hugeTree &&
	mcpLib.boundedUnfocusedTree({ allowLarge: true }, hugeTree) === hugeTree,
	"MCP authoring-tree should outline an unfocused tree past its size bound");
var proxyAwareFrontendArgs = mcpLib.prepareToolArguments({
	convertigoContext: function () {
		return {
			httpServletRequest: {
				getHeader: function (name) {
					if (name === "X-Forwarded-Proto") return "https";
					if (name === "X-Forwarded-Host") return "convertigo.goodnet.work";
					if (name === "X-Convertigo-Viewer-Debug-Port") return "40811";
					return null;
				},
				getScheme: function () { return "http"; },
				getServerName: function () { return "127.0.0.1"; },
				getServerPort: function () { return 28080; },
				getContextPath: function () { return "/convertigo"; }
			}
		};
	}
}, {
	params: {
		name: "frontend-svelte-action",
		arguments: { project: "Marketplace", actionId: "dev.start", publicBaseUrl: "https://attacker.invalid" }
	}
}, { resolveProject: false });
assertTrue(proxyAwareFrontendArgs.publicBaseUrl === "https://convertigo.goodnet.work/convertigo" &&
	proxyAwareFrontendArgs.browserDebugPort === 40811,
	"MCP frontend actions should derive their public origin and managed CDP port from the server request");
var sanitizedCodePaths = mcpLib.sanitizeForMcp({
	codeFile: new java.io.File(projectDir, "_flow/flows/Smoke.flow.js").getAbsolutePath(),
	workingCodeFile: new java.io.File(projectDir, "_flow/flows/Smoke.flow.js").getAbsolutePath(),
	officialCodeFile: new java.io.File(projectDir, "_flow/flows/Smoke.flow.js").getAbsolutePath()
}, {
	scopes: {
		request: {
			projectDir: projectDir
		}
	}
});
assertTrue(sanitizedCodePaths.codeFile === "_flow/flows/Smoke.flow.js" &&
	sanitizedCodePaths.workingCodeFile === "_flow/flows/Smoke.flow.js" &&
	sanitizedCodePaths.officialCodeFile === "_flow/flows/Smoke.flow.js",
	"MCP should not expose absolute executable Flow working-copy paths");
var cleanFastSaveProject = { hasChanged: true };
var cleanFastSaveFlow = {
	hasChanged: true,
	bNew: true,
	isFlowSourceDirty: function () { return false; }
};
mcpLib._markFastSavedClean(cleanFastSaveProject, cleanFastSaveFlow, false, false);
assertTrue(cleanFastSaveFlow.hasChanged === false &&
	cleanFastSaveFlow.bNew === false &&
	cleanFastSaveProject.hasChanged === false,
	"MCP fast Flow save should clear only the dirty state introduced by registration");
var preDirtyFastSaveProject = { hasChanged: true };
var preDirtyFastSaveFlow = {
	hasChanged: true,
	bNew: false,
	isFlowSourceDirty: function () { return false; }
};
mcpLib._markFastSavedClean(preDirtyFastSaveProject, preDirtyFastSaveFlow, true, true);
assertTrue(preDirtyFastSaveFlow.hasChanged === true &&
	preDirtyFastSaveProject.hasChanged === true,
	"MCP fast Flow save should preserve pre-existing dirty state");
var isolatedPhaseBudget = mcpLib.phaseBudget({ timeoutMs: 50 }, "smoke-progress");
Packages.java.lang.Thread.sleep(60);
assertTrue(isolatedPhaseBudget.expired() === true,
	"MCP phase budget did not observe its response-generation deadline");
var isolatedPartialProgress = isolatedPhaseBudget.partial({ ok: true }, 1, "backend");
var resumedPhaseBudget = mcpLib.phaseBudget({ cursor: isolatedPartialProgress.nextCursor }, "smoke-progress");
assertTrue(isolatedPartialProgress.partial === true &&
	isolatedPartialProgress.warnings[0].code === "PARTIAL_RESULT_TIME_BUDGET" &&
	resumedPhaseBudget.phase === 1,
	"MCP phase budget did not produce a resumable progress checkpoint");
var normalizedProjectYaml = mcpLib._normalizeConvertigoYamlObjectHeaders([
	"↓Smoke [core.Project]:",
	"  ↓project [references.ProjectSchemaReference]:",
	"    projectName: lib_flow_engine",
	""
].join("\n"));
assertTrue(normalizedProjectYaml.indexOf("↓Smoke [core.Project]: \n") !== -1 &&
	normalizedProjectYaml.indexOf("  ↓project [references.ProjectSchemaReference]: \n") !== -1,
	"MCP should normalize empty Convertigo YAML object headers before rewriting c8oProject.yaml");
var normalizedFlowVersionYaml = mcpLib._normalizeConvertigoFlowProjectVersion([
	"↑convertigo: 8.0.0.m006",
	"↓Smoke [core.Project]: ",
	"  ↓GetFeed [flow.Flow]: 🗏 sequences/GetFeed.yaml",
	""
].join("\n"));
assertTrue(normalizedFlowVersionYaml.indexOf("↑convertigo: 8.5.0.m006\n") === 0,
	"MCP should bump Convertigo project version when Flow DBOs are declared");
var enrichedQualifiedPalette = mcpLib._enrichSveltePaletteMutations({
	project: "Consumer"
}, {
	items: [{
		id: "charts.line",
		insert: { id: "chart", kind: "line" },
		targetSlot: {
			sourceMutationPath: "frontAst.slots.structure.children",
			sourcePath: "_flow/frontbuilder/svelte/model/Consumer/src/routes/+page.flow.svelte"
		}
	}]
});
assertTrue(enrichedQualifiedPalette.items[0].apply.tool === "frontend-svelte-mutate" &&
	enrichedQualifiedPalette.items[0].apply.arguments.mutation.op === "append",
	"Qualified authoring palettes should expose an executable Svelte apply mutation");

var mcpFlowSource = String(Packages.org.apache.commons.io.FileUtils.readFileToString(
	new java.io.File(projectDir, "_flow/flows/McpServer.flow.js"), "UTF-8"));
var batchBlockSource = String(Packages.org.apache.commons.io.FileUtils.readFileToString(
	new java.io.File(projectDir, "_flow/blocks/mcp/batch.block.js"), "UTF-8"));
var handleBlockSource = String(Packages.org.apache.commons.io.FileUtils.readFileToString(
	new java.io.File(projectDir, "_flow/blocks/mcp/handle.block.js"), "UTF-8"));
var toolsCallBlockSource = String(Packages.org.apache.commons.io.FileUtils.readFileToString(
	new java.io.File(projectDir, "_flow/blocks/mcp/tools/call.block.js"), "UTF-8"));
var toolsAvailableBlockSource = String(Packages.org.apache.commons.io.FileUtils.readFileToString(
	new java.io.File(projectDir, "_flow/blocks/mcp/tools/available.block.js"), "UTF-8"));
var toolIdentifyBlockSource = String(Packages.org.apache.commons.io.FileUtils.readFileToString(
	new java.io.File(projectDir, "_flow/blocks/mcp/tool/identify.block.js"), "UTF-8"));
assertTrue(mcpFlowSource.indexOf("fragment.use(") === -1 &&
	mcpFlowSource.indexOf("mcp.flow(") === -1 &&
	mcpFlowSource.indexOf("mcp.batch(") !== -1 &&
	mcpFlowSource.indexOf("mcp.handle(") !== -1,
	"McpServer flow should route through graph composite MCP blocks");
assertTrue(/\bfunction\s+mcp_batch\b/.test(batchBlockSource) &&
	/\bforEach\s*\(/.test(batchBlockSource) &&
	handleBlockSource.indexOf("mcp.tools.call") !== -1 &&
	handleBlockSource.indexOf("mcp.resources.read") !== -1 &&
	toolsCallBlockSource.indexOf("runtime\": \"rhino\"") !== -1 &&
	toolsCallBlockSource.indexOf("TOOL_PREFIX") !== -1 &&
	toolsCallBlockSource.indexOf("mcp.tools.call.inspect") === -1 &&
	toolsAvailableBlockSource.indexOf("runtime\": \"rhino\"") !== -1 &&
	toolsAvailableBlockSource.indexOf("TOOL_PREFIX") !== -1 &&
	toolIdentifyBlockSource.indexOf("runtime\": \"rhino\"") !== -1 &&
	toolIdentifyBlockSource.indexOf("flow-resource-search") === -1,
	"MCP graph blocks should use catalog introspection instead of generated hard-coded tool lists");

var list = JSON.parse(engine.run(JSON.stringify({
	flowSource: mcpFlowSource,
	includeTrace: false,
	config: {},
	input: {
		request: JSON.stringify({
			jsonrpc: "2.0",
			id: 1,
			method: "tools/list"
		})
	}
})));
debugPrint(JSON.stringify(list));
assertTrue(list.ok === true, "MCP Flow tools/list failed");
assertTrue(list.result.result.tools.some(function (tool) {
	return tool.name === "code-run";
}), "MCP Flow tools/list did not expose code-run");
assertTrue(list.result.result.tools.some(function (tool) {
	return tool.name === "flow-search";
}), "MCP Flow tools/list did not expose flow-search");
var budgetedTool = list.result.result.tools.filter(function (tool) {
	return tool.name === "flow-resource-search";
})[0];
assertTrue(budgetedTool && budgetedTool.inputSchema.properties.answerBefore === undefined &&
	budgetedTool.inputSchema.properties.timeoutMs === undefined &&
	budgetedTool.inputSchema.properties.maxResponseKB === undefined &&
	budgetedTool.inputSchema.properties.minItems === undefined,
	"MCP tools/list exposed internal response budget controls to LLM clients");
assertTrue(list.result.result.tools.some(function (tool) {
	return tool.name === "code-get";
}) && list.result.result.tools.some(function (tool) {
	return tool.name === "code-set";
}), "MCP Flow tools/list did not expose code get/set");
var resourcePatchTool = list.result.result.tools.filter(function (tool) {
	return tool.name === "flow-resource-patch";
})[0];
// lib_flow_engine synchronization (scope:"engine-internal") is a development tool: the public schema does not show it
assertTrue(resourcePatchTool && resourcePatchTool.inputSchema.properties.path &&
	!resourcePatchTool.inputSchema.properties.scope && !resourcePatchTool.inputSchema.properties.files &&
	!resourcePatchTool.inputSchema.properties.validate,
	"MCP Flow tools/list must not advertise the engine-internal synchronization nor validate");
assertTrue(list.result.result.tools.some(function (tool) {
	return tool.name === "flow-output-schema";
}) && list.result.result.tools.some(function (tool) {
	return tool.name === "flow-node-output-schema";
}), "MCP Flow tools/list did not expose schema tools");
assertTrue(list.result.result.tools.some(function (tool) {
	return tool.name === "flow-block-mock";
}), "MCP Flow tools/list did not expose flow-block-mock");
assertTrue(list.result.result.tools.some(function (tool) {
	return tool.name === "flow-block-mock-list";
}), "MCP Flow tools/list did not expose flow-block-mock-list");
assertTrue(list.result.result.tools.some(function (tool) {
	return tool.name === "flow-project-bootstrap";
}), "MCP Flow tools/list did not expose flow-project-bootstrap");
assertTrue(list.result.result.tools.some(function (tool) {
	return tool.name === "flow-project-reference";
}), "MCP Flow tools/list did not expose flow-project-reference");
assertTrue(!list.result.result.tools.some(function (tool) {
	return tool.name === "flow-library-search";
}), "MCP Flow tools/list should keep workspace library discovery internal");
assertTrue(!list.result.result.tools.some(function (tool) {
	return tool.name === "frontend-svelte-palette";
}), "MCP Flow tools/list should keep specialized frontend palette discovery internal");
var projectRemoveTool = list.result.result.tools.filter(function (tool) {
	return tool.name === "flow-project-remove";
})[0];
assertTrue(projectRemoveTool &&
	projectRemoveTool.inputSchema.properties.action.enum.indexOf("unload") !== -1 &&
	projectRemoveTool.inputSchema.properties.action.enum.indexOf("delete") !== -1 &&
	projectRemoveTool.inputSchema.properties.dryRun.default === true,
	"MCP Flow tools/list did not expose the safe flow-project-remove contract");
var fullSyncScaffoldTool = list.result.result.tools.filter(function (tool) {
	return tool.name === "flow-fullsync-scaffold";
})[0];
assertTrue(fullSyncScaffoldTool &&
	fullSyncScaffoldTool.inputSchema.properties.connector.type === "object" &&
	fullSyncScaffoldTool.inputSchema.properties.connector.properties.name.type === "string" &&
	fullSyncScaffoldTool.inputSchema.properties.transactions.items.properties.type.enum.indexOf("getView") !== -1 &&
	fullSyncScaffoldTool.inputSchema.properties.transactions.items.properties.type.enum.indexOf("postDocument") !== -1 &&
	fullSyncScaffoldTool.inputSchema.properties.transactions.items.properties.type.enum.indexOf("getDocumentAttachment") !== -1 &&
	fullSyncScaffoldTool.inputSchema.properties.transactions.items.properties.type.enum.indexOf("putDocumentAttachment") !== -1 &&
	fullSyncScaffoldTool.inputSchema.properties.transactions.items.properties.policy.enum.indexOf("override") !== -1 &&
	fullSyncScaffoldTool.inputSchema.properties.listeners.items.properties.targetView.type === "string",
	"MCP Flow tools/list did not expose the structured flow-fullsync-scaffold schema");
var appProgressTool = list.result.result.tools.filter(function (tool) {
	return tool.name === "flow-app-progress";
})[0];
assertTrue(appProgressTool && appProgressTool.inputSchema.properties.detail &&
	appProgressTool.inputSchema.properties.detail.enum.indexOf("compact") !== -1 &&
	appProgressTool.inputSchema.properties.detail.enum.indexOf("full") !== -1 &&
	appProgressTool.inputSchema.properties.mode.enum.indexOf("poc") !== -1 &&
	appProgressTool.inputSchema.properties.mode.enum.indexOf("hardening") !== -1,
	"MCP Flow tools/list did not expose flow-app-progress modes and detail");
assertTrue(list.result.result.tools.some(function (tool) {
	return tool.name === "authoring-tree";
}) && list.result.result.tools.some(function (tool) {
	return tool.name === "authoring-palette";
}) && list.result.result.tools.some(function (tool) {
	return tool.name === "authoring-mutate";
}), "MCP Flow tools/list did not expose generic authoring tools");
var contextualPaletteTool = list.result.result.tools.filter(function (tool) {
	return tool.name === "authoring-palette";
})[0];
assertTrue(contextualPaletteTool && contextualPaletteTool.inputSchema.required.indexOf("parentPath") !== -1 &&
	contextualPaletteTool.inputSchema.properties.project === undefined &&
	contextualPaletteTool.inputSchema.properties.focusPath === undefined,
	"MCP authoring-palette should derive project and focus from parentPath");
assertTrue(list.result.result.tools.some(function (tool) {
	return tool.name === "frontend-svelte-tree";
}) && list.result.result.tools.some(function (tool) {
	return tool.name === "frontend-svelte-mutate";
}) && list.result.result.tools.some(function (tool) {
	return tool.name === "frontend-svelte-actions";
}) && list.result.result.tools.some(function (tool) {
	return tool.name === "frontend-svelte-action";
}), "MCP Flow tools/list did not expose Svelte frontend authoring tools");
var frontendAssetImportTool = list.result.result.tools.filter(function (tool) {
	return tool.name === "frontend-svelte-asset-import";
})[0];
assertTrue(frontendAssetImportTool &&
	frontendAssetImportTool.inputSchema.properties.sourceFile.type === "string" &&
	frontendAssetImportTool.inputSchema.properties.assetPath.type === "string" &&
	frontendAssetImportTool.inputSchema.properties.overwrite.default === true &&
	frontendAssetImportTool.inputSchema.properties.projectDir === undefined,
	"MCP tools/list did not expose the bounded KISS frontend asset import contract");
var frontendSvelteActionTool = list.result.result.tools.filter(function (tool) {
	return tool.name === "frontend-svelte-action";
})[0];
assertTrue(frontendSvelteActionTool.inputSchema.properties.wait &&
	frontendSvelteActionTool.inputSchema.properties.wait.type === "boolean" &&
	frontendSvelteActionTool.inputSchema.properties.browserDebugPort === undefined,
	"MCP frontend-svelte-action did not expose the non-blocking dev start option");
// Since 0.1.43 the descriptor documents production builds alongside a live Dev
// viewer. Keep the smoke aligned with that published contract and stop rebuild.
assertTrue(frontendSvelteActionTool.description.indexOf("build produces the production output") !== -1 &&
	frontendSvelteActionTool.description.indexOf("also while Dev is active (the viewer keeps running)") !== -1 &&
	frontendSvelteActionTool.description.indexOf("stopping Dev also rebuilds dirty output") !== -1,
	"MCP frontend-svelte-action should describe production builds and the automatic dirty rebuild on Dev stop");
var projectBootstrapTool = list.result.result.tools.filter(function (tool) {
	return tool.name === "flow-project-bootstrap";
})[0];
assertTrue(projectBootstrapTool.description.indexOf("exact named project") !== -1 &&
	projectBootstrapTool.description.indexOf("never substitute an ambient Studio selection") !== -1,
	"MCP flow-project-bootstrap should make a new project authoritative over ambient Studio context");
assertTrue(["frontend-svelte-code-get", "frontend-svelte-code-check", "frontend-svelte-code-set", "frontend-svelte-code-patch", "frontend-svelte-code-rg"].every(function (name) {
	return !list.result.result.tools.some(function (tool) { return tool.name === name; });
}), "MCP Flow tools/list should expose canonical sources only through code-* tools");
var unifiedCodeTools = {};
list.result.result.tools.forEach(function (tool) { unifiedCodeTools[tool.name] = tool; });
assertTrue(unifiedCodeTools["code-check"].inputSchema.properties.target.enum.indexOf("frontend") !== -1 &&
	unifiedCodeTools["code-set"].inputSchema.properties.finalize.type === "boolean" &&
	unifiedCodeTools["code-set"].inputSchema.properties.reveal.type === "boolean" &&
	unifiedCodeTools["code-patch"].inputSchema.properties.target.enum.indexOf("backend") !== -1,
	"Unified code tools did not expose target-aware block implementation schemas");
assertTrue(["code-get", "code-check", "code-set", "code-patch", "code-rg"].every(function (name) {
	var schema = unifiedCodeTools[name].inputSchema.properties;
	return schema.sourceFile && schema.kind.enum.indexOf("source") !== -1;
}) && !list.result.result.tools.some(function (tool) {
	return tool.name === "frontend-svelte-code-rg";
}), "Unified code tools should expose canonical sources and keep project-wide rg out of the specialized public aliases");
assertTrue(unifiedCodeTools["code-get"].inputSchema.properties.contractDetail &&
	unifiedCodeTools["code-get"].inputSchema.properties.contractDetail.enum.indexOf("starter") !== -1 &&
	unifiedCodeTools["code-get"].inputSchema.properties.contractDetail.enum.indexOf("full") !== -1,
	"MCP code-get did not expose bounded frontend authoring contract detail");
assertTrue(unifiedCodeTools["code-set"].inputSchema.properties.code &&
	unifiedCodeTools["code-patch"].inputSchema.properties.revision &&
	unifiedCodeTools["code-patch"].inputSchema.properties.codepatch &&
	unifiedCodeTools["code-patch"].inputSchema.properties.codepatch.description.indexOf("numbered") !== -1,
	"MCP Flow tools/list should expose complete source and revision-safe patch inputs");
var batch = JSON.parse(engine.run(JSON.stringify({
	flowSource: mcpFlowSource,
	includeTrace: false,
	config: {},
	input: {
		request: JSON.stringify([
			{
				jsonrpc: "2.0",
				id: 2,
				method: "tools/list"
			},
			{
				jsonrpc: "2.0",
				id: 3,
				method: "resources/list"
			}
		])
	}
})));
assertTrue(batch.ok === true &&
	batch.result.length === 2 &&
	batch.result[0].id === 2 &&
	batch.result[1].id === 3,
	"MCP Flow batch graph block did not iterate and collect responses");

var publicCatalog = JSON.parse(engine.run(JSON.stringify({
	flowSource: mcpFlowSource,
	includeTrace: false,
	input: {
		request: JSON.stringify({
			jsonrpc: "2.0",
			id: 1001,
			method: "tools/call",
			params: {
				name: "flow-catalog",
				arguments: {
					projectDir: projectDir,
					detail: "summary"
				}
			}
		})
	}
})));
assertTrue(!publicCatalog.result.result.structuredContent.blocks.some(function (block) {
	return block.blockId === "mcp.tools.call";
}), "MCP private blocks should be hidden from the public Flow catalog");
var privateCatalog = JSON.parse(engine.run(JSON.stringify({
	flowSource: mcpFlowSource,
	includeTrace: false,
	input: {
		request: JSON.stringify({
			jsonrpc: "2.0",
			id: 1002,
				method: "tools/call",
				params: {
					name: "flow-catalog",
					arguments: {
						projectDir: projectDir,
						detail: "compact",
						includePrivate: true,
						q: "mcp.tools.call",
						limit: 10
					}
				}
			})
	}
})));
assertTrue(privateCatalog.result.result.structuredContent.blocks.some(function (block) {
	return block.blockId === "mcp.tools.call" && block.implementation === "rhino";
}), "MCP private dynamic blocks should be visible when includePrivate=true");
var traceFile = java.io.File.createTempFile("flow-mcp-trace", ".jsonl");
traceFile["delete"]();
var typeGet = JSON.parse(engine.run(JSON.stringify({
	flowSource: mcpFlowSource,
	includeTrace: false,
	includeFlow: false,
	config: {
		mcp: {
			traceJsonl: String(traceFile.getAbsolutePath())
		}
	},
	input: {
		request: JSON.stringify({
			jsonrpc: "2.0",
			id: 1003,
			method: "tools/call",
			params: {
				name: "flow-block-get",
				arguments: {
					projectDir: projectDir,
					name: "set"
				}
			}
		})
	}
})));
var blockResponsePayload = JSON.stringify(typeGet.result.result);
assertTrue(blockResponsePayload.indexOf("/Users/") === -1 &&
	blockResponsePayload.indexOf(String(new java.io.File(engineDir).getAbsolutePath())) === -1,
	"MCP Flow block response leaked absolute paths");
var traceContent = String(Packages.org.apache.commons.io.FileUtils.readFileToString(traceFile, "UTF-8"));
assertTrue(traceContent.indexOf("\"direction\":\"request\"") !== -1 &&
	traceContent.indexOf("\"direction\":\"response\"") !== -1 &&
	traceContent.indexOf("flow-block-get") !== -1,
	"MCP Flow trace JSONL was not written");
assertTrue(traceContent.indexOf("/Users/") === -1,
	"MCP Flow trace JSONL leaked absolute paths");
var traceLines = traceContent.trim().split(/\r?\n/).map(function (line) {
	return JSON.parse(line);
});
var traceResponse = traceLines.filter(function (line) {
	return line.direction === "response" && line.tool === "flow-block-get";
})[0];
assertTrue(traceResponse &&
	traceResponse.summary &&
	traceResponse.summary.ok === true &&
	traceResponse.durationMs >= 0 &&
	traceResponse.payloadChars > 0 &&
	traceResponse.payloadTruncated === false,
	"MCP Flow trace JSONL did not include response metrics");

var resources = JSON.parse(engine.run(JSON.stringify({
	flowSource: mcpFlowSource,
	includeTrace: false,
	config: {},
	input: {
		request: JSON.stringify({
			jsonrpc: "2.0",
			id: 101,
			method: "resources/list"
		})
	}
})));
debugPrint(JSON.stringify(resources));
assertTrue(resources.result.result.resources.some(function (resource) {
	return resource.uri === "flow://guide/start";
}), "MCP Flow resources/list did not expose the start guide");
assertTrue(resources.result.result.resources.some(function (resource) {
	return resource.uri === "flow://guide/samples";
}), "MCP Flow resources/list did not expose the samples guide");
assertTrue(resources.result.result.resources.some(function (resource) {
	return resource.uri === "flow://guide/frontend-svelte";
}), "MCP Flow resources/list did not expose the Svelte frontend guide");
assertTrue(resources.result.result.resources.some(function (resource) {
	return resource.uri === "flow://guide/frontend-svelte/routing";
}), "MCP Flow resources/list did not expose the optional Svelte routing guide");
assertTrue(resources.result.result.resources.some(function (resource) {
	return resource.uri === "flow://guide/fullstack-paperboard";
}), "MCP Flow resources/list did not expose the full-stack paperboard guide");
assertTrue(resources.result.result.resources.some(function (resource) {
	return resource.uri === "flow://guide/portable-blocks";
}), "MCP Flow resources/list did not expose the portable block guide");

var methodNotFound = JSON.parse(engine.run(JSON.stringify({
	flowSource: mcpFlowSource,
	includeTrace: false,
	config: {},
	input: {
		request: JSON.stringify({
			jsonrpc: "2.0",
			id: 103,
			method: "unknown/method"
		})
	}
})));
assertTrue(methodNotFound.result.error.code === -32601 &&
	methodNotFound.result.error.message === "Method not found: unknown/method",
	"MCP Flow method-not-found graph block did not return a JSON-RPC error");

var toolNotFound = JSON.parse(engine.run(JSON.stringify({
	flowSource: mcpFlowSource,
	includeTrace: false,
	config: {},
	input: {
		request: JSON.stringify({
			jsonrpc: "2.0",
			id: 104,
			method: "tools/call",
			params: {
				name: "flow-does-not-exist",
				arguments: {}
			}
		})
	}
})));
assertTrue(toolNotFound.result.result.isError === true &&
	toolNotFound.result.result.structuredContent.error.message === "Unknown Flow MCP tool: flow-does-not-exist" &&
	toolNotFound.result.result.structuredContent.error.code === "FLOW_MCP_TOOL_ERROR",
	"MCP unknown tool did not return a readable tool error");

var startGuide = JSON.parse(engine.run(JSON.stringify({
	flowSource: mcpFlowSource,
	includeTrace: false,
	config: {},
	input: {
		request: JSON.stringify({
			jsonrpc: "2.0",
			id: 102,
			method: "resources/read",
			params: {
				uri: "flow://guide/search-and-edit"
			}
		})
	}
})));
debugPrint(JSON.stringify(startGuide));
assertTrue(startGuide.result.result.contents[0].text.indexOf("flow-search") !== -1 &&
	startGuide.result.result.contents[0].text.indexOf("nodeId") !== -1,
	"MCP Flow resources/read did not return semantic edit guidance");

var samplesGuide = JSON.parse(engine.run(JSON.stringify({
	flowSource: mcpFlowSource,
	includeTrace: false,
	config: {},
	input: {
		request: JSON.stringify({
			jsonrpc: "2.0",
			id: 1022,
			method: "resources/read",
			params: {
				uri: "flow://guide/samples"
			}
		})
	}
})));
assertTrue(samplesGuide.result.result.contents[0].text.indexOf("sample_blocks_flow_and_rhino") !== -1 &&
	samplesGuide.result.result.contents[0].text.indexOf("sample.formatGreeting") !== -1 &&
	samplesGuide.result.result.contents[0].text.indexOf("sample.sha256") !== -1,
	"MCP Flow samples guide did not point to real sample sources");

var sampleFlowCode = JSON.parse(engine.run(JSON.stringify({
	flowSource: mcpFlowSource,
	includeTrace: false,
	input: {
		request: JSON.stringify({
			jsonrpc: "2.0",
			id: 1023,
			method: "tools/call",
			params: {
				name: "code-get",
				arguments: {
					projectDir: projectDir,
					qname: "sample_blocks_flow_and_rhino"
				}
			}
		})
	}
})));
assertTrue(sampleFlowCode.result.result.structuredContent.code.indexOf("const _flow") !== -1 &&
	sampleFlowCode.result.result.structuredContent.code.indexOf("Only call Flow blocks with one object containing named parameters") !== -1,
	"MCP Flow code-get did not expose the executable sample FlowScript");

var sampleFlowBlockCode = JSON.parse(engine.run(JSON.stringify({
	flowSource: mcpFlowSource,
	includeTrace: false,
	input: {
		request: JSON.stringify({
			jsonrpc: "2.0",
			id: 1024,
			method: "tools/call",
			params: {
				name: "code-get",
				arguments: {
					projectDir: projectDir,
					block: "sample.formatGreeting"
				}
			}
		})
	}
})));
assertTrue(sampleFlowBlockCode.result.result.structuredContent.code.indexOf("function sample_formatGreeting") !== -1,
	"MCP Flow code-get did not expose the FlowScript sample block");

var sampleRhinoBlockCode = JSON.parse(engine.run(JSON.stringify({
	flowSource: mcpFlowSource,
	includeTrace: false,
	input: {
		request: JSON.stringify({
			jsonrpc: "2.0",
			id: 1025,
			method: "tools/call",
			params: {
				name: "code-get",
				arguments: {
					projectDir: projectDir,
					block: "sample.sha256"
				}
			}
		})
	}
})));
assertTrue(sampleRhinoBlockCode.result.result.structuredContent.code.indexOf("Use Rhino 1.9.0 features") !== -1 &&
	sampleRhinoBlockCode.result.result.structuredContent.code.indexOf("Packages.java.security.MessageDigest") !== -1,
	"MCP Flow code-get did not expose the Rhino sample block");

var guideResourceSearch = JSON.parse(engine.run(JSON.stringify({
	flowSource: mcpFlowSource,
	includeTrace: false,
	input: {
		request: JSON.stringify({
			jsonrpc: "2.0",
			id: 1021,
			method: "tools/call",
			params: {
				name: "flow-resource-search",
				arguments: {
					projectDir: projectDir,
					query: "Flow Authoring Cycle",
					doc: false,
					hints: false
				}
			}
		})
	}
})));
// A bounded resource search may return a partial first page on slower hosts.
// Keep the same assertion, and follow the public cursor contract to find the guide.
var guideSearchPages = 1;
while (!guideResourceSearch.result.result.structuredContent.resources.some(function (resource) {
	return resource.path === "_flow/resources/guide/authoring.md";
}) && guideResourceSearch.result.result.structuredContent.nextCursor && guideSearchPages < 20) {
	guideResourceSearch = JSON.parse(engine.run(JSON.stringify({
		flowSource: mcpFlowSource,
		includeTrace: false,
		input: { request: JSON.stringify({
			jsonrpc: "2.0", id: 1021, method: "tools/call",
			params: { name: "flow-resource-search", arguments: {
				projectDir: projectDir, query: "Flow Authoring Cycle", doc: false, hints: false,
				cursor: guideResourceSearch.result.result.structuredContent.nextCursor
			} }
		}) }
	})));
	guideSearchPages++;
}
print("guide resource search: " + guideSearchPages + " page(s)");
assertTrue(guideResourceSearch.result.result.structuredContent.resources.some(function (resource) {
	return resource.path === "_flow/resources/guide/authoring.md";
}), "MCP Flow guides should be searchable as project resources");

var mcpToolRunSource = String(Packages.org.apache.commons.io.FileUtils.readFileToString(
	new java.io.File(projectDir, "_flow/blocks/mcp/tool/run.block.js"), "UTF-8"));
var isolatedMcpToolRun = eval(mcpToolRunSource.substring(mcpToolRunSource.indexOf("(function ()")));
var writtenToolResponse = null;
var providerMutationArgs = null;
var providerCacheClearCount = 0;
var preparedPaletteArgs = {
	project: "Consumer",
	projectDir: "/tmp/Consumer",
	focusPath: "frontends.svelte.routes.home.structure",
	query: "chart",
	surface: "frontend",
	builder: "svelte"
};
var fakeMcp = {
	observedSourceRevision: function () { return false; },
	rememberSourceRevision: function () {},
	requestValue: function (_ctx, value) { return value; },
	prepareToolArguments: function () { return preparedPaletteArgs; },
	qualifyAuthoringPath: function (args, path) { return args.project + "::" + path; },
	qualifyAuthoringResult: function (_args, value) { return value; },
	toolResponse: function (_request, value) { return value; },
	toolError: function (_request, error) { throw error; },
	_enrichSveltePaletteMutations: function (_args, value) { return value; },
	persistSourceMutationResult: function (_request, _args, value) { return value; },
	frontendCreateSourceSpec: function () { return null; },
	stableToolLookup: function () { return null; },
	stableKeep: function () {}
};
var fakeRunCtx = {
	props: function () { return { request: { params: { name: "authoring-palette" } }, target: "authoring.palette", out: "local.response" }; },
	lib: function () { return fakeMcp; },
	callBlock: function (name) {
		if (name === "authoring.palette") return { ok: true, eligibleCount: 0, candidateCount: 0, items: [] };
		if (name === "project.library.search") return {
			libraries: [{ project: "Charts", referenced: false, matches: [{ kind: "frontendComponent", id: "charts.line", name: "Line chart" }] }]
		};
		throw new Error("Unexpected isolated tool call: " + name);
	},
	write: function (_path, value) { writtenToolResponse = value; }
};
var contextualWorkspacePalette = isolatedMcpToolRun.run(fakeRunCtx, {});
assertTrue(contextualWorkspacePalette.items.length === 1 &&
	contextualWorkspacePalette.items[0].apply.tool === "authoring-mutate" &&
	contextualWorkspacePalette.items[0].apply.arguments.parentPath === "Consumer::frontends.svelte.routes.home.structure" &&
	contextualWorkspacePalette.items[0].apply.arguments.mutation.op === "insertProvider" &&
	writtenToolResponse === contextualWorkspacePalette,
	"Contextual palette should fold workspace providers into one generic executable mutation");

preparedPaletteArgs = {
	project: "Consumer",
	projectDir: "/tmp/Consumer",
	focusPath: "engine.catalog.blocks",
	query: "github",
	surface: "backend"
};
fakeRunCtx.callBlock = function (name) {
	if (name === "authoring.palette") return { ok: true, eligibleCount: 0, candidateCount: 0, items: [] };
	if (name === "project.library.search") return {
		libraries: [{ project: "Github", referenced: false, matches: [{ kind: "backendBlock", id: "github.repository.get", name: "Get repository" }] }]
	};
	throw new Error("Unexpected isolated backend palette call: " + name);
};
var contextualBackendPalette = isolatedMcpToolRun.run(fakeRunCtx, {});
assertTrue(contextualBackendPalette.items.length === 1 &&
	contextualBackendPalette.items[0].apply.tool === "authoring-mutate" &&
	contextualBackendPalette.items[0].apply.arguments.parentPath === "Consumer::engine.catalog.blocks" &&
	contextualBackendPalette.items[0].apply.arguments.mutation.descriptorId === "github.repository.get",
	"Contextual palette should expose workspace backend providers through the same mutation contract");

preparedPaletteArgs = {
	project: "Consumer",
	projectDir: "/tmp/Consumer",
	focusPath: "frontends.svelte.routes.home.structure",
	surface: "frontend",
	builder: "svelte",
	mutation: { op: "insertProvider", provider: "Charts", descriptorId: "charts.line" }
};
fakeRunCtx.props = function () { return { request: { params: { name: "authoring-mutate" } }, target: "authoring.mutate", out: "local.response" }; };
fakeRunCtx.callBlock = function (name) {
	if (name === "project.reference") return { ok: true, project: "Consumer", reference: "Charts", created: true };
	if (name === "authoring.palette") return { items: [{ id: "charts.line", apply: { arguments: { sourceFile: "routes/+page.flow.svelte", mutation: { op: "append" } } } }] };
	throw new Error("Unexpected isolated provider insertion call: " + name);
};
fakeRunCtx.authoringMutateSource = function (args) {
	providerMutationArgs = args;
	return { ok: true, source: "<FlowComponent />", sourceFile: args.sourceFile };
};
fakeRunCtx.cacheClear = function () {
	providerCacheClearCount++;
	return { ok: true };
};
var providerInsertion = isolatedMcpToolRun.run(fakeRunCtx, {});
assertTrue(providerInsertion.ok === true && providerInsertion.providerReference.reference === "Charts" &&
	providerMutationArgs.project === "Consumer" && providerMutationArgs.projectDir === "/tmp/Consumer" &&
	providerCacheClearCount === 1,
	"Generic provider insertion should add the reference and apply the selected descriptor atomically");

var frontendDevSyncArgs = null;
preparedPaletteArgs = {
	project: "Consumer",
	projectDir: "/tmp/Consumer",
	browserDebugPort: 40811,
	sourceFile: "/tmp/Consumer/routes/+page.flow.svelte",
	surface: "frontend",
	builder: "svelte",
	mutation: { op: "set", path: "frontAst.slots.structure.children[0].props.type", value: "bar" }
};
fakeMcp.persistSourceMutationResult = function (_request, _args, value) {
	value.written = true;
	value.writtenFile = preparedPaletteArgs.sourceFile;
	return value;
};
fakeRunCtx.authoringMutateSource = function () {
	return { ok: true, changed: true, sourceFile: preparedPaletteArgs.sourceFile };
};
fakeRunCtx.callBlock = function (name, args) {
	if (name === "authoring.action") {
		frontendDevSyncArgs = args;
		return { ok: true, generated: true };
	}
	throw new Error("Unexpected frontend mutation synchronization call: " + name);
};
var frontendMutationWithDevSync = isolatedMcpToolRun.run(fakeRunCtx, {});
assertTrue(frontendMutationWithDevSync.ok === true && frontendMutationWithDevSync.devSync.generated === true &&
	frontendDevSyncArgs.projectDir === "/tmp/Consumer" &&
	frontendDevSyncArgs.browserDebugPort === 40811 &&
	frontendDevSyncArgs.action.id === "frontbuilder.svelte.dev.sync" &&
	frontendDevSyncArgs.action.payload.sourcePath === preparedPaletteArgs.sourceFile,
	"Generic frontend mutations should synchronize the active Svelte dev viewer automatically");
fakeMcp.persistSourceMutationResult = function (_request, _args, value) { return value; };

preparedPaletteArgs = {
	project: "Consumer",
	projectDir: "/tmp/Consumer",
	focusPath: "catalog.blocks",
	surface: "backend",
	mutation: { op: "insertProvider", provider: "Github", descriptorId: "github.repository.get" }
};
fakeRunCtx.callBlock = function (name) {
	if (name === "project.reference") return { ok: true, project: "Consumer", reference: "Github", created: true, saved: true };
	if (name === "authoring.palette") return { items: [] };
	if (name === "project.library.search") return {
		libraries: [{
			project: "Github",
			referenced: true,
			matches: [{ kind: "backendBlock", id: "github.repository.get", name: "Get repository" }]
		}]
	};
	throw new Error("Unexpected isolated backend provider insertion call: " + name);
};
var backendProviderInsertion = isolatedMcpToolRun.run(fakeRunCtx, {});
assertTrue(backendProviderInsertion.ok === true && backendProviderInsertion.catalogUpdated === true &&
	backendProviderInsertion.descriptor.id === "github.repository.get" &&
	backendProviderInsertion.providerReference.reference === "Github" && providerCacheClearCount === 2,
	"Generic backend provider insertion should atomically expose the selected block in the consumer catalog");

var rolledBackProvider = null;
preparedPaletteArgs = {
	project: "Consumer",
	projectDir: "/tmp/Consumer",
	focusPath: "frontends.svelte.routes.home.structure",
	surface: "frontend",
	builder: "svelte",
	mutation: { op: "insertProvider", provider: "BrokenCharts", descriptorId: "charts.missing" }
};
fakeRunCtx.callBlock = function (name, args) {
	if (name === "project.reference") return { ok: true, project: "Consumer", reference: "BrokenCharts", created: true, saved: true };
	if (name === "authoring.palette") return { items: [] };
	if (name === "project.reference.rollback") {
		rolledBackProvider = args;
		return { ok: true, removed: true, saved: true };
	}
	throw new Error("Unexpected isolated provider rollback call: " + name);
};
var failedProviderInsertion = false;
try {
	isolatedMcpToolRun.run(fakeRunCtx, {});
} catch (_expectedProviderFailure) {
	failedProviderInsertion = true;
}
assertTrue(failedProviderInsertion === true && rolledBackProvider.project === "Consumer" &&
	rolledBackProvider.reference === "BrokenCharts" && providerCacheClearCount === 4,
	"Generic provider insertion should roll back a newly created reference when descriptor application fails");

// Reproduce nested projects on every host, regardless of java.io.tmpdir.
var targetParent = Packages.java.nio.file.Files.createTempDirectory("lib_flow_mcp_parent_").toFile();
Packages.org.apache.commons.io.FileUtils.writeStringToFile(new java.io.File(targetParent, "c8oProject.yaml"),
	"↓SmokeParent [core.Project]:\n", "UTF-8");
var targetDir = new java.io.File(targetParent, "lib_flow_mcp_target");
targetDir.mkdirs();
var targetProjectDir = String(targetDir.getAbsolutePath());
var targetFlowCode = [
	"const _flow = {",
	"  inputs: {",
	"    target: { type: \"string\", description: \"Target value.\", default: \"ok\" }",
	"  },",
	"  tests: {",
	"    smoke: { input: { target: \"ok\" } }",
	"  }",
	"}",
	"",
	"function TargetSmoke({ input, config, result }) {",
	"  // Only call Flow blocks with one object containing named parameters.",
	"  var items = [\"b\", \"a\"]",
	"  var sorted = list.sort({ items: items, by: current, direction: \"asc\" })",
	"  result.target = input.target",
	"  result.first = sorted[0]",
	"  return result",
	"}",
	""
].join("\n");
var targetFlowsDir = new java.io.File(targetDir, "_flow/flows");
targetFlowsDir.mkdirs();
Packages.org.apache.commons.io.FileUtils.writeStringToFile(
	new java.io.File(targetFlowsDir, "TargetSmoke.flow.js"), targetFlowCode, "UTF-8");
function callTool(id, name, args) {
	if (name === "flow-app-progress" && args.mode === undefined) {
		args.mode = "hardening";
	}
	return JSON.parse(engine.run(JSON.stringify({
		flowSource: mcpFlowSource,
		includeTrace: false,
		input: {
			request: JSON.stringify({
				jsonrpc: "2.0",
				id: id,
				method: "tools/call",
				params: {
					name: name,
					arguments: args
				}
			})
		}
	})));
}
var unusedBlockSet = callTool(135, "code-set", {
	projectDir: targetProjectDir,
	block: "smoke.unused",
	code: [
		"const _meta = { outputs: { out: { type: \"string\" } } }",
		"function unused() { return \"unused\" }",
		""
	].join("\n")
});
assertTrue(unusedBlockSet.result.result.structuredContent.ok === true,
	"MCP smoke setup should create the unused project block through the authoring API");

var authoringPalette = callTool(136, "authoring-palette", {
	projectDir: targetProjectDir,
	engineSource: "version: 1\n",
	focusPath: "engine"
});
assertTrue(authoringPalette.result.result.structuredContent.ok === true &&
	authoringPalette.result.result.structuredContent.items.some(function (item) {
		return item.id === "frontbuilder.svelte.builder";
	}),
	"MCP authoring-palette did not dispatch to the generic engine authoring contract");
var qualifiedAuthoringPalette = callTool(1361, "authoring-palette", {
	project: "target",
	projectDir: targetProjectDir,
	engineSource: "version: 1\n",
	parentPath: "target::engine"
});
assertTrue(qualifiedAuthoringPalette.result.result.structuredContent.ok === true &&
	qualifiedAuthoringPalette.result.result.structuredContent.parentPath === "target::engine" &&
	qualifiedAuthoringPalette.result.result.structuredContent.surface === "backend",
	"MCP authoring-palette should derive project and focus from qualified parentPath");
var frontendSveltePalette = callTool(137, "authoring-palette", { surface: "frontend", builder: "svelte",
	projectDir: targetProjectDir,
	engineSource: "version: 1\n",
	focusPath: "engine"
});
assertTrue(frontendSveltePalette.result.result.structuredContent.ok === true &&
	frontendSveltePalette.result.result.structuredContent.surface === "frontend" &&
	frontendSveltePalette.result.result.structuredContent.builder === "svelte" &&
	frontendSveltePalette.result.result.structuredContent.items.some(function (item) {
		return item.id === "frontbuilder.svelte.builder";
	}),
	"MCP frontend-svelte-palette did not dispatch to the Svelte authoring contract");
var frontendSvelteActions = callTool(138, "frontend-svelte-actions", {
	projectDir: targetProjectDir,
	engineSource: "version: 1\n"
});
assertTrue(frontendSvelteActions.result.result.structuredContent.ok === true &&
	frontendSvelteActions.result.result.structuredContent.protocol === "flow.studio.menu.v1",
	"MCP frontend-svelte-actions did not dispatch to the dynamic context menu contract");
var appProgressEmpty = callTool(1391, "flow-app-progress", {
	projectDir: targetProjectDir
});
assertTrue(appProgressEmpty.result.result.structuredContent.ok === true &&
	appProgressEmpty.result.result.structuredContent.complete === false &&
	appProgressEmpty.result.result.structuredContent.partial === false &&
	appProgressEmpty.result.result.structuredContent.progressPhase === "action-required" &&
	appProgressEmpty.result.result.structuredContent.progress.total >= 5 &&
	appProgressEmpty.result.result.structuredContent.nextActions.length > 0 &&
	appProgressEmpty.result.result.structuredContent.recommendedCalls.some(function (call) {
		return call.tool === "flow-block-mock-list";
	}),
	"MCP flow-app-progress did not return a useful paperboard checklist");
var appProgressFullQName = callTool(13912, "flow-app-progress", {
	project: "target",
	projectDir: targetProjectDir,
	qname: "target.TargetSmoke",
	includeFrontend: false
});
assertTrue(appProgressFullQName.result.result.structuredContent.ok === true &&
	appProgressFullQName.result.result.structuredContent.tasks.some(function (task) {
		return task.id === "backendFlow" && task.done === true;
	}) && appProgressFullQName.result.result.structuredContent.backend.debt.unusedProjectBlocks.indexOf("smoke.unused") !== -1 &&
	appProgressFullQName.result.result.structuredContent.recommendedCalls.length === 0,
	"MCP flow-app-progress should normalize full executable Flow qnames");
// flow-project-bootstrap needs a running Convertigo (Engine.theApp); standalone runs skip it.
if (Packages.com.twinsoft.convertigo.engine.Engine.theApp != null) {
	var bootstrapDryRun = callTool(13911, "flow-project-bootstrap", {
		project: "FlowBootstrapSmoke",
		dryRun: true,
		ui: true,
		references: ["SharedStopwatchProvider"]
	});
	assertTrue(bootstrapDryRun.result.jsonrpc === "2.0" &&
		bootstrapDryRun.result.id === 13911 &&
		bootstrapDryRun.result.result.structuredContent.ok === true &&
		bootstrapDryRun.result.result.structuredContent.dryRun === true &&
		bootstrapDryRun.result.result.structuredContent.project === "FlowBootstrapSmoke" &&
		bootstrapDryRun.result.result.structuredContent.studioTarget.project === "FlowBootstrapSmoke" &&
		bootstrapDryRun.result.result.structuredContent.studioTarget.nodeId === "FlowBootstrapSmoke" &&
		bootstrapDryRun.result.result.structuredContent.studioTarget.sourcePath ===
			"_flow/frontbuilder/svelte/model/FlowBootstrapSmoke/src/routes/+page.flow.svelte" &&
		bootstrapDryRun.result.result.structuredContent.studioTarget.reveal === true &&
		bootstrapDryRun.result.result.structuredContent.wouldReference.indexOf("SharedStopwatchProvider") !== -1 &&
		bootstrapDryRun.result.result.structuredContent.next.indexOf("once") !== -1,
		"MCP flow-project-bootstrap should preserve the JSON-RPC envelope instead of overwriting result scope");
}
var fullSyncScaffoldDryRun = callTool(139111, "flow-fullsync-scaffold", {
	project: "FlowFullSyncSmoke",
	connector: { name: "retaildb", anonymousReplication: "deny" },
	designDocuments: [{
		name: "design",
		views: {
			children_byFather: {
				map: "function (doc) { if (doc.father) emit(doc.father, doc); }"
			}
		}
	}],
	transactions: [{
		name: "GetChildren",
		type: "getView",
		view: "design/children_byFather",
		accessibility: "Public",
		variables: [{ name: "key", description: "View key" }]
	}, {
		name: "PutMessage",
		type: "postDocument",
		policy: "override",
		aclPolicy: "fromKeyC8oAcl",
		variables: [{ name: "_id" }, { name: "message" }, { name: "_c8oAcl" }]
	}, {
		name: "PutAttachment",
		type: "putDocumentAttachment"
	}],
	listeners: [{
		name: "OnMessage",
		targetSequence: "FlowFullSyncSmoke.OnMessage",
		targetView: "FlowFullSyncSmoke.retaildb.design.children_byFather",
		chunk: 10,
		enabled: false
	}],
	dryRun: true
});
assertTrue(fullSyncScaffoldDryRun.result.result.structuredContent.ok === true &&
	fullSyncScaffoldDryRun.result.result.structuredContent.dryRun === true &&
	fullSyncScaffoldDryRun.result.result.structuredContent.plan.connector === "FlowFullSyncSmoke.retaildb" &&
	fullSyncScaffoldDryRun.result.result.structuredContent.plan.designDocuments[0] === "FlowFullSyncSmoke.retaildb.design" &&
	fullSyncScaffoldDryRun.result.result.structuredContent.plan.transactions[0] === "FlowFullSyncSmoke.retaildb.GetChildren" &&
	fullSyncScaffoldDryRun.result.result.structuredContent.plan.transactions[1] === "FlowFullSyncSmoke.retaildb.PutMessage" &&
	fullSyncScaffoldDryRun.result.result.structuredContent.plan.transactions[2] === "FlowFullSyncSmoke.retaildb.PutAttachment" &&
	fullSyncScaffoldDryRun.result.result.structuredContent.plan.listeners[0] === "FlowFullSyncSmoke.retaildb.OnMessage" &&
	fullSyncScaffoldDryRun.result.result.structuredContent.readiness.checked === false,
	"MCP flow-fullsync-scaffold dry-run did not return the expected plan");
var frontendEngineSource = [
	"version: 1",
	"config:",
	"  frontbuilder:",
	"    svelte:",
	"      target: svelte5",
	"      resourceRoot: " + frontendSvelteResourceRoot(),
	"      modelPath: _flow/frontbuilder/svelte/model/Smoke/src/routes/+page.flow.svelte",
	""
].join("\n");
var frontendPageFile = new java.io.File(targetDir,
	"_flow/frontbuilder/svelte/model/Smoke/src/routes/+page.flow.svelte");
frontendPageFile.getParentFile().mkdirs();
Packages.org.apache.commons.io.FileUtils.writeStringToFile(frontendPageFile, [
	FLOW_V2_HEADER,
	"<FlowComponent $$id=\"home\" label=\"Home\">",
	"  <Structure>",
	"  </Structure>",
	"</FlowComponent>",
	""
].join("\n"), "UTF-8");
var frontendSvelteMutate = callTool(139, "frontend-svelte-mutate", {
	projectDir: targetProjectDir,
	sourceFile: String(frontendPageFile.getAbsolutePath()),
	mutation: {
		op: "insert",
		path: "frontAst.slots.structure.children",
		value: {
			id: "smokeText",
			kind: "text",
			tag: "Text",
			text: "Smoke text"
		}
	}
});
assertTrue(frontendSvelteMutate.result.result.structuredContent.ok === true &&
	frontendSvelteMutate.result.result.structuredContent.written === true &&
	String(Packages.org.apache.commons.io.FileUtils.readFileToString(frontendPageFile, "UTF-8")).indexOf("Smoke text") !== -1,
	"MCP frontend-svelte-mutate should persist source-backed mutations");
var frontendSvelteDisable = callTool(139001, "frontend-svelte-mutate", {
	projectDir: targetProjectDir,
	sourceFile: String(frontendPageFile.getAbsolutePath()),
	mutation: {
		op: "setEnabled",
		path: "frontAst.slots.structure.children[0]",
		enabled: false
	}
});
assertTrue(frontendSvelteDisable.result.result.structuredContent.ok === true &&
	String(Packages.org.apache.commons.io.FileUtils.readFileToString(frontendPageFile, "UTF-8")).indexOf("$$disabled={true}") !== -1,
	"MCP frontend-svelte-mutate should persist a disabled authoring node");
var frontendSvelteEnable = callTool(139002, "frontend-svelte-mutate", {
	projectDir: targetProjectDir,
	sourceFile: String(frontendPageFile.getAbsolutePath()),
	mutation: {
		op: "setEnabled",
		path: "frontAst.slots.structure.children[0]",
		enabled: true
	}
});
assertTrue(frontendSvelteEnable.result.result.structuredContent.ok === true &&
	String(Packages.org.apache.commons.io.FileUtils.readFileToString(frontendPageFile, "UTF-8")).indexOf("$$disabled={true}") === -1,
	"MCP frontend-svelte-mutate should restore a disabled authoring node");
var frontendSvelteImplicitProps = callTool(13901, "frontend-svelte-mutate", {
	projectDir: targetProjectDir,
	sourceFile: String(frontendPageFile.getAbsolutePath()),
	mutation: {
		op: "merge",
		path: "frontAst.slots.structure.children[0]",
		value: { text: "Smoke text edited" }
	}
});
// The merged value lands on the Text property (no debug flag is reported any more).
assertTrue(frontendSvelteImplicitProps.result.result.structuredContent.ok === true &&
	String(Packages.org.apache.commons.io.FileUtils.readFileToString(frontendPageFile, "UTF-8")).replace(/\s+/g, "")
		.indexOf('$$id="smokeText"text="Smoketextedited"') !== -1,
	"MCP frontend-svelte-mutate should normalize property payloads when .props is omitted");
var frontendSvelteStringBinding = callTool(13902, "frontend-svelte-mutate", {
	projectDir: targetProjectDir,
	sourceFile: String(frontendPageFile.getAbsolutePath()),
	mutation: {
		op: "replace",
		path: "frontAst.slots.structure.children[0].props.source",
		value: "target"
	}
});
// Binding validation now lives in the provider: the engine reports its refusal as a mutation failure.
assertTrue(frontendSvelteStringBinding.result.result.structuredContent.error &&
	frontendSvelteStringBinding.result.result.structuredContent.error.code === "FRONTEND_SOURCE_MUTATION_FAILED" &&
	String(frontendSvelteStringBinding.result.result.structuredContent.error.message).indexOf("requires a structured FlowValueBinding") !== -1,
	"MCP frontend-svelte-mutate should reject new string bindings with a structured diagnostic: " +
		JSON.stringify(frontendSvelteStringBinding));
var frontendSvelteStructuredBinding = callTool(13903, "frontend-svelte-mutate", {
	projectDir: targetProjectDir,
	sourceFile: String(frontendPageFile.getAbsolutePath()),
	mutation: {
		op: "replace",
		path: "frontAst.slots.structure.children[0].props.text",
		value: {
			mode: "source",
			source: { category: "requestable", actionId: "readTarget" },
			path: [{ kind: "property", name: "target" }]
		}
	}
});
assertTrue(frontendSvelteStructuredBinding.result.result.structuredContent.ok === true &&
	String(Packages.org.apache.commons.io.FileUtils.readFileToString(frontendPageFile, "UTF-8")).indexOf("readTarget") !== -1,
	"MCP frontend-svelte-mutate should persist a structured picker binding: " + JSON.stringify(frontendSvelteStructuredBinding));
function frontendSvelteResourceRoot() {
	var explicitRoot = String(java.lang.System.getenv("FLOW_FRONTBUILDER_RESOURCE_ROOT") || "").trim();
	if (explicitRoot && new java.io.File(explicitRoot, "src-builder/frontDocumentCli.ts").isFile()) {
		return explicitRoot;
	}
	var root = new java.io.File(projectDir).getAbsoluteFile().getParentFile();
	var engineProject = new java.io.File(engineDir).getAbsoluteFile().getParentFile();
	var engineSiblings = engineProject ? engineProject.getParentFile() : null;
	var candidates = [
		new java.io.File(engineSiblings, "c8oprj-lib-flow-frontbuilder-svelte/_flow/frontbuilder/svelte"),
		new java.io.File(root, "c8oprj-lib-flow-frontbuilder-svelte/_flow/frontbuilder/svelte"),
		new java.io.File(root, "lib_flow_frontbuilder_svelte/_flow/frontbuilder/svelte"),
		new java.io.File(projectDir, "_flow/frontbuilder/svelte")
	];
	for (var i = 0; i < candidates.length; i++) {
		if (new java.io.File(candidates[i], "src-builder/frontDocumentCli.ts").isFile()) {
			return String(candidates[i].getAbsolutePath());
		}
	}
	return "_flow/frontbuilder/svelte";
}
function findCompactNode(node, predicate) {
	if (!node) {
		return null;
	}
	if (predicate(node)) {
		return node;
	}
	var children = node.children || [];
	for (var i = 0; i < children.length; i++) {
		var found = findCompactNode(children[i], predicate);
		if (found) {
			return found;
		}
	}
	return null;
}
var frontendSvelteInspect = callTool(1392, "frontend-svelte-tree", {
	projectDir: targetProjectDir,
	engineSource: frontendEngineSource,
	detail: "inspect",
	maxDepth: 6
});
var frontendSvelteInspectTree = frontendSvelteInspect.result.result.structuredContent;
var frontendSvelteInspectText = findCompactNode(frontendSvelteInspectTree, function (node) {
	var current = node.bindings && node.bindings.text && node.bindings.text.current;
	return node.type === "Text" && current && current.mode === "source" &&
		current.source.actionId === "readTarget";
});
assertTrue(frontendSvelteInspectTree.ok === true && frontendSvelteInspectText !== null,
	"MCP frontend-svelte-tree detail=inspect should expose visible frontend props without full metadata: " +
		JSON.stringify(frontendSvelteInspectTree));
var frontendSvelteInspectStructure = findCompactNode(frontendSvelteInspectTree, function (node) {
	return node.kind === "frontendStructure" &&
		String(node.path || "").indexOf("frontends.svelte.routes.") === 0;
});
assertTrue(frontendSvelteInspectStructure !== null && frontendSvelteInspectStructure.path,
	"MCP frontend-svelte-tree detail=inspect should expose a frontend structure focus path");
var frontendSvelteDefaultTree = callTool(13920, "frontend-svelte-tree", {
	projectDir: targetProjectDir,
	engineSource: frontendEngineSource
}).result.result.structuredContent;
assertTrue(frontendSvelteDefaultTree.ok === true &&
	findCompactNode(frontendSvelteDefaultTree, function (node) {
		return node.kind === "frontendBlockCatalog" || node.kind === "catalog";
	}) === null && JSON.stringify(frontendSvelteDefaultTree).length < 100000,
	"MCP frontend-svelte-tree should omit frontend and Flow catalogs by default");
var frontendSvelteBoundedFull = callTool(13921, "frontend-svelte-tree", {
	projectDir: targetProjectDir,
	engineSource: frontendEngineSource,
	detail: "full",
	maxDepth: 64,
	internalDeep: true,
	includeDefinition: true
});
var frontendSvelteBoundedFullTree = frontendSvelteBoundedFull.result.result.structuredContent;
assertTrue(frontendSvelteBoundedFullTree.detail === "inspect" &&
	frontendSvelteBoundedFullTree.responseDetail === "inspect" &&
	frontendSvelteBoundedFullTree.warnings.some(function (warning) {
		return warning.code === "FULL_TREE_DETAIL_DOWNGRADED";
	}) && frontendSvelteBoundedFullTree.warnings.some(function (warning) {
		return warning.code === "TREE_RESPONSE_BOUNDED";
	}) && JSON.stringify(frontendSvelteBoundedFullTree).indexOf('"definition"') === -1 &&
	JSON.stringify(frontendSvelteBoundedFullTree).length < 100000,
	"MCP frontend-svelte-tree should bound accidental full responses and ignore public internalDeep flags");
var frontendSvelteMultiQueryPalette = callTool(1393, "authoring-palette", { surface: "frontend", builder: "svelte",
	projectDir: targetProjectDir,
	engineSource: frontendEngineSource,
	focusPath: frontendSvelteInspectStructure.path,
	query: "Card Text"
});
assertTrue(frontendSvelteMultiQueryPalette.result.result.structuredContent.ok === true &&
	frontendSvelteMultiQueryPalette.result.result.structuredContent.items.some(function (item) {
		return item.id === "svelte.text";
	}) &&
	frontendSvelteMultiQueryPalette.result.result.structuredContent.items.some(function (item) {
		return item.id === "svelte.card";
	}),
	"MCP frontend-svelte-palette should return useful token matches for multi-intent frontend queries: " +
		JSON.stringify(frontendSvelteMultiQueryPalette).substring(0, 4000));
var frontendSvelteTextPaletteItem = frontendSvelteMultiQueryPalette.result.result.structuredContent.items.filter(function (item) {
	return item.id === "svelte.text";
})[0];
// Compact palette results carry apply instead of a duplicate insert (0.1.51).
// Compare the executable value with the full candidate's insertion contract.
var frontendSvelteFullTextPalette = callTool(13931, "authoring-palette", { surface: "frontend", builder: "svelte",
	projectDir: targetProjectDir,
	engineSource: frontendEngineSource,
	focusPath: frontendSvelteInspectStructure.path,
	query: "Card Text",
	detail: "full"
}).result.result.structuredContent.items.filter(function (item) {
	return item.id === "svelte.text";
})[0];
assertTrue(frontendSvelteTextPaletteItem.apply &&
	frontendSvelteTextPaletteItem.insert === undefined && frontendSvelteFullTextPalette.insert &&
	frontendSvelteTextPaletteItem.apply.tool === "frontend-svelte-mutate" &&
	frontendSvelteTextPaletteItem.apply.arguments.mutation.op === "append" &&
	frontendSvelteTextPaletteItem.apply.arguments.mutation.path.indexOf("frontAst") === 0 &&
	JSON.stringify(frontendSvelteTextPaletteItem.apply.arguments.mutation.value) === JSON.stringify(frontendSvelteFullTextPalette.insert),
	"MCP frontend-svelte-palette should return an executable source-backed mutation");
assertTrue(frontendSvelteTextPaletteItem.apply.arguments.sourceFile ===
	"_flow/frontbuilder/svelte/model/Smoke/src/routes/+page.flow.svelte",
	"MCP frontend-svelte-palette should return a target-relative sourceFile: " +
		JSON.stringify(frontendSvelteTextPaletteItem.apply.arguments.sourceFile));
Packages.org.apache.commons.io.FileUtils.writeStringToFile(frontendPageFile, [
	FLOW_V2_HEADER,
	"<FlowComponent $$id=\"home\" label=\"Home\">",
	"  <Variables>",
	"    <State $$id=\"query\" type=\"string\" value=\"\" />",
	"  </Variables>",
	"  <Events>",
	"    <OnMount $$id=\"restoreRoute\"><Actions>",
	"      <ObjectGet $$id=\"readRouteQuery\" source=\"@route.query\" key=\"q\" defaultValue=\"\" />",
	"      <SetValue $$id=\"restoreQuery\" target=\"local.query\" value=\"@readRouteQuery\" />",
	"    </Actions></OnMount>",
	"  </Events>",
	"  <Structure>",
	"    <Text $$id=\"smokeText\" text=\"Smoke text\" />",
	"    <Button $$id=\"loadFeed\" label=\"Load feed\">",
	"      <Events>",
	"        <OnClick $$id=\"loadFeedClick\">",
	"          <Actions>",
	"            <CallSequence $$id=\"readTarget\" requestable=\".TargetSmoke\" outputSchema={{\"type\":\"object\",\"properties\":{\"target\":{\"type\":\"string\"},\"first\":{\"type\":\"number\"}}}}>",
	"              <Variables />",
	"            </CallSequence>",
	"          </Actions>",
	"        </OnClick>",
	"      </Events>",
		"    </Button>",
		"    <Text $$id=\"targetValue\" text={{\"mode\":\"source\",\"source\":{\"category\":\"requestable\",\"actionId\":\"readTarget\"},\"path\":[{\"kind\":\"property\",\"name\":\"target\"}]}} />",
		"    <Text $$id=\"intuitiveTargetValue\" text=\"@readTarget.target\" />",
		"  </Structure>",
	"</FlowComponent>",
	""
].join("\n"), "UTF-8");
var appProgressFrontend = callTool(1394, "flow-app-progress", {
	project: "target",
	projectDir: targetProjectDir,
	engineSource: frontendEngineSource,
	includeFrontend: true,
	detail: "full"
});
assertTrue(appProgressFrontend.result.result.structuredContent.ok === true &&
	appProgressFrontend.result.result.structuredContent.frontend.structurePath &&
	appProgressFrontend.result.result.structuredContent.frontend.paperboard.routeCount === 1 &&
	appProgressFrontend.result.result.structuredContent.frontend.paperboard.pageCount === 1 &&
	appProgressFrontend.result.result.structuredContent.frontend.timing.sharedProjection === true &&
	appProgressFrontend.result.result.structuredContent.frontend.bindingSuggestions.some(function (suggestion) {
		return suggestion.actionId === "readTarget" && suggestion.leafPaths && suggestion.leafPaths.indexOf("target") !== -1 &&
			suggestion.bindings.some(function (candidate) {
				return candidate.path === "target" && candidate.binding && candidate.binding.mode === "source";
			});
	}) &&
	appProgressFrontend.result.result.structuredContent.frontend.paperboard.actions.some(function (action) {
		return action.id === "readRouteQuery" && action.type === "ObjectGet";
	}) &&
	appProgressFrontend.result.result.structuredContent.frontend.bindingWarnings.length === 0 &&
	appProgressFrontend.result.result.structuredContent.tasks.some(function (task) {
		return task.id === "frontendBindings" && task.done === true;
	}) &&
	!appProgressFrontend.result.result.structuredContent.recommendedCalls.some(function (call) {
		return call.tool === "authoring-palette" || call.tool === "frontend-svelte-palette" || call.tool === "frontend-svelte-tree" ||
			call.tool === "frontend-svelte-action" && call.arguments.actionId === "generate";
	}),
	"MCP flow-app-progress should expose result-relative bindings without speculative tree, palette or generate calls: " +
		JSON.stringify(appProgressFrontend.result.result.structuredContent.frontend));
var appProgressPoc = callTool(13941, "flow-app-progress", {
	project: "target",
	projectDir: targetProjectDir,
	engineSource: frontendEngineSource,
	includeFrontend: true,
	detail: "full",
	mode: "poc"
});
assertTrue(appProgressPoc.result && appProgressPoc.result.result,
	"MCP flow-app-progress POC mode failed: " + JSON.stringify(appProgressPoc));
assertTrue(appProgressPoc.result.result.structuredContent.complete === true &&
	appProgressPoc.result.result.structuredContent.pocReady === true &&
	appProgressPoc.result.result.structuredContent.hardeningComplete === null &&
	appProgressPoc.result.result.structuredContent.tasks.every(function (task) {
		return task.id !== "backendFlow" && task.id !== "mockDebt" && task.id !== "frontendBindings" &&
			task.id !== "frontendStructure" && task.id !== "frontendActions";
	}) &&
	appProgressPoc.result.result.structuredContent.deferredTasks.length === 4 &&
	appProgressPoc.result.result.structuredContent.mocks.checked === false &&
	appProgressPoc.result.result.structuredContent.backend.debt.checked === false &&
	appProgressPoc.result.result.structuredContent.frontend.timing.fastPath === true &&
	appProgressPoc.result.result.structuredContent.proof.structural === true &&
	appProgressPoc.result.result.structuredContent.proof.runtime === false &&
	appProgressPoc.result.result.structuredContent.proof.assetNetworkRequired === true &&
	appProgressPoc.result.result.structuredContent.workflow.maxRepairPasses === 2,
	"MCP flow-app-progress POC mode should stop at a useful preview and defer hardening audits: " +
		JSON.stringify(appProgressPoc.result.result.structuredContent));
var appProgressStructured = callTool(1396, "flow-app-progress", {
	project: "target",
	projectDir: targetProjectDir,
	engineSource: frontendEngineSource,
	includeFrontend: true
});
assertTrue(appProgressStructured.result.result.structuredContent.frontend.bindingWarnings.length === 0 &&
	appProgressStructured.result.result.structuredContent.detail === "compact" &&
	appProgressStructured.result.result.structuredContent.frontend.bindingSuggestions === undefined &&
	appProgressStructured.result.result.structuredContent.frontend.paperboard.blockCount >= 1 &&
	appProgressStructured.result.result.structuredContent.tasks.some(function (task) {
		return task.id === "frontendBindings" && task.done === true;
	}) && appProgressStructured.result.result.structuredContent.backend.debt.unusedFrontendOutputs.indexOf("first") !== -1 &&
	appProgressStructured.result.result.structuredContent.backend.debt.unusedFrontendOutputs.indexOf("target") === -1,
	"MCP flow-app-progress should accept the structured binding produced by its fix: " +
		JSON.stringify({ frontend: appProgressStructured.result.result.structuredContent.frontend,
			debt: appProgressStructured.result.result.structuredContent.backend.debt,
			tasks: appProgressStructured.result.result.structuredContent.tasks }));
var frontendBindingInspect = callTool(1397, "frontend-svelte-tree", {
	project: "target",
	projectDir: targetProjectDir,
	engineSource: frontendEngineSource,
	detail: "inspect",
	focusPath: appProgressFrontend.result.result.structuredContent.frontend.paperboard.dataSources.filter(function (source) {
		return source.id === "targetValue";
	})[0].path,
	property: "text",
	sourceId: ".TargetSmoke",
	maxDepth: 0
});
var inspectedBinding = frontendBindingInspect.result.result.structuredContent.children[0].bindings.text;
assertTrue(inspectedBinding && inspectedBinding.sources.some(function (source) {
	return source.binding && source.binding.mode === "source" && source.mutation && source.mutation.value.mode === "source";
}), "MCP frontend-svelte-tree detail=inspect should expose executable schema-backed binding candidates: " +
		JSON.stringify(frontendBindingInspect));
var targetBindingSchema = {
	type: "object",
	properties: {
		detail: {
			type: "object",
			properties: {
				thumbnail: { type: "string" },
				displayName: { type: "string" },
				topics: { type: "array", items: { type: "string" } },
				releases: {
					type: "array",
					items: {
						type: "object",
						properties: {
							version: { type: "string" },
							assets: {
								type: "array",
								items: { type: "object", properties: { url: { type: "string" } } }
							}
						}
					}
				}
			}
		}
	}
};
Packages.org.apache.commons.io.FileUtils.writeStringToFile(frontendPageFile, [
	FLOW_V2_HEADER,
	"<FlowComponent $$id=\"home\" label=\"Home\">",
	"  <Events>",
	"    <OnMount $$id=\"loadProject\"><Actions>",
	"      <CallSequence $$id=\"readProject\" $$out=\"projectDetail\" requestable=\".TargetSmoke\" outputSchema={" + JSON.stringify(targetBindingSchema) + "}>",
	"        <Variables />",
	"      </CallSequence>",
	"    </Actions></OnMount>",
	"  </Events>",
	"  <Structure>",
	"    <Image $$id=\"projectThumbnail\" src=\"@projectDetail.detail.thumbnail\" alt=\"Project thumbnail\" />",
	"    <Text $$id=\"projectName\" text=\"@projectDetail.detail.displayName\" />",
	"    <Table $$id=\"projectTopics\" source=\"@projectDetail.detail.topics\" />",
	"    <Text $$id=\"releaseVersion\" text=\"@projectDetail.detail.releases[0].version\" />",
	"    <Text $$id=\"releaseAsset\" text=\"@projectDetail.detail.releases[0].assets[0].url\" />",
	"    <Text $$id=\"invalidProjectField\" text=\"@projectDetail.detail.missing\" />",
	"  </Structure>",
	"</FlowComponent>",
	""
].join("\n"), "UTF-8");
var appProgressTargetBinding = callTool(13971, "flow-app-progress", {
	project: "target",
	projectDir: targetProjectDir,
	engineSource: frontendEngineSource,
	includeFrontend: true,
	detail: "full"
});
var targetBindingFrontend = appProgressTargetBinding.result.result.structuredContent.frontend;
var targetBindingSuggestion = targetBindingFrontend.bindingSuggestions.filter(function (suggestion) {
	return suggestion.actionId === "projectDetail";
})[0];
var targetSchemaWarnings = targetBindingFrontend.bindingWarnings.filter(function (warning) {
	return warning.code === "FRONTEND_BINDING_UNKNOWN_SCHEMA_PATH";
});
assertTrue(targetBindingSuggestion && targetBindingSuggestion.executionId === "readProject" &&
	targetBindingSuggestion.example.statusActionId === "readProject" &&
	["detail.thumbnail", "detail.displayName", "detail.topics", "detail.releases[0].version",
		"detail.releases[0].assets[0].url"].every(function (path) {
		return targetBindingSuggestion.sourcePaths.indexOf(path) !== -1;
	}) && targetSchemaWarnings.length === 1 &&
	JSON.stringify(targetSchemaWarnings[0].binding).indexOf("missing") !== -1,
	"MCP flow-app-progress should index CallSequence schemas by target while retaining id for execution state: " +
		JSON.stringify(targetBindingFrontend));
Packages.org.apache.commons.io.FileUtils.writeStringToFile(frontendPageFile, [
	FLOW_V2_HEADER,
	"<FlowComponent $$id=\"home\" label=\"Home\">",
	"  <Structure>",
	"    <Text $$id=\"staticTitle\" text=\"Static title\" />",
	"    <Button $$id=\"loadFeed\" label=\"Load feed\">",
	"      <Events><OnClick $$id=\"loadFeedClick\"><Actions>",
	"        <CallSequence $$id=\"readTarget\" requestable=\".TargetSmoke\"><Variables /></CallSequence>",
	"      </Actions></OnClick></Events>",
	"    </Button>",
	"    <ForEach $$id=\"targetItems\" source={{\"mode\":\"source\",\"source\":{\"category\":\"requestable\",\"actionId\":\"readTarget\"},\"path\":[{\"kind\":\"property\",\"name\":\"target\"}]}} context=\"item\">",
	"      <Children>",
	"        <Image $$id=\"missingImage\" alt=\"Missing source\" />",
	"        <Text $$id=\"missingTitle\" text=\"Placeholder\" />",
	"        <Button $$id=\"missingButton\" label=\"Open item\" />",
	"      </Children>",
	"      <Else />",
	"    </ForEach>",
	"  </Structure>",
	"</FlowComponent>",
	""
].join("\n"), "UTF-8");
var appProgressMissingBindings = callTool(13961, "flow-app-progress", {
	project: "target",
	projectDir: targetProjectDir,
	engineSource: frontendEngineSource,
	includeFrontend: true
});
assertTrue(appProgressMissingBindings.result.result.structuredContent.frontend.bindingWarnings.filter(function (warning) {
	return warning.code === "FRONTEND_BINDING_MISSING";
}).length === 1 &&
	appProgressMissingBindings.result.result.structuredContent.tasks.some(function (task) {
		return task.id === "frontendBindings" && task.done === false;
	}),
	"MCP flow-app-progress should require a missing Image source while accepting intentional literal Text and Button values: " +
		JSON.stringify(appProgressMissingBindings.result.result.structuredContent.frontend));
Packages.org.apache.commons.io.FileUtils.writeStringToFile(frontendPageFile, [
	FLOW_V2_HEADER,
	"<FlowComponent $$id=\"home\" label=\"Home\">",
	"  <Structure>",
	"    <Button $$id=\"loadNews\" label=\"Load news\"><Events><OnClick $$id=\"loadNewsClick\"><Actions>",
	"      <CallSequence $$id=\"readNews\" requestable=\".TargetSmoke\" outputSchema={{\"type\":\"object\",\"properties\":{\"news\":{\"type\":\"array\",\"items\":{\"type\":\"object\",\"properties\":{\"title\":{\"type\":\"string\"},\"description\":{\"type\":\"string\"},\"imageUrl\":{\"type\":\"string\"}}}}}}}><Variables /></CallSequence>",
	"    </Actions></OnClick></Events></Button>",
	"    <ForEach $$id=\"newsList\" context=\"newsItem\"><Children>",
	"      <Card $$id=\"newsCard\"><Children>",
	"        <Image $$id=\"newsImage\" alt=\"News image\" />",
	"        <Text $$id=\"newsTitle\" />",
	"        <Text $$id=\"newsDescription\" />",
	"      </Children></Card>",
	"    </Children></ForEach>",
	"  </Structure>",
	"</FlowComponent>",
	""
].join("\n"), "UTF-8");
var appProgressBindingPlan = callTool(139611, "flow-app-progress", {
	project: "target",
	projectDir: targetProjectDir,
	engineSource: frontendEngineSource,
	includeFrontend: true
});
var composedBindingPlan = appProgressBindingPlan.result.result.structuredContent.frontend.bindingPlan;
// A fix replaces the property path when the tree exposes it, otherwise merges { property: binding } into the node.
function plannedBinding(mutation, property) {
	return mutation.op === "merge" ? mutation.value[property] : mutation.value;
}
var composedMutations = composedBindingPlan && composedBindingPlan.calls[0] ? composedBindingPlan.calls[0].arguments.mutations : [];
assertTrue(composedBindingPlan && composedBindingPlan.fixCount === 4 && composedBindingPlan.callCount === 1 &&
	composedBindingPlan.calls[0].tool === "frontend-svelte-mutate" &&
	composedMutations.length === 4 &&
	plannedBinding(composedMutations[0], "source").source.actionId === "readNews" &&
	plannedBinding(composedMutations[1], "src").source.scopeId === "newsList" &&
	plannedBinding(composedMutations[1], "src").path[0].name === "imageUrl" &&
	plannedBinding(composedMutations[2], "text").path[0].name === "title" &&
	plannedBinding(composedMutations[3], "text").path[0].name === "description" &&
	appProgressBindingPlan.result.result.structuredContent.recommendedCalls.filter(function (call) {
		return call.tool === "frontend-svelte-mutate";
	}).length === 1,
	"MCP flow-app-progress should compose one ordered schema-backed binding batch: " +
		JSON.stringify(appProgressBindingPlan.result.result.structuredContent.frontend));
var appliedBindingPlan = composedBindingPlan.calls[0];
appliedBindingPlan.arguments.projectDir = targetProjectDir;
var appliedBindingPlanResult = callTool(139612, appliedBindingPlan.tool, appliedBindingPlan.arguments);
assertTrue(appliedBindingPlanResult.result.result.structuredContent.ok === true &&
	appliedBindingPlanResult.result.result.structuredContent.mutationCount === 4,
	"MCP composed binding plan should be directly executable: " + JSON.stringify(appliedBindingPlanResult));
var appProgressAfterBindingPlan = callTool(139613, "flow-app-progress", {
	project: "target",
	projectDir: targetProjectDir,
	engineSource: frontendEngineSource,
	includeFrontend: true
});
assertTrue(appProgressAfterBindingPlan.result.result.structuredContent.frontend.bindingWarnings.length === 0,
	"MCP composed binding plan should resolve all unambiguous iterator bindings: " +
		JSON.stringify(appProgressAfterBindingPlan.result.result.structuredContent.frontend));
Packages.org.apache.commons.io.FileUtils.writeStringToFile(frontendPageFile, [
	FLOW_V2_HEADER,
	"<FlowComponent $$id=\"home\" label=\"Home\">",
	"  <Events><OnMount $$id=\"start\"><Actions><UpdateList $$id=\"clearCrumbs\" target=\"breadcrumb\" operation=\"clear\" value={{\"mode\":\"literal\",\"value\":null}} /></Actions></OnMount></Events>",
	"  <Structure>",
	"    <ForEach $$id=\"breadcrumbItems\" source={{\"mode\":\"literal\",\"value\":[]}}><Children><Text $$id=\"crumbLabel\" text=\"Crumb\" /></Children></ForEach>",
	"  </Structure>",
	"</FlowComponent>",
	""
].join("\n"), "UTF-8");
var appProgressLocalList = callTool(139614, "flow-app-progress", {
	project: "target",
	projectDir: targetProjectDir,
	engineSource: frontendEngineSource,
	includeFrontend: true
});
var localListWarning = appProgressLocalList.result.result.structuredContent.frontend.bindingWarnings.filter(function (warning) {
	return warning.code === "FRONTEND_ITERATOR_EMPTY_SOURCE";
})[0];
assertTrue(localListWarning && localListWarning.suggestedBinding &&
	localListWarning.suggestedBinding.source.category === "action" &&
	localListWarning.suggestedBinding.source.actionId === "breadcrumb" &&
	localListWarning.fix && localListWarning.fix.arguments.mutation.value.path.length === 0,
	"MCP flow-app-progress should prefer semantically matched UpdateList state over an unrelated backend array: " +
		JSON.stringify(appProgressLocalList.result.result.structuredContent.frontend));
Packages.org.apache.commons.io.FileUtils.writeStringToFile(frontendPageFile, [
	FLOW_V2_HEADER,
	"<FlowComponent $$id=\"home\" label=\"Home\">",
	"  <Structure>",
	"    <ForEach $$id=\"catalogItems\" source={{\"mode\":\"source\",\"source\":{\"category\":\"action\",\"actionId\":\"breadcrumb\"},\"path\":[]}}>",
	"      <Children><Text $$id=\"itemName\" text={{\"mode\":\"source\",\"source\":{\"category\":\"iteration\",\"scopeId\":\"catalogItems\",\"value\":\"item\"},\"path\":[{\"kind\":\"property\",\"name\":\"name\"}]}} /></Children>",
	"      <Else><Text $$id=\"emptyText\" text=\"No catalog items are available.\" /></Else>",
	"    </ForEach>",
	"  </Structure>",
	"</FlowComponent>",
	""
].join("\n"), "UTF-8");
var appProgressForEachElse = callTool(1396141, "flow-app-progress", {
	project: "target",
	projectDir: targetProjectDir,
	engineSource: frontendEngineSource,
	includeFrontend: true
});
assertTrue(!appProgressForEachElse.result.result.structuredContent.frontend.bindingWarnings.some(function (warning) {
	return String(warning.path || "").indexOf("emptyText") !== -1;
}), "MCP flow-app-progress should not bind static ForEach Else content to the unavailable iterator item: " +
	JSON.stringify(appProgressForEachElse.result.result.structuredContent.frontend));
Packages.org.apache.commons.io.FileUtils.writeStringToFile(frontendPageFile, [
	FLOW_V2_HEADER,
	"<FlowComponent $$id=\"home\" label=\"Home\">",
	"  <Events><OnMount $$id=\"initialize\"><Actions>",
	"    <FullSyncView $$id=\"rootCategories\" database=\"retailstore\" ddoc=\"catalog\" view=\"categories\" />",
	"    <UpdateList $$id=\"clearCrumbs\" target=\"breadcrumb\" operation=\"clear\" value={{\"mode\":\"literal\",\"value\":null}} />",
	"  </Actions></OnMount></Events>",
	"  <Structure>",
	"    <GoBack $$id=\"invalidBack\" fallback=\"/store\" />",
	"  </Structure>",
	"</FlowComponent>",
	""
].join("\n"), "UTF-8");
var appProgressStructure = callTool(139615, "flow-app-progress", {
	project: "target",
	projectDir: targetProjectDir,
	engineSource: frontendEngineSource,
	includeFrontend: true
});
var structureWarnings = appProgressStructure.result.result.structuredContent.frontend.structureWarnings || [];
assertTrue(structureWarnings.some(function (warning) {
	return warning.code === "FRONTEND_ACTION_OUTSIDE_ACTIONS";
}) && structureWarnings.some(function (warning) {
	return warning.code === "FRONTEND_LATE_STATE_INITIALIZATION";
}) && appProgressStructure.result.result.structuredContent.tasks.some(function (task) {
	return task.id === "frontendStructure" && task.done === false;
}), "MCP flow-app-progress should block unsafe action placement and late lifecycle state resets: " +
	JSON.stringify(appProgressStructure.result.result.structuredContent.frontend));
Packages.org.apache.commons.io.FileUtils.writeStringToFile(frontendPageFile, [
	FLOW_V2_HEADER,
	"<FlowComponent $$id=\"home\" label=\"Home\">",
	"  <Variables><State $$id=\"loaded\" type=\"boolean\" value={false} /><State $$id=\"query\" type=\"string\" value=\"\" /></Variables>",
	"  <Events><OnMount $$id=\"initialize\"><Actions>",
	"    <CallSequence $$id=\"loadCatalog\" requestable=\".Catalog\"><Variables /></CallSequence>",
	"    <SetValue $$id=\"markLoaded\" target=\"local.loaded\" value={true} />",
	"    <SetValue $$id=\"resetQuery\" target=\"local.query\" value=\"\" />",
	"  </Actions></OnMount></Events>",
	"  <Structure />",
	"</FlowComponent>",
	""
].join("\n"), "UTF-8");
var appProgressCompletionFlag = callTool(1396151, "flow-app-progress", {
	project: "target",
	projectDir: targetProjectDir,
	engineSource: frontendEngineSource,
	includeFrontend: true
});
var completionWarnings = appProgressCompletionFlag.result.result.structuredContent.frontend.structureWarnings.filter(function (warning) {
	return warning.code === "FRONTEND_LATE_STATE_INITIALIZATION";
});
assertTrue(completionWarnings.length === 1 && /children\[2\]$/.test(String(completionWarnings[0].path || "")),
	"MCP flow-app-progress should reuse projected frontend diagnostics and distinguish completion flags from state resets: " +
		JSON.stringify(appProgressCompletionFlag.result.result.structuredContent.frontend));
Packages.org.apache.commons.io.FileUtils.writeStringToFile(frontendPageFile, [
	FLOW_V2_HEADER,
	"<FlowComponent $$id=\"home\" label=\"Home\">",
	"  <Structure>",
	"    <Button $$id=\"loadCatalog\" label=\"Load catalog\"><Events><OnClick $$id=\"loadCatalogClick\"><Actions>",
	"      <CallSequence $$id=\"loadNews\" requestable=\".LoadNews\" />",
	"    </Actions></OnClick></Events></Button>",
	"  </Structure>",
	"</FlowComponent>",
	""
].join("\n"), "UTF-8");
var appProgressNestedAction = callTool(139616, "flow-app-progress", {
	project: "target",
	projectDir: targetProjectDir,
	engineSource: frontendEngineSource,
	includeFrontend: true
});
assertTrue(!appProgressNestedAction.result.result.structuredContent.frontend.structureWarnings.some(function (warning) {
	return warning.code === "FRONTEND_ACTION_OUTSIDE_ACTIONS";
}), "MCP flow-app-progress should accept actions below a stable Actions path: " +
	JSON.stringify(appProgressNestedAction.result.result.structuredContent.frontend));
Packages.org.apache.commons.io.FileUtils.writeStringToFile(frontendPageFile, [
	FLOW_V2_HEADER,
	"<FlowComponent $$id=\"home\" label=\"Home\">",
	"  <Structure>",
	"    <Button $$id=\"loadCatalog\" label=\"Load catalog\"><Events><OnClick $$id=\"loadCatalogClick\"><Actions>",
	"      <FullSyncView $$id=\"rootCategories\" database=\"retailstore\" ddoc=\"catalog\" view=\"categories\" schemaRequestable=\".retailstore.ReadCategories\"><Variables /></FullSyncView>",
	"    </Actions></OnClick></Events></Button>",
	"    <ForEach $$id=\"categories\" source={{\"mode\":\"literal\",\"value\":[]}} context=\"item\"><Children /></ForEach>",
	"  </Structure>",
	"</FlowComponent>",
	""
].join("\n"), "UTF-8");
var appProgressPendingFullSync = callTool(13962, "flow-app-progress", {
	project: "target",
	projectDir: targetProjectDir,
	engineSource: frontendEngineSource,
	includeFrontend: true
});
var pendingFullSyncWarnings = appProgressPendingFullSync.result.result.structuredContent.frontend.bindingWarnings;
assertTrue(pendingFullSyncWarnings.some(function (warning) {
	return warning.code === "FRONTEND_FULLSYNC_SCHEMA_PENDING" && warning.fix &&
		warning.fix.tool === "frontend-svelte-fullsync-schema" &&
		warning.fix.arguments.actionId === "rootCategories" && warning.fix.arguments.input &&
		warning.fix.arguments.input._use_include_docs === true;
}) && pendingFullSyncWarnings.some(function (warning) {
	return warning.code === "FRONTEND_ITERATOR_EMPTY_SOURCE" && warning.fix &&
		warning.fix.tool === "frontend-svelte-mutate" && warning.suggestedBinding &&
		warning.suggestedBinding.source.category === "fullsync";
	}) && !pendingFullSyncWarnings.some(function (warning) {
		return warning.code === "FRONTEND_FULLSYNC_SCHEMA_LOCATION_MISSING";
	}) && appProgressPendingFullSync.result.result.structuredContent.tasks.some(function (task) {
	return task.id === "frontendBindings" && task.done === false;
}) && appProgressPendingFullSync.result.result.structuredContent.complete === false &&
	appProgressPendingFullSync.result.result.structuredContent.progressPhase === "action-required" &&
	appProgressPendingFullSync.result.result.structuredContent.progress.percent < 100 &&
	pendingFullSyncWarnings.every(function (warning) {
		return !warning.fix || warning.fix.tool !== "frontend-svelte-fullsync-schema" ||
			!!warning.fix.arguments.path || !!warning.fix.arguments.actionId;
	}) && appProgressPendingFullSync.result.result.structuredContent.recommendedCalls.some(function (call) {
		return call.tool === "frontend-svelte-mutate" && call.arguments.mutations &&
			call.arguments.mutations[0].value.source.category === "fullsync";
	}), "MCP flow-app-progress should keep pending FullSync schemas and empty iterators actionable: " +
	JSON.stringify(appProgressPendingFullSync.result.result.structuredContent.frontend));
Packages.org.apache.commons.io.FileUtils.writeStringToFile(frontendPageFile, [
	FLOW_V2_HEADER,
	"<FlowComponent $$id=\"home\" label=\"Home\">",
	"  <Events><OnMount $$id=\"initialize\"><Actions><FullSyncSync $$id=\"syncCatalog\" database=\"retailstore\" mode=\"pull\" /></Actions></OnMount></Events>",
	"  <Structure>",
	"    <Progress $$id=\"syncProgress\" value=\"@syncCatalog.progress.current\" max={100} />",
	"  </Structure>",
	"</FlowComponent>",
	""
].join("\n"), "UTF-8");
var appProgressFullSyncProgress = callTool(139620, "flow-app-progress", {
	project: "target",
	projectDir: targetProjectDir,
	engineSource: frontendEngineSource,
	includeFrontend: true,
	detail: "full"
});
assertTrue(appProgressFullSyncProgress.result.result.structuredContent.frontend.bindingSuggestions.some(function (suggestion) {
	return suggestion.actionId === "syncCatalog" && suggestion.sourcePaths.indexOf("progress.current") !== -1;
}) && !appProgressFullSyncProgress.result.result.structuredContent.frontend.bindingWarnings.some(function (warning) {
	return warning.code === "FRONTEND_BINDING_UNKNOWN_SCHEMA_PATH";
}), "MCP flow-app-progress should expose FullSync replication progress as a bindable schema path: " +
	JSON.stringify(appProgressFullSyncProgress.result.result.structuredContent.frontend));
Packages.org.apache.commons.io.FileUtils.writeStringToFile(frontendPageFile, [
	FLOW_V2_HEADER,
	"<FlowComponent $$id=\"home\" label=\"Home\">",
	"  <Structure>",
	"    <ForEach $$id=\"catalog\" source={{\"mode\":\"literal\",\"value\":[]}} context=\"item\"><Children>",
	"      <Card $$id=\"productCard\"><Children><If $$id=\"isProduct\" test={{\"mode\":\"literal\",\"value\":true}}><Then>",
	"        <Button $$id=\"openProduct\" label=\"Open\"><Events><OnClick $$id=\"openProductClick\"><Actions>",
	"          <FullSyncGet $$id=\"selectedProduct\" database=\"retailstore\" docid={{\"mode\":\"source\",\"source\":{\"category\":\"iteration\",\"scopeId\":\"catalog\",\"value\":\"item\"},\"path\":[{\"kind\":\"property\",\"name\":\"id\"}]}} schemaRequestable=\".retailstore.ReadProduct\" />",
	"        </Actions></OnClick></Events></Button>",
	"      </Then><Else /></If></Children></Card>",
	"    </Children></ForEach>",
	"  </Structure>",
	"</FlowComponent>",
	""
].join("\n"), "UTF-8");
var appProgressDeepFullSync = callTool(139621, "flow-app-progress", {
	project: "target",
	projectDir: targetProjectDir,
	engineSource: frontendEngineSource,
	includeFrontend: true
});
assertTrue(appProgressDeepFullSync.result.result.structuredContent.frontend.bindingWarnings.some(function (warning) {
	return warning.actionId === "selectedProduct" &&
		warning.code === "FRONTEND_FULLSYNC_SCHEMA_INPUT_REQUIRED" &&
		warning.repair && warning.repair.tool === "frontend-svelte-fullsync-schema" &&
		warning.repair.arguments.actionId === "selectedProduct" &&
		warning.repair.needsInput && warning.repair.needsInput.name === "sampleDocId" &&
		warning.repair.needsInput.requestVariable === "_use_docid";
}), "MCP flow-app-progress should discover deeply nested FullSync actions: " +
	JSON.stringify(appProgressDeepFullSync.result.result.structuredContent.frontend));
Packages.org.apache.commons.io.FileUtils.writeStringToFile(frontendPageFile, [
	FLOW_V2_HEADER,
	"<FlowComponent $$id=\"home\" label=\"Home\">",
	"  <Events><OnMount $$id=\"initialize\"><Actions><UpdateNumber $$id=\"quantity\" operation=\"set\" value={1} /></Actions></OnMount></Events>",
	"  <Structure>",
	"    <Text $$id=\"quantityValue\" text={{\"mode\":\"source\",\"source\":{\"category\":\"action\",\"actionId\":\"quantity\"},\"path\":[]}} />",
	"  </Structure>",
	"</FlowComponent>",
	""
].join("\n"), "UTF-8");
var appProgressNumericState = callTool(139622, "flow-app-progress", {
	project: "target",
	projectDir: targetProjectDir,
	engineSource: frontendEngineSource,
	includeFrontend: true,
	detail: "full"
});
assertTrue(appProgressNumericState.result.result.structuredContent.frontend.bindingSuggestions.some(function (suggestion) {
	return suggestion.actionId === "quantity" && suggestion.operation === "state.number";
}) && appProgressNumericState.result.result.structuredContent.frontend.timing.pickerCalls === 0,
	"MCP flow-app-progress should index UpdateNumber state without reopening the picker tree: " +
		JSON.stringify(appProgressNumericState.result.result.structuredContent.frontend.timing));
Packages.org.apache.commons.io.FileUtils.writeStringToFile(frontendPageFile, [
	FLOW_V2_HEADER,
	"<FlowComponent $$id=\"home\" label=\"Home\">",
	"  <Structure>",
	"    <Button $$id=\"loadCatalog\" label=\"Load catalog\"><Events><OnClick $$id=\"loadCatalogClick\"><Actions>",
	"      <FullSyncView $$id=\"rootCategories\" database=\"retailstore\" ddoc=\"catalog\" view=\"categories\" outputSchema={{\"type\":\"object\",\"properties\":{\"rows\":{\"type\":\"array\",\"items\":{\"type\":\"object\",\"properties\":{\"doc\":{\"type\":\"object\",\"properties\":{\"name\":{\"type\":\"string\"},\"imageUrl\":{\"type\":\"string\"}}}}}}}}}><Variables /></FullSyncView>",
	"    </Actions></OnClick></Events></Button>",
	"    <ForEach $$id=\"categories\" source={{\"mode\":\"source\",\"source\":{\"category\":\"fullsync\",\"actionId\":\"rootCategories\",\"operation\":\"view\"},\"path\":[{\"kind\":\"property\",\"name\":\"rows\"}]}} context=\"item\"><Children>",
		"      <Text $$id=\"categoryName\" text={{\"mode\":\"source\",\"source\":{\"category\":\"iteration\",\"scopeId\":\"categories\",\"value\":\"item\"},\"path\":[]}} />",
	"    </Children></ForEach>",
	"  </Structure>",
	"</FlowComponent>",
	""
].join("\n"), "UTF-8");
var appProgressWholeIteration = callTool(13963, "flow-app-progress", {
	project: "target",
	projectDir: targetProjectDir,
	engineSource: frontendEngineSource,
	includeFrontend: true
});
var wholeIterationWarning = appProgressWholeIteration.result.result.structuredContent.frontend.bindingWarnings.filter(function (warning) {
	return warning.code === "FRONTEND_ITERATION_OBJECT_SOURCE";
})[0];
assertTrue(wholeIterationWarning && wholeIterationWarning.fix &&
	wholeIterationWarning.fix.arguments.mutation.value.path[0].name === "doc" &&
	wholeIterationWarning.fix.arguments.mutation.value.path[1].name === "name",
	"MCP flow-app-progress should replace whole iterator object bindings with an exact schema-backed scalar mutation: " +
		JSON.stringify(appProgressWholeIteration.result.result.structuredContent.frontend));
var wholeIterationSource = String(Packages.org.apache.commons.io.FileUtils.readFileToString(frontendPageFile, "UTF-8"));
Packages.org.apache.commons.io.FileUtils.writeStringToFile(frontendPageFile,
		wholeIterationSource.replace('text={{"mode":"source","source":{"category":"iteration","scopeId":"categories","value":"item"},"path":[]}}',
			'text={{"mode":"literal","value":"Category"}}'), "UTF-8");
var appProgressLiteralIteration = callTool(13964, "flow-app-progress", {
	project: "target",
	projectDir: targetProjectDir,
	engineSource: frontendEngineSource,
	includeFrontend: true
});
var literalIterationWarning = appProgressLiteralIteration.result.result.structuredContent.frontend.bindingWarnings.filter(function (warning) {
	return warning.code === "FRONTEND_ITERATION_LITERAL_PLACEHOLDER";
})[0];
assertTrue(literalIterationWarning && literalIterationWarning.fix &&
	literalIterationWarning.fix.arguments.mutation.value.path[0].name === "doc" &&
	literalIterationWarning.fix.arguments.mutation.value.path[1].name === "name",
	"MCP flow-app-progress should replace semantically matched literals inside schema-backed iterators: " +
		JSON.stringify(appProgressLiteralIteration.result.result.structuredContent.frontend));
// Sources are created by the engine recipe of a palette item: its apply is an authoring-mutate
// action whose sourceChanges MCP persists (standalone: written files, no draft).
function createFromPalette(id, parentPath, query, itemId) {
	var palette = callTool(id, "authoring-palette", {
		project: "target",
		projectDir: targetProjectDir,
		engineSource: frontendEngineSource,
		parentPath: parentPath,
		query: query
	}).result.result.structuredContent;
	var item = (palette.items || []).filter(function (candidate) {
		return candidate.id === itemId;
	})[0];
	assertTrue(item && item.apply && item.apply.tool === "authoring-mutate" && item.apply.arguments.action,
		itemId + " did not expose its engine creation action: " + JSON.stringify(palette));
	var args = JSON.parse(JSON.stringify(item.apply.arguments));
	args.projectDir = targetProjectDir;
	args.engineSource = frontendEngineSource;
	var created = callTool(id + 1, "authoring-mutate", args);
	var createdContent = created.result && created.result.result && created.result.result.structuredContent;
	assertTrue(createdContent && createdContent.written === true && createdContent.draft === false &&
		(createdContent.writtenFiles || []).length === 1,
		"MCP did not persist the sourceChanges of " + itemId + ": " + JSON.stringify(created));
	return String(createdContent.writtenFiles[0]);
}
var frontendCreatedSource = createFromPalette(140, "target::frontends.svelte.catalog.target", "Svelte UI block",
	"frontbuilder.svelte.svelteUiBlock");
var frontendCreatedFile = new java.io.File(targetDir, frontendCreatedSource);
var frontendCreatedCode = frontendCreatedFile.isFile()
	? String(Packages.org.apache.commons.io.FileUtils.readFileToString(frontendCreatedFile, "UTF-8")) : "";
assertTrue(/\.flow\.svelte$/.test(frontendCreatedSource) &&
	frontendCreatedCode.indexOf("export const _meta") !== -1 &&
	frontendCreatedCode.indexOf("sourceVersion: 2") !== -1 &&
	frontendCreatedCode.indexOf("runtime: \"flow-svelte\"") !== -1,
	"MCP should create a source-backed Svelte UI block from its Catalog palette recipe: " +
		frontendCreatedSource + "\n" + frontendCreatedCode);
var frontendRouteRoot = new java.io.File(targetDir, "_flow/frontbuilder/svelte/model/Smoke/src/routes");
var headlessSegmentMarker = createFromPalette(1401, "target::frontends.svelte.routes", "Segment",
	"frontbuilder.svelte.routeSegment");
var headlessSegmentTree = callTool(14011, "authoring-tree", {
	project: "target",
	projectDir: targetProjectDir,
	engineSource: frontendEngineSource,
	detail: "compact",
	maxDepth: 5
}).result.result.structuredContent;
var headlessSegmentNode = findCompactNode(headlessSegmentTree, function (node) {
	return node.kind === "frontendRouteSegment";
});
assertTrue(new java.io.File(targetDir, headlessSegmentMarker).isFile() && headlessSegmentNode && headlessSegmentNode.parentPath,
	"MCP headless fixture should create a route segment through its engine recipe: " + JSON.stringify(headlessSegmentTree));
var headlessSourceFile = createFromPalette(1402, headlessSegmentNode.parentPath, "Page", "frontbuilder.svelte.page");
var headlessPageSource = String(Packages.org.apache.commons.io.FileUtils.readFileToString(
	new java.io.File(targetDir, headlessSourceFile), "UTF-8"));
assertTrue(headlessSourceFile.indexOf("_flow/frontbuilder/svelte/model/Smoke/src/routes/") === 0 &&
	/\/\+page\.flow\.svelte$/.test(headlessSourceFile) &&
	headlessPageSource.indexOf("sourceVersion: 2") !== -1 && headlessPageSource.indexOf("$$id=") !== -1,
	"MCP headless fixture should create its canonical v2 page through MCP: " + headlessSourceFile + "\n" + headlessPageSource);
var headlessTree = callTool(14021, "frontend-svelte-tree", {
	project: "target",
	projectDir: targetProjectDir,
	engineSource: frontendEngineSource,
	sourceFile: headlessSourceFile,
	detail: "compact",
	maxDepth: 8
}).result.result.structuredContent;
// The created page lives under the segment: address its slots by the tree paths below it.
function headlessSlotNode(kind) {
	return findCompactNode(headlessTree, function (node) {
		return node.kind === kind && node.parentPath &&
			String(node.path || "").indexOf(String(headlessSegmentNode.path) + ".") === 0;
	});
}
var headlessStructureNode = headlessSlotNode("frontendStructure");
var headlessVariablesNode = headlessSlotNode("frontendActionVariables");
assertTrue(headlessStructureNode && headlessVariablesNode,
	"MCP headless fixture should expose the created page slots: " + JSON.stringify(headlessTree));
var headlessStructurePalette = callTool(1403, "authoring-palette", {
	project: "target",
	projectDir: targetProjectDir,
	engineSource: frontendEngineSource,
	parentPath: headlessStructureNode.parentPath,
	query: "Text"
});
var headlessVariablesPalette = callTool(14031, "authoring-palette", {
	project: "target",
	projectDir: targetProjectDir,
	engineSource: frontendEngineSource,
	parentPath: headlessVariablesNode.parentPath,
	query: "Text"
});
var structurePaletteItems = headlessStructurePalette.result.result.structuredContent.items || [];
var variablesPaletteItems = headlessVariablesPalette.result.result.structuredContent.items || [];
assertTrue(structurePaletteItems.some(function (item) {
	return item.id === "svelte.text" || item.id === "frontbuilder.svelte.text" || item.tag === "Text";
}) && !variablesPaletteItems.some(function (item) {
	return item.id === "svelte.text" || item.id === "frontbuilder.svelte.text" || item.tag === "Text";
}), "MCP contextual palette should derive eligibility from parentPath rather than mixing categories");
var headlessInsertLoop = callTool(1404, "frontend-svelte-mutate", {
	project: "target",
	projectDir: targetProjectDir,
	sourceFile: headlessSourceFile,
	mutation: {
		op: "insert",
		path: "frontAst.slots.structure.children",
		value: {
			id: "componentLoop",
			kind: "each",
			tag: "ForEach",
			source: {
				mode: "literal",
				value: [{ icon: "star", description: "Featured" }]
			},
			context: "item",
			index: "index"
		}
	}
});
assertTrue(headlessInsertLoop.result.result.structuredContent.ok === true &&
	headlessInsertLoop.result.result.structuredContent.written === true,
	"MCP headless fixture should insert the typed ForEach through MCP");
var headlessInsertChildren = callTool(1405, "frontend-svelte-mutate", {
	project: "target",
	projectDir: targetProjectDir,
	sourceFile: headlessSourceFile,
	mutations: [{
		op: "insert",
		path: "frontAst.slots.structure.children[0].slots.children.children",
		value: { id: "componentIcon", kind: "text", tag: "Text", text: { mode: "literal", value: "Icon" } }
	}, {
		op: "insert",
		path: "frontAst.slots.structure.children[0].slots.children.children",
		value: { id: "componentIndex", kind: "text", tag: "Text", text: { mode: "literal", value: "Index" } }
	}, {
		op: "insert",
		path: "frontAst.slots.structure.children[0].slots.children.children",
		value: { id: "componentDescription", kind: "text", tag: "Text", text: { mode: "literal", value: "Description" } }
	}, {
		op: "insert",
		path: "frontAst.slots.structure.children[0].slots.children.children",
		value: { id: "deleteMe", kind: "text", tag: "Text", text: { mode: "literal", value: "Delete me" } }
	}]
});
assertTrue(headlessInsertChildren.result.result.structuredContent.ok === true &&
	headlessInsertChildren.result.result.structuredContent.mutationCount === 4,
	"MCP headless fixture should batch literal authoring mutations");
var headlessEditBindings = callTool(1406, "frontend-svelte-mutate", {
	project: "target",
	projectDir: targetProjectDir,
	sourceFile: headlessSourceFile,
	mutations: [{
		op: "replace",
		path: "frontAst.slots.structure.children[0].slots.children.children[0].props.text",
		value: {
			mode: "source",
			source: { category: "iteration", scopeId: "componentLoop", value: "item" },
			path: [{ kind: "property", name: "icon" }]
		}
	}, {
		op: "replace",
		path: "frontAst.slots.structure.children[0].slots.children.children[1].props.text",
		value: {
			mode: "expression",
			parts: [
				{ kind: "literal", value: "index[" },
				{ kind: "source", source: { category: "iteration", scopeId: "componentLoop", value: "index" }, path: [] },
				{ kind: "literal", value: "]" }
			]
		}
	}, {
		op: "replace",
		path: "frontAst.slots.structure.children[0].slots.children.children[2].props.text",
		value: { mode: "expression", expression: "String(item.description)" }
	}, {
		op: "move",
		from: "frontAst.slots.structure.children[0].slots.children.children[2]",
		path: "frontAst.slots.structure.children[0].slots.children.children",
		index: 0
	}, {
		op: "delete",
		path: "frontAst.slots.structure.children[0].slots.children.children[3]"
	}]
});
assertTrue(headlessEditBindings.result.result.structuredContent.ok === true &&
	headlessEditBindings.result.result.structuredContent.mutationCount === 5,
	"MCP headless fixture should edit Source/Expression, move and delete without filesystem authoring");
// The picker focuses an authoring tree path (not a frontAst mutation path): find the moved Text first.
var headlessInspectTree = callTool(14061, "frontend-svelte-tree", {
	project: "target",
	projectDir: targetProjectDir,
	engineSource: frontendEngineSource,
	sourceFile: headlessSourceFile,
	detail: "inspect",
	maxDepth: 12
}).result.result.structuredContent;
var headlessIconNode = findCompactNode(headlessInspectTree, function (node) {
	return node.id === "componentIcon" || node.name === "componentIcon" || node.summary === "componentIcon" ||
		String(node.path || "").split(".").pop() === "componentIcon";
});
assertTrue(headlessIconNode && headlessIconNode.path,
	"MCP headless fixture should expose the moved Text in the authoring tree: " + JSON.stringify(headlessInspectTree));
var headlessPicker = callTool(1407, "frontend-svelte-tree", {
	project: "target",
	projectDir: targetProjectDir,
	engineSource: frontendEngineSource,
	sourceFile: headlessSourceFile,
	focusPath: headlessIconNode.path,
	property: "text",
	detail: "inspect",
	maxDepth: 4
});
var headlessPickerJson = JSON.stringify(headlessPicker.result.result.structuredContent);
assertTrue(headlessPickerJson.indexOf('"value":"item"') !== -1 &&
	headlessPickerJson.indexOf('"value":"index"') !== -1 &&
	headlessPickerJson.indexOf('"path":"icon"') !== -1 &&
	headlessPickerJson.indexOf('"path":"description"') !== -1 &&
	headlessPickerJson.indexOf('"type":"integer","scalar":true') !== -1,
	"MCP picker should expose typed iteration item fields and the numeric index: " + headlessPickerJson);
var headlessSourceGet = callTool(1408, "code-get", { kind: "source",
	project: "target",
	projectDir: targetProjectDir,
	sourceFile: headlessSourceFile
});
var headlessCanonicalSource = headlessSourceGet.result.result.structuredContent.code || "";
// The canonical formatter writes one JSON member per line.
var headlessCompactSource = headlessCanonicalSource.replace(/\s+/g, "");
assertTrue(headlessCompactSource.indexOf('"parts":[') !== -1 &&
	headlessCompactSource.indexOf('"value":"index["') !== -1 &&
	headlessCompactSource.indexOf('"value":"]"') !== -1 &&
	headlessCanonicalSource.indexOf("deleteMe") === -1 &&
	headlessCanonicalSource.indexOf("String(item.description)") !== -1,
	"MCP headless fixture should round-trip literal, source, expression, move and delete mutations: " + headlessCanonicalSource);
var headlessGenerate = callTool(1409, "frontend-svelte-action", {
	project: "target",
	projectDir: targetProjectDir,
	engineSource: frontendEngineSource,
	sourceFile: headlessSourceFile,
	actionId: "generate"
});
assertTrue(headlessGenerate.result.result.structuredContent.ok === true &&
	headlessGenerate.result.result.structuredContent.details &&
	headlessGenerate.result.result.structuredContent.details.steps.some(function (step) {
		return step.ok === true;
	}), "MCP headless fixture should regenerate Svelte through the public authoring action: " +
	JSON.stringify(headlessGenerate.result.result.structuredContent));
// Route folders and pages are created by engine recipes (authoring-headless covers that path);
// this fixture writes the resulting v2 sources to check cache invalidation and the page contract.
var frontendDetailDir = new java.io.File(frontendRouteRoot, "[projectId]");
Packages.org.apache.commons.io.FileUtils.writeStringToFile(new java.io.File(frontendDetailDir, ".flow-route.json"),
	"{\n  \"kind\": \"segment\"\n}\n", "UTF-8");
var frontendDetailPageFile = new java.io.File(frontendDetailDir, "+page.flow.svelte");
Packages.org.apache.commons.io.FileUtils.writeStringToFile(frontendDetailPageFile, [
	"<script module>",
	"  export const _flow = { sourceVersion: 2, page: { id: \"projectDetail\", title: \"Project detail\" } };",
	"</script>",
	"",
	"<FlowComponent $$id=\"projectDetail\" label=\"Project detail\">",
	"  <Events>",
	"    <OnMount $$id=\"projectMount\"><Actions>",
	"      <CallSequence $$id=\"loadProject\" $$out=\"projectDetailData\" requestable=\".TargetSmoke\"><Variables /></CallSequence>",
	"    </Actions></OnMount>",
	"  </Events>",
	"  <Structure>",
	"    <Text $$id=\"projectId\" text=\"@route.params.projectId\" />",
	"    <Text $$id=\"projectName\" text=\"@projectDetailData.target\" />",
	"  </Structure>",
	"</FlowComponent>",
	""
].join("\n"), "UTF-8");
var frontendTreeAfterRouteCreation = callTool(13931, "frontend-svelte-tree", {
	projectDir: targetProjectDir,
	engineSource: frontendEngineSource,
	detail: "compact",
	maxDepth: 10
});
assertTrue(findCompactNode(frontendTreeAfterRouteCreation.result.result.structuredContent, function (node) {
		return node.kind === "frontendRouteSegment" && node.summary === "[projectId]";
}) !== null,
	"MCP frontend document cache should invalidate when a sibling route is created: " +
		JSON.stringify(frontendTreeAfterRouteCreation.result.result.structuredContent));
var targetEngineFile = new java.io.File(targetDir, "_flow/engine.yaml");
targetEngineFile.getParentFile().mkdirs();
Packages.org.apache.commons.io.FileUtils.writeStringToFile(targetEngineFile, frontendEngineSource, "UTF-8");
var frontendSourceGet = callTool(1381, "code-get", { kind: "source",
	projectDir: targetProjectDir,
	sourceFile: "_flow/frontbuilder/svelte/model/Smoke/src/routes/+page.flow.svelte"
});
var frontendSourceBlocks = callTool(138101, "code-get", { kind: "source",
	projectDir: targetProjectDir,
	sourceFile: "_flow/frontbuilder/svelte/model/Smoke/src/routes/+page.flow.svelte",
	contractBlocks: ["Text", "Image", "ForEach", "PageShell", "Interval", "If", "Navigate"]
});
var frontendBlockDetails = frontendSourceBlocks.result.result.structuredContent.authoringContract.blocks;
var frontendSourceRevision = frontendSourceGet.result.result.structuredContent.revision;
assertTrue(frontendSourceGet.result.result.structuredContent.ok === true &&
	frontendSourceGet.result.result.structuredContent.code.indexOf("<FlowComponent") !== -1 &&
	frontendSourceRevision &&
	frontendSourceGet.result.result.structuredContent.authoringContract &&
	frontendSourceGet.result.result.structuredContent.authoringContract.version === 2 &&
	frontendSourceGet.result.result.structuredContent.authoringContract.pages.some(function (page) {
		return page.id === "home" && page.path === "/";
	}) &&
	frontendSourceGet.result.result.structuredContent.authoringContract.pages.some(function (page) {
		return page.id === "projectDetail" && page.path === "/[projectId]" &&
			page.parameters.length === 1 && page.parameters[0].name === "projectId";
	}) &&
	frontendSourceGet.result.result.structuredContent.authoringContract.navigation.readParameter === "@route.params.id" &&
	frontendBlockDetails.some(function (block) {
		return block.tag === "Text" && String(block.properties.text).indexOf("literal") !== -1;
	}) && frontendBlockDetails.some(function (block) {
		return block.tag === "Image" && block.properties.alt &&
			String(block.properties.alt).indexOf("source") !== -1;
	}) && frontendBlockDetails.some(function (block) {
		return block.tag === "ForEach" && block.slots.indexOf("Children") !== -1 &&
			block.slots.indexOf("default") === -1;
	}) && frontendBlockDetails.some(function (block) {
		return block.tag === "PageShell" && block.properties["class"] &&
			String(block.properties["class"]).indexOf("literal") !== -1;
	}) && frontendBlockDetails.some(function (block) {
		return block.tag === "Interval" && block.properties.milliseconds &&
			block.slots.indexOf("Actions") !== -1;
	}) && frontendBlockDetails.some(function (block) {
		return block.tag === "If" && block.slots.indexOf("Then") !== -1 && block.slots.indexOf("Else") !== -1;
	}) && frontendBlockDetails.some(function (block) {
		return block.tag === "Navigate" && block.properties.page &&
			block.slots.indexOf("Params") !== -1 && block.slots.indexOf("Query") !== -1;
	}) && ["date.now", "date.format", "duration.format", "number.add", "number.subtract", "number.choose"].every(function (id) {
		return frontendSourceGet.result.result.structuredContent.authoringContract.portableBlocks.some(function (block) {
			return block.id === id && block.tag;
		});
	}),
	"MCP frontend-svelte-code-get should return source, revision and a compact canonical authoring contract; portable=" +
		JSON.stringify(frontendSourceGet.result.result.structuredContent.authoringContract.portableBlocks));
var frontendRootSourceCheck = callTool(13811, "code-check", { kind: "source",
	projectDir: targetProjectDir,
	sourceFile: frontendSourceGet.result.result.structuredContent.sourceFile,
	code: callTool(138111, "code-get", { kind: "source",
		projectDir: targetProjectDir,
		sourceFile: frontendSourceGet.result.result.structuredContent.sourceFile,
		startLine: 1,
		endLine: 100
	}).result.result.structuredContent.code
});
var frontendDetailSourceGet = callTool(13812, "code-get", { kind: "source",
	projectDir: targetProjectDir,
	sourceFile: "_flow/frontbuilder/svelte/model/Smoke/src/routes/[projectId]/+page.flow.svelte",
	startLine: 1,
	endLine: 100
});
var frontendDetailSourceCheck = callTool(13813, "code-check", { kind: "source",
	projectDir: targetProjectDir,
	sourceFile: frontendDetailSourceGet.result.result.structuredContent.sourceFile,
	code: frontendDetailSourceGet.result.result.structuredContent.code
});
assertTrue(frontendRootSourceCheck.result.result.structuredContent.ok === true &&
	frontendDetailSourceGet.result.result.structuredContent.ok === true &&
	frontendDetailSourceCheck.result.result.structuredContent.ok === true,
	"MCP frontend source get/check should accept unchanged root and dynamic route sources: root=" +
		JSON.stringify(frontendRootSourceCheck) + " dynamic=" + JSON.stringify(frontendDetailSourceCheck));
var appProgressMultiPage = callTool(13932, "flow-app-progress", {
	project: "target",
	projectDir: targetProjectDir,
	qname: "TargetSmoke",
	engineSource: frontendEngineSource,
	includeFrontend: true,
	mode: "hardening",
	detail: "full"
});
var multiPageFrontend = appProgressMultiPage.result.result.structuredContent.frontend;
// Root page, the recipe-created segment page and the dynamic [projectId] page.
assertTrue(multiPageFrontend.hasRoutes === true &&
	multiPageFrontend.paperboard.pageCount === 3 &&
	multiPageFrontend.paperboard.blocks.some(function (block) {
		return block.id === "projectName" && block.source && block.source.mode === "source" &&
			block.source.source.actionId === ".TargetSmoke" &&
			block.source.path.length === 1 && block.source.path[0].name === "target";
	}) && multiPageFrontend.paperboard.actions.some(function (action) {
		return action.id === "loadProject" && action.target === "projectDetailData" &&
			action.requestable === ".TargetSmoke";
	}) && multiPageFrontend.paperboard.dataSources.some(function (binding) {
		return binding.id === "projectId" && binding.source && binding.source.mode === "source" &&
			binding.source.source.category === "route" && binding.source.path.length === 2 &&
			binding.source.path[0].name === "params" && binding.source.path[1].name === "projectId";
	}) && !multiPageFrontend.bindingWarnings.some(function (warning) {
		return warning.code === "FRONTEND_BINDING_LEGACY_STRING" && warning.path === "frontends.svelte.source";
	}), "MCP flow-app-progress should summarize the complete multipage FrontAst projection: " +
		JSON.stringify(multiPageFrontend));
var frontendSourceInvalid = callTool(1382, "code-check", { kind: "source",
	projectDir: targetProjectDir,
	code: [
		FLOW_V2_HEADER,
		"<FlowComponent $$id=\"home\" label=\"Home\">",
		"  <Structure>",
		"    <Text $$id=\"duplicate\" text=\"One\" />",
		"    <Text $$id=\"duplicate\" text=\"Two\" />",
		"  </Structure>",
		"</FlowComponent>"
	].join("\n")
});
assertTrue(frontendSourceInvalid.result.result.structuredContent.ok === false &&
	frontendSourceInvalid.result.result.structuredContent.diagnostics.some(function (diagnostic) {
		return diagnostic.code === "FRONTEND_DUPLICATE_ID";
	}), "MCP frontend-svelte-code-check should diagnose duplicate low-code ids");
var frontendSourceCanonicalIds = callTool(13819, "code-check", { kind: "source",
	projectDir: targetProjectDir,
	code: [
		FLOW_V2_HEADER,
		"<FlowComponent $$id=\"home\" label=\"Home\">",
		"  <Structure>",
		"    <PageShell $$id=\"shell\"><Children>",
		"      <Card $$id=\"card\"><Children>",
		"        <Text $$id=\"title\" source=\"1\" format=\"number\" />",
		"        <Image $$id=\"image\" source=\"/ready.png\" alt=\"Ready\" />",
		"      </Children></Card>",
		"    </Children></PageShell>",
		"  </Structure>",
		"</FlowComponent>"
	].join("\n")
});
assertTrue(!frontendSourceCanonicalIds.result.result.structuredContent.diagnostics.some(function (diagnostic) {
	return diagnostic.code === "FRONTEND_PROPERTY_UNKNOWN" &&
		(diagnostic.property === "id" || diagnostic.property === "source" || diagnostic.property === "format");
}), "MCP frontend-svelte-code-check should accept canonical and hidden authoring properties: " +
	JSON.stringify(frontendSourceCanonicalIds.result.result.structuredContent));
var frontendSourceMemberExpressions = callTool(138195, "code-check", { kind: "source",
	projectDir: targetProjectDir,
	code: [
		FLOW_V2_HEADER,
		"<FlowComponent $$id=\"home\" label=\"Home\">",
		"  <Variables>",
		"    <State $$id=\"activeTab\" type=\"string\" value=\"overview\" />",
		"    <Derived $$id=\"isOverview\" type=\"boolean\" value={local.activeTab === \"overview\"} />",
		"  </Variables>",
		"  <Structure>",
		"    <If $$id=\"overview\" test={local.activeTab === \"overview\"}><Then><Text $$id=\"title\" text=\"Overview\" /></Then><Else /></If>",
		"  </Structure>",
		"</FlowComponent>"
	].join("\n")
});
assertTrue(!frontendSourceMemberExpressions.result.result.structuredContent.diagnostics.some(function (diagnostic) {
	return diagnostic.code === "FRONTEND_PROPERTY_UNKNOWN" && diagnostic.property === "activeTab";
}), "MCP frontend-svelte-code-check should not read member expressions as authored properties: " +
	JSON.stringify(frontendSourceMemberExpressions.result.result.structuredContent));
var frontendSourceUnknownProperty = callTool(13820, "code-check", { kind: "source",
	projectDir: targetProjectDir,
	code: [
		FLOW_V2_HEADER,
		"<FlowComponent $$id=\"home\" label=\"Home\">",
		"  <Structure>",
		"    <Status $$id=\"status\" actionId=\"load\" loadingLabel=\"Loading\" successLabel=\"Done\" />",
		"  </Structure>",
		"</FlowComponent>"
	].join("\n")
});
assertTrue(frontendSourceUnknownProperty.result.result.structuredContent.ok === false &&
	frontendSourceUnknownProperty.result.result.structuredContent.diagnostics.filter(function (diagnostic) {
		return diagnostic.code === "FRONTEND_PROPERTY_UNKNOWN" &&
			(diagnostic.property === "loadingLabel" || diagnostic.property === "successLabel") &&
			diagnostic.acceptedProperties.indexOf("loadingText") !== -1 &&
			diagnostic.acceptedProperties.indexOf("successText") !== -1;
	}).length === 2,
	"MCP frontend-svelte-code-check should reject unknown catalog properties with accepted alternatives: " +
		JSON.stringify(frontendSourceUnknownProperty.result.result.structuredContent));
var frontendSourceUnknownVariableProperty = callTool(13821, "code-check", { kind: "source",
	projectDir: targetProjectDir,
	code: [
		FLOW_V2_HEADER,
		"<FlowComponent $$id=\"home\" label=\"Home\">",
		"  <Events><OnMount $$id=\"load\"><Actions>",
		"    <CallSequence $$id=\"read\" requestable=\".TargetSmoke\"><Variables>",
		"      <Variable name=\"target\" source=\"@event.value\" />",
		"    </Variables></CallSequence>",
		"  </Actions></OnMount></Events>",
		"  <Structure />",
		"</FlowComponent>"
	].join("\n")
});
assertTrue(frontendSourceUnknownVariableProperty.result.result.structuredContent.ok === false &&
	frontendSourceUnknownVariableProperty.result.result.structuredContent.diagnostics.some(function (diagnostic) {
		return diagnostic.code === "FRONTEND_PROPERTY_UNKNOWN" && diagnostic.property === "source" &&
			diagnostic.acceptedProperties.indexOf("value") !== -1;
	}), "MCP frontend-svelte-code-check should reject Variable source and expose canonical value: " +
		JSON.stringify(frontendSourceUnknownVariableProperty.result.result.structuredContent));
var frontendSourceUnknownBlock = callTool(13822, "code-check", { kind: "source",
	projectDir: targetProjectDir,
	code: [
		FLOW_V2_HEADER,
		"<FlowComponent $$id=\"home\" label=\"Home\">",
		"  <Events><OnMount $$id=\"load\"><Actions>",
		"    <TextTrm $$id=\"trim\" />",
		"  </Actions></OnMount></Events>",
		"  <Structure />",
		"</FlowComponent>"
	].join("\n")
});
assertTrue(frontendSourceUnknownBlock.result.result.structuredContent.ok === false &&
	frontendSourceUnknownBlock.result.result.structuredContent.diagnostics.some(function (diagnostic) {
		return diagnostic.code === "FRONTEND_BLOCK_UNKNOWN" &&
			diagnostic.candidates[0].tag === "TextTrim" &&
			diagnostic.create.tool === "flow-block-mock" &&
			diagnostic.create.arguments.targets[0] === "frontend";
	}), "MCP frontend-svelte-code-check should suggest a palette block or explicit frontend mock: " +
		JSON.stringify(frontendSourceUnknownBlock.result.result.structuredContent));
var frontendDisplayModeLegacyClass = callTool(13823, "code-check", { kind: "source",
	projectDir: targetProjectDir,
	code: [
		FLOW_V2_HEADER,
		"<FlowComponent $$id=\"home\" label=\"Home\">",
		"  <Structure><DisplayModeControl $$id=\"mode\" class=\"theme-switch\" /></Structure>",
		"</FlowComponent>"
	].join("\n")
});
assertTrue(frontendDisplayModeLegacyClass.result.result.structuredContent.diagnostics.some(function (diagnostic) {
	return diagnostic.code === "FLOW_DISPLAY_MODE_LEGACY_CLASS";
}), "MCP frontend-svelte-code-check should reject legacy wrapper styling on the standard display-mode control");
var frontendPersistedSource = String(Packages.org.apache.commons.io.FileUtils.readFileToString(frontendPageFile, "UTF-8"));
Packages.org.apache.commons.io.FileUtils.writeStringToFile(frontendPageFile, [
	FLOW_V2_HEADER,
	"<FlowComponent $$id=\"broken\" label=\"Broken\">",
	"  <Structure>",
	"    <If $$id=\"brokenIf\" test={{{\"mode\":\"source\"}}} />",
	"  </Structure>",
	"</FlowComponent>"
].join("\n"), "UTF-8");
var frontendSourceRecoveryCheck = callTool(13821, "code-check", { kind: "source",
	projectDir: targetProjectDir,
	code: [
		FLOW_V2_HEADER,
		"<FlowComponent $$id=\"home\" label=\"Recovered\">",
		"  <Structure />",
		"</FlowComponent>",
		""
	].join("\n")
});
assertTrue(frontendSourceRecoveryCheck.result.result.structuredContent.ok === true,
	"MCP frontend-svelte-code-check should validate the supplied draft instead of a persisted invalid source");
Packages.org.apache.commons.io.FileUtils.writeStringToFile(frontendPageFile, frontendPersistedSource, "UTF-8");
var frontendSetCode = [
	FLOW_V2_HEADER,
	"<FlowComponent $$id=\"home\" label=\"Home source\">",
	"  <Structure>",
	"  </Structure>",
	"</FlowComponent>",
	""
].join("\n");
var frontendSourceSet = callTool(1383, "code-set", { kind: "source",
	projectDir: targetProjectDir,
	revision: frontendSourceRevision,
	code: frontendSetCode
});
var frontendSourceSetRevision = frontendSourceSet.result.result.structuredContent.revision;
assertTrue(frontendSourceSet.result.result.structuredContent.written === true &&
	frontendSourceSetRevision !== frontendSourceRevision &&
	frontendSourceSet.result.result.structuredContent.code === undefined &&
	frontendSourceSet.result.result.structuredContent.sourceChars > 0,
	"MCP frontend-svelte-code-set should persist source and return a compact response");
var frontendSourcePatch = callTool(1384, "code-patch", { kind: "source",
	projectDir: targetProjectDir,
	revision: frontendSourceSetRevision,
	codepatch: [
		"--- a/+page.flow.svelte",
		"+++ b/+page.flow.svelte",
		"@@ -5,4 +5,4 @@",
		"-<FlowComponent $$id=\"home\" label=\"Home source\">",
		"+<FlowComponent $$id=\"home\" label=\"Home patched\">",
		"   <Structure>",
		"   </Structure>",
		" </FlowComponent>"
	].join("\n")
});
var frontendSourceAfterPatch = callTool(13841, "code-get", { kind: "source",
	projectDir: targetProjectDir
});
assertTrue(frontendSourcePatch.result.result.structuredContent.written === true &&
	frontendSourcePatch.result.result.structuredContent.code === undefined &&
	frontendSourcePatch.result.result.structuredContent.sourceChars > 0 &&
	frontendSourceAfterPatch.result.result.structuredContent.code.indexOf("Home patched") !== -1,
	"MCP frontend-svelte-code-patch should persist a unified patch and omit source by default");
var frontendSourceRange = callTool(13842, "code-get", {
	projectDir: targetProjectDir,
	kind: "source",
	sourceFile: frontendSourceAfterPatch.result.result.structuredContent.sourceFile,
	revision: frontendSourceAfterPatch.result.result.structuredContent.revision,
	startLine: 1,
	endLine: 2
});
assertTrue(frontendSourceRange.result.result.structuredContent.ok === true &&
	frontendSourceRange.result.result.structuredContent.startLine === 1 &&
	frontendSourceRange.result.result.structuredContent.endLine === 2 &&
	frontendSourceRange.result.result.structuredContent.totalLines >= 4 &&
	frontendSourceRange.result.result.structuredContent.partial === true &&
	frontendSourceRange.result.result.structuredContent.code.split("\n").length === 2 &&
	frontendSourceRange.result.result.structuredContent.authoringContract === undefined,
	"MCP code-get should return a revision-checked bounded canonical source range");
var frontendSourceRangeStale = callTool(13843, "code-get", {
	projectDir: targetProjectDir,
	kind: "source",
	sourceFile: frontendSourceAfterPatch.result.result.structuredContent.sourceFile,
	revision: "stale-revision",
	startLine: 1,
	endLine: 2
});
assertTrue(frontendSourceRangeStale.result.result.structuredContent.error &&
	frontendSourceRangeStale.result.result.structuredContent.error.code === "FRONTEND_SOURCE_STALE_REVISION",
	"MCP ranged code-get should reject stale source context");
var frontendSourceRangeInvalid = callTool(13844, "code-get", {
	projectDir: targetProjectDir,
	kind: "source",
	sourceFile: frontendSourceAfterPatch.result.result.structuredContent.sourceFile,
	startLine: 0,
	endLine: 2
});
assertTrue(frontendSourceRangeInvalid.result.result.structuredContent.error &&
	frontendSourceRangeInvalid.result.result.structuredContent.error.code === "FRONTEND_SOURCE_RANGE_INVALID",
	"MCP ranged code-get should reject invalid one-based bounds");
var frontendSourceStale = callTool(1385, "code-set", { kind: "source",
	projectDir: targetProjectDir,
	revision: frontendSourceRevision,
	code: frontendSetCode
});
assertTrue(frontendSourceStale.result.result.structuredContent.error,
	"MCP frontend-svelte-code-set should reject a stale revision");
var frontendSourceImplicit = callTool(1386, "code-get", { kind: "source",
	projectDir: targetProjectDir
});
var frontendStarterTags = frontendSourceImplicit.result.result.structuredContent.authoringContract.availableBlocks;
assertTrue(frontendSourceImplicit.result.result.structuredContent.ok === true &&
	frontendSourceImplicit.result.result.structuredContent.sourceFile === "_flow/frontbuilder/svelte/model/Smoke/src/routes/+page.flow.svelte" &&
	frontendSourceImplicit.result.result.structuredContent.authoringContract.root.tag === "FlowComponent" &&
	frontendSourceImplicit.result.result.structuredContent.authoringContract.root.properties.class === undefined &&
	frontendSourceImplicit.result.result.structuredContent.authoringContract.root.slots.join(",") === "Variables,Events,Structure" &&
	frontendSourceImplicit.result.result.structuredContent.authoringContract.valueSyntax.local === 'property="@local.name"' &&
	["State", "Derived", "DerivedBy", "OnMount", "OnDestroy", "Effect", "PreEffect",
		"Interval", "Timeout", "SetValue", "UpdateList", "UpdateNumber"].every(function (tag) {
		return frontendStarterTags.indexOf(tag) !== -1;
	}) &&
	frontendSourceImplicit.result.result.structuredContent.authoringContract.sources.applicationTheme ===
		"_flow/frontbuilder/svelte/model/Smoke/src/theme.flow.css" &&
	frontendSourceImplicit.result.result.structuredContent.authoringContract.sources.applicationStyles ===
		"_flow/frontbuilder/svelte/model/Smoke/src/app.flow.css",
	"MCP frontend-svelte-code-get should expose reactive state, lifecycle, action and visual root contracts");
var frontendCssRelative = "_flow/frontbuilder/svelte/model/Smoke/src/app.flow.css";
var frontendCssMissing = callTool(13861, "code-get", { kind: "source",
	projectDir: targetProjectDir,
	sourceFile: frontendCssRelative
});
assertTrue(frontendCssMissing.result.result.structuredContent.ok === true &&
	frontendCssMissing.result.result.structuredContent.exists === false &&
	frontendCssMissing.result.result.structuredContent.code === "" &&
	frontendCssMissing.result.result.structuredContent.revision === null,
	"MCP frontend-svelte-code-get should describe a missing canonical app stylesheet without failing");
var frontendCssSet = callTool(1387, "code-set", { kind: "source",
	projectDir: targetProjectDir,
	sourceFile: frontendCssRelative,
	code: ".clock-shell {\n  background: linear-gradient(#052e16, #4ade80);\n}\n"
});
var frontendCssRevision = frontendCssSet.result.result.structuredContent.revision;
var frontendCssGet = callTool(1388, "code-get", { kind: "source",
	projectDir: targetProjectDir,
	sourceFile: frontendCssRelative
});
assertTrue(frontendCssSet.result.result.structuredContent.written === true &&
	frontendCssRevision &&
	frontendCssGet.result.result.structuredContent.exists === true &&
	frontendCssGet.result.result.structuredContent.code.indexOf(".clock-shell") !== -1 &&
	frontendCssGet.result.result.structuredContent.authoringContract === undefined,
	"MCP frontend-svelte-code tools should revision-write and read the source-backed app stylesheet");
var frontendCssInvalid = callTool(1389, "code-check", { kind: "source",
	projectDir: targetProjectDir,
	sourceFile: frontendCssRelative,
	code: ".clock-shell { color: white;\n"
});
assertTrue(frontendCssInvalid.result.result.structuredContent.ok === false &&
	frontendCssInvalid.result.result.structuredContent.diagnostics.some(function (diagnostic) {
		return diagnostic.code === "FRONTEND_CSS_UNBALANCED_BLOCK";
	}), "MCP frontend-svelte-code-check should reject structurally invalid app CSS");
var frontendCssLiteralTheme = callTool(13889, "code-check", { kind: "source",
	projectDir: targetProjectDir,
	sourceFile: frontendCssRelative,
	code: ".shell { color: #111827; background: #f8fafc; border-color: #cbd5e1; box-shadow: 0 0 1rem rgb(15 23 42 / .2); }\n" +
		".action { color: #ffffff; background: #4f46e5; }\n"
});
assertTrue(frontendCssLiteralTheme.result.result.structuredContent.ok === true &&
	frontendCssLiteralTheme.result.result.structuredContent.warningCount === 1 &&
	frontendCssLiteralTheme.result.result.structuredContent.diagnostics.some(function (diagnostic) {
		return diagnostic.code === "FLOW_THEME_TOKENS_UNUSED";
	}), "MCP frontend-svelte-code-check should warn when application colors bypass Flow theme tokens");
var frontendCssSemanticTheme = callTool(138891, "code-check", { kind: "source",
	projectDir: targetProjectDir,
	sourceFile: frontendCssRelative,
	code: ".shell { color: var(--flow-color-text); background: var(--flow-color-background); }\n"
});
assertTrue(frontendCssSemanticTheme.result.result.structuredContent.ok === true &&
	frontendCssSemanticTheme.result.result.structuredContent.warningCount === 0,
	"MCP frontend-svelte-code-check should accept application CSS consuming Flow theme tokens");
var frontendCssPrivateTheme = callTool(138892, "code-check", { kind: "source",
	projectDir: targetProjectDir,
	sourceFile: frontendCssRelative,
	code: ".shell { color: var(--crm-text); background: var(--crm-background); border-color: var(--crm-border); }\n" +
		".card { color: var(--crm-secondary-text); background: var(--crm-surface); }\n"
});
assertTrue(frontendCssPrivateTheme.result.result.structuredContent.ok === true &&
	frontendCssPrivateTheme.result.result.structuredContent.diagnostics.some(function (diagnostic) {
		return diagnostic.code === "FLOW_THEME_PRIVATE_TOKENS";
	}), "MCP frontend-svelte-code-check should warn when private semantic variables isolate the app from standard Flow theme tokens");
var unifiedFrontendCssRg = callTool(13890, "code-rg", {
	projectDir: targetProjectDir,
	sourceFile: frontendCssRelative,
	pattern: "linear-gradient",
	context: 0,
	limit: 10
});
assertTrue(unifiedFrontendCssRg.result.result.structuredContent.totalTargets === 1 &&
	unifiedFrontendCssRg.result.result.structuredContent.matchedTargets === 1 &&
	unifiedFrontendCssRg.result.result.structuredContent.matchCount === 1 &&
	unifiedFrontendCssRg.result.result.structuredContent.extracts[0].sourceFile === frontendCssRelative,
	"Unified code-rg should search a canonical app.flow.css source explicitly");

var frontendThemeRelative = "_flow/frontbuilder/svelte/model/Smoke/src/theme.flow.css";
var frontendThemeMissing = callTool(138901, "code-get", {
	projectDir: targetProjectDir,
	sourceFile: frontendThemeRelative
});
var frontendThemeInvalid = callTool(138902, "code-check", {
	projectDir: targetProjectDir,
	sourceFile: frontendThemeRelative,
	code: ":root { --flow-color-primary: #075985; }\n"
});
var frontendThemeCode = [
	"@layer flow.theme {",
	"  :root {",
	"    --flow-color-primary: #075985;",
	"    --flow-gap-small: 0.5rem;",
	"  }",
	"  @media (min-width: 64rem) {",
	"    :root { --flow-gap-small: 0.75rem; }",
	"  }",
	"}",
	""
].join("\n");
var frontendThemeCheck = callTool(138903, "code-check", {
	projectDir: targetProjectDir,
	sourceFile: frontendThemeRelative,
	code: frontendThemeCode
});
var frontendThemeSet = callTool(138904, "code-set", {
	projectDir: targetProjectDir,
	sourceFile: frontendThemeRelative,
	code: frontendThemeCode
});
var frontendThemeTree = callTool(1389041, "authoring-tree", {
	projectDir: targetProjectDir,
	engineSource: frontendEngineSource,
	surface: "frontend",
	builder: "svelte",
	detail: "inspect",
	maxDepth: 8
});
assertTrue(findCompactNode(frontendThemeTree.result.result.structuredContent, function (node) {
	return node.kind === "frontendBlockCatalog" || node.path === "catalog";
}) === null, "MCP authoring-tree should omit eager catalogs by default");
var frontendThemeNode = findCompactNode(frontendThemeTree.result.result.structuredContent, function (node) {
	return node.kind === "frontendThemeSource";
});
var frontendThemeValueNode = findCompactNode(frontendThemeNode, function (node) {
	return node.kind === "frontendThemeTokenValue" && node.summary === "(min-width: 64rem)";
});
var frontendThemeMutation = callTool(1389042, "authoring-mutate", {
	projectDir: targetProjectDir,
	engineSource: frontendEngineSource,
	surface: "frontend",
	builder: "svelte",
	sourceFile: frontendThemeRelative,
	mutation: {
		op: "replace",
		path: "theme.tokens[1].values[1].props.value",
		value: "1rem"
	}
});
var frontendThemeGet = callTool(138905, "code-get", {
	projectDir: targetProjectDir,
	sourceFile: frontendThemeRelative
});
var frontendThemeRg = callTool(138906, "code-rg", {
	projectDir: targetProjectDir,
	sourceFile: frontendThemeRelative,
	pattern: "--flow-gap-small",
	context: 0,
	limit: 10
});
assertTrue(frontendThemeMissing.result.result.structuredContent.exists === false &&
	frontendThemeInvalid.result.result.structuredContent.ok === false &&
	frontendThemeInvalid.result.result.structuredContent.diagnostics.some(function (diagnostic) {
		return diagnostic.code === "FLOW_THEME_LAYER_REQUIRED";
	}) &&
	frontendThemeCheck.result.result.structuredContent.ok === true &&
	frontendThemeSet.result.result.structuredContent.written === true &&
	frontendThemeNode !== null &&
	frontendThemeValueNode !== null &&
	frontendThemeMutation.result.result.structuredContent.written === true &&
	frontendThemeGet.result.result.structuredContent.code.indexOf("@layer flow.theme") !== -1 &&
	frontendThemeGet.result.result.structuredContent.code.indexOf("--flow-gap-small: 1rem") !== -1 &&
	frontendThemeRg.result.result.structuredContent.matchCount === 2 &&
	frontendThemeRg.result.result.structuredContent.extracts.every(function (extract) {
		return extract.sourceFile === frontendThemeRelative;
	}), "Unified code tools should treat theme.flow.css as canonical source code: " + JSON.stringify({
		missing: frontendThemeMissing,
		invalid: frontendThemeInvalid,
		check: frontendThemeCheck,
		set: frontendThemeSet,
		tree: frontendThemeTree,
		mutation: frontendThemeMutation,
		get: frontendThemeGet,
		rg: frontendThemeRg
	}));

var unifiedFrontendSourceGet = callTool(13891, "code-get", {
	projectDir: targetProjectDir,
	sourceFile: frontendSourceAfterPatch.result.result.structuredContent.sourceFile
});
var unifiedFrontendSourceCheck = callTool(13892, "code-check", {
	projectDir: targetProjectDir,
	sourceFile: unifiedFrontendSourceGet.result.result.structuredContent.sourceFile
});
var unifiedFrontendSourceSet = callTool(13893, "code-set", {
	projectDir: targetProjectDir,
	sourceFile: unifiedFrontendSourceGet.result.result.structuredContent.sourceFile,
	revision: unifiedFrontendSourceGet.result.result.structuredContent.revision,
	code: unifiedFrontendSourceGet.result.result.structuredContent.code
});
var unifiedFrontendSourcePatch = callTool(13894, "code-patch", {
	projectDir: targetProjectDir,
	sourceFile: unifiedFrontendSourceGet.result.result.structuredContent.sourceFile,
	revision: unifiedFrontendSourceSet.result.result.structuredContent.revision,
	codepatch: [
		"--- a/+page.flow.svelte",
		"+++ b/+page.flow.svelte",
		"@@ -5,4 +5,4 @@",
		"-<FlowComponent $$id=\"home\" label=\"Home patched\">",
		"+<FlowComponent $$id=\"home\" label=\"Home unified\">",
		"   <Structure>",
		"   </Structure>",
		" </FlowComponent>"
	].join("\n")
});
var unifiedFrontendSourceRg = callTool(13895, "code-rg", {
	projectDir: targetProjectDir,
	kind: "source",
	pattern: "Home unified",
	context: 1,
	limit: 10
});
var unifiedFrontendSvelteRg = callTool(138951, "code-rg", {
	projectDir: targetProjectDir,
	sourceFile: unifiedFrontendSourceGet.result.result.structuredContent.sourceFile,
	pattern: "Home unified",
	context: 0,
	limit: 10
});
var unifiedFrontendSourceGetRg = callTool(13896, "code-get", {
	projectDir: targetProjectDir,
	kind: "source",
	pattern: "Home unified",
	context: 0,
	limit: 10
});
var unifiedFrontendImplicitGet = callTool(13897, "code-get", {
	projectDir: targetProjectDir,
	kind: "source"
});
assertTrue(unifiedFrontendSourceGet.result.result.structuredContent.ok === true &&
	unifiedFrontendSourceCheck.result.result.structuredContent.ok === true &&
	unifiedFrontendSourceCheck.result.result.structuredContent.next.indexOf("Use code-get") !== -1 &&
	unifiedFrontendSourceSet.result.result.structuredContent.written === true &&
	unifiedFrontendSourceSet.result.result.structuredContent.sourceFile === unifiedFrontendSourceGet.result.result.structuredContent.sourceFile &&
	unifiedFrontendSourcePatch.result.result.structuredContent.written === true &&
	unifiedFrontendSvelteRg.result.result.structuredContent.totalTargets === 1 &&
	unifiedFrontendSvelteRg.result.result.structuredContent.matchedTargets === 1 &&
	unifiedFrontendSvelteRg.result.result.structuredContent.extracts[0].sourceFile.indexOf(".flow.svelte") !== -1 &&
	unifiedFrontendSourceRg.result.result.structuredContent.matchCount === 1 &&
	// Root, segment and [projectId] pages, the created Svelte UI block, app.flow.css and theme.flow.css.
	unifiedFrontendSourceRg.result.result.structuredContent.totalTargets === 6 &&
	unifiedFrontendSourceRg.result.result.structuredContent.extracts.every(function (extract) {
		return extract.sourceFile.indexOf("_flow/frontbuilder/svelte/model/") === 0 &&
			extract.sourceFile.indexOf("_private/") === -1 &&
			(extract.sourceFile.indexOf(".flow.svelte") !== -1 || extract.sourceFile.indexOf(".flow.css") !== -1);
	}) &&
	unifiedFrontendSourceGetRg.result.result.structuredContent.matchCount === 1 &&
	unifiedFrontendImplicitGet.result.result.structuredContent.code.indexOf("Home unified") !== -1,
	"Unified code get/check/set/patch/rg should treat canonical Flow Svelte sources like code: " +
		JSON.stringify({
			get: unifiedFrontendSourceGet,
			check: unifiedFrontendSourceCheck,
			set: unifiedFrontendSourceSet,
			patch: unifiedFrontendSourcePatch,
			rg: unifiedFrontendSourceRg,
			getRg: unifiedFrontendSourceGetRg,
			implicit: unifiedFrontendImplicitGet
		}));

var contextualExtract = unifiedFrontendSourceRg.result.result.structuredContent.extracts[0];
assertTrue(contextualExtract.revision && contextualExtract.sourceFile &&
	contextualExtract.startLine <= contextualExtract.line &&
	contextualExtract.endLine >= contextualExtract.line,
	"Unified code-rg should return a revisioned contextual extract suitable for a direct patch");
var contextualPatch = callTool(13898, "code-patch", {
	projectDir: targetProjectDir,
	sourceFile: contextualExtract.sourceFile,
	revision: contextualExtract.revision,
	codepatch: [
		"--- a/+page.flow.svelte",
		"+++ b/+page.flow.svelte",
		"@@ -" + contextualExtract.line + ",1 +" + contextualExtract.line + ",1 @@",
		"-<FlowComponent $$id=\"home\" label=\"Home unified\">",
		"+<FlowComponent $$id=\"home\" label=\"Home contextual\">"
	].join("\n")
});
var contextualAfter = callTool(13899, "code-get", {
	projectDir: targetProjectDir,
	sourceFile: contextualExtract.sourceFile,
	revision: contextualPatch.result.result.structuredContent.revision,
	startLine: contextualExtract.line,
	endLine: contextualExtract.line
});
var contextualStalePatch = callTool(13900, "code-patch", {
	projectDir: targetProjectDir,
	sourceFile: contextualExtract.sourceFile,
	revision: contextualExtract.revision,
	codepatch: [
		"--- a/+page.flow.svelte",
		"+++ b/+page.flow.svelte",
		"@@ -" + contextualExtract.line + ",1 +" + contextualExtract.line + ",1 @@",
		"-<FlowComponent $$id=\"home\" label=\"Home contextual\">",
		"+<FlowComponent $$id=\"home\" label=\"Home stale\">"
	].join("\n")
});
assertTrue(contextualPatch.result.result.structuredContent.written === true &&
	contextualAfter.result.result.structuredContent.code.indexOf("Home contextual") !== -1 &&
	contextualAfter.result.result.structuredContent.partial === true &&
	contextualStalePatch.result.result.structuredContent.error &&
	contextualStalePatch.result.result.structuredContent.error.code === "FRONTEND_SOURCE_STALE_REVISION",
	"The light edit path should patch directly from code-rg context and reject a stale retry: " +
		JSON.stringify({ patch: contextualPatch, after: contextualAfter, stale: contextualStalePatch }));

var codeSet = callTool(3, "code-set", {
	projectDir: targetProjectDir,
	name: "TargetSmoke",
	code: targetFlowCode
});
debugPrint(JSON.stringify(codeSet));
assertTrue(codeSet.result.result.structuredContent.ok === true &&
	codeSet.result.result.structuredContent.diagnostics.length === 0,
	"MCP Flow code-set did not accept a target projectDir working copy");

var codeCheck = callTool(4, "code-check", {
	projectDir: targetProjectDir,
	name: "TargetSmoke"
});
assertTrue(codeCheck.result.result.structuredContent.ok === true,
	"MCP Flow code-check did not validate the working copy");

var codeRun = callTool(5, "code-run", {
	projectDir: targetProjectDir,
	name: "TargetSmoke",
	input: {
		target: "ok"
	}
});
debugPrint(JSON.stringify(codeRun));
assertTrue(codeRun.result.result.structuredContent.result.target === "ok" &&
	codeRun.result.result.structuredContent.result.first === "a",
	"MCP Flow code-run did not execute the working copy");

var draftNodeSchemaSet = callTool(51, "code-set", {
	projectDir: targetProjectDir,
	name: "DraftNodeSchemaSmoke",
	code: [
		"function DraftNodeSchemaSmoke({ result }) {",
		"  var sorted = list.sort({ items: [\"b\", \"a\"], by: current, direction: \"asc\" })",
		"  result.sorted = sorted",
		"  return result",
		"}",
		""
	].join("\n")
});
assertTrue(draftNodeSchemaSet.result.result.structuredContent.ok === true,
	"MCP Flow code-set did not create the node-schema working copy");
var draftNodeSchema = callTool(52, "flow-node-output-schema", {
	projectDir: targetProjectDir,
	qname: "DraftNodeSchemaSmoke",
	nodePointer: "/nodes/0",
	detail: "full"
});
assertTrue(draftNodeSchema.result && draftNodeSchema.result.result &&
	draftNodeSchema.result.result.structuredContent.schema.type === "array" &&
	draftNodeSchema.result.result.structuredContent.target.nodeId === "sorted" &&
	draftNodeSchema.result.result.structuredContent.target.block === "list.sort",
	"MCP flow-node-output-schema did not inspect an unpromoted FlowScript working copy: " + JSON.stringify(draftNodeSchema));

// The identical TargetSmoke source creates no draft. Promote the newly written source instead.
assertTrue(codeSet.result.result.structuredContent.unchanged === true && codeSet.result.result.structuredContent.written === false,
	"An identical code-set must preserve the saved Flow without a new working copy");
var codePromote = callTool(6, "code-promote", {
	projectDir: targetProjectDir,
	name: "DraftNodeSchemaSmoke",
	revision: draftNodeSchemaSet.result.result.structuredContent.revision
});
debugPrint(JSON.stringify(codePromote));
assertTrue(codePromote.result.result.structuredContent.ok === true,
	"MCP Flow code-promote did not save the working copy");

var targetFile = new java.io.File(targetDir, "_flow/flows/TargetSmoke.flow.js");
assertTrue(targetFile.isFile(), "MCP Flow code-promote did not write the target FlowScript");

var codeGet = callTool(7, "code-get", {
	projectDir: targetProjectDir,
	name: "TargetSmoke"
});
assertTrue(codeGet.result.result.structuredContent.code.indexOf("function TargetSmoke") !== -1 &&
	codeGet.result.result.structuredContent.code.indexOf("description: \"Target value.\"") !== -1,
	"MCP Flow code-get did not return the saved FlowScript");

var listTarget = callTool(8, "flow-list", {
	projectDir: targetProjectDir
});
assertTrue(listTarget.result.result.structuredContent.flows.some(function (flow) {
	return flow.name === "TargetSmoke";
}), "MCP Flow flow-list did not use the target projectDir");

var searchTarget = callTool(9, "flow-search", {
	projectDir: targetProjectDir,
	query: "result.target",
	kinds: ["node"],
	context: 1
});
assertTrue(searchTarget.result.result.structuredContent.matches.some(function (match) {
	return match.flow === "TargetSmoke";
}), "MCP Flow flow-search did not find the target FlowScript");

var schemaTarget = callTool(11, "flow-output-schema", {
	projectDir: targetProjectDir,
	name: "TargetSmoke"
});
assertTrue(schemaTarget.result.result.structuredContent.schema.properties.target.type === "string",
	"MCP Flow flow-output-schema did not expose the target result schema");
var schemaTargetFull = callTool(110, "flow-output-schema", {
	projectDir: targetProjectDir,
	name: "TargetSmoke",
	detail: "full"
});
assertTrue(schemaTargetFull.result.result.structuredContent.sources.static.available === true &&
	schemaTargetFull.result.result.structuredContent.sources.effective.schema.properties.target.type === "string",
	"MCP Flow flow-output-schema did not expose full source details");
var schemaTargetQName = callTool(1101, "flow-output-schema", {
	project: "target",
	projectDir: targetProjectDir,
	qname: "target.TargetSmoke",
	detail: "full"
});
assertTrue(schemaTargetQName.result.result.structuredContent.ok === true &&
	schemaTargetQName.result.result.structuredContent.sources.effective.schema.properties.target.type === "string",
	"MCP Flow flow-output-schema did not accept a full executable Flow qname");

// Flow YAML nodes carry their business properties under props.
var inlineTemplateSource = [
	"version: 1",
	"nodes:",
	"  - id: sourcePerson",
	"    block: set",
	"    props:",
	"      path: local.person",
	"      value:",
	"        name: Ada",
	"        age: 36",
	"  - id: buildCard",
	"    block: json.object",
	"    out: result.card",
	"    fields:",
	"      - id: fieldAge",
	"        block: json.field",
	"        props:",
	"          key: age",
	"          value: \"{{ local.person.age }}\"",
	""
].join("\n");
var inlineTemplateRun = callTool(113, "flow-test", {
	projectDir: targetProjectDir,
	flowSource: inlineTemplateSource,
	includeFullResult: true,
	detail: "full"
});
assertTrue(inlineTemplateRun.result.result.structuredContent.result.card.age === 36,
	"MCP Flow flow-test rendered nested flowSource templates before execution");
var inlineTemplateSchema = callTool(114, "flow-output-schema", {
	projectDir: targetProjectDir,
	flowSource: inlineTemplateSource,
	detail: "full"
});
assertTrue(inlineTemplateSchema.result.result.structuredContent.schema.properties.card.properties.age.type === "integer",
	"MCP Flow flow-output-schema rendered nested flowSource templates before analysis");

var nodeSchemaSource = [
	"version: 1",
	"nodes:",
	"  - id: sourceItems",
	"    block: set",
	"    props:",
	"      path: local.items",
	"      value:",
	"        - city: Paris",
	"          temperature: 36",
	"  - id: copyItems",
	"    block: set",
	"    props:",
	"      path: result.items",
	"      value: \"{{ local.items }}\"",
	""
].join("\n");
var nodeSchemaTarget = callTool(111, "flow-node-output-schema", {
	projectDir: targetProjectDir,
	flowSource: nodeSchemaSource,
	nodeId: "sourceItems",
	detail: "full"
});
assertTrue(nodeSchemaTarget.result.result.structuredContent.target.property === "path" &&
	nodeSchemaTarget.result.result.structuredContent.schema.type === "array" &&
	nodeSchemaTarget.result.result.structuredContent.schema.items.properties.city.type === "string",
	"MCP Flow flow-node-output-schema did not expose the node output schema");
var nodePointerSchemaTarget = callTool(112, "flow-node-output-schema", {
	projectDir: targetProjectDir,
	flowSource: nodeSchemaSource,
	nodePointer: "/nodes/0",
	detail: "full"
});
assertTrue(nodePointerSchemaTarget.result.result.structuredContent.target.nodePointer === "/nodes/0" &&
	nodePointerSchemaTarget.result.result.structuredContent.schema.items.properties.temperature.type === "integer",
	"MCP Flow flow-node-output-schema did not accept a node pointer");
var adoptNodeSchemaTarget = callTool(115, "flow-node-output-schema", {
	projectDir: targetProjectDir,
	flowName: "NodeSchemaAdoptSmoke",
	flowSource: nodeSchemaSource,
	nodeId: "sourceItems",
	action: "adopt",
	schema: {
		type: "array",
		items: {
			type: "object",
			properties: {
				city: { type: "string" },
				temperature: { type: "number" },
				source: { type: "string" }
			}
		}
	}
});
assertTrue(adoptNodeSchemaTarget.result.result.structuredContent.action === "adopt" &&
	adoptNodeSchemaTarget.result.result.structuredContent.source === "schema",
	"MCP Flow flow-node-output-schema did not adopt a manual node schema");
var learnedNodeSchemaTarget = callTool(116, "flow-node-output-schema", {
	projectDir: targetProjectDir,
	flowName: "NodeSchemaAdoptSmoke",
	flowSource: nodeSchemaSource,
	nodeId: "sourceItems",
	source: "learned",
	detail: "full"
});
assertTrue(learnedNodeSchemaTarget.result.result.structuredContent.source === "learned" &&
	learnedNodeSchemaTarget.result.result.structuredContent.schema.items.properties.source.type === "string",
	"MCP Flow flow-node-output-schema did not read the adopted node schema");
var removeNodeSchemaTarget = callTool(117, "flow-node-output-schema", {
	projectDir: targetProjectDir,
	flowName: "NodeSchemaAdoptSmoke",
	flowSource: nodeSchemaSource,
	nodeId: "sourceItems",
	action: "remove"
});
assertTrue(removeNodeSchemaTarget.result.result.structuredContent.action === "remove" &&
	removeNodeSchemaTarget.result.result.structuredContent.deleted === true,
	"MCP Flow flow-node-output-schema did not remove the adopted node schema");

var adoptTargetSchema = callTool(101, "flow-output-schema", {
	projectDir: targetProjectDir,
	name: "TargetSmoke",
	action: "adopt",
	source: "static"
});
debugPrint(JSON.stringify(adoptTargetSchema));
assertTrue(adoptTargetSchema.result.result.structuredContent.action === "adopt" &&
	adoptTargetSchema.result.result.structuredContent.written.file.indexOf("TargetSmoke.flow.js") !== -1,
	"MCP Flow flow-output-schema did not adopt _flow.outputs");

var adoptedTargetCode = callTool(102, "code-get", {
	projectDir: targetProjectDir,
	name: "TargetSmoke"
});
assertTrue(adoptedTargetCode.result.result.structuredContent.code.indexOf("outputs") !== -1 &&
	adoptedTargetCode.result.result.structuredContent.code.indexOf("target") !== -1,
	"MCP Flow flow-output-schema adopt did not write outputs in FlowScript metadata");

var adoptedSchemaTarget = callTool(103, "flow-output-schema", {
	projectDir: targetProjectDir,
	name: "TargetSmoke"
});
assertTrue(adoptedSchemaTarget.result.result.structuredContent.declared === true &&
	adoptedSchemaTarget.result.result.structuredContent.source === "declared",
	"MCP Flow flow-output-schema did not read the adopted _flow.outputs contract");

var removeTargetSchema = callTool(104, "flow-output-schema", {
	projectDir: targetProjectDir,
	name: "TargetSmoke",
	action: "remove"
});
assertTrue(removeTargetSchema.result.result.structuredContent.action === "remove",
	"MCP Flow flow-output-schema did not remove _flow.outputs");

var removedTargetCode = callTool(105, "code-get", {
	projectDir: targetProjectDir,
	name: "TargetSmoke"
});
assertTrue(removedTargetCode.result.result.structuredContent.code.indexOf("outputs") === -1,
	"MCP Flow flow-output-schema remove left outputs in FlowScript metadata");

var targetSchemaDir = new java.io.File(targetDir, "_flow/schemas/TargetSmoke");
targetSchemaDir.mkdirs();
var targetLearnedResultFile = new java.io.File(targetSchemaDir, "result.out.schema.json");
Packages.org.apache.commons.io.FileUtils.writeStringToFile(targetLearnedResultFile, JSON.stringify({
	type: "object",
	properties: {
		learnedOnly: { type: "string" }
	}
}, null, 2), "UTF-8");
assertTrue(targetLearnedResultFile.isFile(),
	"MCP Flow smoke did not create a learned result schema fixture");
var learnedBeforeReset = callTool(106, "flow-output-schema", {
	projectDir: targetProjectDir,
	name: "TargetSmoke",
	source: "learned"
});
assertTrue(learnedBeforeReset.result.result.structuredContent.source === "learned" &&
	learnedBeforeReset.result.result.structuredContent.schema.properties.learnedOnly.type === "string",
	"MCP Flow flow-output-schema did not read the learned result schema fixture");
var resetTargetSchema = callTool(107, "flow-output-schema", {
	projectDir: targetProjectDir,
	name: "TargetSmoke",
	action: "reset"
});
assertTrue(resetTargetSchema.result.result.structuredContent.action === "reset" &&
	resetTargetSchema.result.result.structuredContent.reset === "learned" &&
	resetTargetSchema.result.result.structuredContent.deleted === true &&
	!targetLearnedResultFile.isFile(),
	"MCP Flow flow-output-schema reset did not delete learned result schemas");

var customBlockCode = [
	"const _meta = {",
	"  \"version\": 1,",
	"  \"description\": \"Project-local smoke block.\",",
	"  \"icon\": \"mdi:message-outline\",",
	"  \"properties\": {",
	"    \"text\": { \"kind\": \"template\", \"type\": \"string\", \"description\": \"Text to echo.\" }",
	"  },",
	"  \"outputs\": {",
	"    \"out\": { \"type\": \"string\" }",
	"  }",
	"}",
	"",
	"function smoke_echo({ input, config, result }) {",
	"  // Only call Flow blocks with one object containing named parameters.",
	"  return input.text",
	"}",
	""
].join("\n");
var blockSet = callTool(12, "code-set", {
	projectDir: targetProjectDir,
	block: "smoke.echo",
	code: customBlockCode,
	overwrite: true
});
debugPrint(JSON.stringify(blockSet));
assertTrue(blockSet.result.result.structuredContent.name === "smoke.echo" &&
	new java.io.File(targetDir, "_flow/blocks/smoke/echo.block.js").isFile(),
	"MCP Flow code-set did not write a canonical project-local block");

var candidateDecisionSet = callTool(135, "code-set", {
	projectDir: targetProjectDir,
	name: "CandidateDecisionSmoke",
	code: [
		"function CandidateDecisionSmoke({ input, config, result }) {",
		"  var item = domain.fetchWeatherItem({ zone: input.zone, forecastUrl: config.services.weather.forecastUrl })",
		"  result.item = item",
		"  return result",
		"}",
		""
	].join("\n"),
	maxDiagnostics: 5
});
var candidateDecisionStructured = candidateDecisionSet.result.result.structuredContent;
var candidateDecisionDiagnostics = candidateDecisionStructured.diagnostics ||
	candidateDecisionStructured.error && candidateDecisionStructured.error.diagnostics ||
	[];
assertTrue(candidateDecisionStructured.ok === false &&
	candidateDecisionDiagnostics.some(function (diagnostic) {
	return diagnostic.code === "UNKNOWN_BLOCK" &&
		diagnostic.candidateDecision &&
		diagnostic.candidateDecision.recommendation === "mock" &&
		diagnostic.candidateDecision.bestScore < diagnostic.candidateDecision.preferExistingScore &&
		diagnostic.candidates &&
		diagnostic.candidates[0] &&
		diagnostic.candidates[0].score > 0 &&
		diagnostic.create &&
		diagnostic.create.tool === "flow-block-mock" &&
		diagnostic.create.candidateTool === "flow-block-get";
}), "MCP Flow code-set did not expose scored UNKNOWN_BLOCK mock guidance");

var blockGet = callTool(13, "code-get", {
	projectDir: targetProjectDir,
	block: "smoke.echo"
});
assertTrue(blockGet.result.result.structuredContent.code.indexOf("function smoke_echo") !== -1 &&
	(blockGet.result.result.structuredContent.format === "blockjs" ||
		blockGet.result.result.structuredContent.format === "flowscript"),
	"MCP Flow code-get did not read the project-local block");

var blockSignatureByAlias = callTool(131, "flow-block-get", {
	projectDir: targetProjectDir,
	block: "smoke.echo"
});
assertTrue(blockSignatureByAlias.result.result.structuredContent.name === "smoke.echo",
	"MCP flow-block-get did not accept the code-tool block alias");

var mockSet = callTool(132, "flow-block-mock", {
	projectDir: targetProjectDir,
	name: "smoke.todoWeather",
	properties: {
		city: { kind: "template", type: "string", description: "City name." }
	},
	outputs: {
		out: {
			type: "object",
			properties: {
				city: { type: "string" },
				temperature: { type: "number" },
				unit: { type: "string" }
			}
		}
	},
	overwrite: true
});
debugPrint(JSON.stringify(mockSet));
var mockStructured = mockSet.result.result.structuredContent;
assertTrue(mockStructured.ok === true &&
	mockStructured.mock === true &&
	new java.io.File(targetDir, "_flow/blocks/smoke/todoWeather.block.js").isFile(),
	"MCP Flow flow-block-mock did not write a canonical project-local mock block");
assertTrue((mockStructured.warnings || []).some(function (warning) {
	return warning.code === "FLOW_BLOCK_MOCK_CREATED";
}), "MCP Flow flow-block-mock did not return an explicit mock warning");

var frontendMockSet = callTool(1321, "flow-block-mock", {
	projectDir: targetProjectDir,
	name: "smoke.normalizeLabel",
	targets: ["frontend"],
	properties: {
		value: { kind: "value", type: "string", description: "Value to normalize." }
	},
	outputs: { out: { type: "string" } },
	mockValue: "mock label",
	overwrite: true
});
var frontendMockStructured = frontendMockSet.result.result.structuredContent;
assertTrue(frontendMockStructured.ok === true &&
	frontendMockStructured.targets.length === 1 && frontendMockStructured.targets[0] === "frontend" &&
	new java.io.File(targetDir, "_flow/blocks/smoke/normalizeLabel.block.js").isFile() &&
	new java.io.File(targetDir, "_flow/blocks/smoke/normalizeLabel.browser.js").isFile(),
	"MCP flow-block-mock should create a canonical frontend block and browser implementation: " + JSON.stringify(frontendMockStructured));
var frontendMockDescriptor = String(Packages.org.apache.commons.io.FileUtils.readFileToString(
	new java.io.File(targetDir, "_flow/blocks/smoke/normalizeLabel.block.js"), "UTF-8"));
assertTrue(/"targets"\s*:\s*\[\s*"frontend"\s*,?\s*\]/.test(frontendMockDescriptor) &&
	frontendMockDescriptor.indexOf('"file": "normalizeLabel.browser.js"') !== -1,
	"Frontend mock descriptor should expose the frontend target and adjacent implementation.");
var frontendBlockRead = callTool(1322, "code-get", {
	projectDir: targetProjectDir,
	block: "smoke.normalizeLabel",
	target: "frontend"
}).result.result.structuredContent;
assertTrue(frontendBlockRead.ok === true && frontendBlockRead.code.indexOf("TODO: replace this explicit frontend mock") !== -1,
	"Unified code-get did not read the browser implementation: " + JSON.stringify(frontendBlockRead));
var frontendBlockInvalid = callTool(1323, "code-check", {
	projectDir: targetProjectDir,
	block: "smoke.normalizeLabel",
	target: "frontend",
	code: "function () { return Packages.java.lang.System }"
}).result.result.structuredContent;
assertTrue(frontendBlockInvalid.ok === false && frontendBlockInvalid.diagnostics.some(function (diagnostic) {
	return diagnostic.code === "FRONTEND_BLOCK_RUNTIME_FORBIDDEN";
}), "Unified code-check did not reject JVM APIs in browser code: " + JSON.stringify(frontendBlockInvalid));
var frontendBlockWrite = callTool(1324, "code-set", {
	projectDir: targetProjectDir,
	block: "smoke.normalizeLabel",
	target: "frontend",
	revision: frontendBlockRead.revision,
	code: "function (input) { return String(input.value || '').trim() }",
	finalize: true
}).result.result.structuredContent;
assertTrue(frontendBlockWrite.ok === true && frontendBlockWrite.finalized === true,
	"Unified code-set did not write and finalize browser code: " + JSON.stringify(frontendBlockWrite));
assertTrue(frontendBlockWrite.target === "frontend" && frontendBlockWrite.runtime === "browser",
	"Unified code-set compact response did not preserve implementation target metadata");
assertTrue(!frontendBlockWrite.diagnostics.some(function (item) {
	return item.code === "FRONTEND_BLOCK_MOCK_ACTIVE" || item.code === "FRONTEND_BLOCK_PLACEHOLDER_CODE";
}), "Unified code-set kept stale mock diagnostics after finalization: " + JSON.stringify(frontendBlockWrite));
var frontendBlockPatch = callTool(1325, "code-patch", {
	projectDir: targetProjectDir,
	block: "smoke.normalizeLabel",
	target: "frontend",
	revision: frontendBlockWrite.revision,
	code: "function (input) { return String(input.value || '').trim().toLowerCase() }"
}).result.result.structuredContent;
assertTrue(frontendBlockPatch.ok === true && frontendBlockPatch.oldRevision === frontendBlockWrite.revision,
	"Unified code-patch did not update browser code: " + JSON.stringify(frontendBlockPatch));

var mockGet = callTool(133, "code-get", {
	projectDir: targetProjectDir,
	block: "smoke.todoWeather",
	detail: "full"
});
var mockContent = JSON.stringify(mockGet.result.result.structuredContent);
assertTrue(mockContent.indexOf("\"mock\":true") !== -1 &&
	mockContent.indexOf("TODO: replace this explicit mock") !== -1,
	"MCP Flow code-get did not expose mock metadata and TODO source");

var mockList = callTool(134, "flow-block-mock-list", {
	projectDir: targetProjectDir
});
assertTrue(mockList.result.result.structuredContent.count >= 1 &&
	mockList.result.result.structuredContent.mocks.some(function (mock) {
		return mock.block === "smoke.todoWeather";
	}),
	"MCP Flow flow-block-mock-list did not report generated mock blocks");

var invalidBlockQName = callTool(131, "code-get", {
	projectDir: targetProjectDir,
	qname: "blocks.smoke.echo"
});
assertTrue(invalidBlockQName.result.result.structuredContent.error &&
	invalidBlockQName.result.result.structuredContent.error &&
	invalidBlockQName.result.result.structuredContent.error.code === "INVALID_CODE_QNAME",
	"MCP Flow code-get should reject block names passed as qname");

var resourceSearch = callTool(14, "flow-resource-search", {
	projectDir: targetProjectDir,
	query: "Project-local smoke",
	doc: false,
	hints: false
});
assertTrue(resourceSearch.result.result.structuredContent.resources.some(function (resource) {
	return resource.path === "_flow/blocks/smoke/echo.block.js";
}), "MCP Flow flow-resource-search did not find the custom block source");

print("lib_flow_mcp smoke tests passed");
