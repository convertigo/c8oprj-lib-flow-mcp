(function () {
	var rootScope = this;
	var File = Packages.java.io.File;
	var FileWriter = Packages.java.io.FileWriter;
	var BufferedWriter = Packages.java.io.BufferedWriter;
	var Files = Packages.java.nio.file.Files;
	var StandardCharsets = Packages.java.nio.charset.StandardCharsets;
	var System = Packages.java.lang.System;
	var Base64 = Packages.java.util.Base64;

	function jsonRpcResult(id, result) {
		return {
			jsonrpc: "2.0",
			id: id === undefined ? null : id,
			result: result
		};
	}

	function jsonRpcError(id, code, message, data) {
		return {
			jsonrpc: "2.0",
			id: id === undefined ? null : id,
			error: {
				code: code,
				message: String(message || "MCP Flow error"),
				data: data || null
			}
		};
	}

	function phaseBudget(args, key) {
		args = args || {};
		var startedAt = Number(System.currentTimeMillis());
		var timeoutMs = argInt(args.timeoutMs, 3000, 50, 5000);
		var deadline = startedAt + timeoutMs;
		var prefix = "mp1.";
		var state = { phase: 0 };
		var cursor = String(args.cursor || "");
		if (cursor.indexOf(prefix) === 0) {
			try {
				var decoded = String(new Packages.java.lang.String(
					Base64.getUrlDecoder().decode(cursor.substring(prefix.length)), "UTF-8"));
				var payload = JSON.parse(decoded);
				if (!payload || payload.v !== 1 || String(payload.key || "") !== String(key || "")) {
					throw new Error("This progress cursor belongs to another project or diagnostic target.");
				}
				state = payload.state || state;
			} catch (e) {
				throw new Error("Invalid flow-app-progress cursor: " + String(e.message || e));
			}
		}
		function encode(nextState) {
			var text = JSON.stringify({ v: 1, key: String(key || ""), state: nextState || {} });
			return prefix + String(Base64.getUrlEncoder().withoutPadding().encodeToString(
				new Packages.java.lang.String(text).getBytes("UTF-8")));
		}
		return {
			phase: Math.max(0, Number(state.phase || 0)),
			expired: function () { return Number(System.currentTimeMillis()) >= deadline; },
			partial: function (value, nextPhase, phaseName) {
				value.partial = true;
				value.complete = false;
				value.progressPhase = phaseName;
				value.nextCursor = encode({ phase: nextPhase });
				value.warnings = (value.warnings || []).concat([{
					code: "PARTIAL_RESULT_TIME_BUDGET",
					message: "Progress inspection stopped after the " + phaseName + " phase. Continue with nextCursor."
				}]);
				value.responseBudget = {
					elapsedMs: Math.max(0, Number(System.currentTimeMillis()) - startedAt),
					itemCount: 1,
					stopReason: "time"
				};
				return value;
			}
		};
	}

	function acceptNotification(ctx) {
		try {
			ctx.convertigoContext().setResponseStatus(202, "Accepted");
		} catch (e) {
			// Standalone smoke tests have no servlet response to update.
		}
		return {};
	}

	function canonicalPath(file) {
		try {
			return String(file.getCanonicalPath());
		} catch (e) {
			return String(file.getAbsolutePath());
		}
	}

	function globalPath(name) {
		try {
			if (typeof rootScope[name] !== "undefined" && String(rootScope[name]).trim() !== "") {
				return canonicalPath(new File(String(rootScope[name])));
			}
		} catch (e) {
		}
		return "";
	}

	function scopedPath(ctx, scopeName, path) {
		try {
			var value = ctx && ctx.scopes && ctx.scopes[scopeName] && ctx.scopes[scopeName][path];
			return value === undefined || value === null ? "" : String(value);
		} catch (e) {
			return "";
		}
	}

	function relativeToRoot(path, root) {
		if (!path || !root) {
			return "";
		}
		if (path === root) {
			return ".";
		}
		var prefix = root + File.separator;
		return path.indexOf(prefix) === 0 ? path.substring(prefix.length).replace(/\\/g, "/") : "";
	}

	function knownProjectDir(ctx) {
		var path = scopedPath(ctx, "request", "projectDir") || globalPath("__flowProjectDir");
		if (path) {
			return canonicalPath(new File(path));
		}
		try {
			var project = ctx.convertigoContext().project;
			if (project != null) {
				return canonicalPath(new File(String(project.getDirPath())));
			}
		} catch (e) {
		}
		return "";
	}

	function symbolValue(name) {
		try {
			var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
			var value = Engine.theApp.databaseObjectsManager.symbolsGetValue(String(name));
			return value === undefined || value === null ? "" : String(value);
		} catch (e) {
			return "";
		}
	}

	function knownEngineDir() {
		return globalPath("__flowEngineDir");
	}

	function toolPathContext(request, ctx) {
		var args = toolArguments(request);
		var parent = splitAuthoringParentPath(args.parentPath);
		var target = { projectDir: args.projectDir, project: args.project || parent && parent.project };
		try {
			resolveProjectDir(target);
		} catch (_unresolvedProject) {
			// An invalid target must not prevent reporting the original tool error.
		}
		// Response paths belong to the requested project, even when it is inside the MCP host.
		return target.projectDir ? { scopes: { request: target } } : ctx;
	}

	function shortenKnownSuffix(path) {
		var markers = ["/_flow/", "/_c8oProject/"];
		for (var i = 0; i < markers.length; i++) {
			var marker = markers[i];
			var index = path.indexOf(marker);
			if (index !== -1) {
				return path.substring(index + 1).replace(/\\/g, "/");
			}
		}
		return "";
	}

	function publicFilePath(value, ctx) {
		var text = String(value || "").trim();
		if (text === "" || text.indexOf("/") === -1 && text.indexOf("\\") === -1) {
			return text;
		}
		var file = new File(text);
		if (!file.isAbsolute()) {
			return text.replace(/\\/g, "/");
		}
		var path = canonicalPath(file);
		var projectRelative = relativeToRoot(path, knownProjectDir(ctx));
		if (projectRelative) {
			return projectRelative;
		}
		var engineRelative = relativeToRoot(path, knownEngineDir());
		if (engineRelative) {
			return "engine:" + engineRelative;
		}
		var suffix = shortenKnownSuffix(path);
		if (suffix) {
			return suffix;
		}
		return "file:" + String(file.getName());
	}

	var FILE_KEYS = {
		file: true,
		descriptorFile: true,
		implementationFile: true,
		hooksFile: true,
		iconFile: true,
		iconFile16: true,
		iconFile32: true,
		iconSvg: true,
		sourcePath: true,
		sourceFile: true,
		codeFile: true,
		workingCodeFile: true,
		officialCodeFile: true,
		projectDir: true,
		__flowFile: true,
		__flowImplementationFile: true,
		__flowHooksFile: true
	};

	var EMPTY_METADATA_KEYS = {
		mode: true,
		type: true,
		kind: true,
		description: true,
		longDescription: true,
		label: true,
		icon: true,
		iconFile: true,
		iconFile16: true,
		iconFile32: true,
		iconSvg: true,
		iconUrl: true,
		implementationFile: true,
		hooksFile: true,
		descriptorFile: true,
		file: true
	};

	var JSON_STRING_KEYS = {
		info: true,
		definition: true
	};

	function isSensitiveKey(key) {
		key = String(key || "").toLowerCase();
		return key.indexOf("password") !== -1 ||
			key.indexOf("passwd") !== -1 ||
			key.indexOf("secret") !== -1 ||
			key.indexOf("token") !== -1 ||
			key.indexOf("apikey") !== -1 ||
			key.indexOf("api_key") !== -1 ||
			key.indexOf("authorization") !== -1 ||
			key.indexOf("cookie") !== -1;
	}

	function sanitizeJsonString(value, ctx, key) {
		if (JSON_STRING_KEYS[key] !== true) {
			return null;
		}
		var text = String(value || "").trim();
		if (text.charAt(0) !== "{" && text.charAt(0) !== "[") {
			return null;
		}
		try {
			return JSON.stringify(sanitizeForMcp(JSON.parse(text), ctx));
		} catch (e) {
			return null;
		}
	}

	// A property named password, token... in a block or schema contract (a "properties" map) is a descriptor, not a
	// secret: flow-block-get must show how to pass it (email.send password). Its sample values stay hidden unless they
	// are a symbol reference.
	var DESCRIPTOR_VALUE_KEYS = { "default": true, value: true, example: true, examples: true, "const": true };

	function isPropertyDescriptor(value) {
		return !!value && typeof value === "object" && Object.prototype.toString.call(value) === "[object Object]" &&
			["kind", "type", "label"].some(function (name) { return typeof value[name] === "string"; });
	}

	function sanitizeSensitiveDescriptor(value, ctx) {
		var out = {};
		Object.keys(value).forEach(function (childKey) {
			var child = value[childKey];
			if (DESCRIPTOR_VALUE_KEYS[childKey] === true) {
				out[childKey] = child === undefined || child === null || child === "" ||
					typeof child === "string" && /^\$\{[^}]*\}$/.test(child.trim()) ? child : "[redacted]";
				return;
			}
			var clean = sanitizeForMcp(child, ctx, childKey, "descriptor");
			if (clean !== undefined) {
				out[childKey] = clean;
			}
		});
		return out;
	}

	function jsonNumber(value) {
		if (typeof value === "bigint") return Number(value);
		if (!value || typeof value !== "object" || typeof Packages === "undefined") return value;
		var math = Packages.java && Packages.java.math;
		if (math && (typeof math.BigDecimal === "function" && value instanceof math.BigDecimal ||
			typeof math.BigInteger === "function" && value instanceof math.BigInteger)) return Number(value);
		return value;
	}

	function sanitizeForMcp(value, ctx, key, parentKey) {
		if (value === undefined) {
			return undefined;
		}
		if (value === null) {
			return null;
		}
		if (typeof value === "object" && typeof Packages !== "undefined" &&
			value instanceof Packages.java.lang.CharSequence) {
			value = String(value);
		}
		if (isSensitiveKey(key)) {
			return parentKey === "properties" && isPropertyDescriptor(value) ? sanitizeSensitiveDescriptor(value, ctx) : "[redacted]";
		}
		value = jsonNumber(value);
		if (typeof value === "string") {
			if (value === "" && EMPTY_METADATA_KEYS[key] === true) {
				return undefined;
			}
			var cleanJson = sanitizeJsonString(value, ctx, key);
			if (cleanJson !== null) {
				return cleanJson;
			}
			return FILE_KEYS[key] === true ? publicFilePath(value, ctx) : value;
		}
		if (typeof value !== "object") {
			return value;
		}
		if (Object.prototype.toString.call(value) === "[object Array]") {
			var array = [];
			value.forEach(function (item) {
				var clean = sanitizeForMcp(item, ctx, key, parentKey);
				if (clean !== undefined) {
					array.push(clean);
				}
			});
			return array;
		}
		var out = {};
		Object.keys(value).forEach(function (childKey) {
			if (String(childKey).indexOf("__flow") === 0) {
				return;
			}
			var clean = sanitizeForMcp(value[childKey], ctx, childKey, key);
			if (clean !== undefined) {
				out[childKey] = clean;
			}
		});
		return out;
	}

	function listNames(items, limit) {
		items = items || [];
		limit = limit || 50;
		return items.slice(0, limit).map(function (item) {
			return item && (item.block || item.blockId || item.name || item.id || item.flow || item.nodeId || item.uri || item.path || item.summary) || String(item);
		});
	}

	function summarizeLargeValue(value) {
		if (!value || typeof value !== "object") {
			return value;
		}
		var out = {
			summary: "Full response is available in structuredContent."
		};
		["ok", "status", "name", "file", "target", "detail", "query", "scope", "project", "count", "total", "nextCursor", "message"].forEach(function (key) {
			if (value[key] !== undefined && value[key] !== null && value[key] !== "") {
				out[key] = value[key];
			}
		});
		if (value.error) {
			out.error = value.error;
		}
		if (value.result !== undefined && value.result !== null) {
			out.result = value.result;
		}
		if (value.registration) {
			out.registration = value.registration;
		}
		if (value.definition) {
			out.definition = {
				version: value.definition.version || 1,
				nodes: value.definition.nodes ? value.definition.nodes.length : 0
			};
		}
		if (value.analysis) {
			out.analysis = {
				reads: value.analysis.reads || [],
				writes: value.analysis.writes || [],
				nodes: (value.analysis.nodes || []).map(function (node) {
					return node.id || node.block || "";
				})
			};
		}
		if (value.blocks) {
			out.blocks = listNames(value.blocks, 100);
			out.blockCount = value.blocks.length;
		}
		if (value.types) {
			out.types = listNames(value.types, 100);
			out.typeCount = value.types.length;
		}
		if (value.flows) {
			out.flows = listNames(value.flows, 100);
			out.flowCount = value.flows.length;
		}
		if (value.matches) {
			out.matches = (value.matches || []).slice(0, 25).map(function (match) {
				return {
					kind: match.kind,
					flow: match.flow,
					nodeId: match.nodeId,
					name: match.name,
					path: match.path,
					summary: match.summary,
					next: match.next
				};
			});
		}
		if (value.children) {
			out.children = (value.children || []).slice(0, 50).map(function (child) {
				return {
					name: child.name,
					kind: child.kind,
					type: child.type,
					summary: child.summary
				};
			});
			out.childCount = value.children.length;
		}
		if (value.scopes) {
			out.scopes = {};
			Object.keys(value.scopes).forEach(function (key) {
				var scope = value.scopes[key];
				out.scopes[key] = Object.prototype.toString.call(scope) === "[object Array]"
					? scope.length
					: scope && scope.paths ? scope.paths.length : 0;
			});
		}
		if (value.next) {
			out.next = value.next;
		}
		return out;
	}

	// The diagnostics of a refusal in the text of the result: a client that shows the text alone (structuredContent
	// ignored) read "FlowScript validation failed." and nothing it could fix. Line, code, construction and fix of the
	// first diagnostics; the hint of the error when it has none.
	function errorDiagnosticLines(error, listed) {
		var details = error && error.details;
		var diagnostics = error && Array.isArray(error.diagnostics) ? error.diagnostics
			: Array.isArray(details) ? details : details && Array.isArray(details.diagnostics) ? details.diagnostics : [];
		var errors = diagnostics.filter(function (diagnostic) { return diagnostic && diagnostic.severity !== "warning"; });
		var lines = errors.slice(0, 5).map(function (diagnostic) {
			// the path of a diagnostic of data (entities.Deal.gateway), unless its message starts with it
			var path = typeof diagnostic.path === "string" && diagnostic.path && String(diagnostic.message || "").indexOf(diagnostic.path) !== 0 ? diagnostic.path : "";
			var where = [diagnostic.line ? "line " + diagnostic.line : "", diagnostic.block ? diagnostic.block + (diagnostic.property ? "." + diagnostic.property : "") : "", path]
				.filter(function (part) { return part; }).join(", ");
			var text = "\n- " + (where ? where + ": " : "") + (diagnostic.code ? diagnostic.code + ": " : "") + String(diagnostic.message || "");
			if (diagnostic.expression && String(diagnostic.message || "").indexOf(String(diagnostic.expression)) === -1) {
				text += " (" + String(diagnostic.expression).substring(0, 200) + ")";
			}
			return text + (diagnostic.hint ? "\n  Fix: " + String(diagnostic.hint) : "");
		});
		if (errors.length > lines.length) {
			lines.push("\n- " + (errors.length - lines.length) + " more in " + (listed || "structuredContent.error.diagnostics") + ".");
		}
		if (!lines.length && error && error.hint) {
			return " Fix: " + String(error.hint);
		}
		return lines.join("");
	}

	// The refused fields of an error, in the text too: a client that shows only the text of an error (Claude Code for
	// isError) read "See structuredContent.error" and never the field to correct. details.errors (field, rule, message,
	// expected) when the error has it, else details.fields (field: message); never more than the error holds.
	function errorFieldLines(error) {
		var details = error && error.details;
		if (!details || typeof details !== "object" || Array.isArray(details)) return "";
		function text(value) { return typeof value === "string" ? value : JSON.stringify(value); }
		var entries = Array.isArray(details.errors) ? details.errors.filter(function (entry) {
			return entry && typeof entry === "object" && typeof entry.field === "string";
		}).map(function (entry) {
			var message = text(entry.message || ""), expected = entry.expected ? text(entry.expected) : "";
			return entry.field + (entry.rule ? " (" + text(entry.rule) + ")" : "") + ": " + message +
				(expected && expected !== message ? " Expected: " + expected : "");
		}) : details.fields && typeof details.fields === "object" && !Array.isArray(details.fields) ? Object.keys(details.fields).map(function (name) {
			return name + ": " + text(details.fields[name]);
		}) : [];
		var lines = entries.slice(0, 8).map(function (line) { return "\n- " + (line.length > 300 ? line.substring(0, 299) + "…" : line); }).join("");
		return lines + (entries.length > 8 ? "\n- " + (entries.length - 8) + " more in structuredContent.error.details." : "");
	}

	// A refused code-set or code-patch of a Flow keeps the refused source as its working copy (code-check reports its
	// diagnostics): its revision changed. The text says so with the revision, as an agent reading the text alone
	// retried on the former revision and got FLOW_CODE_DRAFT_REVISION_MISMATCH.
	function keptWorkingCopyLine(value) {
		if (value.ok !== false || value.written !== true || !value.revision || value.dry === true) return "";
		return "\nThe refused source is kept as the working copy, revision " + String(value.revision) +
			": patch it with code-patch on this revision, or replace it with code-set on this revision (code-discard returns to the saved Flow).";
	}

	// The calls written as JavaScript that code-set mapped onto the catalog (autoCorrected) or proposes to map
	// (proposedPatch), in the text too: a client that shows the text alone gets each edit with its line and confidence.
	function intuitiveCallLines(value) {
		function shown(edit) {
			var before = String(edit.oldText || "").trim(), after = String(edit.newText || "").trim();
			return "line " + edit.line + (edit.confidence === undefined ? "" : " (" + edit.confidence + ")") + ": " + (before.length > 90 ? before.substring(0, 90) + "…" : before) +
				" -> " + (after.length > 110 ? after.substring(0, 110) + "…" : after);
		}
		var lines = "";
		var applied = value.autoCorrected && value.autoCorrected.edits || [];
		if (applied.length) {
			lines += "\nAuto-corrected " + applied.length + " call" + (applied.length > 1 ? "s" : "") + " (confidence >= " + value.autoCorrected.threshold + "), written in code:" +
				applied.slice(0, 12).map(function (edit) { return "\n- " + shown(edit); }).join("") +
				(applied.length > 12 ? "\n- " + (applied.length - 12) + " more in structuredContent.autoCorrected." : "");
		}
		var patch = value.proposedPatch || value.error && value.error.details && value.error.details.proposedPatch;
		if (patch && patch.edits && patch.edits.length) {
			lines += "\nProposed patch" + (patch.revision ? " on revision " + patch.revision : "") + " (" + (value.proposedPatch ? "structuredContent.proposedPatch.edits" : "structuredContent.error.details.proposedPatch.edits") + (patch.requiresChoice ? ", choose the marked value before applying" : patch.base === "submitted" ? ", apply to submitted text before code-set" : ", ready for code-patch edits") + "):" +
				patch.edits.slice(0, 12).map(function (edit) { return "\n- " + shown(edit) + (edit.confidence < patch.threshold ? " — " + String(edit.reason || "") : ""); }).join("") +
				(patch.edits.length > 12 ? "\n- " + (patch.edits.length - 12) + " more in structuredContent.proposedPatch.edits." : "");
		}
		if (patch && patch.unresolved && patch.unresolved.length) {
			lines += "\nNo mapping:" + patch.unresolved.slice(0, 5).map(function (entry) { return "\n- line " + entry.line + ": " + entry.reason; }).join("");
		}
		if (patch && patch.next) {
			lines += "\n" + patch.next;
		}
		return lines;
	}

	// A result with ok:false and no error object (a frontend action, for instance) still has a code for text clients:
	// its own, else the one of its first error diagnostic.
	function failedCode(value) {
		var code = typeof value.code === "string" ? value.code : "";
		if (!/^[A-Z][A-Z0-9_]{2,}$/.test(code)) code = String((failedDiagnostics(value)[0] || {}).code || "");
		return /^[A-Z][A-Z0-9_]{2,}$/.test(code) ? code : "TOOL_FAILED";
	}

	// The error diagnostics of a refusal answered as a result (ok:false, diagnostics, no error object), as an entity
	// model check or set answers an invalid model: its text said "The tool reported a failure" and nothing to fix, as a
	// client may show only the text of an isError result (L28F, 21/11).
	function failedDiagnostics(value) {
		return Array.isArray(value.diagnostics) ? value.diagnostics.filter(function (diagnostic) {
			return diagnostic && typeof diagnostic === "object" && diagnostic.severity !== "warning";
		}) : [];
	}

	function failedMessage(value) {
		if (value.message || value.title) return String(value.message || value.title);
		var count = failedDiagnostics(value).length;
		return count ? "Refused with " + count + " diagnostic" + (count > 1 ? "s" : "") : "The tool reported a failure";
	}

	// The first failed step of details.steps, with the error line of its output.
	function failedStepLine(value) {
		var steps = value.details && Array.isArray(value.details.steps) ? value.details.steps : [];
		var step = steps.filter(function (each) { return each && each.ok === false; })[0];
		if (!step) return "";
		var lines = String(step.stderr || "") + "\n" + String(step.stdout || "");
		lines = lines.split("\n").map(function (line) { return line.trim(); }).filter(function (line) { return !!line; });
		var cause = lines.filter(function (line) { return /^[A-Za-z.]*Error:/.test(line); }).pop()
			|| lines.filter(function (line) { return /\berror\b/i.test(line); }).pop() || lines.pop() || "";
		if (cause.length > 400) cause = cause.substring(0, 399) + "…";
		return " Step " + String(step.action || "?") + " failed" + (step.exitCode !== undefined && step.exitCode !== null ? " (exit " + step.exitCode + ")" : "") +
			(cause ? ": " + cause.replace(/\.$/, "") + "." : ".");
	}

	function valueKeys(value) {
		return value && typeof value === "object" ? Object.keys(value).filter(function (key) {
			return value[key] !== undefined;
		}) : [];
	}

	function textSummary(value) {
		value = value || {};
		if (!value || typeof value !== "object") {
			return String(value);
		}
		if (value.error) {
			return "Error [" + String(value.error.code || "FLOW_MCP_TOOL_ERROR") + "]: " + String(value.error.message || value.error).replace(/\.$/, "") + "." +
				errorDiagnosticLines(value.error) + errorFieldLines(value.error) + keptWorkingCopyLine(value) + intuitiveCallLines(value) + " See structuredContent.error.";
		}
		if (value.ok === false) {
			return "Error [" + failedCode(value) + "]: " + failedMessage(value).replace(/\.$/, "") + "." +
				failedStepLine(value) + errorDiagnosticLines({ diagnostics: failedDiagnostics(value) }, "structuredContent.diagnostics") + " See structuredContent.";
		}
		var parts = [];
		if (value.ok === true) {
			parts.push("OK");
		}
		if (value.name) {
			parts.push(String(value.name));
		}
		if (value.query && typeof value.query !== "object") {
			parts.push("query=\"" + value.query + "\"");
		}
		if (value.count !== undefined || value.total !== undefined) {
			parts.push("count=" + String(value.count !== undefined ? value.count : value.total));
		}
		if (value.nextCursor) {
			parts.push("nextCursor=" + value.nextCursor);
		}
		if (value.warnings && value.warnings.length) {
			parts.push("warnings=" + value.warnings.length + ": " +
				value.warnings.slice(0, 2).map(function (warning) {
					return warning.hint || warning.message || warning.code || "warning";
				}).join(" | "));
		} else if (Array.isArray(value.diagnostics) && value.diagnostics.some(function (item) { return item && item.severity === "warning"; })) {
			// A frontend source written or checked with warnings (a correction, a route spelling) says them in the text too.
			var warned = value.diagnostics.filter(function (item) { return item && item.severity === "warning"; });
			parts.push("warnings=" + warned.length + ": " + warned.slice(0, 3).map(function (warning) {
				return (warning.code ? "[" + warning.code + "] " : "") + String(warning.message || warning.hint || "warning").replace(/\.$/, "");
			}).join(" | "));
		}
		if (value.matches) {
			parts.push(String(value.matches.length) + " matches: " + listNames(value.matches, 6).join(", "));
		} else if (value.blocks) {
			parts.push(String(value.blocks.length) + " blocks: " + listNames(value.blocks, 8).join(", "));
		} else if (value.flows) {
			parts.push(String(value.flows.length) + " flows: " + listNames(value.flows, 8).join(", "));
		} else if (value.resources) {
			parts.push(String(value.resources.length) + " resources: " + listNames(value.resources, 6).join(", "));
		} else if (value.children) {
			parts.push(String(value.children.length) + " children: " + listNames(value.children, 8).join(", "));
		} else if (value.result !== undefined) {
			parts.push("result keys: " + valueKeys(value.result).slice(0, 10).join(", "));
		} else {
			var keys = valueKeys(value).slice(0, 12);
			if (keys.length) {
				parts.push("keys: " + keys.join(", "));
			}
		}
		if (value.registration && value.registration.sessionNote) {
			parts.push(String(value.registration.sessionNote).replace(/\.$/, ""));
		}
		if (value.registration && value.registration.accessibilityNote) {
			parts.push(String(value.registration.accessibilityNote).replace(/\.$/, ""));
		}
		parts.push(value.hints ? "Use structuredContent for data; pass hints=false after reading hints." : "Use structuredContent for data.");
		return parts.join(". ") + intuitiveCallLines(value);
	}

	// value: sanitized already (toolResult), the structuredContent the text summarizes.
	function textContent(value) {
		var notices = [];
		["accessibilityNote", "operatorNote", "argumentWarning"].forEach(function (key) {
			if (value && value[key]) {
				var text = String(value[key]);
				notices.push(key + ": " + (text.length > 2000 ? text.substring(0, 2000) + "… (see structuredContent)" : text));
			}
		});
		return [{
			type: "text",
			text: (notices.length ? notices.join("\n") + "\n" : "") + textSummary(value)
		}];
	}

	function projectProperties() {
		return {
			project: { type: "string", description: "Target Convertigo project name." },
			projectDir: { type: "string", description: "Target project directory for standalone tests." }
		};
	}

	function addProjectProperties(properties) {
		properties = properties || {};
		var project = projectProperties();
		Object.keys(project).forEach(function (key) {
			properties[key] = project[key];
		});
		return properties;
	}

	function boolArg(value, fallback) {
		if (value === undefined || value === null || value === "") {
			return fallback;
		}
		if (value === true || value === false) {
			return value;
		}
		var text = String(value).toLowerCase();
		if (text === "true" || text === "1" || text === "yes") {
			return true;
		}
		if (text === "false" || text === "0" || text === "no") {
			return false;
		}
		return fallback;
	}


	// An unknown project name, told with the projects this server has: the nearest first ("Did you mean"), then the
	// others, bounded (it97, 13/11: about 300 blind searches for a library absent from the server).
	function unknownProjectText(asked, names) {
		var wanted = String(asked || ""), key = function (s) { return String(s).toLowerCase().replace(/[^a-z0-9]/g, ""); };
		var list = [];
		(names || []).forEach(function (n) { n = String(n); if (n && list.indexOf(n) < 0) list.push(n); });
		list.sort();
		function distance(a, b) {
			var d = [], i, j;
			for (i = 0; i <= a.length; i++) d[i] = [i];
			for (j = 0; j <= b.length; j++) d[0][j] = j;
			for (i = 1; i <= a.length; i++) for (j = 1; j <= b.length; j++)
				d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1));
			return d[a.length][b.length];
		}
		var k = key(wanted), near = list.filter(function (n) {
			var other = key(n);
			return other && k && (other.indexOf(k) >= 0 || k.indexOf(other) >= 0 || distance(other, k) <= Math.max(2, Math.floor(k.length / 4)));
		}).slice(0, 5);
		var shown = list.slice(0, 40);
		return (near.length ? " Did you mean " + near.join(", ") + "?" : "") +
			(list.length ? " Projects of this server: " + shown.join(", ") + (list.length > shown.length ? ", … (" + list.length + ")" : "") + "." :
				" This server has no project.") +
			(near.length ? "" : " A library absent from this list is not installed: do not search it under other names.");
	}

	function serverProjectNames() {
		try {
			var names = [], it = Packages.com.twinsoft.convertigo.engine.Engine.theApp.databaseObjectsManager.getAllProjectNamesList(false).iterator();
			while (it.hasNext()) names.push(String(it.next()));
			return names;
		} catch (e) {
			return [];
		}
	}

	function resolveProjectDir(args) {
		args = args || {};
		if (args.projectDir || !args.project) {
			return args;
		}
		if (typeof Packages === "undefined") {
			throw new Error("Cannot resolve project without a live Convertigo runtime: " + args.project);
		}
		var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
		var project = Engine.theApp.databaseObjectsManager.getOriginalProjectByName(String(args.project), true);
		if (project == null) {
			throw new Error("Unknown Convertigo project: " + args.project + "." + unknownProjectText(args.project, serverProjectNames()));
		}
		args.projectDir = String(project.getDirPath());
		return args;
	}

	function splitAuthoringParentPath(value) {
		value = String(value || "").trim();
		if (!value) {
			return null;
		}
		var separator = value.indexOf("::");
		if (separator === -1) {
			return { project: "", path: value };
		}
		return {
			project: value.substring(0, separator).trim(),
			path: value.substring(separator + 2).trim()
		};
	}

	// A tree focusPath is the unqualified path; the qualified Project::path (parentPath) is accepted too, and a
	// configuration path (config.*, configs.*, engine.*) is on the backend surface.
	function normalizeAuthoringFocusPath(name, args) {
		["focusPath", "rootPath", "path"].forEach(function (key) {
			var focus = typeof args[key] === "string" ? splitAuthoringParentPath(args[key]) : null;
			if (!focus || !focus.project) return;
			if (args.project && String(args.project) !== focus.project) {
				throw new Error(name + " " + key + " project " + focus.project + " conflicts with project " + args.project + ".");
			}
			args.project = focus.project;
			args[key] = focus.path;
		});
		var path = String(args.focusPath || args.rootPath || args.path || "");
		if (name === "authoring-tree" && !args.surface && /^(?:config|configs|engine)(?:\.|$)/.test(path)) {
			args.surface = "backend";
		}
		return args;
	}

	function normalizeAuthoringParentPath(name, args) {
		if (name === "authoring-tree" || name === "frontend-svelte-tree") {
			return normalizeAuthoringFocusPath(name, args);
		}
		if (["authoring-palette", "authoring-mutate", "frontend-svelte-palette", "frontend-svelte-mutate"].indexOf(name) === -1) {
			return args;
		}
		var parent = splitAuthoringParentPath(args.parentPath);
		// a qualified focusPath (Project::path, the parentPath of an authoring-tree node) names its project and path too
		if (!parent && typeof args.focusPath === "string" && args.focusPath.indexOf("::") !== -1) {
			parent = splitAuthoringParentPath(args.focusPath);
		}
		if (!parent) {
			return args;
		}
		if (parent.project) {
			if (args.project && String(args.project) !== parent.project) {
				throw new Error(name + " parentPath project " + parent.project + " conflicts with project " + args.project + ".");
			}
			args.project = parent.project;
		}
		if (!args.project && !args.projectDir) {
			throw new Error(name + " expects a qualified parentPath returned by authoring-tree, for example Project::frontends.svelte.routes.");
		}
		if (parent.path) {
			args.focusPath = parent.path;
			authoringFocusSurface(args, parent.path);
		}
		return args;
	}

	// The surface of a palette or mutate focus that names none: the frontend tree for frontends.*, the backend tree for the
	// engine, its catalog and the configuration (config.*, configs), as authoring-tree shows them.
	function authoringFocusSurface(args, path) {
		if (args.surface || !path) return;
		if (/^frontends(?:\.|$)/.test(path)) {
			args.surface = "frontend";
			if (/^frontends\.svelte(?:\.|$)/.test(path) && !args.builder) {
				args.builder = "svelte";
			}
		} else if (/^(?:engine|catalog|config|configs)(?:\.|$)/.test(path)) {
			args.surface = "backend";
		}
	}

	function qualifyAuthoringPath(args, path) {
		path = String(path || "");
		return args && args.project ? String(args.project) + "::" + path : path;
	}

	// The existing paths nearest to an unknown focusPath: shared leading segments first, then the last segment.
	function nearestAuthoringPaths(wanted, tree, limit) {
		var segments = String(wanted || "").split("."), last = segments[segments.length - 1].toLowerCase();
		var scored = [];
		(function walk(node) {
			(node && node.children || []).forEach(function (child) {
				var path = String(child && child.path || "");
				if (path) {
					var parts = path.split("."), common = 0;
					while (common < parts.length && common < segments.length && parts[common] === segments[common]) common++;
					var tail = parts[parts.length - 1].toLowerCase();
					var prefix = 0;
					while (prefix < tail.length && prefix < last.length && tail[prefix] === last[prefix]) prefix++;
					var score = common * 4 + (tail === last ? 6 : last && (tail.indexOf(last) !== -1 || last.indexOf(tail) !== -1 ||
						prefix >= Math.min(4, last.length)) ? 3 : 0);
					if (score > 0) scored.push({ path: path, score: score });
				}
				walk(child);
			});
		})(tree);
		scored.sort(function (a, b) { return b.score - a.score || a.path.length - b.path.length || (a.path < b.path ? -1 : 1); });
		var top = scored.map(function (item) { return item.path; });
		if (!top.length) top = (tree && tree.children || []).map(function (child) { return String(child.path || ""); });
		return top.filter(function (path) { return path; }).slice(0, limit || 3);
	}

	// Natural forms of focusPath seen in the light bench of 06/11 (it4): the project name, "frontends" or "frontend", a
	// page or layout source file. Each one reads as the node it names in the unfocused tree (tree); any other unknown
	// path keeps AUTHORING_TREE_FOCUS_NOT_FOUND with its nearest paths. Returns { path, note } or null.
	function authoringFocusAlias(args, wanted, tree) {
		wanted = String(wanted || "").trim().replace(/\\/g, "/");
		var project = String(args && args.project || "");
		var bare = wanted.replace(/^[^:\/]+::/, "");
		var paths = [];
		(function walk(node) {
			(node && node.children || []).forEach(function (child) {
				if (child && child.path) paths.push(String(child.path));
				walk(child);
			});
		})(tree);
		paths.sort(function (a, b) { return a.length - b.length || (a < b ? -1 : 1); });
		function note(path, what) {
			return { path: path, note: "focusPath \"" + wanted + "\" read as " + (path ? "\"" + path + "\"" : "the root of the tree") +
				" (" + what + "). Pass that path next time." };
		}
		if (!wanted) return null;
		if (project && (bare === "" || bare === project)) return note("", "the project");
		if (/^frontends?$/i.test(bare)) {
			var root = paths.filter(function (path) { return path === "frontends" || path.indexOf("frontends.") === 0; })[0];
			return root ? note(root, "the frontend root") : null;
		}
		var source = /(?:^|\/)(src\/routes\/(?:.*\/)?\+(?:page|layout)[^\/]*\.svelte)$/.exec(bare);
		if (source) {
			var base = function (name) {
				return String(name).replace(/[^A-Za-z0-9_]/g, "_").replace(/_+/g, "_").replace(/_(?:flow_)?svelte$/, "");
			};
			var token = base(source[1]);
			var page = paths.filter(function (path) {
				var last = base(path.split(".").pop());
				return last === token || last.slice(-token.length - 1) === "_" + token;
			})[0];
			return page ? note(page, "the node of that source file") : null;
		}
		return null;
	}

	// AUTHORING_TREE_FOCUS_NOT_FOUND says the expected form and proposes the nearest existing paths (tree: the
	// unfocused tree of the same request), so the caller retries without reading the whole tree.
	function authoringFocusNotFound(args, value, tree) {
		var error = value && value.error;
		if (!error || error.code !== "AUTHORING_TREE_FOCUS_NOT_FOUND" && error.code !== "AUTHORING_FOCUS_NOT_FOUND") return value;
		var wanted = String(value.focusPath || args.focusPath || args.rootPath || args.path || "");
		var nearest = nearestAuthoringPaths(wanted, tree, 3).map(function (path) { return qualifyAuthoringPath(args, path); });
		value.nearestPaths = nearest;
		error.hint = "focusPath is a path returned by this tree, unqualified (for example frontends.svelte.routes.<page-id>) or " +
			"qualified as Project::<path> (its parentPath). Configuration (config.*) is on surface:\"backend\"." +
			(nearest.length ? " Nearest existing paths: " + nearest.join(", ") + "." : "");
		if (nearest.length) value.next = "Retry with focusPath:\"" + nearest[0] + "\", or another nearest path.";
		return value;
	}

	function qualifyAuthoringResult(args, value) {
		if (!value || typeof value !== "object") {
			return value;
		}
		function qualifyNode(node) {
			if (!node || typeof node !== "object") {
				return;
			}
			if (node.path !== undefined && node.path !== null) {
				node.parentPath = qualifyAuthoringPath(args, node.path);
			}
			(node.children || []).forEach(qualifyNode);
		}
		(value.children || []).forEach(qualifyNode);
		if (!value.error && value.path !== undefined && value.path !== null) value.parentPath = qualifyAuthoringPath(args, value.path);
		if (value.focus && value.focus.path !== undefined) {
			value.focus.parentPath = qualifyAuthoringPath(args, value.focus.path);
		}
		if (value.focusPath !== undefined && value.focusPath !== null) {
			value.parentPath = qualifyAuthoringPath(args, value.focusPath);
		} else if (value.focus && value.focus.path !== undefined) {
			value.parentPath = value.focus.parentPath;
		}
		return value;
	}

	/**
	 * Hands a Project Explorer reload to the queue of the tree refreshes of the project, in a Studio that has it
	 * (ProjectTreeObject.reloadWrittenObject): the projections the reload compares are made off the UI thread (on a
	 * large project, the whole tree of its Flow engine), the writes received meanwhile are merged into one pass, and
	 * the UI thread only updates its tree, inside reloadNotingProjectFlag (the flag lock taken briefly before and after
	 * the reload, never during it). written: the project when objects were added (its whole tree), one of its Flows, or
	 * null for sources only; engineSources: the kind of the sources written or removed that the tree of the Flow engine
	 * shows ("frontend", "catalog", "runtime", which picks the caches invalidated), "" for none; refreshResources: the
	 * files written become Eclipse resources first, off the UI thread. Called on the UI thread (the explorer model).
	 * @return false in an older Studio, or for an object the queue does not reload: the caller reloads it itself
	 */
	function queueStudioReload(view, project, written, engineSources, refreshResources) {
		var projectTreeObject = null;
		try {
			projectTreeObject = view.getProjectRootObject(String(project.getName()));
		} catch (_noProjectTree) {
			return false;
		}
		if (projectTreeObject == null || typeof projectTreeObject.reloadWrittenObject !== "function") {
			return false;
		}
		var aroundReload = new Packages.java.util.function.Consumer({ accept: function (reload) {
			reloadNotingProjectFlag(project, function () {
				reload.run();
			});
		}});
		return projectTreeObject.reloadWrittenObject(written == null ? null : written, String(engineSources || ""),
			refreshResources === true, aroundReload) === true;
	}

	/**
	 * The UI part of studioRefreshQName: queued (see queueStudioReload), or, in an older Studio, the object reloaded
	 * here, its projections made on the UI thread.
	 * @return "queued" or "reloaded"
	 */
	function studioReloadObject(view, target) {
		var project = target.getProject();
		if (queueStudioReload(view, project, target, "", false)) {
			return "queued";
		}
		reloadNotingProjectFlag(project, function () {
			view.reloadDatabaseObject(target);
			var treeObject = view.findTreeObjectByUserObject(target);
			if (treeObject != null) {
				view.refreshTreeObject(treeObject);
			}
		});
		return "reloaded";
	}

	function studioRefreshQName(qname) {
		var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
		var System = java.lang.System;
		var result = {
			status: "pending",
			message: "",
			qname: String(qname || ""),
			refreshed: false,
			refreshedQName: "",
			studioMode: false,
			timestamp: Number(System.currentTimeMillis())
		};
		try {
			result.studioMode = Engine.isStudioMode() === true;
		} catch (_ignoreStudioMode) {
			result.studioMode = false;
		}
		if (!result.studioMode) {
			result.status = "skipped";
			result.message = "Refresh skipped: Convertigo Studio required";
			return result;
		}
		if (!result.qname) {
			result.status = "skipped";
			result.message = "Refresh skipped: empty QName";
			return result;
		}
		try {
			var target = Engine.theApp.databaseObjectsManager.getDatabaseObjectByQName(result.qname);
			if (target == null) {
				result.status = "skipped";
				result.message = "Refresh skipped: database object not found";
				return result;
			}
			var ConvertigoPlugin = Packages.com.twinsoft.convertigo.eclipse.ConvertigoPlugin;
			var Runnable = Packages.java.lang.Runnable;
			var plugin = ConvertigoPlugin.getDefault();
			if (plugin == null) {
				result.status = "skipped";
				result.message = "Refresh skipped: Project Explorer view not available";
				return result;
			}
			ConvertigoPlugin.asyncExec(new Runnable({ run: function () {
				try {
					var view = plugin.getProjectExplorerView();
					if (view == null) {
						return;
					}
					studioReloadObject(view, target);
				} catch (e) {
					ConvertigoPlugin.logException(e, "Unable to refresh Project Explorer after Flow MCP update", false);
				}
			}}));
			result.status = "scheduled";
			result.message = "Project Explorer refresh scheduled";
			result.scheduled = true;
			result.refreshedQName = String(target.getQName());
		} catch (e) {
			result.status = "error";
			result.message = String(e);
			result.error = String(e);
		}
		return result;
	}

	function runtimeProjectFromArgs(args) {
		args = args || {};
		var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
		var dbom = Engine.theApp.databaseObjectsManager;
		var projectName = String(args.project || "").trim();
		if (projectName) {
			return dbom.getOriginalProjectByName(projectName, true);
		}
		if (!args.projectDir) {
			return null;
		}
		var projectDir = canonicalPath(new File(String(args.projectDir)).getCanonicalFile());
		var names = dbom.getAllProjectNamesList(true);
		for (var i = 0; i < names.size(); i++) {
			try {
				var project = dbom.getOriginalProjectByName(String(names.get(i)), false);
				if (project != null && canonicalPath(new File(String(project.getDirPath())).getCanonicalFile()) === projectDir) {
					return project;
				}
			} catch (_ignoreProjectMatch) {
			}
		}
		return null;
	}

	/**
	 * The UI part of studioRefreshFlowEngine: queued (see queueStudioReload), the resources refreshed and the tree of
	 * the Flow engine projected off the UI thread; in an older Studio, everything here, on the UI thread. A frontend
	 * write invalidates the caches of the project frontend in the queue (the notification of each source invalidates
	 * by its kind); a removal (any other reason) the data caches of every project, as here.
	 * @return "queued", "reloaded" or "skipped" (no Project Explorer)
	 */
	function studioReloadFrontend(plugin, project, reason) {
		var ConvertigoPlugin = Packages.com.twinsoft.convertigo.eclipse.ConvertigoPlugin;
		var queueView = plugin.getProjectExplorerView();
		var engineSources = String(reason || "") === "frontend-source-mutation" ? "frontend" : "catalog";
		if (queueView != null && queueStudioReload(queueView, project, null, engineSources, true)) {
			return "queued";
		}
		try {
			var IResource = Packages.org.eclipse.core.resources.IResource;
			var iProject = plugin.getProjectPluginResource(String(project.getName()));
			if (iProject != null) {
				iProject.refreshLocal(IResource.DEPTH_INFINITE, null);
			}
		} catch (resourceError) {
			ConvertigoPlugin.logException(resourceError, "Unable to refresh Eclipse resources after Flow MCP frontend update", false);
		}
		try {
			Packages.com.twinsoft.convertigo.engine.flow.FlowEngineBridge.invalidateDataCaches();
		} catch (cacheError) {
			ConvertigoPlugin.logException(cacheError, "Unable to invalidate Flow authoring caches after Flow MCP frontend update", false);
		}
		try {
			Packages.com.twinsoft.convertigo.engine.flow.FlowStudioSupport.clearCatalogCache(project);
		} catch (catalogError) {
			ConvertigoPlugin.logException(catalogError, "Unable to clear Flow Studio catalog cache after Flow MCP frontend update", false);
		}
		var view = plugin.getProjectExplorerView();
		if (view == null) {
			return "skipped";
		}
		var flowEngine = project.getFlowEngine();
		var treeObject = flowEngine == null ? null : view.findTreeObjectByUserObject(flowEngine);
		reloadNotingProjectFlag(project, function () {
			if (treeObject != null) {
				view.reloadTreeObject(treeObject);
				view.refreshTreeObject(treeObject);
			} else {
				view.refreshTree();
			}
		});
		return "reloaded";
	}

	function studioRefreshFlowEngine(args, reason) {
		var result = {
			status: "pending",
			message: "",
			project: String(args && args.project || ""),
			reason: String(reason || ""),
			studioMode: false,
			scheduled: false,
			refreshed: false,
			timestamp: Number(System.currentTimeMillis())
		};
		try {
			var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
			result.studioMode = Engine.isStudioMode() === true;
			if (!result.studioMode) {
				result.status = "skipped";
				result.message = "Refresh skipped: Convertigo Studio required";
				return result;
			}
			var project = runtimeProjectFromArgs(args);
			if (project == null) {
				result.status = "skipped";
				result.message = "Refresh skipped: project not found";
				return result;
			}
			result.project = String(project.getName());
			var ConvertigoPlugin = Packages.com.twinsoft.convertigo.eclipse.ConvertigoPlugin;
			var Runnable = Packages.java.lang.Runnable;
			var plugin = ConvertigoPlugin.getDefault();
			if (plugin == null) {
				result.status = "skipped";
				result.message = "Refresh skipped: Studio plugin not available";
				return result;
			}
			ConvertigoPlugin.asyncExec(new Runnable({ run: function () {
				try {
					studioReloadFrontend(plugin, project, reason);
				} catch (e) {
					ConvertigoPlugin.logException(e, "Unable to refresh Project Explorer after Flow MCP frontend update", false);
				}
			}}));
			result.status = "scheduled";
			result.message = "FlowEngine Project Explorer refresh scheduled";
			result.scheduled = true;
		} catch (e) {
			result.status = "error";
			result.message = String(e);
			result.error = String(e);
		}
		return result;
	}

	function projectSequenceByName(project, name) {
		try {
			return project.getSequenceByName(String(name || ""));
		} catch (_ignoreMissingSequence) {
			return null;
		}
	}

	function isFlowDbo(dbo) {
		if (dbo == null) {
			return false;
		}
		try {
			var Flow = Packages.java.lang.Class.forName("com.twinsoft.convertigo.beans.flow.Flow");
			return Flow.isInstance(dbo);
		} catch (_ignoreFlowClass) {
		}
		try {
			return String(dbo.getClass().getName()) === "com.twinsoft.convertigo.beans.flow.Flow";
		} catch (_ignoreClassName) {
			return false;
		}
	}

	var localSharedMaps = {};

	// The Flow runtimes of a server are separate scopes: maps shared by all of them live in the servlet context.
	function sharedMap(attribute) {
		var servletContext = Packages.com.twinsoft.convertigo.engine.Engine.getServletContext();
		if (servletContext == null) {
			return localSharedMaps[attribute] || (localSharedMaps[attribute] = new Packages.java.util.concurrent.ConcurrentHashMap());
		}
		var map = servletContext.getAttribute(attribute);
		if (map == null) {
			new Packages.org.mozilla.javascript.Synchronizer(function () {
				if (servletContext.getAttribute(attribute) == null) {
					servletContext.setAttribute(attribute, new Packages.java.util.concurrent.ConcurrentHashMap());
				}
			}, servletContext)();
			map = servletContext.getAttribute(attribute);
		}
		return map;
	}

	function projectFlagLock(project) {
		var locks = sharedMap("lib_flow_mcp.projectFlagLocks");
		var key = String(project.getName());
		locks.putIfAbsent(key, new Packages.java.util.concurrent.locks.ReentrantLock());
		return locks.get(key);
	}

	function studioReloadFlags() {
		return sharedMap("lib_flow_mcp.studioReloadProjectFlags");
	}

	/**
	 * Serializes the MCP writes of the change flag of a project. A Flow registration lowers the flag that
	 * project.add() raised back to the value it read first: a flag raised or lowered by another call in the
	 * meantime would be lost. Returns the function that releases the lock (a no-op when it was not acquired).
	 */
	function lockProjectFlags(project, status) {
		var lock = null;
		// a Studio reload running meanwhile does not take this write for its own mark, lock acquired or not
		projectFlagWrites(project);
		try {
			lock = projectFlagLock(project);
			if (!lock.tryLock(30, Packages.java.util.concurrent.TimeUnit.SECONDS)) {
				lock = null;
				if (status) {
					status.error = "timeout";
				}
			}
		} catch (noLock) {
			lock = null;
			if (status) {
				status.error = String(noLock && noLock.message || noLock);
			}
		}
		if (status) {
			status.acquired = lock != null;
		}
		var ended = false;
		return function () {
			if (!ended) {
				ended = true;
				projectFlagWrites(project);
			}
			if (lock != null) {
				lock.unlock();
				lock = null;
			}
		};
	}

	/**
	 * Counts the writes of the change flag of a project (one at the start of a write, one at its end) and returns the
	 * count: a reload that sees the same count before and after it ran alone.
	 */
	function projectFlagWrites(project, read) {
		var counters = sharedMap("lib_flow_mcp.projectFlagWrites");
		var key = String(project.getName());
		counters.putIfAbsent(key, new Packages.java.util.concurrent.atomic.AtomicLong());
		var counter = counters.get(key);
		return Number(read === true ? counter.get() : counter.incrementAndGet());
	}

	/** Runs fn under the flag lock if it is free within 2 s; returns whether it ran. */
	function brieflyWithProjectFlagLock(project, fn) {
		var lock = null;
		try {
			lock = projectFlagLock(project);
			if (!lock.tryLock(2, Packages.java.util.concurrent.TimeUnit.SECONDS)) {
				return false;
			}
		} catch (_noLock) {
			return false;
		}
		try {
			fn();
			return true;
		} finally {
			lock.unlock();
		}
	}

	/**
	 * Runs a Project Explorer reload (UI thread) and notes when it is the reload that marked the project as
	 * changed: the Studio marks the project of any changed child, such as a Flow engine holding the draft of
	 * another Flow, and only a Save lowers it. The note carries Project.getLastChange(), so that any later
	 * change of the project invalidates it.
	 * The flag lock is taken before and after the reload, never during it: a reload can wait minutes on the UI thread
	 * (for the frontend authoring lock, for a dialog), and a lock held meanwhile made every Flow registration wait 30 s
	 * and then write its flags without it. A flag write that ran during the reload (another count) leaves the mark,
	 * as does a lock busy for more than 2 s.
	 */
	function reloadNotingProjectFlag(project, reload) {
		var before = null;
		brieflyWithProjectFlagLock(project, function () {
			// the reload also moves lastChange when the project is already marked: a reload-only mark is followed
			before = {
				writes: projectFlagWrites(project, true),
				reloadOnly: project.hasChanged !== true || studioReloadNoted(project, Number(project.getLastChange()))
			};
		});
		reload();
		if (before == null || before.reloadOnly !== true) {
			return;
		}
		brieflyWithProjectFlagLock(project, function () {
			if (project.hasChanged === true && projectFlagWrites(project, true) === before.writes) {
				studioReloadFlags().put(String(project.getName()), Packages.java.lang.Long.valueOf(project.getLastChange()));
			}
		});
	}

	/** Whether the noted reload mark is still the last change of the project (lastChange read before ours). */
	function studioReloadNoted(project, lastChange) {
		try {
			var noted = studioReloadFlags().get(String(project.getName()));
			return noted != null && Number(noted) === Number(lastChange);
		} catch (_noNote) {
			return false;
		}
	}

	/** Unsaved work of the project besides its own flag: Flow or engine drafts, changed or new objects. */
	function projectHoldsUnsavedWork(project) {
		var projectQName = String(project.getQName());
		return pendingStudioDrafts(project, "").length > 0 || unsavedProjectChanges(project, "").some(function (qname) {
			return qname !== projectQName;
		});
	}

	function withProjectFlagLock(project, fn) {
		var unlock = lockProjectFlags(project);
		try {
			return fn();
		} finally {
			unlock();
		}
	}

	function registerFlowDbo(args, writeResult) {
		args = args || {};
		var result = {
			requested: false,
			registered: false,
			created: false,
			updated: false,
			saved: false,
			projectSaved: false,
			flowDeclarationSaved: false,
			saveMode: "fast",
			refreshed: false,
			qname: "",
			message: ""
		};
		if (!args.project || boolArg(args.register, true) !== true) {
			result.message = !args.project ? "Skipped: project is required to register a Flow DBO" : "Skipped: register=false";
			return result;
		}
		result.requested = true;
		if (typeof Packages === "undefined") {
			result.message = "Skipped: live Convertigo runtime is unavailable";
			return result;
		}
		var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
		var project = Engine.theApp.databaseObjectsManager.getOriginalProjectByName(String(args.project), false);
		if (project == null) {
			throw new Error("Unable to register Flow DBO: unknown project " + args.project);
		}
		result.projectFlagLock = {};
		var unlockProjectFlags = lockProjectFlags(project, result.projectFlagLock);
		try {
			var projectWasChanged = false;
			var projectLastChange = -1;
			try {
				projectWasChanged = project.hasChanged === true;
				projectLastChange = Number(project.getLastChange());
			} catch (_ignoreProjectChanged) {
			}
			var includeTrace=args.includeTrace;
			if(includeTrace!==undefined&&typeof includeTrace!=="boolean"){
				var error=new Error("includeTrace takes true or false, not "+JSON.stringify(includeTrace)+".");
				error.code="NATIVE_PROPERTY_VALUE_INVALID";
				throw error;
			}
			var name = String(args.name || "");
			var saveProject = assertProjectSaveAllowed(args, name);
			var sequence = projectSequenceByName(project, name);
			var flow = null;
			var flowWasChanged = false;
			if (sequence != null) {
				if (!isFlowDbo(sequence)) {
					throw new Error("Unable to register Flow DBO: " + args.project + "." + name + " already exists and is not a Flow.");
				}
				flow = sequence;
				try {
					flowWasChanged = flow.hasChanged === true;
				} catch (_ignoreFlowChanged) {
				}
				result.updated = true;
			} else {
				assertFlowNameFree(args, name);
				var Flow = Packages.com.twinsoft.convertigo.beans.flow.Flow;
				flow = new Flow();
				flow.bNew = true;
				flow.setName(name);
				flow.setIncludeTrace(boolArg(args.includeTrace, false));
				project.add(flow);
				result.created = true;
			}
			if (writeResult && String(writeResult.format || "") === "flowscript" &&
					writeResult.code !== undefined && writeResult.code !== null) {
				flow.setFlowSource(String(writeResult.code));
			} else if (writeResult && writeResult.source !== undefined && writeResult.source !== null) {
				flow.setFlowSource(String(writeResult.source));
			}
			if (writeResult && writeResult.flowMetadata && typeof writeResult.flowMetadata.authenticatedContextRequired === "boolean") flow.setAuthenticatedContextRequired(writeResult.flowMetadata.authenticatedContextRequired);
			result.flagsBeforeFastSaveClean = flowDboFlags(project, flow);
			result.registered = true;
			result.qname = String(flow.getQName());
			try {
				flow.hasChanged = true;
				project.hasChanged = true;
			} catch (_ignoreDirtyFlags) {
			}
			if (saveProject) {
				result.saveMode = "project";
				Engine.theApp.databaseObjectsManager.exportProject(project);
				result.saved = true;
				result.projectSaved = true;
			} else {
				result.saved = true;
				result.flowDeclarationSaved = saveFlowDeclaration(project, flow, name, args, writeResult);
				// A mark only left by a Studio reload goes once nothing is unsaved; while drafts remain, the note
				// follows the lastChange our own add() moved.
				var reloadNoted = projectWasChanged && studioReloadNoted(project, projectLastChange);
				if (reloadNoted && !projectHoldsUnsavedWork(project)) {
					projectWasChanged = false;
					studioReloadFlags().remove(String(project.getName()));
				}
				markFastSavedClean(project, flow, projectWasChanged, flowWasChanged);
				if (reloadNoted && projectWasChanged) {
					studioReloadFlags().put(String(project.getName()), Packages.java.lang.Long.valueOf(project.getLastChange()));
				}
			}
		} finally {
			unlockProjectFlags();
		}
		result.flagsAfterFastSaveClean = flowDboFlags(project, flow);
		sessionReport(project, result);
		accessibilityReport(Engine, writeResult, result, flow);
		try {
			Engine.theApp.schemaManager.clearCache(String(project.getName()));
			result.schemaCacheCleared = true;
		} catch (_ignoreSchemaCache) {
		}
		if (boolArg(args.refresh, true) === true) {
			result.studioRefresh = studioRefreshQName(result.created ? String(project.getName()) : String(flow.getQName()));
			result.refreshed = result.studioRefresh && (result.studioRefresh.refreshed === true || result.studioRefresh.scheduled === true);
		}
		result.message = result.created ? "Flow DBO created" : "Flow DBO updated";
		return result;
	}

	// A promotion saves sources and the project declaration and leaves the HTTP sessions alone: the project reloaded
	// keeps the authenticated user of each session (SessionAttribute.authenticatedUser, in the HTTP session). What a
	// client logged in before loses after a pause is its session, closed after httpSessionTimeout idle seconds: 60 in
	// the projects the bootstrap created before 1800 became its default, which looked like each promotion logging
	// the client out. The answer says so.
	function sessionReport(project, result) {
		result.sessionsReset = false;
		try {
			var timeout = Number(project.getHttpSessionTimeout());
			if (!isFinite(timeout)) return;
			result.httpSessionTimeout = timeout;
			if (timeout > 0 && timeout < 300) {
				result.sessionNote = "Project " + String(project.getName()) + " closes an HTTP session idle for " + timeout +
					" s (httpSessionTimeout): a client that logged in before a pause must log in again, promotion or not. " +
					"For API clients and long tests, set the project property HTTP session timeout to 1800 (the Convertigo default).";
			}
		} catch (_ignoreSessionTimeout) {
		}
	}

	// Promotion in Studio points to the execution tools that can check a private Flow's result.
	// A Flow whose source declares no accessibility takes its property, private by default since 8.5.0: a server refuses
	// it over HTTP to anyone but an administrator, while code-run and requestable-execute run it. An agent proved its API
	// through the MCP only and handed private Flows to an HTTP client (it150, L2). The promotion says so.
	function accessibilityReport(Engine, writeResult, result, flow) {
		try {
			var header = sourceHeader(writeResult);
			if (header !== null && !/(^|[\s{,])["']?accessibility["']?\s*:/i.test(header) && flow
					&& typeof flow.isPrivateAccessibility === "function" && flow.isPrivateAccessibility() === true) {
				result.accessibilityNote = UNDECLARED_PRIVATE_NOTE;
				return;
			}
			if (Engine.isStudioMode() !== true || !declaresPrivateAccessibility(writeResult)) return;
			result.accessibilityNote = STUDIO_PRIVATE_NOTE;
		} catch (_ignoreAccessibility) {
		}
	}

	var STUDIO_PRIVATE_NOTE = "Check the private Flow's result with code-run or requestable-execute.";

	// The runs of the MCP (code-run, requestable-execute) execute a private Flow too. Agents proved their API that way
	// and handed private Flows to an HTTP client, the note of code-promote read and ignored (it150 L2, it155 L5): the
	// answer of the run itself says that the result is proved and that a client is refused.
	// resolve(projectName, flowName): the Flow DBO, the engine's by default.
	function runAccessibilityNote(request, resolve) {
		var tool = toolName(request), args = toolArguments(request) || {};
		if (tool !== "code-run" && tool !== "flow-code-run" && tool !== "requestable-execute") return "";
		try {
			var projectName = String(args.project || "").trim();
			var flowName = String(args.name || "").trim();
			if (!flowName && args.qname) flowName = String(args.qname).split(".").pop();
			var requestable = String(args.requestable || "").trim();
			if (requestable) {
				var dot = requestable.lastIndexOf(".");
				flowName = requestable.substring(dot + 1);
				if (dot > 0) projectName = requestable.substring(0, dot);
			}
			if (!projectName || !flowName || args.sourceFile) return "";
			var flow = (resolve || function (projectName, flowName) {
				var project = runtimeProjectFromArgs({ project: projectName });
				return project ? projectSequenceByName(project, flowName) : null;
			})(projectName, flowName);
			if (!flow || typeof flow.isPrivateAccessibility !== "function" || flow.isPrivateAccessibility() !== true) return "";
			return flowName + " is private: this run proves its result; an anonymous or non-administrator client is refused " +
				"(\"Unable to execute the requested requestable\"). If a frontend or an external client calls it, declare accessibility: \"public\" " +
				"(listed) or \"hidden\" (not listed) in its _flow header, then code-promote.";
		} catch (_unresolvedFlow) {
			return "";
		}
	}

	var UNDECLARED_PRIVATE_NOTE = "No accessibility declared: this Flow is private (the default), refused over HTTP to anyone but an " +
		"administrator, while code-run and requestable-execute run it. If a frontend or an external client calls it, declare " +
		"accessibility: \"public\" (listed) or \"hidden\" (not listed) in its _flow header.";

	// @return the header of the saved source (before the function), null when the answer has no source
	function sourceHeader(writeResult) {
		var code = writeResult && (writeResult.code !== undefined && writeResult.code !== null ? writeResult.code : writeResult.source);
		if (code === undefined || code === null) return null;
		var text = String(code);
		var body = text.search(/(^|\n)\s*(?:async\s+)?(?:function|flow)\s+[A-Za-z_$]/);
		return body < 0 ? text : text.substring(0, body);
	}

	// @return whether the saved source declares _flow.accessibility private (its header, before the function)
	function declaresPrivateAccessibility(writeResult) {
		var header = sourceHeader(writeResult);
		return header !== null && /(^|[\s{,])["']?accessibility["']?\s*:\s*["']private["']/i.test(header);
	}

	function saveFlowDeclaration(project, flow, name, args, writeResult) {
		args = args || {};
		var projectDir = new File(String(project.getDirPath()));
		var projectFile = new File(projectDir, "c8oProject.yaml");
		var Yaml = Packages.com.twinsoft.convertigo.engine.util.YamlConverter;
		if (projectFile.isFile() && String(Yaml.getFormat(projectFile)) === "STANDARD") {
			return saveStandardFlowDeclaration(projectFile, flow, name, args, writeResult);
		}
		var sequencesDir = new File(new File(projectDir, "_c8oProject"), "sequences");
		var sequenceFile = new File(sequencesDir, String(name) + ".yaml");
		var changed = false;
		if (!sequenceFile.isFile()) {
			writeUtf8(sequenceFile, "includeTrace: " + (boolArg(args.includeTrace, false) ? "true" : "false") + "\n");
			changed = true;
		}
		var nativeContent = readUtf8(sequenceFile), nativeNext = nativeContent.replace(/^authenticatedContextRequired:.*\n/gm, "");
		if (flow.getAuthenticatedContextRequired()) nativeNext = "authenticatedContextRequired: true\n" + nativeNext;
		if (nativeNext !== nativeContent) { writeUtf8(sequenceFile, nativeNext); changed = true; }
		if (syncFlowInputDeclarationYaml(sequenceFile, name, writeResult, flow)) {
			changed = true;
		}
		return ensureProjectFlowDeclaration(projectDir, name) || changed;
	}

	// Patch the saved DOM, not the live project: unrelated Studio drafts must remain unsaved.
	// The engine codec owns quoting, multiline values, include paths and incremental writes.
	function saveStandardFlowDeclaration(projectFile, flow, name, args, writeResult) {
		var Yaml = Packages.com.twinsoft.convertigo.engine.util.YamlConverter;
		var document = Yaml.readYaml(projectFile);
		function children(parent) {
			var out = [], nodes = parent.getChildNodes();
			for (var i = 0; i < nodes.getLength(); i++) {
				var child = nodes.item(i);
				if (child.getNodeType() === 1) out.push(child);
			}
			return out;
		}
		function scalar(parent, key, value) {
			children(parent).filter(function (child) { return String(child.getTagName()) === key; })
				.forEach(function (child) { parent.removeChild(child); });
			if (value !== undefined) {
				var child = document.createElement(key);
				child.setTextContent(value === null ? "" : String(value));
				parent.appendChild(child);
			}
		}
		var project = children(document.getDocumentElement()).filter(function (child) {
			return String(child.getAttribute("yaml_key")).indexOf(" [core.Project]") >= 0;
		})[0];
		if (!project) throw new Error("Missing project declaration");
		var identity = String(name) + " [flow.Flow]";
		var bean = children(project).filter(function (child) {
			return String(child.getAttribute("yaml_key")) === identity;
		})[0];
		if (!bean) {
			bean = document.createElement("bean");
			bean.setAttribute("yaml_key", identity);
			bean.setAttribute("yaml_file", "sequences/" + name + ".yaml");
			project.appendChild(bean);
			scalar(bean, "includeTrace", boolArg(args.includeTrace, false));
		}
		scalar(bean, "authenticatedContextRequired", flow.getAuthenticatedContextRequired() ? true : undefined);
		var definitions = writeResult && writeResult.inputDefinitions;
		var keys = definitions && typeof definitions === "object" ? Object.keys(definitions).filter(function (key) {
			return /^[A-Za-z_$][\w$]*$/.test(key) && key.indexOf("__") !== 0;
		}).sort() : [];
		if (keys.length) {
			var ids = {};
			children(bean).forEach(function (child) {
				var match = /^([A-Za-z_$][\w$]*) \[(variables\.Requestable(?:MultiValued)?Variable-\d+)\]$/.exec(String(child.getAttribute("yaml_key")));
				if (match && match[1].indexOf("__") !== 0) {
					ids[match[1]] = match[2];
					bean.removeChild(child);
				}
			});
			keys.forEach(function (key, index) {
				var definition = Object.assign({}, definitions[key] || {});
				var nativeVariable = flow.getVariable(key);
				if (nativeVariable) {
					if (definition.visibility === undefined) definition.visibility = Number(nativeVariable.getVisibility());
					if (definition.isFileUpload === undefined) definition.isFileUpload = Boolean(nativeVariable.getIsFileUpload());
				}
				var cls = flowInputVariableClass(definition);
				var id = ids[key] && ids[key].indexOf(cls + "-") === 0 ? ids[key] : cls + "-" + stableFlowInputPriority(name, key, index);
				renderFlowInputVariableYaml(key, definition, id); // Shared contract validation, before any disk write.
				var variable = document.createElement("bean");
				variable.setAttribute("yaml_key", key + " [" + id + "]");
				scalar(variable, "description", definition.description == null ? "Flow input " + key : definition.description);
				var type = flowInputSchemaType(definition.type || definition.kind || "string");
				if (type !== "xsd:string") scalar(variable, "schemaType", type);
				if (definition.required === true) scalar(variable, "required", true);
				if (definition.visibility !== undefined && Number(definition.visibility) !== 0) scalar(variable, "visibility", definition.visibility);
				if (definition.isFileUpload === true) scalar(variable, "isFileUpload", true);
				scalar(variable, "value", flowInputYamlDefault(definition));
				bean.appendChild(variable);
			});
		}
		Yaml.writeYaml(document, projectFile, new File(projectFile.getParentFile(), "_c8oProject"));
		return true;
	}

	function syncFlowInputsDbo(args) {
		args = args || {};
		if (!args.project) {
			throw new Error("flow-sync-inputs requires project.");
		}
		if (!args.name && args.qname) {
			var parts = String(args.qname).split(".");
			args.name = parts[parts.length - 1];
		}
		if (!args.name) {
			throw new Error("flow-sync-inputs requires name or qname.");
		}
		var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
		var project = Engine.theApp.databaseObjectsManager.getOriginalProjectByName(String(args.project), false);
		if (project == null) {
			throw new Error("Unknown Convertigo project: " + args.project + "." + unknownProjectText(args.project, serverProjectNames()));
		}
		var flow = projectSequenceByName(project, args.name);
		if (!isFlowDbo(flow)) {
			throw new Error("Not a Flow DBO: " + args.project + "." + args.name);
		}
		var before = flowDboFlags(project, flow);
		var FlowEngineBridge = Packages.com.twinsoft.convertigo.engine.flow.FlowEngineBridge;
		var response = new FlowEngineBridge().syncInputs(flow);
		if (!response || response.optBoolean("ok", false) !== true) {
			throw new Error("Unable to sync Flow inputs: " + String(response));
		}
		var inputDefinitions = response.optJSONObject("inputDefinitions");
		var writeResult = {
			format: "flowscript",
			inputDefinitions: inputDefinitions == null ? {} : JSON.parse(String(inputDefinitions.toString()))
		};
		var saved = saveFlowDeclaration(project, flow, String(args.name), args, writeResult);
		try {
			if (flow.numberOfVariables) {
				flow.numberOfVariables();
			}
		} catch (_ignoreVariableSync) {
		}
		markFastSavedClean(project, flow, boolArg(args.cleanProject, false) === true ? false : null);
		var refresh = null;
		if (boolArg(args.refresh, true) === true) {
			refresh = studioRefreshQName(String(flow.getQName()));
		}
		return {
			ok: true,
			project: String(args.project),
			name: String(args.name),
			qname: String(flow.getQName()),
			inputDefinitions: writeResult.inputDefinitions,
			flowDeclarationSaved: saved,
			flagsBefore: before,
			flagsAfter: flowDboFlags(project, flow),
			studioRefresh: refresh
		};
	}

	function markFastSavedClean(project, flow, projectWasChanged, flowWasChanged) {
		try {
			var sourceDirty = flow.isFlowSourceDirty && flow.isFlowSourceDirty() === true;
			if (!sourceDirty) {
				flow.hasChanged = flowWasChanged === true;
				flow.bNew = false;
			}
		} catch (_ignoreFlowClean) {
		}
		// The promoted source is written: a Flow engine without drafts has nothing left to save, while the flag
		// its draft raised would mark the project at the next Project Explorer reload of the Studio.
		try {
			var flowEngine = project.getFlowEngine();
			if (flowEngine != null && flowEngine.getSourceDrafts().isEmpty() && flowEngine.isEngineSourceDirty() !== true) {
				flowEngine.hasChanged = false;
			}
		} catch (_ignoreFlowEngineClean) {
		}
		// null leaves the project flag as it is: writing back a value read earlier could lose a concurrent change
		if (projectWasChanged !== null && projectWasChanged !== undefined) {
			try {
				project.hasChanged = projectWasChanged === true;
			} catch (_ignoreProjectClean) {
			}
		}
	}

	function flowDboFlags(project, flow) {
		var out = {};
		try {
			out.flowHasChanged = flow.hasChanged === true;
			out.flowBNew = flow.bNew === true;
		} catch (_ignoreFlowFlags) {
		}
		try {
			out.flowSourceDirty = flow.isFlowSourceDirty && flow.isFlowSourceDirty() === true;
		} catch (_ignoreSourceDirty) {
		}
		try {
			out.variableCount = flow.numberOfVariables ? Number(flow.numberOfVariables()) : -1;
		} catch (_ignoreVariables) {
		}
		try {
			out.projectHasChanged = project && project.hasChanged === true;
		} catch (_ignoreProjectFlags) {
		}
		return out;
	}

	function syncFlowInputDeclarationYaml(sequenceFile, flowName, writeResult, flow) {
		var inputDefinitions = writeResult && writeResult.inputDefinitions;
		if (!inputDefinitions || typeof inputDefinitions !== "object") {
			return false;
		}
		var keys = Object.keys(inputDefinitions).filter(function (key) {
			return /^[A-Za-z_$][\w$]*$/.test(String(key || "")) && String(key).indexOf("__") !== 0;
		}).sort();
		if (keys.length === 0) {
			return false;
		}
		var original = sequenceFile.isFile() ? readUtf8(sequenceFile) : "";
		var content = original.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
		if (content.trim() === "") {
			content = "includeTrace: false\n";
		}
		var ids = existingFlowInputVariableIds(content);
		// The declared input contract is authoritative; preserve only reserved native __ variables.
		var filtered = removeFlowInputVariableBlocks(content, Object.keys(ids).filter(function (key) { return key.indexOf("__") !== 0; }));
		if (filtered.length && filtered.charAt(filtered.length - 1) !== "\n") {
			filtered += "\n";
		}
		keys.forEach(function (key, index) {
			var definition = Object.assign({}, inputDefinitions[key] || {});
			// Omitted native flags preserve an existing variable; false/zero is an explicit reset.
			var nativeVariable = flow && typeof flow.getVariable === "function" ? flow.getVariable(key) : null;
			if (nativeVariable) {
				if (definition.visibility === undefined && typeof nativeVariable.getVisibility === "function") definition.visibility = Number(nativeVariable.getVisibility());
				if (definition.isFileUpload === undefined && typeof nativeVariable.getIsFileUpload === "function") definition.isFileUpload = Boolean(nativeVariable.getIsFileUpload());
			}
			var className = flowInputVariableClass(definition);
			var id = ids[key] && ids[key].indexOf(className + "-") === 0
				? ids[key]
				: className + "-" + stableFlowInputPriority(flowName, key, index);
			filtered += renderFlowInputVariableYaml(key, definition, id);
		});
		if (filtered !== content) {
			writeUtf8(sequenceFile, filtered);
			return true;
		}
		return false;
	}

	function existingFlowInputVariableIds(content) {
		var ids = {};
		var re = /^↓([A-Za-z_$][\w$]*) \[(variables\.Requestable(?:MultiValued)?Variable-\d+)\]:/gm;
		var match;
		while ((match = re.exec(content)) !== null) {
			ids[match[1]] = match[2];
		}
		return ids;
	}

	function removeFlowInputVariableBlocks(content, names) {
		var remove = {};
		names.forEach(function (name) {
			remove[String(name)] = true;
		});
		var lines = content.split("\n");
		var kept = [];
		var skipping = false;
		for (var i = 0; i < lines.length; i++) {
			var line = lines[i];
			var match = /^↓([A-Za-z_$][\w$]*) \[variables\.Requestable(?:MultiValued)?Variable-\d+\]:/.exec(line);
			if (match) {
				skipping = remove[match[1]] === true;
			} else if (skipping && /^↓/.test(line)) {
				skipping = false;
			}
			if (!skipping) {
				kept.push(line);
			}
		}
		return kept.join("\n").replace(/\n+$/, "\n");
	}

	function renderFlowInputVariableYaml(name, definition, id) {
		definition = definition && typeof definition === "object" ? definition : {};
		["required","isFileUpload","multi","multiValued"].forEach(function(key){
			if(definition[key]!==undefined&&typeof definition[key]!=="boolean"){
				var error=new Error("input."+name+"."+key+" takes a normalized boolean before native persistence, not "+JSON.stringify(definition[key])+".");
				error.code="NATIVE_PROPERTY_VALUE_INVALID";throw error;
			}
		});
		if(definition.visibility!==undefined&&(typeof definition.visibility!=="number"||!isFinite(definition.visibility)||Math.floor(definition.visibility)!==definition.visibility||definition.visibility< -1||definition.visibility>15)){
			var error=new Error("input."+name+".visibility takes -1 or an integer bitmask from 0 to 15, not "+JSON.stringify(definition.visibility)+".");error.code="FLOW_INPUT_VISIBILITY_INVALID";throw error;
		}
		if(definition.description!==undefined&&typeof definition.description!=="string"){
			var error=new Error("input."+name+".description takes text, not "+JSON.stringify(definition.description)+".");error.code="FLOW_INPUT_DESCRIPTION_INVALID";throw error;
		}
		var declaredType=definition.type||definition.kind||"string", allowedTypes=["string","integer","number","boolean","array","object","any","unknown","null"];
		(Array.isArray(declaredType)?declaredType:[declaredType]).forEach(function(type){
			if(typeof type!=="string"||allowedTypes.indexOf(type)<0){var error=new Error("input."+name+".type takes one of "+allowedTypes.join(", ")+", not "+JSON.stringify(type)+".");error.code="FLOW_INPUT_SCHEMA_INVALID";throw error;}
		});
		var lines = ["↓" + name + " [" + id + "]: "];
		var description = definition.description !== undefined && definition.description !== null
			? definition.description
			: "Flow input " + name;
		lines.push("  description: " + yamlScalar(description));
		var schemaType = flowInputSchemaType(definition.type || definition.kind || "string");
		if (schemaType !== "xsd:string") {
			lines.push("  schemaType: " + schemaType);
		}
		if (definition.required === true) {
			lines.push("  required: true");
		}
		if (definition.visibility !== undefined && Number(definition.visibility) !== 0) lines.push("  visibility: " + Number(definition.visibility));
		if (definition.isFileUpload === true) lines.push("  isFileUpload: true");
		var value = flowInputYamlDefault(definition);
		if (value !== undefined) {
			lines.push("  value: " + yamlScalar(value));
		}
		return lines.join("\n") + "\n";
	}

	// As Flow.flowInputDefaultValue in Java: a variable keeps scalars, an object default is its JSON text
	// (never "[object Object]"). The rows of a multi-valued default are left to the input sync of the engine.
	function flowInputYamlDefault(definition) {
		var value = definition.default;
		if (value === undefined || value === null || typeof value !== "object") {
			return value;
		}
		return flowInputVariableClass(definition) === "variables.RequestableMultiValuedVariable"
			? undefined
			: JSON.stringify(value);
	}

	function flowInputVariableClass(definition) {
		var type = String(definition && (definition.type || definition.kind) || "string").toLowerCase();
		return type === "array" || definition && (definition.multi === true || definition.multiValued === true)
			? "variables.RequestableMultiValuedVariable"
			: "variables.RequestableVariable";
	}

	function flowInputSchemaType(type) {
		switch (String(type || "").toLowerCase()) {
		case "boolean":
		case "bool":
			return "xsd:boolean";
		case "integer":
		case "int":
			return "xsd:integer";
		case "number":
		case "double":
		case "float":
			return "xsd:double";
		default:
			return "xsd:string";
		}
	}

	function stableFlowInputPriority(flowName, key, index) {
		var text = String(flowName || "") + ":" + String(key || "") + ":" + String(index || 0);
		var hash = 2166136261;
		for (var i = 0; i < text.length; i++) {
			hash ^= text.charCodeAt(i);
			hash += (hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24);
		}
		return String(1780000000000 + (Math.abs(hash) % 900000000));
	}

	function yamlScalar(value) {
		if (value === null || value === undefined) {
			return "";
		}
		if (typeof value === "number" || typeof value === "boolean") {
			return String(value);
		}
		var text = String(value);
		if (text === "") {
			return "";
		}
		if (/^[A-Za-z0-9_./@:+-]+(?: [A-Za-z0-9_./@:+-]+)*$/.test(text)) {
			return text;
		}
		// As YamlConverter.writeYamlText: Convertigo reads a single-quoted scalar ('' for a quote); a
		// double-quoted one would keep its quotes in the value.
		return "'" + text.replace(/\r/g, "").replace(/'/g, "''") + "'";
	}

	function ensureProjectFlowDeclaration(projectDir, name) {
		var projectFile = new File(projectDir, "c8oProject.yaml");
		if (!projectFile.isFile()) {
			return false;
		}
		var flowLine = "  ↓" + String(name) + " [flow.Flow]: 🗏 sequences/" + String(name) + ".yaml";
		var originalContent = readUtf8(projectFile).replace(/\r\n/g, "\n").replace(/\r/g, "\n");
		var content = normalizeConvertigoYamlObjectHeaders(originalContent);
		content = normalizeConvertigoFlowProjectVersion(content);
		var lines = content.split("\n");
		var changed = content !== originalContent;
		for (var i = 0; i < lines.length; i++) {
			if (String(lines[i]).indexOf("↓" + String(name) + " [flow.Flow]:") !== -1) {
				if (changed) {
					writeUtf8(projectFile, lines.join("\n").replace(/\n+$/g, "") + "\n");
				}
				return changed;
			}
		}
		var insertAt = -1;
		for (var j = 0; j < lines.length; j++) {
			if (/^  ↓.+ \[flow\.Flow\]:/.test(String(lines[j]))) {
				insertAt = j + 1;
			}
		}
		if (insertAt === -1) {
			for (var k = 0; k < lines.length; k++) {
				if (/^  ↓(project|FlowEngine|MobileApplication) /.test(String(lines[k]))) {
					insertAt = k;
					break;
				}
			}
		}
		if (insertAt === -1) {
			insertAt = lines.length;
			if (insertAt > 0 && lines[insertAt - 1] === "") {
				insertAt--;
			}
		}
		lines.splice(insertAt, 0, flowLine);
		writeUtf8(projectFile, lines.join("\n").replace(/\n+$/g, "") + "\n");
		return true;
	}

	function normalizeConvertigoYamlObjectHeaders(content) {
		return String(content || "").replace(/^(\s*↓.+ \[[^\]\r\n]+\]):$/gm, "$1: ");
	}

	function normalizeConvertigoFlowProjectVersion(content) {
		var text = String(content || "");
		if (text.indexOf("[flow.Flow") === -1) {
			return text;
		}
		return text.replace(/^↑convertigo:\s*([0-9]+)\.([0-9]+)\.([0-9]+)[^\r\n]*/m, function (match, major, minor) {
			var majorNumber = Number(major);
			var minorNumber = Number(minor);
			return majorNumber < 8 || majorNumber === 8 && minorNumber < 5 ? "↑convertigo: 8.5.0.m006" : match;
		});
	}

	function readUtf8(file) {
		return String(new Packages.java.lang.String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8));
	}

	function writeUtf8(file, content) {
		var parent = file.getParentFile();
		if (parent != null) {
			parent.mkdirs();
		}
		Files.write(file.toPath(), new Packages.java.lang.String(String(content)).getBytes(StandardCharsets.UTF_8));
	}

	// Called before any write: a requested project save is refused while other unsaved
	// Studio work exists, so the MCP change is not applied half-way. Returns whether a
	// project save was requested.
	function assertProjectSaveAllowed(args, flowName) {
		args = args || {};
		var saveProject = boolArg(args.saveProject, false) === true ||
			boolArg(args.exportProject, false) === true ||
			boolArg(args.autoSave, false) === true;
		if (!saveProject || boolArg(args.saveStudioDrafts, false) === true || !args.project || typeof Packages === "undefined") {
			return saveProject;
		}
		var name = String(flowName || args.name || String(args.qname || "").split(".").pop() || "");
		var project = Packages.com.twinsoft.convertigo.engine.Engine.theApp.databaseObjectsManager
			.getOriginalProjectByName(String(args.project), false);
		var pending = project == null ? [] : pendingStudioDrafts(project, name);
		if (pending.length) {
			var error = new Error("Saving project " + args.project + " would also save unsaved Studio work (" +
				pending.slice(0, 10).join(", ") + (pending.length > 10 ? ", ..." : "") + "). Nothing was changed.");
			error.code = "PROJECT_HAS_STUDIO_DRAFTS";
			error.hint = "Resolve the listed drafts before saving the project or adding a reference: code-get each Flow to retain its exact code, " +
				"then code-promote({project,name,revision}) if valid, or code-discard({project,name}) after retaining it. " +
				"If validation needs the missing reference, retain the code, discard that invalid draft, add the reference, then code-set the retained code. " +
				"Save other Studio drafts explicitly. Add all required references before writing new Flows.";
			error.details = {project:String(args.project),pendingDrafts:pending,requiresChoice:true};
			throw error;
		}
		return saveProject;
	}

	// Unsaved Studio work a project export would write along with the MCP change:
	// other Flow working copies, FlowEngine source drafts and the Engine source.
	function pendingStudioDrafts(project, flowName) {
		var pending = [];
		try {
			var sequences = project.getSequencesList().toArray();
			for (var i = 0; i < sequences.length; i++) {
				var sequence = sequences[i];
				if (isFlowDbo(sequence) && String(sequence.getName()) !== String(flowName || "") &&
						sequence.isFlowSourceDirty() === true) {
					pending.push("flow " + String(sequence.getName()));
				}
			}
		} catch (_ignoreFlowDrafts) {
		}
		try {
			var flowEngine = project.getFlowEngine();
			if (flowEngine != null) {
				if (flowEngine.isEngineSourceDirty() === true) {
					pending.push("_flow/engine.yaml");
				}
				var root = new File(String(project.getDirPath()));
				var drafts = flowEngine.getSourceDrafts().keySet().toArray();
				for (var j = 0; j < drafts.length; j++) {
					pending.push(relativeProjectPath(root, new File(String(drafts[j]))));
				}
			}
		} catch (_ignoreSourceDrafts) {
		}
		return pending;
	}

	// Objects edited in the Studio and not saved yet (changed or new), which an export of the project
	// would write too. Flow sources and FlowEngine drafts are reported by pendingStudioDrafts; the
	// object about to be deleted and its children do not count.
	function unsavedProjectChanges(project, exceptQName) {
		var changed = [];
		var FlowEngineClass = null;
		try {
			FlowEngineClass = Packages.java.lang.Class.forName("com.twinsoft.convertigo.beans.flow.FlowEngine");
		} catch (_noFlowEngineClass) {
		}
		function walk(dbo, depth) {
			if (dbo == null || depth > 64 || changed.length >= 20) {
				return;
			}
			var qname = "";
			try {
				qname = String(dbo.getQName());
			} catch (_noQName) {
			}
			if (exceptQName && qname === String(exceptQName)) {
				return;
			}
			if (isFlowDbo(dbo) || (FlowEngineClass != null && FlowEngineClass.isInstance(dbo))) {
				return;
			}
			try {
				// a project only marked by a Studio reload, unchanged since, holds no work of its own
				if ((dbo.hasChanged === true || dbo.bNew === true) &&
						!(depth === 0 && dbo.bNew !== true && studioReloadNoted(dbo, Number(dbo.getLastChange())))) {
					changed.push(qname);
				}
			} catch (_noFlags) {
			}
			var children = [];
			try {
				children = dbo.getAllChildren().toArray();
			} catch (_noChildren) {
			}
			for (var i = 0; i < children.length; i++) {
				walk(children[i], depth + 1);
			}
		}
		walk(project, 0);
		return changed;
	}

	function assertNoUnsavedProjectChanges(project, projectName, exceptQName) {
		var changed = unsavedProjectChanges(project, exceptQName);
		if (changed.length) {
			var error = new Error("Saving project " + projectName + " would also save unsaved Studio changes (" +
				changed.slice(0, 10).join(", ") + (changed.length > 10 ? ", ..." : "") + "). Nothing was changed.");
			error.code = "PROJECT_HAS_UNSAVED_CHANGES";
			error.hint = "Let the user save the project in the Studio, or pass saveProject:false to leave the change for the next Save of the project.";
			throw error;
		}
	}

	// A Flow cannot take the name of a sequence the project file still declares: its deletion is not
	// saved yet, and declaring both would bring the sequence back, and rename the Flow, at the next load.
	// A slot or an engine attribute written with one dollar ($nodes: function () {...}, $id: "x") is refused by the
	// engine with a proposal made only of FLOWSCRIPT_SLOT_SIGIL_CORRECTED corrections: the block declares that slot, or
	// the attribute is none of its properties, and no $$ twin is written. Nothing else is meant: the write sends that
	// proposal once on the refused working copy, as code-patch would, and the answer lists each correction with a
	// warning. Any other proposal stays a proposal.
	function applySlotSigilProposal(args, write, again) {
		if (!write || write.ok !== false || !write.error || write.dry === true || typeof again !== "function") return write;
		var edits = write.proposedPatch && write.proposedPatch.edits || [];
		var edit = edits.length === 1 ? edits[0] : null;
		var corrections = edit && Array.isArray(edit.corrections) ? edit.corrections : [];
		function bare(text) { return String(text || "").replace(/^["']|["']$/g, ""); }
		if (!edit || typeof edit.newText !== "string" || !corrections.length || !corrections.every(function (correction) {
			return correction && correction.code === "FLOWSCRIPT_SLOT_SIGIL_CORRECTED" && /^\$+[A-Za-z]+$/.test(bare(correction.before)) &&
				bare(correction.after) === "$$" + bare(correction.before).replace(/^\$+/, "");
		})) return write;
		var retry = {};
		Object.keys(args || {}).forEach(function (key) {
			if (["patch", "codepatch", "unifiedDiff", "diff", "edits", "baseRevision", "baseHash"].indexOf(key) < 0) retry[key] = args[key];
		});
		retry.code = edit.newText;
		if (write.written === true && write.revision) retry.revision = write.revision;
		var second = again(retry);
		if (!second || typeof second !== "object") return write;
		second.fixes = corrections.concat(second.fixes || []);
		second.warnings = corrections.map(function (correction) {
			return {
				severity: "warning", code: "FLOWSCRIPT_SLOT_SIGIL_CORRECTED", line: correction.line,
				message: bare(correction.before) + " written " + bare(correction.after) + " at line " + correction.line +
					": slots and engine attributes take two dollars. The source was corrected; code-get returns it."
			};
		}).concat(second.warnings || []);
		if (typeof second.code !== "string") second.code = edit.newText;
		return second;
	}

	function assertFlowNameFree(args, flowName) {
		args = args || {};
		var name = String(flowName || args.name || String(args.qname || args.flowQName || "").split(".").pop() || "");
		if (!args.project || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || typeof Packages === "undefined") {
			return;
		}
		var project = Packages.com.twinsoft.convertigo.engine.Engine.theApp.databaseObjectsManager
			.getOriginalProjectByName(String(args.project), false);
		if (project == null || projectSequenceByName(project, name) != null) {
			return;
		}
		var projectFile = new File(String(project.getDirPath()), "c8oProject.yaml");
		if (!projectFile.isFile()) {
			return;
		}
		var declared = new RegExp("^  \u2193" + name + " \\[(sequences\\.[A-Za-z0-9_.]+)\\]\\s*:", "m").exec(readUtf8(projectFile));
		var Yaml = Packages.com.twinsoft.convertigo.engine.util.YamlConverter;
		if (String(Yaml.getFormat(projectFile)) === "STANDARD") {
			declared = null;
			var beans = Yaml.readYaml(projectFile, true).getElementsByTagName("bean");
			for (var i = 0; i < beans.getLength(); i++) {
				var identity = String(beans.item(i).getAttribute("yaml_key"));
				if (identity.indexOf(name + " [sequences.") === 0) {
					declared = [identity, identity.substring(name.length + 2, identity.length - 1)];
					break;
				}
			}
		}
		if (declared) {
			var error = new Error(args.project + "." + name + " is still saved as a " + declared[1].substring("sequences.".length) +
				" in c8oProject.yaml: its deletion is not saved. Nothing was changed.");
			error.code = "FLOW_NAME_DELETION_UNSAVED";
			error.hint = "Ask the user to save the project in the Studio, then create the Flow. Delete with flow-object-remove without saveProject:false, so that the deletion is saved at once.";
			throw error;
		}
	}

	function loadedProjectTargets() {
		var targets = [];
		if (typeof Packages === "undefined") {
			return targets;
		}
		var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
		var dbom;
		var names;
		try {
			dbom = Engine.theApp.databaseObjectsManager;
			names = Engine.isStudioMode()
				? dbom.getStudioProjects().getProjects(true).keySet()
				: dbom.getAllProjectNamesList(false);
		} catch (e) {
			// no running Convertigo engine (standalone tests): no workspace project
			return targets;
		}
		var iterator = names.iterator();
		while (iterator.hasNext()) {
			var projectName = String(iterator.next());
			try {
				var project = dbom.getOriginalProjectByName(projectName, false);
				if (project != null) {
					targets.push({
						project: projectName,
						projectDir: String(project.getDirPath())
					});
				}
			} catch (e) {
			}
		}
		targets.sort(function (a, b) {
			return a.project.localeCompare(b.project);
		});
		return targets;
	}

	function traceSetting(ctx) {
		var setting = symbolValue("flow.mcp.traceJsonl");
		if (setting === undefined || setting === null || setting === "") {
			setting = configMcpValue(ctx, "traceJsonl");
		}
		return setting === undefined || setting === null ? "" : String(setting);
	}

	function configMcpValue(ctx, key) {
		try {
			var mcp = ctx && ctx.scopes && ctx.scopes.config && ctx.scopes.config.mcp;
			return mcp ? mcp[key] : "";
		} catch (e) {
			return "";
		}
	}

	function intSetting(ctx, symbolName, configKey, fallback, min, max) {
		var value = symbolValue(symbolName);
		if (value === undefined || value === null || value === "") {
			value = configMcpValue(ctx, configKey);
		}
		if (value === undefined || value === null || value === "") {
			return fallback;
		}
		var number = parseInt(String(value), 10);
		if (isNaN(number)) {
			return fallback;
		}
		if (min !== undefined && number < min) {
			return min;
		}
		if (max !== undefined && number > max) {
			return max;
		}
		return number;
	}

	function traceMaxChars(ctx) {
		return intSetting(ctx, "flow.mcp.traceJsonl.maxChars", "traceJsonlMaxChars", 30000, 500, 1000000);
	}

	function defaultTraceFile(ctx) {
		var dir = knownProjectDir(ctx);
		if (!dir) {
			return "";
		}
		return canonicalPath(new File(new File(dir, "_private"), "flow-mcp-trace.jsonl"));
	}

	function traceFile(ctx) {
		var setting = traceSetting(ctx).trim();
		if (!setting || setting === "false" || setting === "0" || setting === "off") {
			return "";
		}
		if (setting === "true" || setting === "1" || setting === "on") {
			return defaultTraceFile(ctx);
		}
		return canonicalPath(new File(setting));
	}

	function appendJsonl(file, value) {
		var target = new File(file);
		target.getParentFile().mkdirs();
		var writer = new BufferedWriter(new FileWriter(target, true));
		try {
			writer.write(JSON.stringify(value));
			writer.newLine();
		} finally {
			writer.close();
		}
	}

	function jsonChars(value) {
		try {
			return JSON.stringify(value).length;
		} catch (e) {
			return -1;
		}
	}

	function tracePayload(ctx, value) {
		var clean = sanitizeForMcp(value, ctx);
		var chars = jsonChars(clean);
		var maxChars = traceMaxChars(ctx);
		if (chars > maxChars) {
			return {
				payload: summarizeLargeValue(clean),
				payloadChars: chars,
				payloadTruncated: true,
				payloadLimit: maxChars
			};
		}
		return {
			payload: clean,
			payloadChars: chars,
			payloadTruncated: false
		};
	}

	function requestSummary(request, extra) {
		request = request || {};
		extra = extra || {};
		var params = request.params || {};
		var summary = {
			notification: request.id === undefined || request.id === null,
			batch: extra.batch === true,
			method: String(request.method || "")
		};
		if (extra.batch === true) {
			summary.batchIndex = extra.batchIndex;
			summary.batchLength = extra.batchLength;
		}
		if (summary.method === "tools/call") {
			summary.kind = "tool";
			summary.name = String(params.name || "");
		} else if (summary.method === "resources/read") {
			summary.kind = "resource";
			summary.uri = String(params.uri || "");
		} else if (summary.method === "resources/list") {
			summary.kind = "resource-list";
		} else if (summary.method.indexOf("notifications/") === 0) {
			summary.kind = "notification";
		} else {
			summary.kind = summary.method || "unknown";
		}
		return summary;
	}

	function responseSummary(response) {
		response = response || {};
		var summary = {
			ok: !response.error
		};
		if (response.error) {
			summary.errorCode = response.error.code;
			summary.errorMessage = String(response.error.message || "");
			return summary;
		}
		var result = response.result;
		if (result && result.structuredContent) {
			result = result.structuredContent;
		}
		if (result && typeof result === "object") {
			summary.resultKeys = Object.keys(result).slice(0, 20);
			["count", "total", "nextCursor", "status", "message"].forEach(function (key) {
				if (result[key] !== undefined && result[key] !== null && result[key] !== "") {
					summary[key] = result[key];
				}
			});
			if (result.blocks) {
				summary.blocks = result.blocks.length;
			}
			if (result.flows) {
				summary.flows = result.flows.length;
			}
			if (result.matches) {
				summary.matches = result.matches.length;
			}
			if (result.resources) {
				summary.resources = result.resources.length;
			}
		}
		return summary;
	}

	function traceJsonl(ctx, direction, request, payload, extra) {
		// An inner answer (the project before the guide, resources/read) is not what the client receives: not traced.
		if (direction === "response" && request && request.__flowMcpTraceDeferred === true) {
			return;
		}
		var file = traceFile(ctx);
		if (!file) {
			return;
		}
		try {
			request = request || {};
			extra = extra || {};
			var packed = tracePayload(ctx, payload);
			var started = request.__flowMcpTraceStart || extra.started;
			var record = {
				time: new Date().toISOString(),
				direction: direction,
				id: request.id === undefined ? null : request.id,
				method: request.method || "",
				tool: toolName(request),
				summary: direction === "response" ? responseSummary(packed.payload) : requestSummary(request, extra),
				payloadChars: packed.payloadChars,
				payloadTruncated: packed.payloadTruncated,
				payload: packed.payload
			};
			if (packed.payloadLimit !== undefined) {
				record.payloadLimit = packed.payloadLimit;
			}
			if (started && direction === "response") {
				record.durationMs = Math.max(0, Number(System.currentTimeMillis()) - Number(started));
			}
			appendJsonl(file, {
				time: record.time,
				direction: record.direction,
				id: record.id,
				method: record.method,
				tool: record.tool,
				durationMs: record.durationMs,
				summary: record.summary,
				payloadChars: record.payloadChars,
				payloadTruncated: record.payloadTruncated,
				payloadLimit: record.payloadLimit,
				payload: record.payload
			});
		} catch (e) {
			// Tracing must never break the MCP request path.
		}
	}

	function finalizeResponse(ctx, request, response) {
		// tools/list exposes trusted public descriptors, not runtime values. Their JSON Schemas
		// must retain field names such as maxTokens, inputTokens and password. Keep the runtime
		// scrubber everywhere else, including objects named inputSchema in tools/call results.
		var tools = request && request.method === "tools/list" && response && response.result && response.result.tools;
		var schemas = tools && typeof tools.length === "number" ? tools.map(function (tool) {
			return { inputSchema: tool.inputSchema, outputSchema: tool.outputSchema };
		}) : null;
		response = sanitizeForMcp(response, toolPathContext(request, ctx));
		if (schemas && response.result && response.result.tools) {
			response.result.tools.forEach(function (tool, index) {
				if (schemas[index].inputSchema !== undefined) tool.inputSchema = schemas[index].inputSchema;
				if (schemas[index].outputSchema !== undefined) tool.outputSchema = schemas[index].outputSchema;
			});
		}
		// A guide read by resources/read carries the navigation of the tree, derived from the guide files (once: the
		// flow-resource-get answer relays this text).
		if (request && request.method === "resources/read" && response && response.result && response.result.contents &&
			response.result.contents[0] && typeof response.result.contents[0].text === "string") {
			response.result.contents[0].text = withGuideNavigation(ctx, response.result.contents[0].uri || request.params && request.params.uri,
				response.result.contents[0].text);
		}
		// Page complete resource sources at the outer boundary. Internal resources/read relays
		// keep the full text until flow-resource-get has selected its own response shape.
		if (request && request.__flowMcpTraceDeferred !== true && response && response.result) {
			var resource = request.method === "resources/read" && response.result.contents && response.result.contents[0];
			var viaTool = request.method === "tools/call" && toolName(request) === "flow-resource-get" &&
				response.result.structuredContent && response.result.structuredContent.source === "resources/read"
					? response.result.structuredContent : null;
			var document = resource || viaTool;
			var resourceArgs = resource ? request.params || {} : toolArguments(request);
			if (document && typeof document.text === "string" && resourceArgs.allowLarge !== true) {
				var resourceStart = resourceArgs.startChar === undefined ? 0 : Number(resourceArgs.startChar);
				if (!isFinite(resourceStart) || Math.floor(resourceStart) !== resourceStart || resourceStart < 0 || resourceStart >= document.text.length && resourceStart !== 0) {
					response = jsonRpcError(request.id, -32602, "startChar must be a zero-based offset inside the resource.", {code:"RESOURCE_RANGE_INVALID"});
				} else if (resourceStart || jsonChars(response) >= 15000) {
					var fullText = document.text, resourceEnd = Math.min(fullText.length, resourceStart + 6000);
					document.text = fullText.slice(resourceStart, resourceEnd);
					document.startChar = resourceStart; document.endChar = resourceEnd; document.totalContentLength = fullText.length;
					if (resourceEnd < fullText.length) {
						document.continuation = resource ? {method:"resources/read",params:Object.assign({},resourceArgs,{startChar:resourceEnd})}
							: {tool:"flow-resource-get",arguments:Object.assign({},resourceArgs,{startChar:resourceEnd})};
						document.next = "Continue with " + JSON.stringify(document.continuation) + "; concatenate text in startChar order.";
					}
					if (viaTool) response.result.content = [{type:"text",text:"Resource text is in structuredContent.text; concatenate pages in startChar order."}];
				}
			}
		}
		if (request && request.method === "tools/call" && response && response.result) {
			var structured = response.result.structuredContent;
			if (toolName(request) === "flow-resource-get" && structured && !structured.error && structured.ok !== false) {
				// One document per response. Keep old callers explicit about the renamed field;
				// readable calls opt out of structuredContent (some clients prefer it over content).
				// tools/list deliberately omits outputSchema for this mixed-format tool.
				var resourceText = typeof structured.text === "string" ? structured.text : structured.content;
				if (typeof resourceText === "string") {
					if (toolArguments(request).format === "text") {
						var metadata = {};
						Object.keys(structured).forEach(function (key) {
							if (key !== "text" && key !== "content") metadata[key] = structured[key];
						});
						// Guides are complete documents. Project previews also need their hash,
						// truncation flag and notices, separate from the source text.
						var prefix = structured.source === "resources/read"
							? (structured.note ? "Note: " + structured.note + "\n\n" : "") +
								(structured.continuation ? "Resource range " + structured.startChar + ":" + structured.endChar +
									" of " + structured.totalContentLength + "; " + structured.next + "\n\n" : "")
							: "Resource metadata: " + JSON.stringify(metadata) + "\n\n";
						response.result.content = [{ type: "text", text: prefix + resourceText }];
						delete response.result.structuredContent;
					} else {
						structured.text = resourceText;
						structured.content = "Resource text is in text (structuredContent.text in the MCP envelope). Use that field from this response; do not fetch again.";
					}
				}
			}
			if (structured && (structured.error || structured.ok === false)) response.result.isError = true;
		}
		if (request && request.__flowMcpTraceDeferred !== true && request.method === "tools/call" && response && response.result &&
			/^(?:code-get|frontend-svelte-code-get|flow-code-get|flow-block-code-get|flow-resource-get)$/.test(toolName(request)) &&
			!(toolName(request) === "flow-resource-get" && toolArguments(request).allowLarge === true) &&
			jsonChars(response) >= 16000) {
			var budgetError = {ok:false,error:{code:"CODE_RESPONSE_BUDGET",message:"The final MCP response exceeds 16000 characters.",
				hint:"Read a narrower source range or fewer contractBlocks at one time."}};
			response.result = toolResult(budgetError, toolPathContext(request, ctx));
			response.result.isError = true;
		}
		traceJsonl(ctx, "response", request || {}, response);
		return response;
	}

	function toolResult(value, ctx) {
		if (value && value.error) {
			var copy = {};
			Object.keys(value).forEach(function (key) { copy[key] = value[key]; });
			copy.error = normalizeToolError(value.error);
			value = copy;
		}
		value = sanitizeForMcp(value, ctx);
		var result = { content: textContent(value), structuredContent: value };
		if (value && (value.error || value.ok === false)) result.isError = true;
		return result;
	}

	function toolResponse(request, value, ctx) {
		request = request || {};
		var original=toolArguments(request);
		var authoringWarning = authoringArgumentWarning(request);
		if (value && authoringWarning) value.argumentWarning = [value.argumentWarning, authoringWarning].filter(function(text) { return !!text; }).join("\n");
		var ignored = ignoredToolArguments(request);
		if (value && !value.error && ignored.length) {
			var warning = "Ignored arguments " + ignored.join(", ") + ": " + toolName(request) +
				" uses the current working copy. Save source with code-set or code-patch first.";
			value.argumentWarning = value.argumentWarning ? value.argumentWarning + "\n" + warning : warning;
		}
		if(value && !value.error && original.includeTrace!==undefined && typeof original.includeTrace!=="boolean") {
			var checked=ctx.nativePropertyContract().scalar(original.includeTrace,{type:"boolean"},"includeTrace");
			value.normalizations=(value.normalizations||[]).concat(checked.normalizations);
		}
		value = enrichSveltePaletteMutations(request, value);
		var privateRun = value && typeof value === "object" ? runAccessibilityNote(request) : "";
		if (privateRun) value.accessibilityNote = privateRun;
		var notices = {};
		["normalizations", "argumentWarning", "operatorNote", "accessibilityNote"].forEach(function (key) {
			if (value && value[key] !== undefined && value[key] !== null && value[key].length) notices[key] = value[key];
		});
		value = compactToolValue(request, value, ctx);
		value = withUnsavedSources(request, value, ctx);
		if (value && value.ok !== false && !value.error && entityPageGuidanceApplies(request, value)) {
			value.entityPages = "Entity pages: EntityTable → flow://guide/entities/widgets/table; EntityForm → flow://guide/entities/widgets/form; EntityView → flow://guide/entities/widgets/view; EntityStat/EntityBreakdown → flow://guide/entities/widgets/stat.";
			// Keep the decision before the verbose frontend contract in structuredContent.
			var early = { entityPages: value.entityPages };
			Object.keys(value).forEach(function (key) { if (key !== "entityPages") early[key] = value[key]; });
			value = early;
		}
		if (value && typeof value === "object") {
			Object.keys(notices).forEach(function (key) { value[key] = notices[key]; });
		}
		return finalizeResponse(ctx, request, jsonRpcResult(request.id, toolResult(value, toolPathContext(request, ctx))));
	}

	function entityPageGuidanceApplies(request, value) {
		var name = toolName(request), args = toolArguments(request);
		var source = String(value.sourceFile || args.sourceFile || args.sourcePath || "").replace(/\\/g, "/");
		var pageRead = (name === "code-get" || name === "frontend-svelte-code-get") &&
			/(?:^|\/)\+page\.flow\.svelte$/.test(source);
		if (!pageRead && !isSveltePaletteRequest(request)) return false;
		var target = { project: args.project || splitAuthoringParentPath(args.parentPath) && splitAuthoringParentPath(args.parentPath).project,
			projectDir: args.projectDir };
		try { resolveProjectDir(target); } catch (_unknownEntityGuidanceProject) { return false; }
		if (!target.projectDir) return false;
		try {
			var project = runtimeProjectFromArgs(target);
			if (project && project.getReferenceList) {
				var refs = project.getReferenceList().toArray();
				for (var i = 0; i < refs.length; i++) {
					if (refs[i].getParser && String(refs[i].getParser().getProjectName() || "") === "lib_flow_entity") return true;
				}
			}
		} catch (_unavailableEntityGuidanceProject) {}
		var yaml = new File(String(target.projectDir), "c8oProject.yaml");
		if (!yaml.isFile()) return false;
		try {
			return /^\s*projectName:\s*["']?lib_flow_entity["']?\s*(?:#.*)?$/m.test(String(Packages.org.apache.commons.io.FileUtils.readFileToString(yaml, "UTF-8")));
		} catch (_unreadableEntityGuidanceProject) { return false; }
	}

	function isSveltePaletteRequest(request) {
		var name = toolName(request);
		var args = toolArguments(request);
		var parentPath = String(args && args.parentPath || "");
		return name === "frontend-svelte-palette"
			|| (name === "authoring-palette"
				&& ((String(args && args.surface || "") === "frontend"
					&& String(args && args.builder || "") === "svelte")
					|| parentPath.indexOf("::frontends.svelte.") !== -1));
	}

	function cleanInsertValue(insert) {
		var value = {};
		Object.keys(insert || {}).forEach(function (key) {
			if (key.indexOf("__") !== 0) {
				value[key] = insert[key];
			}
		});
		return value;
	}

	// Each palette item gets the authoring-mutate call the Studio would make for it:
	// creation recipes and virtual prototypes as an engine action (sourceChanges),
	// engine config items as an engine mutation, source items as a frontAst mutation
	// at the requested position.
	function enrichSveltePaletteMutationsForArgs(args, value) {
		if (!value || typeof value !== "object" || !Array.isArray(value.items)) {
			return value;
		}
		args = args || {};
		var focus = value.focus || {};
		var focusPath = String(focus.path !== undefined ? focus.path : args.focusPath || "");
		// The project may only be carried by the qualified parentPath (Project::path).
		var parent = splitAuthoringParentPath(args.parentPath);
		var project = String(args.project || parent && parent.project || "");
		if (!args.project && project) {
			args = Object.assign({}, args, { project: project });
		}
		value.items.forEach(function (item) {
			if (!item || typeof item !== "object") {
				return;
			}
			var guide = entityWidgetGuide(String(item.tag || item.insert && item.insert.tag || ""));
			if (guide) item.guide = guide;
			if (item.apply) return;
			var slot = item.targetSlot || {};
			if (item.authoringAction) {
				var action = {
					id: String(item.authoringAction.id || item.id || ""),
					surface: String(item.authoringAction.surface || args.surface || "frontend"),
					targetPath: focusPath,
					position: String(args.position || "inside")
				};
				if (item.authoringAction.builder || args.builder) {
					action.builder = String(item.authoringAction.builder || args.builder);
				}
				if (slot.id) {
					action.targetSlotId = String(slot.id);
				}
				item.apply = {
					tool: "authoring-mutate",
					arguments: { project: project, surface: action.surface, builder: action.builder || "", action: action }
				};
				// The engine resolves the action target in a tree built without the Catalog
				// unless asked: a Catalog creation carries the option its palette used.
				if (focusPath === "catalog" || focusPath.indexOf(".catalog") >= 0) {
					item.apply.arguments.includeFrontendCatalog = true;
				}
				return;
			}
			if (!item.insert || item.mutation) {
				return;
			}
			var insert = item.insert;
			if (insert.__engineMutationPath) {
				item.mutation = { value: insert };
				item.apply = {
					tool: "authoring-mutate",
					arguments: {
						project: project,
						parentPath: qualifyAuthoringPath(args, focusPath),
						surface: String(args.surface || "frontend"),
						builder: String(args.builder || "svelte"),
						mutation: item.mutation
					}
				};
				return;
			}
			var path = String(insert.__frontendMutationPath || slot.sourceMutationPath || focus.insertMutationPath || focus.sourceMutationPath || "");
			var sourceFile = String(insert.__frontendSourcePath || slot.sourcePath || focus.insertSourcePath || focus.sourcePath || "");
			if (!path || path.indexOf("frontAst") !== 0 || !sourceFile) {
				return;
			}
			var cleaned = cleanInsertValue(insert);
			if (insert.__frontendPropertyDefinition === true) {
				var propertyName = String(insert.name || insert.id || "property");
				delete cleaned.name;
				delete cleaned.id;
				item.mutation = { op: "replace", path: path + "." + propertyName, value: cleaned };
			} else if (slot.index !== undefined && slot.index !== null) {
				item.mutation = { op: "insert", path: path, index: Math.max(0, Number(slot.index) || 0), value: cleaned };
			} else {
				item.mutation = { op: String(insert.__frontendMutationOp || "append"), path: path, value: cleaned };
			}
			item.apply = {
				tool: "frontend-svelte-mutate",
				arguments: {
					project: project,
					sourceFile: sourceFile,
					mutation: item.mutation
				}
			};
		});
		return value;
	}

	function enrichSveltePaletteMutations(request, value) {
		return isSveltePaletteRequest(request)
			? enrichSveltePaletteMutationsForArgs(toolArguments(request) || {}, value)
			: value;
	}


	function normalizeToolError(error) {
		error = error || {};
		var out = {};
		// Preserve bounded diagnostics/recovery fields from checked drafts, never exception internals.
		["diagnostics", "diagnosticCount", "diagnosticsShown", "hasMore"].forEach(function (key) {
			if (error[key] !== undefined) out[key] = error[key];
		});
		out.code = String(error.code || "FLOW_MCP_TOOL_ERROR");
		out.message = String(error.message || error);
		out.hint = error.hint ? String(error.hint) : "";
		if (!out.hint && out.code === "DATA_INT64_ENCODING" && /int64 must be exact base-10 text/i.test(out.message)) {
			out.hint = "Pass signed 64-bit values as quoted base-10 text, for example {id: \"42\"}. " +
				"Use the same encoding in keys, filters and patches. Read flow://guide/multipage-roles/data.";
		}
		out.details = error.details === undefined ? null : error.details;
		return out;
	}

	// The recovery of each unsaved Studio draft that blocks flow-object-remove, by kind of entry (pendingStudioDrafts):
	// a Flow (flow <name>, or its source draft) with the code tools, a frontend source by sourceFile (no promotion), and
	// the others (_flow/engine.yaml, block and other sources), which no tool saves or discards, in the Studio.
	function studioDraftsRecovery(project, pending) {
		var steps = [], studio = [], listed = pending.slice(0, 10), p = JSON.stringify(project);
		listed.forEach(function (entry) {
			entry = String(entry);
			var flow = /^flow (.+)$/.exec(entry) || /^_flow\/flows\/([^/]+)\.flow\.js$/.exec(entry), name;
			if (flow) {
				name = JSON.stringify(flow[1]);
				steps.push("Flow " + flow[1] + ": code-get({project:" + p + ",name:" + name + "}), then code-promote({project:" + p +
					",name:" + name + ",revision}) to save it or code-discard({project:" + p + ",name:" + name + "}) to drop it.");
			} else if (/^_flow\/frontbuilder\/.+\.flow\.(?:svelte|css)$/.test(entry)) {
				name = JSON.stringify(entry);
				steps.push("Source " + entry + ": code-get({project:" + p + ",sourceFile:" + name + "}) to keep its text, then code-discard({project:" +
					p + ",sourceFile:" + name + "}), or have it saved in the Studio.");
			} else {
				studio.push(entry);
			}
		});
		if (studio.length) {
			steps.push(studio.join(", ") + ": no tool saves or discards " + (studio.length > 1 ? "them" : "it") +
				"; ask the user to save or revert " + (studio.length > 1 ? "them" : "it") + " in the Studio.");
		}
		if (pending.length > listed.length) {
			steps.push((pending.length - listed.length) + " more drafts are in details.pendingDrafts.");
		}
		return (steps.length ? "Resolve each listed draft before retrying flow-object-remove. " + steps.join(" ") : "Resolve the unsaved Studio work of the project before retrying flow-object-remove.") +
			" Or call flow-object-remove again with saveProject:false to leave the deletion for the next Save.";
	}

	function toolError(request, error, ctx) {
		request = request || {};
		var normalized = normalizeToolError(error);
		var tool = toolName(request), args = toolArguments(request);
		// The refusal names the missing requestable, which may be called inside the Flow that runs: only a source of
		// that name is proposed for promotion, once.
		var missingRequestable = /^Unknown (?:Convertigo )?requestable: ([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)/.exec(normalized.message);
		if (normalized.code === "UNKNOWN_REQUESTABLE" && missingRequestable && !(normalized.details && normalized.details.next) &&
			(tool === "code-run" || tool === "flow-code-run" || tool === "requestable-execute")) {
			var parts = missingRequestable[1].split(".");
			if (parts.length === 2) {
				try {
					var owner = Packages.com.twinsoft.convertigo.engine.Engine.theApp.databaseObjectsManager.getOriginalProjectByName(parts[0], false);
					var source = owner && new File(String(owner.getDirPath()), "_flow/flows/" + parts[1] + ".flow.js");
					var flowEngine = owner && typeof owner.getFlowEngine === "function" ? owner.getFlowEngine() : null;
					if (source && (source.isFile() || flowEngine && flowEngine.hasSource(String(source.getAbsolutePath())) === true)) {
						normalized.message += " A Flow source " + parts[1] + " exists but is not promoted.";
						normalized.hint = "Call code-promote({project:\"" + parts[0] + "\",name:\"" + parts[1] + "\"}), then retry " + tool + ".";
						normalized.details = { project: parts[0], name: parts[1], promoted: false,
							next: { tool: "code-promote", arguments: { project: parts[0], name: parts[1] } } };
					}
				} catch (_unknownRequestableLookup) {}
			}
		}
		if (normalized.code === "PROJECT_HAS_STUDIO_DRAFTS" && tool === "flow-object-remove") {
			normalized.hint = studioDraftsRecovery(String(args.project || normalized.details && normalized.details.project || ""),
				normalized.details && normalized.details.pendingDrafts || []);
		}
		if (normalized.code === "UNKNOWN_RESOURCE" && tool === "flow-resource-get") {
			var missing = String(args.uri || args.path || "");
			var guideLike = /^flow:\/\/(guides?|lib)\//i.test(String(args.uri || "")) && !String(args.path || "").trim() ? String(args.uri) : guidePathUri(args.path);
			var near = guideAliasFor(ctx, guideLike || missing).suggestions || [];
			if (/^_flow\/resources\/sql\/[^/]+\/schema\.json$/.test(missing)) {
				near = libraryGuides().some(function (guide) { return guide.uri === "flow://lib/lib_flow_sql/sql"; })
					? ["flow://lib/lib_flow_sql/sql"] : [];
				normalized.hint = (near.length ? "Read " + near[0] + ". " : "") +
					"Use flow-resource-search to locate an existing project resource; this schema path is not a guide.";
			} else if (guideLike && (!normalized.hint || /MCP resources\/read/.test(normalized.hint))) {
				// A guide is read by its URI, with or without project: never through resources/read, which some clients lack.
				normalized.hint = guideHint(near);
			} else if (near.length && !normalized.hint) {
				normalized.hint = "Did you mean " + near.join(", ") + "?";
			}
			if (near.length) normalized.details = Object.assign({}, normalized.details || {}, { didYouMean: near });
		}
		if (normalized.code === "UNKNOWN_BLOCK") {
			var diagnostic = withBlockContract(request, withWorkspaceProviders(request,
				Object.assign({}, normalized.details || {}, {code:normalized.code,message:normalized.message}), true, ctx));
			normalized.details = diagnostic;
			if (diagnostic.next) {
				if (diagnostic.workspaceProviders && diagnostic.workspaceProviders.length) normalized.hint = diagnostic.next;
				else if (String(normalized.hint || "").indexOf(diagnostic.next) < 0)
					normalized.hint = diagnostic.next + (normalized.hint ? " " + normalized.hint : "");
			}
			// A widget of the Svelte catalog asked of the backend (flow-block-get LinkButton): one line, the frontend call.
			var widget = frontendCatalogWidget(ctx, request, String(diagnostic.block || ""));
			// flow-block-get EntityTable: the contract of the widget itself (properties, events, slots), not an error the
			// agent answers by asking for each widget in turn (L27F of 13/11: four lookups lost in one run).
			var widgetContract = widget && toolName(request) === "flow-block-get" ? frontendWidgetContract(ctx, request, widget) : null;
			if (widgetContract) {
				return finalizeResponse(ctx, request, jsonRpcResult(request.id, toolResult({
					ok: true, name: widget.tag, kind: "frontendWidget", frontendWidget: widgetContract,
					next: widget.tag + " is a Svelte widget; read " + (entityWidgetGuide(widget.tag) || "its palette contract") + ". Write it in a page source (code-set, code-patch) " +
						"with these properties, its events in <Events> and its slots as child tags (<Cell2>, <Toolbar>); " +
						"code-get with contractBlocks: [\"" + widget.tag + "\"] gives the same contract for several widgets at once."
				}, toolPathContext(request, ctx))));
			}
			if (widget) {
				diagnostic.frontendWidget = { id: widget.id, tag: widget.tag, label: widget.label || "" };
				diagnostic.next = frontendWidgetHint(String(args.project || ""), widget);
				delete diagnostic.contract;
				normalized.hint = diagnostic.next;
			}
		}
		if (request.method && request.method !== "tools/call") {
			return finalizeResponse(ctx, request, jsonRpcError(request.id, -32000, normalized.message, {
				code: normalized.code, hint: normalized.hint, details: normalized.details
			}));
		}
		return finalizeResponse(ctx, request, jsonRpcResult(request.id, toolResult(Object.assign({ error: normalized }, authoringArgumentWarning(request) ? {argumentWarning: authoringArgumentWarning(request)} : {}), toolPathContext(request, ctx))));
	}

	function toolOutputSchema(successSchema) {
		var error = { type: "object", additionalProperties: true,
			description: "Tool failed: read code, message, hint and details before retrying." };
		var notices = {
			experience: { type: "object", description: "ACE advice for a first domain gesture or a matching diagnostic.",
				properties: { reason: { type: "string" }, drawer: { type: "string" }, entries: { type: "array", items: {
					type: "object", properties: { id: { type: "string" }, text: { type: "string" } }, required: ["id", "text"]
				} } }, required: ["reason", "drawer", "entries"] },
			argumentWarning: { type: "string", description: "Arguments ignored by the tool and how to correct the call." },
			operatorNote: { type: "string", description: "A note from the person supervising the agent." },
			normalizations: { type: "array", items: { type: "object" } }
		};
		var properties = { error: error };
		Object.keys(notices).forEach(function (key) { properties[key] = notices[key]; });
		var schema = { type: "object", properties: properties, additionalProperties: true };
		// An unconstrained success branch makes anyOf redundant. Most tools use
		// that default: keep the advertised catalog small instead of repeating it.
		if (successSchema) {
			var success = copyJson(successSchema);
			success.properties = success.properties || {};
			Object.keys(notices).forEach(function (key) { success.properties[key] = notices[key]; });
			schema.anyOf = [success,
				{ type: "object", properties: { error: error }, required: ["error"], additionalProperties: true }];
		}
		return schema;
	}

	function firstForwardedValue(value) {
		return String(value || "").split(",")[0].trim();
	}

	function frontendPublicBaseUrl(ctx) {
		try {
			var context = ctx && typeof ctx.convertigoContext === "function" ? ctx.convertigoContext() : null;
			var servletRequest = context && context.httpServletRequest;
			if (!servletRequest) {
				return "";
			}
			var proto = firstForwardedValue(servletRequest.getHeader("X-Forwarded-Proto"))
				|| String(servletRequest.getScheme() || "").trim();
			proto = proto.toLowerCase();
			if (proto !== "http" && proto !== "https") {
				return "";
			}
			var host = firstForwardedValue(servletRequest.getHeader("X-Forwarded-Host"))
				|| firstForwardedValue(servletRequest.getHeader("Host"));
			if (!host) {
				host = String(servletRequest.getServerName() || "").trim();
				var port = Number(servletRequest.getServerPort() || 0);
				if (port > 0 && !(proto === "http" && port === 80) && !(proto === "https" && port === 443)) {
					host += ":" + port;
				}
			}
			if (!host || /[\s\/?#@]/.test(host)) {
				return "";
			}
			var contextPath = String(servletRequest.getContextPath() || "").trim();
			if (contextPath && !/^\/[A-Za-z0-9._~!$&'()*+,;=:@%\/-]*$/.test(contextPath)) {
				return "";
			}
			return proto + "://" + host + contextPath.replace(/\/+$/, "");
		} catch (e) {
			return "";
		}
	}

	function managedViewerDebugPort(ctx) {
		try {
			var context = ctx && typeof ctx.convertigoContext === "function" ? ctx.convertigoContext() : null;
			var servletRequest = context && context.httpServletRequest;
			var value = servletRequest && servletRequest.getHeader("X-Convertigo-Viewer-Debug-Port");
			var port = Number(String(value || "").trim());
			return isFinite(port) && port >= 1024 && port <= 65535 ? Math.floor(port) : 0;
		} catch (e) {
			return 0;
		}
	}

	function managedRevealMode(ctx) {
		try {
			var context = ctx && typeof ctx.convertigoContext === "function" ? ctx.convertigoContext() : null;
			var servletRequest = context && context.httpServletRequest;
			var value = String(servletRequest && servletRequest.getHeader("X-Convertigo-Reveal-Mode") || "")
				.trim().toLowerCase();
			return value === "true" || value === "1" || value === "yes" || value === "on";
		} catch (e) {
			return false;
		}
	}

	// Tools that write into their target project: the target must be explicit and never the MCP project itself.
	var projectWritingTools = {
		"flow-source-sync": true,
		"authoring-mutate": true,
		"code-discard": true,
		"code-patch": true,
		"code-promote": true,
		"code-set": true,
		"flow-block-code-patch": true,
		"flow-block-code-set": true,
		"flow-block-mock": true,
		"flow-code-discard": true,
		"flow-code-patch": true,
		"flow-code-promote": true,
		"flow-code-set": true,
		"flow-fullsync-scaffold": true,
		"flow-entity-model-set": true,
		"flow-object-remove": true,
		"flow-project-reference": true,
		"flow-project-remove": true,
		"flow-resource-delete": true,
		"flow-resource-patch": true,
		"flow-schema-reset": true,
		"flow-sync-inputs": true,
		"frontend-svelte-asset-import": true,
		"frontend-svelte-code-patch": true,
		"frontend-svelte-code-set": true,
		"frontend-svelte-mutate": true,
		"tags-apply": true
	};

	// Without project, an agent that has not created its application yet retries the same call: the error names the
	// bootstrap that creates it and, when the engine runs, the Flow projects already loaded besides the libraries.
	function missingProjectHint(ctx, name) {
		var names = [];
		try {
			var own = ctx && ctx.convertigoContext && ctx.convertigoContext().project;
			var server = own != null ? String(own.getName()) : "";
			loadedProjectTargets().forEach(function (target) {
				if (target.project !== server && !/^lib_/.test(target.project) &&
						new File(target.projectDir, "_flow/engine.yaml").isFile()) {
					names.push(target.project);
				}
			});
		} catch (_ignoreProjectList) {
		}
		names.sort();
		return " If the application project does not exist yet, create it first with flow-project-bootstrap({ project:\"<NewProject>\" })" +
			" (ui:true for a Svelte frontend), then call " + name + " with project:\"<NewProject>\"." +
			(names.length ? " Flow projects loaded: " + names.slice(0, 12).join(", ") + (names.length > 12 ? ", ..." : "") + "." : "");
	}

	function isServerProject(ctx, project) {
		try {
			var own = ctx.convertigoContext().project;
			return own != null && String(own.getName()) === String(project);
		} catch (e) {
			return false;
		}
	}

	// These source arguments are deliberately removed, not arbitrary provider
	// extensions: tool input schemas otherwise remain open to provider properties.
	function authoringArgumentWarning(request) {
		if (["authoring-mutate", "frontend-svelte-mutate"].indexOf(toolName(request)) < 0) return "";
		var allowed = "project projectDir projectName surface builder action transfer mutation mutations sourceFile sourcePath source target definition name flowName qname flowQName flowSource engineSource frontendSourceDrafts sourceRemovals parentPath focusPath rootPath path arguments persist write dryRun includeTree includeFrontendCatalog includeFlowCatalog includeBindings includeDefinition includeSource includeAnalysis includeSchema includePrivate includeTrace includeFullResponse fullResponse detail mode maxDepth reveal doc hints revision baseRevision baseHash sourceWritable readOnly readOnlyReference".split(" ");
		var ignored = Object.keys(toolArguments(request)).filter(function(key) { return allowed.indexOf(key) < 0; });
		var action = toolArguments(request).action;
		if (action && /(?:^|\.)(?:page|layout)$/.test(String(action.id || "")) && action.name !== undefined) ignored.push("action.name (create a Route segment first)");
		if (action && typeof action === "object") Object.keys(action).forEach(function(key) {
			if (["id", "targetPath", "surface", "builder", "position", "targetSlotId", "name", "properties"].indexOf(key) < 0) ignored.push("action." + key);
		});
		return ignored.length ? "Ignored arguments " + ignored.join(", ") + ": pass items[].apply.arguments unchanged; creation parameters belong in action (name for a route segment)." : "";
	}

	function ignoredToolArguments(request) {
		if (!/^(?:flow-)?code-(check|run|analyze)$/.test(toolName(request))) return [];
		var args = toolArguments(request);
		return ["code", "flowScript", "flowSource", "definition"].filter(function (key) {
			return Object.prototype.hasOwnProperty.call(args, key);
		});
	}

	function prepareToolArguments(ctx, request, options) {
		options = options || {};
		var args = copyJson(toolArguments(request || {}));
		var name = toolName(request || {});
		if(args.includeTrace!==undefined && typeof args.includeTrace!=="boolean") {
			var checked=ctx.nativePropertyContract().scalar(args.includeTrace,{type:"boolean"},"includeTrace");
			args.includeTrace=checked.value;
		}
		// A compact code-run omits traces. Avoid allocating every per-node scope
		// snapshot only to discard it in compactRuntimeToolValue below.
		if ((name === "code-run" || name === "flow-code-run") && args.includeTrace === undefined &&
				!argBool(args.includeFullResponse || args.fullResponse, false)) {
			args.includeTrace = argBool(args.includeFullTrace || args.fullTrace, false);
		}
		// flow-source-sync (c8o sync) saves pages too: source-sync.js passes reveal to their save only.
		var managedSourceWrite = name === "frontend-svelte-code-set"
			|| name === "frontend-svelte-code-patch"
			|| name === "flow-source-sync"
			|| ((name === "code-set" || name === "code-patch") && String(args.sourceFile || "").length > 0);
		if (managedSourceWrite && args.reveal === undefined && managedRevealMode(ctx)) {
			args.reveal = true;
		}
		delete args.internalDeep;
		var responseBudgetPolicies = {
			"flow-catalog": { timeoutMs: 1000, maxResponseKB: 64, minItems: 1 },
			"flow-resource-search": { timeoutMs: 1000, maxResponseKB: 64, minItems: 1 },
			"flow-search": { timeoutMs: 1000, maxResponseKB: 64, minItems: 1 },
			"flow-app-progress": { timeoutMs: 3000, maxResponseKB: 128, minItems: 1 }
		};
		var responseBudgetPolicy = responseBudgetPolicies[name];
		if (responseBudgetPolicy) {
			args.timeoutMs = argInt(args.timeoutMs, responseBudgetPolicy.timeoutMs, 50, 5000);
			args.maxResponseKB = argInt(args.maxResponseKB, responseBudgetPolicy.maxResponseKB, 8, 256);
			args.minItems = argInt(args.minItems, responseBudgetPolicy.minItems, 1, 10);
			if (args.answerBefore !== undefined && args.answerBefore !== null && String(args.answerBefore) !== "") {
				args.answerBefore = Math.min(Number(args.answerBefore) || 0,
					Number(Packages.java.lang.System.currentTimeMillis()) + 5000);
			}
		}
		args = normalizeAuthoringParentPath(name, args);
		var hasExplicitProject = args.project || args.projectDir;
		if (args.project && (String(args.project).indexOf("/") !== -1 || String(args.project).indexOf("\\") !== -1)) {
			throw new Error(name + " expects project:\"<Convertigo project name>\". Use projectDir only for standalone tests with a filesystem path.");
		}
		var requiresProject = {
			"authoring-mutate": true,
			"authoring-palette": true,
			"authoring-tree": true,
			"frontend-svelte-action": true,
			"frontend-svelte-asset-import": true,
			"frontend-svelte-actions": true,
			"frontend-svelte-code-check": true,
			"frontend-svelte-code-get": true,
			"frontend-svelte-code-patch": true,
			"frontend-svelte-code-set": true,
			"frontend-svelte-mutate": true,
			"frontend-svelte-palette": true,
			"frontend-svelte-tree": true,
			"flow-app-progress": true,
			"flow-catalog": true,
			"flow-entity-model-get": true,
			"flow-entity-model-check": true,
			"flow-entity-model-set": true,
			"flow-list": true,
			"flow-object-remove": true,
			"flow-project-metadata": true,
			"flow-resource-delete": true,
			"flow-resource-get": true,
			"flow-resource-patch": true,
			"flow-resource-search": true,
			"flow-search": true,
			"flow-requestable-list": true,
			"flow-requestable-schema": true
		};
		if (requiresProject[name] === true && !hasExplicitProject && String(args.scope || "") !== "workspace") {
			throw new Error(name + " requires an explicit project. This MCP endpoint runs in lib_flow_mcp and is not necessarily the target project; call " + name + " with project:\"<target project>\"." + missingProjectHint(ctx, name));
		}
		if (projectWritingTools[name] === true) {
			if (!hasExplicitProject) {
				throw new Error(name + " writes into a project and requires project:\"<target project>\". Without it the write would land in lib_flow_mcp, the project serving this MCP endpoint." + missingProjectHint(ctx, name));
			}
			if (args.project && !args.projectDir && isServerProject(ctx, args.project)) {
				throw new Error(name + " refuses to write into " + args.project + ", the project serving this MCP endpoint. Pass the application project.");
			}
		}
		if (name === "flow-catalog") {
			if (!args.detail && !args.mode) {
				args.detail = "signature";
			}
			args.limit = argInt(args.limit, 10, 1, 10);
			if (args.doc === undefined || args.doc === null || String(args.doc) === "") {
				args.doc = false;
			}
			if (args.hints === undefined || args.hints === null || String(args.hints) === "") {
				args.hints = false;
			}
		} else if (name === "flow-search") {
			if (args.limit === undefined || args.limit === null || String(args.limit) === "") {
				args.limit = 10;
			}
			args.limit = argInt(args.limit, 10, 1, 10);
			if (args.context === undefined || args.context === null || String(args.context) === "") {
				args.context = 0;
			}
			if (args.doc === undefined || args.doc === null || String(args.doc) === "") {
				args.doc = false;
			}
			if (args.hints === undefined || args.hints === null || String(args.hints) === "") {
				args.hints = false;
			}
		} else if (name === "authoring-tree") {
			if (!args.surface) {
				args.surface = "frontend";
			}
			if (!args.builder) {
				args.builder = "svelte";
			}
			if (args.includeFrontendCatalog === undefined || args.includeFrontendCatalog === null) {
				args.includeFrontendCatalog = false;
			}
			if (args.includeFlowCatalog === undefined || args.includeFlowCatalog === null) {
				args.includeFlowCatalog = false;
			}
			if (!args.detail && !args.mode) {
				args.detail = "compact";
			}
			if (args.maxDepth === undefined || args.maxDepth === null || String(args.maxDepth) === "") {
				args.maxDepth = 6;
			}
			if (args.allowLarge !== true) {
				args.maxDepth = Math.min(argInt(args.maxDepth, 6, 0, 20), 8);
				args.includeDefinition = false;
			}
			if (/^(?:full|debug)$/i.test(String(args.detail || args.mode || "")) && args.allowLarge !== true) {
				args.detail = "inspect";
				delete args.mode;
				args.maxDepth = Math.min(argInt(args.maxDepth, 4, 0, 20), 4);
				args.includeDefinition = false;
				args.includeSource = false;
				args.includeAnalysis = false;
			}
		} else if (name === "authoring-palette") {
			if (!args.surface) {
				args.surface = "frontend";
			}
			if (!args.builder) {
				args.builder = "svelte";
			}
			if (!args.position) {
				args.position = "inside";
			}
			if (!args.detail) {
				args.detail = "compact";
			}
			if (args.limit === undefined || args.limit === null || String(args.limit) === "") {
				args.limit = 8;
			}
		} else if (name === "authoring-mutate") {
			if (!args.surface) {
				args.surface = "frontend";
			}
			if (!args.builder) {
				args.builder = "svelte";
			}
		} else if (/^frontend-svelte-/.test(name)) {
			args.surface = "frontend";
			args.builder = "svelte";
			if (name === "frontend-svelte-action" || name === "frontend-svelte-actions") {
				var publicBaseUrl = frontendPublicBaseUrl(ctx);
				if (publicBaseUrl) {
					args.publicBaseUrl = publicBaseUrl;
				} else {
					delete args.publicBaseUrl;
				}
			}
			if (name === "frontend-svelte-tree") {
				var frontendTreeFocusPath = String(args.focusPath || args.rootPath || args.path || "");
				var frontendTreeCatalogFocus = frontendTreeFocusPath === "catalog" ||
					frontendTreeFocusPath.indexOf(".catalog") >= 0;
				if (args.includeFrontendCatalog === undefined || args.includeFrontendCatalog === null) {
					args.includeFrontendCatalog = frontendTreeCatalogFocus;
				}
				if (args.includeFlowCatalog === undefined || args.includeFlowCatalog === null) {
					args.includeFlowCatalog = false;
				}
				if (!args.detail && !args.mode) {
					args.detail = "compact";
				}
				if (args.maxDepth === undefined || args.maxDepth === null || String(args.maxDepth) === "") {
					args.maxDepth = 8;
				}
				if (args.allowLarge !== true) {
					args.maxDepth = Math.min(argInt(args.maxDepth, 8, 0, 20), 8);
					// The binding picker reads the current value from the node definition.
					if (!args.property) {
						args.includeDefinition = false;
					}
				}
				if (/^(?:full|debug)$/i.test(String(args.detail || args.mode || "")) && args.allowLarge !== true) {
					args.detail = "inspect";
					delete args.mode;
					args.maxDepth = Math.min(argInt(args.maxDepth, 4, 0, 20), 4);
					args.includeDefinition = false;
					args.includeSource = false;
					args.includeAnalysis = false;
				}
			} else if (name === "frontend-svelte-palette") {
				if (!args.position) {
					args.position = "inside";
				}
			} else if (name === "frontend-svelte-action" || name === "frontend-svelte-actions") {
				if (name === "frontend-svelte-action") {
					var viewerDebugPort = managedViewerDebugPort(ctx);
					if (viewerDebugPort) {
						args.browserDebugPort = viewerDebugPort;
					} else {
						delete args.browserDebugPort;
					}
				}
				if (!args.origin) {
					args.origin = "mcp";
				}
				if (!args.targetObject) {
					args.targetObject = {
						kind: "frontendBuilder",
						type: "svelte",
						path: "frontends.svelte",
						summary: "Svelte builder"
					};
				}
				if (name === "frontend-svelte-action") {
					var actionAliases = {
						generate: "frontbuilder.svelte.generate",
						build: "frontbuilder.svelte.build",
						openBuilt: "frontbuilder.svelte.openBuilt",
						"open-built": "frontbuilder.svelte.openBuilt",
						dev: "frontbuilder.svelte.dev.start",
						"dev.ensure": "frontbuilder.svelte.dev.start",
						"dev-ensure": "frontbuilder.svelte.dev.start",
						"dev.start": "frontbuilder.svelte.dev.start",
						"dev-start": "frontbuilder.svelte.dev.start",
						"dev.stop": "frontbuilder.svelte.dev.stop",
						"dev-stop": "frontbuilder.svelte.dev.stop",
						"dev.open": "frontbuilder.svelte.dev.open",
						"dev-open": "frontbuilder.svelte.dev.open",
						"dev.sync": "frontbuilder.svelte.dev.sync",
						"dev-sync": "frontbuilder.svelte.dev.sync"
					};
					var rawActionId = String(args.actionId || args.command || args.action && args.action.id || "").trim();
					if (rawActionId) {
						args.action = args.action && typeof args.action === "object" ? args.action : {};
						args.action.id = actionAliases[rawActionId] || rawActionId;
						args.actionId = args.action.id;
					}
				}
			}
		} else if (name === "flow-block-get") {
			if (!args.name && args.block) {
				args.name = args.block;
			}
			var wantsSource = argBool(args.includeSource || args.includeCode || args.includeImplementation || args.includeHooks || args.allowSource, false);
			if (!wantsSource && (String(args.detail || args.mode || "").toLowerCase() === "full" ||
					String(args.detail || args.mode || "").toLowerCase() === "debug")) {
				args.detail = "compact";
				args.fullDetailIgnored = true;
			}
		} else if (name === "flow-resource-search") {
			args.limit = argInt(args.limit, 10, 1, 10);
			args.maxFileBytes = argInt(args.maxFileBytes, 120000, 1000, 120000);
			args.snippetChars = argInt(args.snippetChars || args.maxSnippetChars, 180, 40, 220);
			if (args.doc === undefined || args.doc === null || String(args.doc) === "") {
				args.doc = false;
			}
			if (args.hints === undefined || args.hints === null || String(args.hints) === "") {
				args.hints = false;
			}
		} else if (name === "flow-resource-get") {
			if (args.allowLarge !== true && (args.maxBytes === undefined || args.maxBytes === null || String(args.maxBytes) === "")) {
				args.maxBytes = 12000;
			}
		} else if (name === "flow-test") {
			if (String(args.flowSource || "").toLowerCase() === "draft" || args.definition !== undefined) {
				throw new Error("flow-test cannot validate FlowScript working copies. Use code-run({project,qname}) after code-set/code-patch; code-run executes the draft without resending code.");
			}
		}
		if (/^(?:flow-)?code-(get|set|patch|check|run|analyze)$/.test(name)) {
			args.draft = true;
		}
		ignoredToolArguments(request).forEach(function (key) { delete args[key]; });
		var workspaceSearch = options.workspaceSearch === true
			&& String(args.scope || "") === "workspace"
			&& !args.project
			&& !args.projectDir;
		if (!workspaceSearch && options.resolveProject !== false) {
			args = resolveProjectDir(args);
		}
		if (args.contentFile !== undefined) {
			throw new Error(name + " takes its content inline (code or codepatch); MCP tools never read the agent's files.");
		}
		if ((name === "flow-resource-patch" || name === "flow-resource-delete") && args.path) {
			assertNoWorkingCopy(args, String(args.path), name);
		}
		// Project block tools read the working copies and refuse to overwrite one.
		if (/^(?:authoring|frontend-svelte|flow-block-code)-/.test(name) || name === "flow-app-progress") {
			args = withSourceDrafts(args, name === "authoring-mutate" || name === "frontend-svelte-mutate" ||
				name === "frontend-svelte-fullsync-schema");
		}
		args = inferFrontendMutationSourceFile(name, args);
		// Capture the target project's tag/source working copies at the host boundary,
		// before calling a provider. The Studios use the very same preparation.
		delete args.tagContext;
		var host = Packages.com.twinsoft.convertigo.engine.Engine;
		// without the Convertigo classes (headless tests), Rhino resolves Engine to a package, not a class
		if (!/^\[JavaPackage /.test(String(host)) && host.theApp != null && host.theApp.databaseObjectsManager != null) {
			args = JSON.parse(String(Packages.com.twinsoft.convertigo.engine.flow.FlowEngineBridge.prepareProjectRequest(
				new Packages.org.codehaus.jettison.json.JSONObject(JSON.stringify(args)))));
		}
		return args;
	}

	function runToolBlock(ctx, request, options, handler) {
		try {
			var args = prepareToolArguments(ctx, request, options || {});
			var inferred = observedSourceRevision(ctx, request, args);
			var result = persistSourceMutationResult(request, args, handler(args));
			rememberSourceRevision(ctx, request, args, result);
			if (inferred && result) result.revisionInferred = true;
			return toolResponse(request, result, ctx);
		} catch (e) {
			return toolError(request, e, ctx);
		}
	}

	function persistSourceMutationResult(request, args, result) {
		var name = toolName(request || {});
		if (!result || result.ok !== true || (name !== "authoring-mutate" && name !== "frontend-svelte-mutate" &&
				name !== "frontend-svelte-fullsync-schema")) {
			return result;
		}
		var engineTarget = String(result.target || "") === "engine";
		var sourceChanges = result.sourceChanges && typeof result.sourceChanges === "object" ? result.sourceChanges : null;
		var frontendSource = !engineTarget && typeof result.source === "string" && !!result.sourceFile &&
			(name !== "authoring-mutate" || String(args && args.surface || "") === "frontend");
		if (!sourceChanges && !frontendSource && !engineTarget) {
			return result;
		}
		var persist = args && args.__persist !== undefined ? args.__persist === true
			: !(args && (boolArg(args.dryRun, false) === true || boolArg(args.persist, true) === false || boolArg(args.write, true) === false));
		if (!persist) {
			result.written = false;
			return result;
		}
		var store = sourceStore(args);
		if (engineTarget) {
			// Standalone, the engine wrote engine.yaml itself; a loaded FlowEngine keeps it as its working copy.
			if (store.drafts && typeof result.source === "string") {
				store.project.getFlowEngine().setEngineSource(String(result.source));
				result.written = true;
				result.draft = true;
			}
			if (!sourceChanges) {
				return result;
			}
		}
		if (!args || !args.projectDir) {
			throw new Error("Persisting Flow sources requires projectDir.");
		}
		var projectRoot = new File(String(args.projectDir)).getCanonicalFile();
		var flowRoot = String(new File(projectRoot, "_flow").getCanonicalPath());
		function projectFile(path) {
			var file = new File(String(path));
			if (!file.isAbsolute()) {
				file = new File(projectRoot, String(path));
			}
			file = file.getCanonicalFile();
			if (String(file.getCanonicalPath()).indexOf(flowRoot + String(File.separator)) !== 0) {
				throw new Error("Refusing to write a Flow source outside the project _flow: " + String(path));
			}
			return file;
		}
		var sources = {};
		var files = [];
		Object.keys(sourceChanges || {}).forEach(function (path) {
			if (typeof sourceChanges[path] !== "string") {
				throw new Error("Flow source change must contain text: " + path);
			}
			var file = projectFile(path);
			sources[String(file.getAbsolutePath())] = sourceChanges[path];
			files.push(file);
		});
		if (frontendSource) {
			var sourceFile = projectFile(result.sourceFile);
			sources[String(sourceFile.getAbsolutePath())] = result.source;
			files.push(sourceFile);
			result.sourceFile = String(sourceFile.getAbsolutePath());
			result.writtenBytes = String(result.source).length;
		}
		var written = store.write(sources);
		result.written = true;
		result.draft = written.draft;
		result.writtenFiles = files.map(function (file) {
			return relativeProjectPath(projectRoot, file);
		});
		result.writtenFile = result.writtenFiles[result.writtenFiles.length - 1];
		if (result.path) result.parentPath = qualifyAuthoringPath(args, result.path);
		if (result.selectionSourcePath) {
			result.selectionSourcePath = relativeProjectPath(projectRoot, new File(String(result.selectionSourcePath)));
		}
		if (written.draft) {
			result.dirty = true;
			notifySourceMutations(args, projectRoot, files);
		}
		result.studioRefresh = studioRefreshFlowEngine(args, "frontend-source-mutation");
		result.refreshed = result.studioRefresh && (result.studioRefresh.refreshed === true || result.studioRefresh.scheduled === true);
		return result;
	}

	// Studio and admin listeners (tree, web Studio, frontend dev sync in the Studio) follow the working copies.
	function notifySourceMutations(args, projectRoot, files) {
		var dir = String(projectRoot.getAbsolutePath());
		var paths = files.map(function (file) {
			return String(file.getAbsolutePath());
		});
		var reveal = boolArg(args && args.reveal, false);
		if (!queueSourceNotifications(dir, paths, reveal)) {
			notifyBridge(dir, paths, reveal);
		}
	}

	function notifyBridge(dir, paths, reveal) {
		var Bridge = Packages.com.twinsoft.convertigo.engine.flow.FlowEngineBridge;
		paths.forEach(function (path) {
			try {
				Bridge.notifySourceMutationWithReveal(dir, path, reveal);
			} catch (_ignoreNotify) {
			}
		});
	}

	function studioMode() {
		try {
			return Packages.com.twinsoft.convertigo.engine.Engine.isStudioMode() === true;
		} catch (_notStudio) {
			return false;
		}
	}

	var localSourceNotifications = new Packages.java.util.concurrent.ConcurrentHashMap();

	// One daemon worker thread for the server, started on demand and stopped after 30 s without work: the notifications
	// run in the order of the writes, and no idle thread is kept.
	function sourceNotificationExecutor() {
		var holder;
		try {
			holder = sharedMap("lib_flow_mcp.sourceNotifications");
		} catch (_noServer) {
			holder = localSourceNotifications;
		}
		var executor = holder.get("executor");
		if (executor == null) {
			var concurrent = Packages.java.util.concurrent;
			var threads;
			try {
				threads = Packages.java.lang.Thread.ofPlatform().daemon(true).name("Flow MCP source notifications").factory();
			} catch (_olderJava) {
				threads = concurrent.Executors.defaultThreadFactory();
			}
			var created = new concurrent.ThreadPoolExecutor(0, 1, 30, concurrent.TimeUnit.SECONDS,
				new concurrent.LinkedBlockingQueue(), threads);
			executor = holder.putIfAbsent("executor", created);
			if (executor == null) {
				executor = created;
			} else {
				created.shutdown();
			}
		}
		return executor;
	}

	/**
	 * Queues the notification of source writes, in the Studio: there it refreshes the Project Explorer and reveals the
	 * source on the UI thread, and synchronizes the development viewer under the frontend authoring lock of the server,
	 * which the Studio holds while it describes its tree; on the caller's thread, a write could wait minutes for its
	 * answer. A server notifies on the caller's thread (false): the notification drops the source snapshots the next
	 * call reads.
	 * options (tests): background (default: Studio mode), notify(projectDir, path, reveal) replacing the bridge.
	 * @return true when queued, false when the caller notifies
	 */
	function queueSourceNotifications(projectDir, paths, reveal, options) {
		options = options || {};
		var background = options.background !== undefined ? options.background === true : studioMode();
		var list = (paths || []).map(function (path) { return String(path); });
		if (!background || list.length === 0) {
			return false;
		}
		var dir = String(projectDir || "");
		var shown = reveal === true;
		var notify = typeof options.notify === "function" ? options.notify : null;
		try {
			sourceNotificationExecutor().execute(new Packages.java.lang.Runnable({ run: function () {
				if (notify) {
					list.forEach(function (path) {
						try {
							notify(dir, path, shown);
						} catch (_ignoreNotify) {
						}
					});
				} else {
					notifyBridge(dir, list, shown);
				}
			}}));
			return true;
		} catch (_noBackground) {
			return false;
		}
	}


	// The FlowEngine of a project loaded in this Convertigo owns the working copies
	// of its sources, as in the Studio. Svelte writes save canonical files directly;
	// other sources keep their Studio working copies. Reads still expose existing drafts.
	function loadedFlowEngineProject(args) {
		args = args || {};
		if (typeof Packages === "undefined") {
			return null;
		}
		try {
			var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
			if (Engine.theApp == null || Engine.theApp.databaseObjectsManager == null) {
				return null;
			}
			var projectDir = args.projectDir ? new File(String(args.projectDir)).getCanonicalFile() : null;
			var name = String(args.project || (projectDir ? projectDir.getName() : "") || "");
			if (!name) {
				return null;
			}
			var project = Engine.theApp.databaseObjectsManager.getLoadedProjectByName(name);
			if (project == null || project.getFlowEngine() == null) {
				return null;
			}
			if (projectDir && String(project.getDirFile().getCanonicalPath()) !== String(projectDir.getCanonicalPath())) {
				return null;
			}
			return project;
		} catch (_ignoreLoadedProject) {
			return null;
		}
	}

	function collectSourceDrafts(project, drafts, visited) {
		if (project == null || visited[String(project.getName())]) {
			return drafts;
		}
		visited[String(project.getName())] = true;
		var flowEngine = project.getFlowEngine();
		if (flowEngine != null) {
			var entries = flowEngine.getSourceDrafts().entrySet().toArray();
			for (var i = 0; i < entries.length; i++) {
				drafts[String(entries[i].getKey())] = String(entries[i].getValue());
			}
		}
		var references = project.getReferenceList().toArray();
		for (var j = 0; j < references.length; j++) {
			try {
				var referencedName = references[j].getParser ? String(references[j].getParser().getProjectName() || "") : "";
				if (referencedName) {
					collectSourceDrafts(Packages.com.twinsoft.convertigo.engine.Engine.theApp.databaseObjectsManager
						.getLoadedProjectByName(referencedName), drafts, visited);
				}
			} catch (_ignoreReferenceDrafts) {
			}
		}
		return drafts;
	}

	// Replace a canonical source beside its temporary file, preserving its permissions.
	function writeCanonicalSource(file, content) {
		var parent = file.getParentFile();
		if (parent != null) parent.mkdirs();
		var temporary = Files.createTempFile(parent.toPath(), "." + file.getName() + ".", ".tmp");
		try {
			writeUtf8(temporary.toFile(), content);
			if (file.isFile()) {
				try { Files.setPosixFilePermissions(temporary, Files.getPosixFilePermissions(file.toPath())); }
				catch (_nonPosix) { }
			} else {
				temporary.toFile().setReadable(true, false);
				temporary.toFile().setWritable(true, true);
			}
			try {
				Files.move(temporary, file.toPath(), Packages.java.nio.file.StandardCopyOption.ATOMIC_MOVE,
					Packages.java.nio.file.StandardCopyOption.REPLACE_EXISTING);
			} catch (error) {
				if (!(error instanceof Packages.java.nio.file.AtomicMoveNotSupportedException)) throw error;
				Files.move(temporary, file.toPath(), Packages.java.nio.file.StandardCopyOption.REPLACE_EXISTING);
			}
		} finally {
			Files.deleteIfExists(temporary);
		}
	}

	function sourceStore(args) {
		var project = loadedFlowEngineProject(args);
		var flowEngine = project == null ? null : project.getFlowEngine();
		function absolute(file) {
			return String(file.getCanonicalPath());
		}
		return {
			drafts: flowEngine != null,
			project: project,
			sourceDrafts: function () {
				return project == null ? {} : collectSourceDrafts(project, {}, {});
			},
			exists: function (file) {
				return flowEngine != null ? flowEngine.hasSource(absolute(file)) === true : file.isFile();
			},
			discard: function (file) {
				return flowEngine != null && flowEngine.discardSource(absolute(file)) === true;
			},
			dirty: function (file) {
				return flowEngine != null && flowEngine.isSourceDirty(absolute(file)) === true;
			},
			read: function (file) {
				return flowEngine != null ? String(flowEngine.getSource(absolute(file))) : readUtf8(file);
			},
			// sources: { absolutePath: text }. Validated as a whole by the FlowEngine. Every caller notifies the written
			// sources (FlowEngineBridge.notifySourceMutation), which invalidates the data caches of their project and of
			// the projects using it: those of every other project, their authoring answers and source snapshots, stay.
			write: function (sources) {
				var paths = Object.keys(sources || {});
				var map = new Packages.java.util.LinkedHashMap();
				paths.forEach(function (path) {
					if (/\.flow\.(?:svelte|css)$/.test(path)) {
						writeCanonicalSource(new File(path), sources[path]);
						if (flowEngine != null) flowEngine.discardSource(path);
					} else if (flowEngine == null) {
						writeUtf8(new File(path), sources[path]);
					} else {
						map.put(path, String(sources[path]));
					}
				});
				if (!map.isEmpty()) {
					flowEngine.setSources(map);
					Packages.com.twinsoft.convertigo.engine.flow.FlowStudioSupport.clearCatalogCache(flowEngine);
				}
				return { paths: paths, draft: !map.isEmpty() };
			}
		};
	}

	function unsavedSources(args, ctx, value) {
		args = Object.assign({}, args || {});
		if (!args.project && String(args.qname || "").indexOf(".") > 0) args.project = String(args.qname).split(".")[0];
		var items = [], seen = {};
		function add(item) {
			var key = item.qname || item.path;
			if (!key || seen[key]) return;
			seen[key] = true;
			items.push(item);
		}
		var project = loadedFlowEngineProject(args), visited = {};
		function visit(current) {
			if (current == null || visited[String(current.getName())]) return;
			visited[String(current.getName())] = true;
			pendingStudioDrafts(current, "").forEach(function (entry) {
				if (entry.indexOf("flow ") === 0) add({ kind: "flow", qname: String(current.getName()) + "." + entry.substring(5) });
				else if (/^_flow\/flows\/.+\.flow\.js$/.test(entry)) add({ kind: "flow", qname: String(current.getName()) + "." + entry.substring(12).replace(/\.flow\.js$/, "") });
				else add({ kind: /\.block\.js$/.test(entry) ? "block" : /\.flow\.svelte$/.test(entry) ? "page" : "source",
					path: current === project ? entry : String(new File(String(current.getDirPath()), entry).getCanonicalPath()) });
			});
			if (typeof current.getReferenceList !== "function") return;
			var references = current.getReferenceList().toArray();
			for (var i = 0; i < references.length; i++) {
				var reference = references[i];
				var name = reference.getParser ? String(reference.getParser().getProjectName() || "") : "";
				if (name) visit(Packages.com.twinsoft.convertigo.engine.Engine.theApp.databaseObjectsManager.getLoadedProjectByName(name));
			}
		}
		visit(project);
		if (ctx && typeof ctx.callBlock === "function" && (args.project || args.projectDir)) {
			var target = { project: args.project, projectDir: args.projectDir || (project && String(project.getDirPath())) };
			if (!target.projectDir) resolveProjectDir(target);
			var listed = ctx.callBlock("flow.list", target, { trace: false });
			((listed && listed.unsavedSources && listed.unsavedSources.items) || []).forEach(add);
		}
		if (value && (value.draft === true || value.unsaved === true || value.workingCopy === true)) {
			add({ kind: "flow", qname: value.qname || args.qname || (args.project ? args.project + "." : "") + (value.name || args.name || "") });
		}
		items.sort(function (a, b) { return String(a.qname || a.path).localeCompare(String(b.qname || b.path)); });
		return { count: items.length, items: items };
	}

	function withUnsavedSources(request, value, ctx) {
		var name = toolName(request), args = toolArguments(request);
		var action = String(args.actionId || (args.action && args.action.id) || args.action || args.id || "");
		if (!value || typeof value !== "object" || !(name === "flow-app-progress" || /^(?:flow-)?code-run$/.test(name)
				|| name === "frontend-svelte-action" && /(?:^|\.)(?:dev\.sync|build)$/.test(action))) return value;
		value.unsavedSources = unsavedSources(args, ctx, value);
		var runQname = value.qname || args.qname || "";
		// a draft run already says to promote the Flow it ran: repeat the general advice only for other sources
		var isRun = /^(?:flow-)?code-run$/.test(name);
		var onlyThisRun = isRun && runQname && value.unsavedSources.items.every(function (item) {
			return item.kind === "flow" && item.qname === runQname;
		});
		// a run is repeated many times: the count alone (unsaved:true names its own draft), and a short next
		if (isRun) value.unsavedSources = { count: value.unsavedSources.count };
		if (value.unsavedSources.count > 0 && !onlyThisRun) {
			value.next = (isRun ? "UNSAVED SOURCES: save or code-discard each draft (code-promote a Flow); flow-app-progress lists them."
				: "UNSAVED SOURCES: code-promote each Flow; save Studio pages/blocks with Save project, or code-get then code-set to save Svelte sources directly. Use code-discard to abandon a draft.") +
				(value.next && name !== "flow-app-progress" ? " " + value.next : "");
			if (name === "flow-app-progress") {
				value.complete = false;
				value.pocReady = false;
				if (value.hardeningComplete !== null) value.hardeningComplete = false;
				value.progressPhase = "action-required";
				if (value.tasks && value.progress) {
					value.tasks.push({ id: "savedSources", label: "All sources saved", done: false, next: "Resolve unsavedSources." });
					value.progress.total = value.tasks.length;
					value.progress.percent = Math.min(99, Math.round(100 * Number(value.progress.completed || 0) / value.progress.total));
				}
				value.nextActions = ["Resolve unsavedSources before declaring the application ready."].concat(value.nextActions || []);
			}
		}
		return value;
	}

	// Resource tools write files: never under a Studio working copy of the same source.
	function assertNoWorkingCopy(args, path, name) {
		// The FlowEngine keeps working copies of Flow sources only (FlowEngine.canonicalSourcePath): the libraries of
		// the project (libs/) and the other files (guides in .md, .java, .html...) are plain files, and the FlowEngine
		// refuses to tell the state of such a file.
		var relative = path.replace(/\\/g, "/").replace(/^(?:\.?\/)+/, "");
		if (/^libs\//.test(relative) || !/\.(?:flow\.svelte|flow\.css|block\.js|type\.yaml|schema\.json|yaml|json|js|svelte)$/.test(relative)) {
			return;
		}
		var store = sourceStore(args);
		if (!store.drafts || !args.projectDir) {
			return;
		}
		var root = new File(String(args.projectDir)).getCanonicalFile();
		var file = new File(root, path.replace(/^\/+/, "")).getCanonicalFile();
		var engineFile = new File(root, "_flow/engine.yaml").getCanonicalFile();
		var dirty = String(file.getCanonicalPath()) === String(engineFile.getCanonicalPath())
			? store.project.getFlowEngine().isEngineSourceDirty() === true
			: store.dirty(file);
		if (dirty) {
			var error = new Error(name + " refused: " + path + " has unsaved Studio changes.");
			error.code = "SOURCE_WORKING_COPY";
			error.hint = "Ask the user to save the project (or reload it), or edit the source with code-get/code-set, which work on the working copy.";
			throw error;
		}
	}

	// Engine requests of a loaded project see its working copies, like Studio requests.
	// A mutation then returns sources instead of writing them: persistSourceMutationResult
	// hands them to the FlowEngine, as FlowEngineBridge.authoringMutate does.
	function withSourceDrafts(args, mutating) {
		var store = sourceStore(args);
		if (!store.drafts) {
			return args;
		}
		var drafts = store.sourceDrafts();
		Object.keys(args.frontendSourceDrafts || {}).forEach(function (key) {
			drafts[key] = args.frontendSourceDrafts[key];
		});
		args.frontendSourceDrafts = drafts;
		args.engineSource = String(store.project.getFlowEngine().getEngineSource());
		if (mutating) {
			args.__persist = !(boolArg(args.dryRun, false) === true || boolArg(args.persist, true) === false ||
				boolArg(args.write, true) === false);
			args.write = false;
			args.persist = false;
		}
		return args;
	}

	function relativeProjectPath(projectRoot, file) {
		try {
			var rootPath = String(projectRoot.getCanonicalPath());
			var filePath = String(file.getCanonicalPath());
			if (filePath === rootPath) {
				return "";
			}
			if (filePath.indexOf(rootPath + String(File.separator)) === 0) {
				return filePath.substring(rootPath.length + 1).replace(/\\/g, "/");
			}
		} catch (_ignoreRelativeProjectPath) {
		}
		return String(file.getAbsolutePath());
	}

	function frontendCreateSourceSpec(args) {
		args = args || {};
		var mutation = args.mutation || {};
		var value = mutation.value || args.insert || args.value || {};
		return args.createSource || args.creation || mutation.__frontendCreateSource || value.__frontendCreateSource || null;
	}

	function yamlPlainScalar(value) {
		var text = String(value || "").trim();
		if ((text.charAt(0) === "\"" && text.charAt(text.length - 1) === "\"") ||
				(text.charAt(0) === "'" && text.charAt(text.length - 1) === "'")) {
			if (text.charAt(0) === "\"") {
				try {
					return String(JSON.parse(text));
				} catch (_ignoreJsonScalar) {
				}
			}
			return text.substring(1, text.length - 1).replace(/''/g, "'");
		}
		return text;
	}

	// engineSource: the Engine source of the request (a loaded FlowEngine working copy), else engine.yaml.
	function frontendBuilderModelPath(projectRoot, builderName, engineSource) {
		var source = engineSource !== undefined && engineSource !== null && String(engineSource).trim() ? String(engineSource) : "";
		if (!source) {
			var engineFile = projectRoot ? new File(projectRoot, "_flow/engine.yaml") : null;
			if (!engineFile || !engineFile.isFile()) {
				return "";
			}
			source = readUtf8(engineFile);
		}
		// A JSON engine.yaml (the bootstrap keeps that form) is read as JSON.
		if (/^\s*\{/.test(source)) {
			try {
				var parsed = JSON.parse(source), builders = parsed && parsed.config && parsed.config.frontbuilder || {};
				var builder = builders[String(builderName || "svelte")] || {};
				return builder.modelPath ? String(builder.modelPath) : "";
			} catch (_ignoreJsonEngine) {
			}
		}
		var builderSafe = safeFileName(builderName || "svelte");
		var lines = source.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
		var builderLine = -1;
		var builderPattern = new RegExp("^    " + builderSafe.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ":\\s*$");
		for (var i = 0; i < lines.length; i++) {
			if (builderPattern.test(lines[i])) {
				builderLine = i;
				break;
			}
		}
		if (builderLine < 0) {
			return "";
		}
		var end = lines.length;
		for (var j = builderLine + 1; j < lines.length; j++) {
			if (/^    \S/.test(lines[j]) || /^  \S/.test(lines[j]) || /^\S/.test(lines[j])) {
				end = j;
				break;
			}
		}
		for (var k = builderLine + 1; k < end; k++) {
			var match = /^      modelPath:\s*(.*)$/.exec(lines[k]);
			if (match) {
				return yamlPlainScalar(match[1]);
			}
		}
		return "";
	}

	function frontendMutationUsesFrontAst(mutation) {
		mutation = mutation || {};
		if (mutation.op === "batch" && mutation.mutations) {
			for (var i = 0; i < mutation.mutations.length; i++) {
				if (frontendMutationUsesFrontAst(mutation.mutations[i])) {
					return true;
				}
			}
			return false;
		}
		return String(mutation.path || mutation.from || mutation.source || "").indexOf("frontAst") === 0;
	}

	function inferFrontendMutationSourceFile(name, args) {
		args = args || {};
		if (args.sourceFile || args.sourcePath || frontendCreateSourceSpec(args) !== null) {
			return args;
		}
		var isFrontendCode = /^frontend-svelte-code-(?:get|check|set|patch)$/.test(String(name || ""));
		var isFrontendMutate = name === "frontend-svelte-mutate" ||
			(name === "authoring-mutate" && String(args.surface || "") === "frontend" && String(args.builder || "") === "svelte");
		if (!isFrontendMutate && !isFrontendCode) {
			return args;
		}
		if (!isFrontendCode) {
			var mutations = args.mutations || (args.mutation ? [args.mutation] : []);
			var needsFrontAstSource = false;
			for (var i = 0; i < mutations.length; i++) {
				if (frontendMutationUsesFrontAst(mutations[i])) {
					needsFrontAstSource = true;
					break;
				}
			}
			if (!needsFrontAstSource) {
				return args;
			}
		}
		var projectRoot = args.projectDir ? new File(String(args.projectDir)).getCanonicalFile() : null;
		var modelPath = frontendBuilderModelPath(projectRoot, args.builder || "svelte", args.engineSource);
		if (!modelPath) {
			// Without a configured page, the one page source of the project, else the exact call to make.
			var pages = frontendPageSources(projectRoot, args.builder || "svelte", args.frontendSourceDrafts);
			if (pages.length === 1) {
				args.sourceFile = pages[0];
				return args;
			}
			var project = JSON.stringify(String(args.project || (projectRoot ? projectRoot.getName() : "<project>")));
			var error = new Error(name + " needs sourceFile: " + (pages.length ? "this project has " + pages.length + " page sources" : "this project has no Svelte frontend yet") + ".");
			error.code = "FRONTEND_SOURCE_REQUIRED";
			error.hint = pages.length
				? "Pass sourceFile, one of: " + pages.join(", ") + "."
				: "Create the frontend and its first page with flow-project-bootstrap({project:" + project + ", ui:true}), then call " + name.replace(/^frontend-svelte-/, "") + " again.";
			error.details = { sources: pages };
			throw error;
		}
		args.sourceFile = modelPath;
		return args;
	}

	// The page sources (+page.flow.svelte) of a project, saved or in the working copies, relative to the project.
	function frontendPageSources(projectRoot, builderName, drafts) {
		var found = {};
		if (!projectRoot) {
			return [];
		}
		var modelDir = new File(projectRoot, "_flow/frontbuilder/" + safeFileName(builderName || "svelte") + "/model");
		(function walk(dir, depth) {
			var files = depth < 12 && dir.isDirectory() ? dir.listFiles() : null;
			for (var i = 0; files && i < files.length; i++) {
				var fileName = String(files[i].getName());
				if (files[i].isDirectory()) {
					if (fileName !== "node_modules" && fileName.charAt(0) !== ".") walk(files[i], depth + 1);
				} else if (fileName === "+page.flow.svelte") {
					found[relativeProjectPath(projectRoot, files[i])] = true;
				}
			}
		})(modelDir, 0);
		Object.keys(drafts || {}).forEach(function (path) {
			var relative = relativeProjectPath(projectRoot, new File(path));
			if (/^_flow\/frontbuilder\/[^/]+\/model\/.*\+page\.flow\.svelte$/.test(relative)) found[relative] = true;
		});
		return Object.keys(found).sort();
	}

	function safeFileName(value) {
		var safe = String(value || "").replace(/[^A-Za-z0-9_-]+/g, "_").replace(/_+/g, "_").replace(/^_+|_+$/g, "");
		return safe || "project";
	}

	function withNamedFlowSource(ctx, args) {
		args = args || {};
		if (!args.name && args.qname) {
			var parts = String(args.qname).split(".");
			args.name = parts[parts.length - 1];
		}
		if (args.name) {
			var rawQName = String(args.qname || args.flowQName || args.name);
			var projectName = String(args.project || "");
			if (rawQName.charAt(0) === "." && projectName) {
				rawQName = projectName + rawQName;
			} else if (rawQName.indexOf(".") < 0 && projectName) {
				rawQName = projectName + "." + rawQName;
			}
			// The engine reads the first flowQName segment as the project: a bare Flow name
			// (standalone, no project) would address the working copy of another qname.
			if (rawQName.indexOf(".") > 0) {
				args.flowQName = rawQName;
			}
		}
		var hasDefinition = args.definition !== undefined && args.definition !== null;
		if (!hasDefinition && (args.flowSource === undefined || args.flowSource === null || String(args.flowSource).trim() === "") && args.name) {
			var status = ctx.flowCodeStatus(args);
			if (status && status.workingCopy === true) {
				var draft = ctx.flowCodeGet(args);
				var validation = ctx.flowSourceValidate(Object.assign({}, args, {
					name: args.name,
					code: draft.code
				}));
				args.flowSource = validation.source;
			} else {
				var flow = ctx.flowGet(args.name, args);
				args.flowSource = flow.source;
			}
			if (!args.flowName) {
				args.flowName = args.name;
			}
		}
		return args;
	}

	function applyNamedFlowMutation(ctx, args) {
		args = withNamedFlowSource(ctx, args || {});
		var mutationResult = ctx.applyMutationSource(args);
		if (args.dryRun === true || !args.name) {
			return mutationResult;
		}
		assertFlowNameFree(args, args.name);
		var write = ctx.flowSet(args.name, mutationResult.source, args);
		mutationResult.written = {
			name: write.name,
			file: write.file,
			analysis: write.analysis
		};
		mutationResult.registration = registerFlowDbo(args, write);
		return mutationResult;
	}

	function copyJson(value) {
		return value === undefined || value === null ? {} : JSON.parse(JSON.stringify(value));
	}

	function requestValue(ctx, value) {
		if (value === undefined || value === null || value === "") {
			value = "input.request";
		}
		if (typeof value === "string") {
			return ctx.expr(value) || {};
		}
		return value;
	}

	function searchWorkspace(ctx, args) {
		args = args || {};
		var all = [];
		loadedProjectTargets().forEach(function (target) {
			var searchArgs = {};
			Object.keys(args).forEach(function (key) {
				searchArgs[key] = args[key];
			});
			searchArgs.scope = "project";
			searchArgs.project = target.project;
			searchArgs.projectDir = target.projectDir;
			searchArgs.limit = 500;
			searchArgs.cursor = 0;
			searchArgs.doc = false;
			searchArgs.hints = false;
			try {
				var result = ctx.searchFlow(searchArgs);
				(result.matches || []).forEach(function (match) {
					all.push(match);
				});
			} catch (e) {
			}
		});
		var offset = Math.max(0, parseInt(args.cursor || "0", 10) || 0);
		var limit = Math.max(1, Math.min(500, parseInt(args.limit || "50", 10) || 50));
		var page = all.slice(offset, offset + limit);
		var out = {
			ok: true,
			query: String(args.query || args.q || ""),
			scope: "workspace",
			count: page.length,
			total: all.length,
			matches: page,
			nextCursor: offset + limit < all.length ? String(offset + limit) : null
		};
		if (args.doc !== false) {
			out.doc = "Workspace search scans loaded Studio projects only, without opening closed projects.";
		}
		if (args.hints !== false) {
			out.hints = [
				"If you understood, call with hints=false.",
				"Use project='Name' for faster focused search.",
				"Use kinds=['node'] and context=1 to emulate rg -C 1 over Flow nodes."
			];
		}
		return out;
	}

	function toolName(request) {
		return String(request && request.params && request.params.name || "");
	}

	function toolArguments(request) {
		return request && request.params && request.params.arguments || {};
	}

	function compactFlowListToolValue(request, value) {
		// A success-only list projection must never hide a tool failure.
		if (!value || typeof value !== "object" || value.error || responseDetail(request) === "full") {
			return value;
		}
		var flows = value.flows || [];
		return {
			ok: value.ok !== false,
			count: flows.length,
			flows: flows.map(function (flow) {
				return {
					name: flow.name,
					format: flow.format || ""
				};
			}),
			responseDetail: "summary",
			next: "Use code-get for one Flow or block source, or code-set to edit a working copy."
		};
	}

	// flow-project-bootstrap answers what changed, where the project is and what to do next: projectDir is where an agent
	// working on files writes them (a Tigo agent searched for it with find, 30/11). The echo of the arguments, false flags,
	// the engine and frontbuilder internals, the other absolute paths and the demo-login note (flow://guide/start) are in
	// detail:"full".
	function compactBootstrapToolValue(request, value) {
		if (!value || typeof value !== "object" || value.error || value.ok === false || fullResponse(request)) {
			return value;
		}
		var out = { ok: value.ok };
		if (value.project) out.project = value.project;
		if (value.projectDir) out.projectDir = value.projectDir;
		["dryRun", "imported", "created", "existing", "configuredSvelte", "saved", "devStarting", "wouldImport", "wouldCreate", "wouldCustomize"].forEach(function (key) {
			if (value[key] === true) out[key] = true;
		});
		if (value.corsOrigin) out.corsOrigin = value.corsOrigin;
		["wouldReference", "projectReferences", "configAdded", "warnings"].forEach(function (key) {
			if (value[key] && value[key].length) out[key] = value[key];
		});
		// the initial Page of a UI project (frontend-svelte guide); a backend project has none
		if (value.studioTarget && value.studioTarget.sourcePath) out.studioTarget = value.studioTarget;
		// the revision the first code-set of that Page passes
		if (value.frontbuilderModelRevision) out.frontbuilderModelRevision = value.frontbuilderModelRevision;
		if (value.demoLogin && value.demoLogin.symbol) out.demoLogin = { symbol: value.demoLogin.symbol, value: value.demoLogin.value };
		if (value.next) out.next = value.next;
		return out;
	}

	// The browser plan names generic Playwright calls: the agent runs them with the browser tools of its host, whatever
	// their prefix. In the light bench of 06/11 (it4), Codex looked for them among the convertigo-flow tools.
	var HOST_BROWSER_TOOLS = "the browser tools of your host (its Playwright MCP server, whatever the tool-name prefix: " +
		"browser_navigate, browser_snapshot, browser_click, browser_type, browser_evaluate, with the argument names of their own schema), " +
		"not through convertigo-flow, which has no browser tool.";

	function withHostBrowserTools(action, value) {
		if (!value || typeof value !== "object" || value.error) return value;
		var plan = value.acceptance;
		if (plan && typeof plan === "object" && Array.isArray(plan.calls) && plan.calls.length && !plan.runWith) {
			plan.runWith = "Run these calls with " + HOST_BROWSER_TOOLS;
		}
		if (/(?:^|\.)dev\.(?:open|sync|start)$/.test(action) && value.ok === true && value.openUrl && !value.browserProof) {
			value.browserProof = "Work and check the page on openUrl with " + HOST_BROWSER_TOOLS;
		}
		if (/(?:^|\.)dev\.(?:open|sync)$/.test(action) && value.ok === true && value.openUrl && !value.handoff) {
			var policy = value.dev && value.dev.idlePolicy || value.details && value.details.idlePolicy || {};
			var idleMs = Number(policy.noViewerTimeoutMs);
			if (!isFinite(idleMs) || idleMs <= 0) idleMs = 2 * 60 * 1000;
			// One rule, the same in the skills and the guides: work and check in the preview, build before giving an address,
			// then one quick check there. ds7-A-flow (10/12): an agent walked its whole proof again on the build. 26/12:
			// another one gave this dev URL, which had stopped when the user opened it.
			value.handoff = "This dev URL is a preview for your own work and checks: it works only while its server runs (stops after " +
				(idleMs / 60000) + " min without a viewer). Before you give the user an address, build: frontend-svelte-action " +
				"actionId=build answers the lasting URL. Open that URL for one quick last check, without walking the whole proof again, " +
				"and put it first in the final answer.";
		}
		return value;
	}

	// The build of frontend-svelte-action answers its status, URL, duration and the steps it ran. The browser plan
	// (acceptance) is returned by openBuilt, or here with detail:"full", as the paths and the fingerprints.
	function compactFrontendActionToolValue(request, value) {
		var args = toolArguments(request);
		var action = String(args.actionId || args.action || args.id || "");
		value = withHostBrowserTools(action, value);
		var details = value && value.details;
		var devAction = /(?:^|\.)dev\.(ensure|start|sync|open)$/.exec(action);
		if (devAction && value && typeof value === "object" && value.ok === true && !value.error && !fullResponse(request)) {
			var hasContent = function (item) {
				return item !== undefined && item !== null && item !== "" &&
					!(Array.isArray(item) && item.length === 0) &&
					!(typeof item === "object" && !Array.isArray(item) && Object.keys(item).length === 0);
			};
			// A nested failure is still a diagnostic response, even if the outer action says ok.
			if ((details && hasContent(details.error)) || (value.smoke && value.smoke.ok === false)) return value;
			var devOut = { ok: true };
			var keep = function (key, source) {
				if (source && source[key] !== undefined) devOut[key] = source[key];
			};
			if (devAction[1] === "ensure" || devAction[1] === "start") {
				keep("pending", value);
				keep("status", value);
				if (devOut.status === undefined) keep("status", details);
				keep("setupKind", value);
				if (devOut.setupKind === undefined && details && hasContent(details.setupKind)) keep("setupKind", details);
			} else if (devAction[1] === "sync") {
				["openUrl", "generated", "pending", "status", "stopReason", "next", "refresh", "dependenciesChanged", "browserProof", "handoff"].forEach(function (key) { keep(key, value); });
				if (value.smoke && typeof value.smoke === "object") {
					devOut.smoke = {};
					["ok", "complete", "routes"].forEach(function (key) {
						if (value.smoke[key] !== undefined) devOut.smoke[key] = value.smoke[key];
					});
					["warnings", "diagnostics"].forEach(function (key) {
						if (hasContent(value.smoke[key])) devOut.smoke[key] = value.smoke[key];
					});
				}
			} else {
				["openUrl", "browser", "browserControlReady", "next", "browserProof", "handoff"].forEach(function (key) { keep(key, value); });
			}
			["warnings", "diagnostics", "normalizations", "argumentWarning", "operatorNote"].forEach(function (key) {
				if (hasContent(value[key])) devOut[key] = value[key];
			});
			["details", "dev"].forEach(function (key) {
				var nested = value[key];
				if (!nested || typeof nested !== "object") return;
				["warnings", "diagnostics"].forEach(function (field) {
					if (!hasContent(nested[field])) return;
					if (!devOut[key]) devOut[key] = {};
					devOut[key][field] = nested[field];
				});
			});
			return devOut;
		}
		var build = /(?:^|\.)build$/.test(action) || !!(details && details.action === "build");
		if (!build || !value || typeof value !== "object" || value.error || value.ok !== true || fullResponse(request)) {
			return value;
		}
		var out = {};
		["ok", "message", "status", "openUrl", "warnings", "diagnostics", "next", "normalizations", "argumentWarning", "operatorNote"].forEach(function (key) {
			if (value[key] !== undefined && value[key] !== null && value[key] !== "" && !(Array.isArray(value[key]) && !value[key].length)) out[key] = value[key];
		});
		if (details && typeof details === "object") {
			var compactDetails = { action: details.action };
			if (details.durationMs !== undefined) compactDetails.durationMs = details.durationMs;
			if (Array.isArray(details.steps)) {
				compactDetails.steps = details.steps.filter(function (step) { return step && step.skipped !== true; }).map(function (step) {
					var item = { action: step.action, durationMs: step.durationMs };
					if (step.ok === false) item.ok = false;
					return item;
				});
			}
			if (details.production && details.production.status) {
				compactDetails.production = { status: details.production.status };
				if (details.production.dirty === true) compactDetails.production.dirty = true;
				if (details.production.failure) compactDetails.production.failure = details.production.failure;
			}
			out.details = compactDetails;
		}
		if (value.acceptance) {
			out.next = (out.next ? out.next + " " : "") +
				"Give this URL to the user after one quick last check: frontend-svelte-action openBuilt returns the acceptance plan " +
				"(or build with detail:\"full\"), run its acceptance.calls, which prove that the build renders. Its acceptance.paths and each " +
				"acceptance criterion of the specification that goes through a screen are walked in the preview (dev.sync), " +
				"here only when they were not, with " + HOST_BROWSER_TOOLS;
		}
		return out;
	}

	function compactDiagnosticCandidate(candidate) {
		candidate = candidate || {};
		var out = {};
		["block", "property", "score", "confidence", "signature"].forEach(function (key) {
			if (candidate[key] !== undefined && candidate[key] !== null && candidate[key] !== "") {
				out[key] = candidate[key];
			}
		});
		if (candidate.description) {
			out.description = String(candidate.description);
		}
		return out;
	}

	function diagnosticLimit(request) {
		var args = toolArguments(request);
		return argInt(args.maxDiagnostics || args.diagnosticLimit || args.diagnosticsLimit, 8, 1, 25);
	}

	// Blocks of the loaded workspace projects (data libraries such as lib_flow_sql), found by their id and description
	// for a block the target project does not know: it becomes usable once the project references its library.
	var WORKSPACE_BLOCK_SKIPPED = { lib_flow_engine: true, lib_flow_mcp: true };
	var WORKSPACE_BLOCK_SYNONYMS = {
		db: ["sql", "data"], database: ["sql", "data"], jdbc: ["sql"], hsqldb: ["sql"], postgres: ["sql"], mysql: ["sql"],
		select: ["query", "read", "page"], find: ["query", "read"], list: ["page", "query"], fetch: ["read", "get"],
		insert: ["mutate", "write"], update: ["mutate", "write"], delete: ["mutate", "write"], save: ["write", "mutate"],
		couch: ["couchdb"], fullsync: ["couchdb"], table: ["sql", "baserow"], crud: ["data"]
	};
	var workspaceBlockIndex = { at: 0, entries: null };

	function blockWords(text) {
		return String(text || "").replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/)
			.filter(function (word) { return word.length >= 2; });
	}

	function workspaceBlockEntries(ctx) {
		if (!ctx || typeof ctx.blockList !== "function") return [];
		var now = Number(System.currentTimeMillis());
		if (workspaceBlockIndex.entries && now - workspaceBlockIndex.at < 30000) {
			return workspaceBlockIndex.entries;
		}
		var entries = [], complete = true;
		loadedProjectTargets().forEach(function (target) {
			if (WORKSPACE_BLOCK_SKIPPED[target.project]) return;
			var args = { projectDir: target.projectDir, origin: "project", detail: "summary",
				limit: 100, doc: false, hints: false, includePrivate: false, includeInternal: false };
			try {
				do {
					var page = ctx.blockList(args);
					(page.blocks || []).forEach(function (item) {
						entries.push({ project: target.project, block: item.block, description: item.desc || "" });
					});
					if (page.nextCursor === args.cursor) break;
					args.cursor = page.nextCursor;
				} while (args.cursor);
			} catch (_unavailableCatalog) {
				complete = false;
			}
		});
		// A partial index serves this call only: caching it would hide the missing pages for the next 30 seconds.
		if (complete) workspaceBlockIndex = { at: now, entries: entries };
		return entries;
	}

	// The best workspace blocks for a block id or a need, outside the target project.
	function workspaceBlockProviders(ctx, targetProject, query, limit, namespace) {
		var exact = String(query || "");
		var referenced = Object.create(null);
		try {
			var project = runtimeProjectFromArgs({ project: targetProject });
			project.getReferenceList().toArray().forEach(function (ref) {
				if (ref.getParser) referenced[String(ref.getParser().getProjectName())] = true;
			});
		} catch (_noProjectReferences) {
		}
		var words = {};
		blockWords(query).forEach(function (word) {
			words[word] = true;
			(WORKSPACE_BLOCK_SYNONYMS[word] || []).forEach(function (synonym) { words[synonym] = true; });
		});
		return workspaceBlockEntries(ctx).filter(function (entry) {
			return entry.project !== String(targetProject || "") && !referenced[entry.project] &&
				(!namespace || entry.block.indexOf(namespace + ".") === 0);
		}).map(function (entry) {
			var score = entry.block === exact ? 1000 : 0;
			blockWords(entry.block).forEach(function (word) { if (words[word]) score += 3; });
			blockWords(entry.description).forEach(function (word) { if (words[word]) score += 1; });
			return { entry: entry, score: score };
		}).filter(function (item) {
			return item.score >= 3 || (!exact && namespace);
		}).sort(function (a, b) {
			return b.score - a.score || a.entry.block.localeCompare(b.entry.block);
		}).slice(0, limit || 3).map(function (item) {
			return { project: item.entry.project, block: item.entry.block,
				description: item.entry.description.length > 120 ? item.entry.description.substring(0, 119) + "…" : item.entry.description };
		});
	}

	// Guides shipped by workspace libraries (_flow/resources/guide/*.md), served as flow://lib/<project>/<guide>.
	function libraryGuides() {
		var guides = [];
		loadedProjectTargets().forEach(function (target) {
			// Core backend guides are library resources too; only MCP duplicates the fixed guides.
			if (target.project === "lib_flow_mcp") return;
			var dir = new File(new File(new File(new File(String(target.projectDir), "_flow"), "resources"), "guide"), "");
			var files = dir.isDirectory() ? dir.listFiles() : null;
			for (var i = 0; files && i < files.length; i++) {
				var name = String(files[i].getName());
				var match = /^([A-Za-z0-9_.-]+)\.md$/.exec(name);
				if (!match || !files[i].isFile()) continue;
				var text = "";
				try {
					text = String(new Packages.java.lang.String(Files.readAllBytes(files[i].toPath()), StandardCharsets.UTF_8));
				} catch (e) {
				}
				var title = /^#\s+(.+)$/m.exec(text);
				guides.push({
					uri: "flow://lib/" + target.project + "/" + match[1],
					name: target.project + " " + match[1],
					description: (title ? title[1] : target.project + " guide") + " (guide of the workspace library " + target.project + ")",
					mimeType: "text/markdown",
					size: Number(files[i].length()),
					project: target.project,
					file: String(files[i].getCanonicalPath())
				});
			}
		});
		return guides;
	}

	// "53.3 KB": decimal kilobytes of the resource bytes, one decimal, as shown in each guide description.
	function guideSizeLabel(bytes) {
		var tenths = Math.max(1, Math.round(Number(bytes) / 100));
		return Math.floor(tenths / 10) + "." + (tenths % 10) + " KB";
	}

	// resources/list: every listed resource with a known byte size ends its description with that size, computed from
	// the content, so a reader can prefer a short guide or a focused sub-guide.
	function withGuideSizes(items) {
		var list = items && typeof items.length === "number" ? items : [];
		var result = [];
		for (var i = 0; i < list.length; i++) {
			var item = list[i];
			var size = item && item.size !== undefined && item.size !== null && item.size !== "" ? Number(item.size) : NaN;
			if (!item || !(size >= 0)) {
				result.push(item);
				continue;
			}
			var copy = {};
			Object.keys(item).forEach(function (key) { copy[key] = item[key]; });
			copy.size = size;
			copy.description = String(item.description || item.name || item.uri || "").replace(/\s+\(\d+\.\d KB\)$/, "") +
				" (" + guideSizeLabel(size) + ")";
			result.push(copy);
		}
		return result;
	}

	function libraryGuideText(uri) {
		var found = libraryGuides().filter(function (guide) { return guide.uri === String(uri || ""); })[0];
		return found ? String(new Packages.java.lang.String(Files.readAllBytes(new File(found.file).toPath()), StandardCharsets.UTF_8)) : null;
	}

	// The spelling of a guide name an agent may vary: case, "_" for "-", a ".md" suffix.
	function guideKey(name) { return String(name || "").toLowerCase().replace(/\.md$/, "").replace(/_/g, "-"); }
	function editDistance(a, b) {
		var previous = [], current, i, j;
		for (j = 0; j <= b.length; j++) previous[j] = j;
		for (i = 1; i <= a.length; i++) {
			current = [i];
			for (j = 1; j <= b.length; j++)
				current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1));
			previous = current;
		}
		return previous[b.length];
	}
	// The nearest guide URIs of an unknown name, at most three: those of the named library first, then the most shared
	// words (a word also matches a close spelling: entity, entities), then the smallest edit distance of the names.
	function nearestGuides(all, wanted, library, near) {
		var key = guideKey(wanted), words = (String(library || "").toLowerCase().replace(/^lib_(flow_)?/, "") + " " + key)
			.split(/[^a-z0-9]+/).filter(function (word) { return word.length > 2; });
		function close(word, other) {
			return word === other || word.length >= 4 && other.length >= 4 && (other.indexOf(word) === 0 || word.indexOf(other) === 0 ||
				editDistance(word, other) <= (Math.min(word.length, other.length) >= 6 ? 2 : 1));
		}
		return all.map(function (each) {
			var path = each.toLowerCase().replace(/^flow:\/\/(guide|lib)\//, ""), own = path.split(/[^a-z0-9]+/).filter(Boolean);
			return { uri: each, own: library && each.indexOf("flow://lib/" + library + "/") === 0 ? 1 : 0,
				shared: words.filter(function (word) { return own.some(function (other) { return close(word, other); }); }).length,
				distance: editDistance(key, guideKey(path.replace(/^.*\//, ""))), listed: near.indexOf(each) !== -1 };
		}).filter(function (item) {
			return item.listed || item.own || item.shared > 0 || item.distance <= Math.max(2, Math.floor(key.length / 4));
		}).sort(function (a, b) {
			return b.own - a.own || b.shared - a.shared || a.distance - b.distance || (a.uri < b.uri ? -1 : a.uri > b.uri ? 1 : 0);
		}).slice(0, 3).map(function (item) { return item.uri; });
	}
	// An unknown guide URI (flow://guide/<name>, flow://lib/<library>/<name>): the one guide it names without ambiguity,
	// else the nearest guide URIs. guides are library guides ({uri, project}); coreNames are the flow://guide/<name> names.
	// A split guide is a family: its entry guide <name> and sub-guides <name>-<topic>. The entry answers the generic names
	// of its library (flow://lib/<library>/guide, start, index, readme) and its short name (flow://guide/frontend).
	function guideAlias(uri, guides, coreNames) {
		var text = String(uri || "").trim(), match, candidates = [];
		guides = guides || [];
		coreNames = coreNames || [];
		function base(guide) { return String(guide.uri).replace(/^.*\//, "").toLowerCase(); }
		function short(project) { return String(project).toLowerCase().replace(/^lib_(flow_)?/, ""); }
		// One name form since 20/11: a guide is its path, flow://guide/<family>/<topic>. A name that differs by its separators
		// only (the former sub-guide frontend-svelte-data, the former drawer entities-model/lists, or a guess) reads that one
		// guide; the retired redirect guides read their parent; flow://guide/ alone reads the entry guide.
		var named = /^flow:\/\/guides?\/([A-Za-z0-9_.\/-]+?)\/?$/i.exec(text);
		var separatorKey = function (name) { return guideKey(name).replace(/\//g, "-"); };
		var swapped = named ? coreNames.filter(function (name) { return separatorKey(name) === separatorKey(named[1]); }) : [];
		if (swapped.length === 1 && "flow://guide/" + swapped[0] !== text) return { uri: "flow://guide/" + swapped[0] };
		var retired = { "crud-business-reference": "crud/business", "entities-model-reference": "entities/model",
			"entities-widgets-reference": "entities/widgets" }[named ? separatorKey(named[1]) : ""];
		if (retired && coreNames.indexOf(retired) !== -1) return { uri: "flow://guide/" + retired };
		if (/^flow:\/\/guides?\/?$/i.test(text) && coreNames.indexOf("start") !== -1) return { uri: "flow://guide/start" };
		// One guide spelled differently (case, "_" for "-", ".md", a final "/", "guides" for "guide"): that guide.
		var spelled = /^flow:\/\/guides?\/([A-Za-z0-9_.-]+?)\/?$/i.exec(text), spelledLib = /^flow:\/\/lib\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)\/?$/i.exec(text);
		var same = spelled ? coreNames.filter(function (name) { return guideKey(name) === guideKey(spelled[1]); }).map(function (name) { return "flow://guide/" + name; })
			: spelledLib ? guides.filter(function (guide) { return String(guide.project).toLowerCase() === spelledLib[1].toLowerCase() && guideKey(base(guide)) === guideKey(spelledLib[2]); })
				.map(function (guide) { return guide.uri; }) : [];
		if (same.length === 1) return { uri: same[0] };
		if (spelled) text = "flow://guide/" + spelled[1].replace(/\.md$/i, "");
		function familyEntry(names) {
			var entries = names.filter(function (name) {
				return names.every(function (other) { return other === name || other.indexOf(name + "-") === 0 || other.indexOf(name + "/") === 0; });
			});
			return entries.length === 1 ? entries[0] : null;
		}
		var wanted = "", library = "";
		var sql = "flow://lib/lib_flow_sql/sql";
		var hasSql = guides.some(function (guide) { return guide.uri === sql; });
		if (hasSql && ["flow://lib/lib_flow_sql/guide", "flow://lib/lib_flow_sql/start",
			"flow://guide/sql", "flow://lib/lib_flow_sql"].indexOf(text) !== -1) return { uri: sql };
		if (/^flow:\/\/lib\/lib_flow_sql\/(direct-sql|setup)$/.test(text))
			return { suggestions: hasSql ? [sql] : [] };
		if (["flow://guide/flows", "flow://skills/flow-authoring/SKILL",
			"flow://skills/authoring/SKILL"].indexOf(text) !== -1)
			return { suggestions: coreNames.indexOf("authoring") !== -1 ? ["flow://guide/authoring"] : [] };
		if ((match = /^flow:\/\/guide\/([A-Za-z0-9_.-]+)$/.exec(text))) {
			wanted = match[1].toLowerCase();
			if (wanted === "flowscript" && coreNames.indexOf("authoring") !== -1) return { uri: "flow://guide/authoring" };
			candidates = guides.filter(function (guide) { return base(guide) === wanted; });
			if (!candidates.length) {
				var owned = guides.filter(function (guide) { return short(guide.project) === wanted || String(guide.project).toLowerCase() === wanted; });
				if (owned.length === 1) candidates = owned;
			}
			if (!candidates.length) {
				var lowerNames = coreNames.map(function (name) { return String(name).toLowerCase(); });
				var family = familyEntry(lowerNames.filter(function (name) { return name.indexOf(wanted + "-") === 0 || name.indexOf(wanted + "/") === 0; }));
				// Else the one family whose names hold every word of the wanted name: svelte, svelte-frontend.
				var words = wanted.split(/[-_]+/).filter(Boolean);
				family = family || familyEntry(lowerNames.filter(function (name) {
					var own = name.split(/[-\/]/);
					return words.length > 0 && words.every(function (word) { return own.indexOf(word) !== -1; });
				}));
				if (family) return { uri: "flow://guide/" + family };
			}
		} else if ((match = /^flow:\/\/lib\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(text))) {
			library = match[1];
			wanted = match[2].toLowerCase();
			var inLibrary = guides.filter(function (guide) { return guide.project === library; });
			candidates = inLibrary.length === 1 ? inLibrary : guides.filter(function (guide) { return base(guide) === wanted; });
			if (!candidates.length && inLibrary.length > 1 && ["guide", "start", "index", "readme"].indexOf(wanted.replace(/\.md$/, "")) !== -1) {
				var entry = familyEntry(inLibrary.map(base));
				candidates = inLibrary.filter(function (guide) { return base(guide) === entry; });
			}
			if (!candidates.length && coreNames.indexOf(wanted) !== -1) return { uri: "flow://guide/" + wanted };
		}
		if (!candidates.length && wanted) {
			// A topic word held by one core guide only (datatable, components), or a sub-topic of a core guide (fullsync-scaffold).
			var bare = wanted.replace(/\.md$/, "");
			var lower = coreNames.map(function (name) { return String(name).toLowerCase(); });
			// a guide path is words too: frontend-svelte/datatable holds datatable
			var byWord = lower.filter(function (name) { return name.split(/[-\/]/).indexOf(bare) !== -1; });
			var parents = lower.filter(function (name) { return bare.indexOf(name.replace(/\//g, "-") + "-") === 0; }).sort(function (a, b) { return b.length - a.length; });
			if (byWord.length === 1) return { uri: "flow://guide/" + byWord[0] };
			if (parents.length) return { uri: "flow://guide/" + parents[0] };
		}
		if (candidates.length === 1) return { uri: candidates[0].uri };
		var all = coreNames.map(function (name) { return "flow://guide/" + name; }).concat(guides.map(function (guide) { return guide.uri; }));
		var key = short(library) + " " + wanted;
		var near = all.filter(function (each) {
			var name = each.replace(/^.*\//, "").toLowerCase();
			return candidates.some(function (guide) { return guide.uri === each; }) || (wanted && (name.indexOf(wanted) !== -1 || wanted.indexOf(name) !== -1)) ||
				(library && each.indexOf("flow://lib/" + library + "/") === 0) || key.split(/[^a-z0-9]+/).some(function (word) {
					return word.length > 2 && each.toLowerCase().replace(/^flow:\/\/(guide|lib)\//, "").indexOf(word) !== -1;
				});
		});
		return { suggestions: wanted ? nearestGuides(all, wanted, library, near) : near.slice(0, 3) };
	}

	// The refusal of an unknown guide, in one line: the nearest exact URIs, then the guide index.
	function guideHint(near) {
		return (near && near.length ? "Did you mean " + near.join(", ") + "? " : "") +
			"flow://guide/start lists the guides (flow://guide/<name>); library guides are flow://lib/<library>/<guide>.";
	}
	// The guide a path of a project names (_flow/resources/guide/<name>.md), for a project that does not hold it.
	function guidePathUri(path) {
		var match = /^\/?_flow\/resources\/guides?\/([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*)$/i.exec(String(path || "").trim());
		return match ? "flow://guide/" + match[1].replace(/\.md$/i, "") : "";
	}
	function coreGuideNames(ctx) {
		var names = [];
		try {
			var root = knownProjectDir(ctx);
			var dir = root ? new File(new File(String(root)), "_flow/resources/guide") : null;
			var files = dir && dir.isDirectory() ? dir.listFiles() : null;
			function visit(entries, prefix) {
				for (var i = 0; entries && i < entries.length; i++) {
					var match = /^([A-Za-z0-9_.-]+)\.md$/.exec(String(entries[i].getName()));
					if (match) names.push(prefix + match[1]);
					else if (entries[i].isDirectory() && /^[A-Za-z0-9_.-]+$/.test(String(entries[i].getName())))
						visit(entries[i].listFiles(), prefix + entries[i].getName() + "/");
				}
			}
			visit(files, "");
		} catch (e) {
		}
		return names;
	}
	// The guide tree (20/11): a guide is its path, flow://guide/<family>/<topic>, and the navigation is derived from the
	// guide files when a guide is served, never written in them: the prerequisite of a child (its parent), the children of
	// a guide with their own children, the two-level tree in start, and the palette blocks and components its examples use.
	// names: every guide path; describe(name): the description of a guide; palette: { blocks, components } name maps.
	function guideDescription(text) {
		var lines = String(text || "").split("\n"), i = 1, paragraph = [];
		while (i < lines.length && !lines[i].trim()) i++;
		while (i < lines.length && lines[i].trim()) paragraph.push(lines[i++].trim());
		var joined = paragraph.join(" "), sentence = /^.*?[.!?](?=\s|$)/.exec(joined);
		return (sentence ? sentence[0] : joined).trim();
	}
	function guideNavigation(name, text, names, describe, palette) {
		var parentOf = function (each) { return each.indexOf("/") < 0 ? "" : each.substring(0, each.lastIndexOf("/")); };
		var leaf = function (each) { return each.substring(each.lastIndexOf("/") + 1); };
		var childrenOf = function (each) { return names.filter(function (other) { return parentOf(other) === each; }).sort(); };
		var out = String(text).replace(/\s+$/, "") + "\n", parent = parentOf(name), own = childrenOf(name);
		if (parent && names.indexOf(parent) !== -1) {
			// after the description paragraph: the first paragraph after the title
			var lines = out.split("\n"), i = 1;
			while (i < lines.length && !lines[i].trim()) i++;
			while (i < lines.length && lines[i].trim()) i++;
			lines.splice(i, 0, "", "Prerequisite: read `flow://guide/" + parent + "` first.");
			out = lines.join("\n");
		}
		if (name === "start") {
			// the root: every family and its children (a number counts deeper guides), childless families on one line
			var families = names.filter(function (each) { return each.indexOf("/") < 0; }).sort();
			var parents = families.filter(function (family) { return childrenOf(family).length; });
			var single = families.filter(function (family) { return !childrenOf(family).length; });
			out += "\n## Guide tree\n\n`flow://guide/<path>`; (n) counts deeper guides.\n\n" + parents.map(function (family) {
				return "- " + family + ": " + childrenOf(family).map(function (kid) { var deeper = childrenOf(kid).length; return leaf(kid) + (deeper ? " (" + deeper + ")" : ""); }).join(", ");
			}).join("\n") + (single.length ? "\n- " + single.join(", ") : "") + "\n";
			return out;
		} else if (own.length) {
			out += "\n## Children\n\n" + own.map(function (kid) {
				var deeper = childrenOf(kid).map(leaf);
				return "- `flow://guide/" + kid + "`" + (deeper.length ? " (" + deeper.join(", ") + ")" : "") + ": " + describe(kid);
			}).join("\n") + "\n";
		}
		var blocks = {}, components = {};
		String(text).replace(/^```(flowscript|javascript|js|svelte|html)\n([\s\S]*?)^```/gm, function (all, lang, code) {
			if (/^(svelte|html)$/.test(lang)) code.replace(/<([A-Z][A-Za-z0-9]*)\b/g, function (tag, id) { if (palette.components[id]) components[id] = true; return tag; });
			else if (!/<script/.test(code)) code.replace(/\b([a-z][A-Za-z0-9]*(?:\.[A-Za-z][A-Za-z0-9]*)+)\(\{/g, function (call, id) { if (palette.blocks[id]) blocks[id] = true; return call; });
			return all;
		});
		var quote = function (map) { return Object.keys(map).sort().map(function (id) { return "`" + id + "`"; }).join(", "); };
		if (Object.keys(blocks).length) out += "\nRelated blocks: " + quote(blocks) + " (contract: `flow-block-get`).\n";
		if (Object.keys(components).length) out += (Object.keys(blocks).length ? "" : "\n") + "Related components: " + quote(components) + " (contract: `code-get` with `contractBlocks`).\n";
		return out;
	}
	// The palette names of the loaded projects: public backend blocks (_flow/blocks/**/<name>.block.js) and frontend
	// components (_flow/frontbuilder/**/components/**/<Tag>.flow.svelte, *.uiblock.json "tag"); 30 s like the block index.
	var guidePaletteIndex = { at: 0, palette: null };
	function guidePalette() {
		var now = Number(System.currentTimeMillis());
		if (guidePaletteIndex.palette && now - guidePaletteIndex.at < 30000) return guidePaletteIndex.palette;
		var palette = { blocks: {}, components: {} };
		loadedProjectTargets().forEach(function (target) {
			(function walk(dir, namespace) {
				var files = dir.isDirectory() ? dir.listFiles() : null;
				for (var i = 0; files && i < files.length; i++) {
					var name = String(files[i].getName()), match = /^(.+)\.block\.js$/.exec(name);
					if (files[i].isDirectory()) walk(files[i], namespace.concat([name]));
					else if (match) {
						var head = "";
						try { head = String(new Packages.java.lang.String(Files.readAllBytes(files[i].toPath()), StandardCharsets.UTF_8)).substring(0, 4000); } catch (e) {}
						if (!/"?private"?\s*:\s*true/.test(head)) palette.blocks[namespace.concat([match[1]]).join(".")] = true;
					}
				}
			})(new File(new File(String(target.projectDir), "_flow"), "blocks"), []);
			(function walk(dir, inComponents) {
				var files = dir.isDirectory() ? dir.listFiles() : null;
				for (var i = 0; files && i < files.length; i++) {
					var name = String(files[i].getName());
					if (files[i].isDirectory()) { if (name !== "node_modules") walk(files[i], inComponents || name === "components"); }
					else if (inComponents && /^[A-Z][A-Za-z0-9]*\.flow\.svelte$/.test(name)) palette.components[name.split(".")[0]] = true;
					else if (/\.uiblock\.json$/.test(name)) {
						try {
							var tag = JSON.parse(String(new Packages.java.lang.String(Files.readAllBytes(files[i].toPath()), StandardCharsets.UTF_8))).tag;
							if (tag) palette.components[String(tag)] = true;
						} catch (e) {}
					}
				}
			})(new File(new File(String(target.projectDir), "_flow"), "frontbuilder"), false);
		});
		guidePaletteIndex = { at: now, palette: palette };
		return palette;
	}
	// A guide served by resources/read (flow-resource-get relays it): its text with the navigation of the tree.
	function withGuideNavigation(ctx, uri, text) {
		var match = /^flow:\/\/guide\/([A-Za-z0-9_.\/-]+)$/.exec(String(uri || ""));
		if (!match || typeof text !== "string") return text;
		try {
			var names = coreGuideNames(ctx), dir = new File(new File(String(knownProjectDir(ctx))), "_flow/resources/guide");
			if (names.indexOf(match[1]) === -1) return text;
			return guideNavigation(match[1], text, names, function (kid) {
				return guideDescription(String(new Packages.java.lang.String(Files.readAllBytes(new File(dir, kid + ".md").toPath()), StandardCharsets.UTF_8)));
			}, guidePalette());
		} catch (e) {
			return text;
		}
	}
	// What the navigation of a guide reads besides the guide itself: the paths, sizes and dates of the guide files.
	function guideTreeSignature(ctx) {
		var parts = [];
		try {
			var dir = new File(new File(String(knownProjectDir(ctx))), "_flow/resources/guide");
			coreGuideNames(ctx).sort().forEach(function (name) {
				var file = new File(dir, name + ".md");
				parts.push(name + ":" + file.length() + ":" + file.lastModified());
			});
		} catch (e) {
		}
		return sha256Hex(parts.join("\n"));
	}
	function knownLibraryGuides() {
		try {
			return libraryGuides();
		} catch (e) {
			return [];
		}
	}
	function guideAliasFor(ctx, uri) {
		return guideAlias(uri, knownLibraryGuides(), coreGuideNames(ctx));
	}
	// The existing guide a URI names, exactly or under one unambiguous alias; "" for none.
	function knownGuide(ctx, uri) {
		var names = coreGuideNames(ctx), guides = knownLibraryGuides();
		if (names.some(function (name) { return "flow://guide/" + name === uri; }) || guides.some(function (guide) { return guide.uri === uri; })) return uri;
		return guideAlias(uri, guides, names).uri || "";
	}

	function withWorkspaceProviders(request, diagnostic, exactOnly, ctx) {
		if (!diagnostic || diagnostic.code !== "UNKNOWN_BLOCK") return diagnostic;
		var block = String(diagnostic.block || (/Unknown Flow block:\s*([A-Za-z0-9_.$-]+)/.exec(String(diagnostic.message || "")) || [])[1] || "");
		var target = String(toolArguments(request).project || "");
		var providers = [];
		try {
			providers = block ? workspaceBlockProviders(ctx, target, block, 3) : [];
		} catch (e) {
			providers = [];
		}
		if (exactOnly) providers = providers.filter(function (provider) { return provider.block === block; });
		if (!providers.length) return diagnostic;
		var guides = libraryGuides().filter(function (guide) { return guide.project === providers[0].project; });
		diagnostic.workspaceProviders = providers;
		if (guides.length) diagnostic.workspaceGuides = guides.map(function (guide) { return guide.uri; });
		diagnostic.candidateDecision = { recommendation: "reference", tool: "flow-project-reference",
			reference: providers[0].project, bestBlock: providers[0].block };
		delete diagnostic.contract;
		diagnostic.next = "The workspace project " + providers[0].project + " provides " + providers[0].block +
			": add it with flow-project-reference({project:\"" + (target || "<project>") + "\", reference:\"" + providers[0].project +
			"\"}), use the block, then check again. Do not mock a block that a workspace library provides." +
			(guides.length ? " Read its guide first: " + guides.map(function (guide) { return guide.uri; }).join(", ") + "." : "");
		return diagnostic;
	}

	// Diagnostics about how a block is called name the call that reads its contract (properties, outputs, errors and
	// examples): agents otherwise read the library sources with shell tools.
	var BLOCK_CONTRACT_DIAGNOSTICS = {
		UNKNOWN_BLOCK_PROPERTY: true,
		FLOWSCRIPT_PROPERTY_TYPE_MISMATCH: true,
		FLOWSCRIPT_INVALID_BLOCK_CALL_SIGNATURE: true,
		FLOWSCRIPT_BLOCK_ARGUMENTS_NAMED: true,
		FLOWSCRIPT_TEXT_PROPERTY_PATH: true,
		BLOCK_NOT_AVAILABLE_ON_TARGET: true,
		INVALID_PROPERTY_VALUE: true,
		MISSING_REQUIRED_PROPERTY: true
	};

	// Block names guessed in the light bench of 06/11 (it3, it4) and what they meant: that answer goes first in next. No
	// name is substituted. A capitalized name (Heading, Text, Table) or frontbuilder.svelte.<x> is a Svelte page
	// component or action, read with authoring-palette, not a backend block.
	var GUESSED_BLOCKS = {
		"sql.execute": { block: "sql.query", text: "sql.execute is not a block: sql.query runs a SELECT, sql.mutate an INSERT, UPDATE or DELETE." },
		"sql.connection": { block: "sql.configCheck", text: "sql.connection is not a block: the connection is config.sql of engine.yaml, which every sql.* block uses; sql.configCheck checks it." },
		"http.response": { block: "throw", text: "http.response is not a block: a Flow answers with return { ... }, an error status with throw { code, message, status }." }
	};
	var EXPRESSION_FUNCTIONS = { round: "round(value, digits)", floor: "floor(value)", ceil: "ceil(value)", abs: "abs(value)",
		min: "min(a, b)", max: "max(a, b)" };
	var FRONTEND_GUESSES = { Set: "SetValue", callSequence: "CallSequence" };

	function guessedBlock(diagnostic, project) {
		var name = String(diagnostic.block || (/Unknown Flow block:\s*([A-Za-z0-9_.$-]+)/.exec(String(diagnostic.message || "")) || [])[1] || "")
			.replace(/\.$/, "");
		if (!name) return null;
		if (GUESSED_BLOCKS[name]) return GUESSED_BLOCKS[name];
		if (EXPRESSION_FUNCTIONS[name]) {
			return { block: "", text: name + " is not a block but an expression function: write " + EXPRESSION_FUNCTIONS[name] +
				" in an expression (local.total = " + EXPRESSION_FUNCTIONS[name].replace(/\(.*\)/, "(local.amount)") + ")." };
		}
		var push = /^((?:local|result)\.[\w.]+)\.push$/.exec(name);
		if (push) {
			return { block: "json.push", text: name + " is a JavaScript method, not a block: append with json.push({ path: \"" + push[1] +
				"\", value }) to a list created by json.array({ path, itemType })." };
		}
		var frontend = /^frontbuilder\.svelte\.(\w+)$/.exec(name);
		if (frontend || /^[A-Z][A-Za-z0-9]*$/.test(name)) {
			var key = frontend ? frontend[1] : name;
			var item = FRONTEND_GUESSES[key] || key.charAt(0).toUpperCase() + key.substring(1);
			var lower = (diagnostic.candidates || []).some(function (candidate) { return candidate && candidate.block === name.toLowerCase(); });
			return { block: lower ? name.toLowerCase() : "", text: (lower ? "Block names are lowercase: " + name.toLowerCase() +
				" is the FlowScript block. " : "") + name + " is not a backend Flow block: in a Svelte page, " + item +
				" is a component or action; read it with authoring-palette({ " + (project ? "project: \"" + project + "\", " : "") +
				"query: \"" + item + "\" })." };
		}
		return null;
	}

	// The widget of the Svelte catalog of the project (svelte.linkButton) named exactly by a capitalized name, or null:
	// it is read with authoring-palette, the frontend catalog, never with flow-block-get. The tag is looked up in the whole
	// catalog first: the palette answers its five first matches only, and Text came after Badge, Combobox and the other
	// widgets whose label or description says text (Tigo test of 30/11).
	function frontendCatalogWidget(ctx, request, name) {
		var project = String(toolArguments(request).project || "");
		if (!ctx || !project || !/^[A-Z][A-Za-z0-9]*$/.test(name)) return null;
		var item = frontendContractItem(ctx, request, name);
		if (item && /^[\w$-]+\.[\w$.-]+$/.test(String(item.id || ""))) {
			return { id: String(item.id), tag: name, label: String(item.label || item.name || ""),
				description: String(item.description || ""), item: item };
		}
		try {
			var asked = copyJson(toolArguments(request));
			delete asked.name;
			asked.query = name;
			var args = prepareToolArguments(ctx, { params: { name: "authoring-palette", arguments: asked } }, {});
			var palette = ctx.callBlock("authoring.palette", args, { trace: false }) || {};
			return [].concat(palette.items || [], palette.queryElsewhere || []).filter(function (item) {
				return item && String(item.tag || "") === name && /^[\w$-]+\.[\w$.-]+$/.test(String(item.id || ""));
			})[0] || null;
		} catch (e) {
			return null;
		}
	}

	// The contract of a widget of the Svelte catalog of the project: its properties (type, default, description), events and
	// slots, the named snippets included (Cell2, Toolbar of EntityTable), each with the values it receives. null when the
	// catalog cannot be read.
	// The item of the Svelte catalog contract of the project whose tag is exactly this one, or null.
	function frontendContractItem(ctx, request, tag) {
		try {
			var asked = copyJson(toolArguments(request));
			delete asked.name;
			var args = prepareToolArguments(ctx, { params: { name: "authoring-palette", arguments: asked } }, {});
			if (!args.projectDir) return null;
			var source = { projectDir: String(args.projectDir), surface: "frontend", builder: "svelte" };
			if (args.engineSource !== undefined) source.engineSource = args.engineSource;
			var contract = ctx.authoringContractSource(source) || {};
			return (contract.items || []).filter(function (candidate) {
				return candidate && String(candidate.tag || candidate.insert && candidate.insert.tag || "") === tag;
			})[0] || null;
		} catch (e) {
			return null;
		}
	}

	function frontendWidgetContract(ctx, request, widget) {
		try {
			var item = widget.item || frontendContractItem(ctx, request, widget.tag);
			if (!item) return null;
			var properties = {};
			Object.keys(item.properties || {}).forEach(function (name) {
				var definition = item.properties[name] || {}, out = { type: String(definition.type || "") };
				if (definition["default"] !== undefined) out["default"] = definition["default"];
				if (definition.description) out.description = String(definition.description).substring(0, 1000);
				properties[name] = out;
			});
			function slotName(name) { return name === "default" || name === "children" ? "Children" : name.charAt(0).toUpperCase() + name.substring(1); }
			var slots = Object.keys(item.slots || {}).map(slotName), snippets = {};
			Object.keys(item.snippets || {}).forEach(function (name) {
				var tag = slotName(name), parameters = (item.snippets[name] && item.snippets[name].parameters) || [];
				if (slots.indexOf(tag) < 0) slots.push(tag);
				snippets[tag] = parameters.map(function (parameter) { return String(parameter && parameter.name || parameter); });
			});
			var out = { id: String(item.id || widget.id), tag: widget.tag, description: String(item.description || widget.description || ""),
				properties: properties, events: (item.events || []).slice ? (item.events || []).slice() : Object.keys(item.events || {}), slots: slots };
			if (Object.keys(snippets).length) out.snippets = snippets;
			// what each snippet receives (the context of a Toolbar or of a Related1 slot) and what each event gives in @event.value
			var contexts = {};
			Object.keys(item.snippets || {}).forEach(function (name) {
				var snippet = item.snippets[name] || {}, context = {};
				if (snippet.description) context.description = String(snippet.description);
				(snippet.parameters || []).forEach(function (parameter) {
					if (parameter && parameter.fields) context[String(parameter.name)] = parameter.fields;
					else if (parameter && parameter.description) context[String(parameter.name)] = String(parameter.description);
				});
				if (Object.keys(context).length) contexts[slotName(name)] = context;
			});
			if (Object.keys(contexts).length) out.snippetContexts = contexts;
			if (item.eventDescriptions && Object.keys(item.eventDescriptions).length) out.eventDescriptions = item.eventDescriptions;
			return out;
		} catch (e) {
			return null;
		}
	}

	function frontendWidgetHint(project, widget) {
		return widget.tag + " is the Svelte widget " + widget.id + (widget.label ? " (" + widget.label + ")" : "") +
			(entityWidgetGuide(widget.tag) ? "; read " + entityWidgetGuide(widget.tag) : "") +
			", not a backend Flow block: read its contract with authoring-palette({ project: \"" + (project || "<project>") +
			"\", parentPath: \"<the Structure parentPath of the page, from code-get or authoring-tree>\", query: \"" + widget.tag + "\" }).";
	}
	function entityWidgetGuide(tag) {
		var topics = { EntityTable: "table", EntityForm: "form", EntityView: "view", EntityStat: "stat", EntityBreakdown: "stat" };
		return topics[tag] ? "flow://guide/entities/widgets/" + topics[tag] : "";
	}

	function withBlockContract(request, diagnostic) {
		if (!diagnostic || typeof diagnostic !== "object" || diagnostic.contract) {
			return diagnostic;
		}
		var code = String(diagnostic.code || "");
		var block = "";
		var project = String(toolArguments(request).project || "");
		if (code === "UNKNOWN_BLOCK") {
			var guess = guessedBlock(diagnostic, project);
			if (guess && String(diagnostic.next || "").indexOf(guess.text) === -1) {
				diagnostic.next = guess.text + (diagnostic.next ? " " + diagnostic.next : "");
			}
			if (guess && !guess.block) return diagnostic;
			var decision = diagnostic.candidateDecision || {};
			block = String(guess && guess.block || decision.bestBlock || diagnostic.candidates && diagnostic.candidates[0] && diagnostic.candidates[0].block || "");
		} else if (BLOCK_CONTRACT_DIAGNOSTICS[code] === true) {
			block = String(diagnostic.block || "");
		}
		if (!/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/.test(block)) {
			return diagnostic;
		}
		diagnostic.contract = "flow-block-get({ " + (project ? "project: \"" + project + "\", " : "") + "name: \"" + block + "\" })";
		var sentence = "The contract of " + block + " (properties, outputs, errors, examples): " + diagnostic.contract +
			"; never read library sources for it.";
		diagnostic.next = diagnostic.next ? String(diagnostic.next) + " " + sentence : sentence;
		return diagnostic;
	}

	function compactFlowCodeDiagnostic(diagnostic) {
		diagnostic = diagnostic || {};
		var out = {};
		["severity", "phase", "code", "line", "message", "block", "property", "path", "expression", "actual", "candidateDecision", "workspaceProviders", "workspaceGuides", "contract", "next"].forEach(function (key) {
			if (diagnostic[key] !== undefined && diagnostic[key] !== null && diagnostic[key] !== "") {
				out[key] = diagnostic[key];
			}
		});
		if (diagnostic.hint && (!diagnostic.candidates || !diagnostic.candidates.length)) {
			out.hint = diagnostic.hint;
		}
		if (diagnostic.expected) {
			out.expected = (diagnostic.expected || []).slice(0, 12);
			if ((diagnostic.expected || []).length > out.expected.length) {
				out.omittedExpected = diagnostic.expected.length - out.expected.length;
			}
		}
		if (diagnostic.candidates) {
			out.candidates = (diagnostic.candidates || []).slice(0, 3).map(compactDiagnosticCandidate);
		}
		if (diagnostic.create) {
			out.create = diagnostic.create;
		}
		return out;
	}

	function compactFlowCodeDiagnosticReport(request, details, ctx) {
		var diagnostics = [];
		var diagnosticCount = 0;
		var hasMore = false;
		if (Object.prototype.toString.call(details) === "[object Array]") {
			diagnostics = details;
			diagnosticCount = diagnostics.length;
		} else if (details && typeof details === "object") {
			diagnostics = details.diagnostics || [];
			diagnosticCount = Number(details.diagnosticCount || diagnostics.length);
			hasMore = details.hasMore === true;
		}
		var limit = diagnosticLimit(request);
		var shown = diagnostics.slice(0, limit).map(function (diagnostic) {
			return compactFlowCodeDiagnostic(withBlockContract(request, withWorkspaceProviders(request, diagnostic, false, ctx)));
		});
		diagnosticCount = Math.max(diagnosticCount, diagnostics.length);
		return {
			diagnosticCount: diagnosticCount,
			diagnosticsShown: shown.length,
			hasMore: hasMore || diagnosticCount > shown.length,
			diagnostics: shown
		};
	}

	function compactFlowCodeError(request, error, ctx) {
		if (!error || typeof error !== "object") {
			return error;
		}
		var out = {};
		["code", "message", "hint"].forEach(function (key) {
			if (error[key] !== undefined && error[key] !== null && error[key] !== "") {
				out[key] = error[key];
			}
		});
		if (error.details) {
			if (error.code === "FLOW_CODE_DRAFT_REVISION_MISMATCH" && error.details.receivedRevision !== undefined && error.details.currentRevision !== undefined) {
				out.details = {property:"revision",receivedRevision:String(error.details.receivedRevision),currentRevision:String(error.details.currentRevision)};
				if (error.details.copySlip === true) out.details.copySlip = true;
				return out;
			}
			var report = compactFlowCodeDiagnosticReport(request, error.details, ctx);
			out.details = report;
			out.diagnosticCount = report.diagnosticCount;
			out.diagnosticsShown = report.diagnosticsShown;
			out.hasMore = report.hasMore;
			out.diagnostics = report.diagnostics;
		}
		return out;
	}

	// entity.list, count, aggregate and exportCsv refuse an empty filter object at run time (ENTITY_FILTER_INVALID): a
	// short filter whose values were all absent reads the same once serialized. A heuristic on the source lines: a
	// filter whose value holds {} (filter: {}, filter: x ? {...} : {}, filter: input.filter || {}).
	function entityEmptyFilterWarnings(code) {
		var text = String(code || ""), out = [];
		if (!/\bentity\.(list|count|aggregate|exportCsv)\(/.test(text)) return out;
		text.split("\n").forEach(function (line, index) {
			if (out.length < 5 && /\bfilter\s*:[^,\n]*\{\s*\}/.test(line))
				out.push({ severity: "warning", code: "ENTITY_FILTER_EMPTY", line: index + 1,
					message: "An entity filter {} is refused at run time (ENTITY_FILTER_INVALID): it is also what a short filter whose values were absent becomes.",
					hint: "For no filter, leave filter out or pass null ({and: []} adds no condition either). Read flow://guide/entities/model/lists." });
		});
		return out;
	}

	function addEntityEmptyFilterWarnings(request, value) {
		if (!value || typeof value !== "object" || value.ok === false) return;
		var args = toolArguments(request) || {}, code = typeof value.code === "string" ? value.code : typeof args.code === "string" ? args.code : "";
		var file = value.workingCodeFile || value.codeFile;
		if (!code && file) {
			try { code = String(new Packages.java.lang.String(Files.readAllBytes(new File(String(file)).toPath()), StandardCharsets.UTF_8)); } catch (e) { code = ""; }
		}
		var found = entityEmptyFilterWarnings(code);
		if (found.length) value.warnings = found.concat(value.warnings || []);
	}

	// A password input to give a visibility: bit 1 of it masks the input in the logs. An engine 8.4.8 or later does it by
	// itself for the usual names (password, pwd, token...), left out here. A flag or a date about a password is not one.
	// The same names as js/authoring_hints.js of lib_ConvertigoMCP.
	function unmaskedPasswordName(name) {
		var key = String(name || "").toLowerCase().replace(/[_\-]/g, "").replace(/[\u00e8-\u00eb]/g, "e").replace(/\u00f1/g, "n");
		return !/password|passphrase|passwd|pwd|secret|token|credential/.test(key) &&
			/mots?(de)?passe|passwort|kennwort|contrasena|^mdp|mdp\d*$|passcode/.test(key) &&
			!/oubli|perdu|expir|valid|chang|modif|^date|date$|longueur|regle|vergessen|olvidad|length|forgot|reset|reinit/.test(key) &&
			!/^(is|has|nb|nombre|avec|sans)(de)?(mot|mdp|pass)/.test(key);
	}

	function addPasswordInputWarnings(request, value) {
		if (!value || typeof value !== "object" || value.ok === false || !value.inputDefinitions) return;
		var args = toolArguments(request) || {};
		// An omitted visibility keeps the one the native variable already has.
		function visibilityOf(name, definition) {
			if (definition.visibility !== undefined) return Number(definition.visibility);
			try {
				var project = Packages.com.twinsoft.convertigo.engine.Engine.theApp.databaseObjectsManager.getOriginalProjectByName(String(args.project), true);
				return Number(projectSequenceByName(project, value.name || args.name).getVariable(name).getVisibility());
			} catch (_noNativeVariable) {
				return 0;
			}
		}
		var found = Object.keys(value.inputDefinitions).filter(function (name) {
			return unmaskedPasswordName(name) && (visibilityOf(name, value.inputDefinitions[name] || {}) & 1) === 0;
		}).map(function (name) {
			return { severity: "warning", code: "FLOW_INPUT_PASSWORD_VISIBILITY",
				message: "The input " + name + " carries a password and has no log mask.",
				hint: "Mask it: visibility: 15 in the definition of " + name + " in _flow.inputs (Logs=1, Studio=2, Platform=4, XmlFile=8)" };
		});
		if (found.length) value.warnings = found.concat(value.warnings || []);
	}

	function compactFlowCodeWriteToolValue(request, value, ctx) {
		if (!value || typeof value !== "object" || responseDetail(request) === "full") {
			return value;
		}
		var name = toolName(request);
		var out = {};
		["ok", "qname", "name", "block", "target", "runtime", "format", "dry", "unchanged", "written", "finalized", "promoted", "blockAlreadySaved", "dirty", "exists", "discarded", "revision", "oldRevision", "workingRevision", "officialRevision", "draftCleared", "linted", "changedLines",
			"revisionInferred", "dboHasChanged", "dboBNew", "dboFlowSourceDirty", "dboVariableCount"].forEach(function (key) {
			if (value[key] !== undefined && value[key] !== null && value[key] !== "") {
				out[key] = value[key];
			}
		});
			// A missing working copy is not an unsaved one.
			if ((value.draft === true || value.workingCopy === true) && !(value.error && value.error.code === "FLOW_CODE_DRAFT_MISSING")) {
				out.workingCopy = true;
				out.unsaved = true;
			}
			if (value.note && /promote$/.test(name)) {
				out.note = value.note;
			}
		// Corrections are an audit trail, never a lossy preview. Keep the full
		// source and every before/after even in the default compact response.
		if (value.fixes && value.fixes.length) {
			out.fixes = value.fixes;
			out.code = value.code;
		}
		// So are the calls auto-corrected, and the proposed patch is passed unchanged to code-patch
		if (value.autoCorrected) {
			out.autoCorrected = value.autoCorrected;
			out.code = value.code;
		}
		if (value.proposedPatch) {
			out.proposedPatch = value.proposedPatch;
			if (!value.proposedPatch.revision && value.code) out.code = value.code;
		}
		if (value.codeFile) {
			out.codeFile = value.codeFile;
		}
		if (value.workingCodeFile) {
			out.workingCodeFile = value.workingCodeFile;
		}
		if (value.officialCodeFile) {
			out.officialCodeFile = value.officialCodeFile;
		}
		if (value.error) {
			out.error = compactFlowCodeError(request, value.error, ctx);
		}
		if (value.diagnostics) {
			var report = compactFlowCodeDiagnosticReport(request, {
				diagnostics: value.diagnostics,
				diagnosticCount: value.diagnosticCount,
				hasMore: value.hasMore
			}, ctx);
			out.diagnosticCount = report.diagnosticCount;
			out.diagnosticsShown = report.diagnosticsShown;
			out.hasMore = report.hasMore;
			out.diagnostics = report.diagnostics;
		}
		if (value.warnings) {
			out.warnings = (value.warnings || []).slice(0, 5).map(function (warning) {
				return compactFlowCodeDiagnostic(withBlockContract(request, warning));
			});
		}
		if (value.inputVariables) {
			out.inputVariables = (value.inputVariables || []).slice(0, 30);
		}
		if (value.inputDefinitions) {
			out.inputDefinitions = compactJsonPreview(value.inputDefinitions, {
				maxDepth: 3,
				maxObjectKeys: 20,
				maxArrayItems: 3,
				maxStringChars: 160
			});
		}
		if (value.testCases) {
			out.testCases = compactJsonPreview(value.testCases, {
				maxDepth: 3,
				maxObjectKeys: 12,
				maxArrayItems: 2,
				maxStringChars: 160
			});
		}
		if (value.registration) {
			out.registration = compactRegistration(value.registration);
		}
		out.responseDetail = "summary";
		if (value.ok === false && value.proposedPatch && value.proposedPatch.edits && value.proposedPatch.edits.length) {
			out.next = value.proposedPatch.next;
		} else if (value.ok === false && out.error && out.error.code === "FLOW_CODE_DRAFT_MISSING" && out.error.hint) {
			out.next = out.error.hint;
		} else if (value.ok === false && out.error && out.error.code === "FLOW_CODE_DRAFT_REVISION_MISMATCH" && out.error.details && out.error.details.copySlip === true) {
			// The engine recognized a mistyped copy of the current revision: nothing changed, no review is needed.
			out.next = /promote$/.test(name)
				? "Promote again without revision to promote this working copy, or copy revision " + out.error.details.currentRevision + " exactly."
				: "Retry with revision " + out.error.details.currentRevision + " copied exactly.";
		} else if (value.ok === false && out.error && out.error.code === "FLOW_CODE_DRAFT_REVISION_MISMATCH" && out.error.details && out.error.details.currentRevision) {
			out.next = "Review the working copy with code-get at revision " + out.error.details.currentRevision +
				", then promote exactly the checked revision. A transcription error in revision needs no source patch.";
		} else if (value.ok === false) {
			out.next = value.draft
				? "Patch the working copy with code-patch, then check again with code-check."
				: "Fix diagnostics, then retry code-set before saving.";
		} else if (name === "flow-code-status" || name === "code-status") {
			out.next = value.dirty
				? "Run/check the working copy, then promote to save or discard to cancel."
				: "No unsaved working copy. Use code-set or code-patch to edit.";
		} else if (name === "flow-code-discard" || name === "code-discard") {
			out.next = "Working copy discarded. Use code-get to read the official Flow or code-set to edit again.";
			} else if (value.unchanged === true && value.draft !== true) {
				out.next = "Source unchanged; the saved Flow is active.";
			} else if (value.blockAlreadySaved) {
				out.next = value.next || "Project-local block source is already saved by code-set/code-patch. Run an executable Flow that uses the block.";
			} else if (value.draft && value.written) {
				out.next = "UNSAVED WORKING COPY: code-set updated and checked only the draft. Run with code-run without sending code, then call code-promote with this revision to save; do not stop after draft-only success.";
			} else if (value.draft) {
				out.next = "UNSAVED WORKING COPY: check passed only for the draft. Run with code-run without sending code, then call code-promote with this revision to save; do not stop after draft-only success.";
			} else if (name === "flow-code-check" || name === "code-check") {
				out.next = "Check passed.";
		} else if (value.promoted) {
			out.next = "Working copy saved to the official Flow. Report completion only if code-run matched the expected result and requested error cases; otherwise continue editing.";
		} else if (value.dry) {
			out.next = name.indexOf("flow-block-code-") === 0
				? "Low-level validation passed. Call code-set normally to register the block, then run a Flow that uses it."
				: "Low-level validation passed. Prefer the working-copy path: call code-set normally, then code-run and code-promote.";
		} else if (value.block) {
			out.next = "Project-local block source is saved. Validate it through an executable Flow using code-run; do not call flow-test for FlowScript drafts.";
		} else if (value.registration && value.registration.saveMode === "fast") {
			out.next = "Fast save done. Studio refresh is attempted by default; pass refresh:false only when UI refresh must be skipped. If code-run already proved the result, stop. Use flow-test only when a saved-flow validation is still needed. saveProject:true exports the whole project and is refused while other unsaved Studio work exists.";
		} else {
			out.next = "Saved. If code-run already proved the result, stop; otherwise use flow-test for one validation.";
		}
		if ((name === "code-promote" || name === "flow-code-promote") && value.ok !== false && !value.error && !fullResponse(request)) {
			compactPromoteValue(value, out);
		}
		return out;
	}

	// A successful promotion answers its status, qname and revision: the registration stays when it failed or carries
	// a note (session timeout, private Flow in the Studio), the formatting counters when the formatter changed lines.
	// detail:"full" returns the summary of before (registration flags, inputs, files).
	function compactPromoteValue(value, out) {
		["name", "format", "draftCleared", "codeFile", "workingCodeFile", "officialCodeFile", "inputVariables", "inputDefinitions",
			"responseDetail", "dboHasChanged", "dboBNew", "dboFlowSourceDirty", "dboVariableCount"].forEach(function (key) {
			if (key !== "name" || out.qname) delete out[key];
		});
		if (!(Number(out.changedLines) > 0)) {
			delete out.changedLines;
			delete out.linted;
		}
		if (out.warnings && !out.warnings.length) delete out.warnings;
		var registration = value.registration;
		if (registration && typeof registration === "object") {
			if (registrationFailed(registration)) {
				out.registration = compactRegistration(registration);
			} else {
				var notes = {};
				["sessionNote", "accessibilityNote"].forEach(function (key) {
					if (registration[key]) notes[key] = registration[key];
				});
				if (Object.keys(notes).length) {
					if (notes.sessionNote) {
						notes.sessionsReset = registration.sessionsReset;
						notes.httpSessionTimeout = registration.httpSessionTimeout;
					}
					out.registration = notes;
				} else {
					delete out.registration;
				}
			}
		}
		if (value.promoted && !out.fixes && !out.autoCorrected && !out.proposedPatch) {
			out.next = "Saved. Report completion only if code-run matched the expected result and requested error cases; otherwise continue editing.";
		}
	}

	function registrationFailed(registration) {
		if (registration.requested === true && (registration.registered !== true || registration.saved === false)) return true;
		if (registration.projectFlagLock && registration.projectFlagLock.acquired === false) return true;
		var refresh = registration.studioRefresh;
		return !!(refresh && /^(?:error|failed|failure)$/i.test(String(refresh.status || "")));
	}

	function argBool(value, fallback) {
		if (value === undefined || value === null || value === "") {
			return fallback;
		}
		if (typeof value === "boolean") {
			return value;
		}
		return String(value) === "true";
	}

	function argInt(value, fallback, min, max) {
		if (value === undefined || value === null || value === "") {
			return fallback;
		}
		var number = parseInt(String(value), 10);
		if (isNaN(number)) {
			return fallback;
		}
		if (min !== undefined && number < min) {
			number = min;
		}
		if (max !== undefined && number > max) {
			number = max;
		}
		return number;
	}

	function compactJsonPreview(value, options, depth) {
		options = options || {};
		depth = depth || 0;
		value = jsonNumber(value);
		if (typeof value === "string") {
			var maxStringChars = argInt(options.maxStringChars, 500, 20, 5000);
			if (value.length > maxStringChars) {
				return {
					type: "string",
					length: value.length,
					preview: value.substring(0, maxStringChars),
					truncated: true
				};
			}
			return value;
		}
		if (value === null || value === undefined || typeof value !== "object") {
			return value;
		}
		if (depth >= argInt(options.maxDepth, 4, 1, 12)) {
			return {
				type: Object.prototype.toString.call(value) === "[object Array]" ? "array" : "object",
				omitted: true
			};
		}
		if (Object.prototype.toString.call(value) === "[object Array]") {
			var maxArrayItems = argInt(options.maxArrayItems, 3, 0, 50);
			var arrayOut = {
				type: "array",
				length: value.length
			};
			arrayOut.items = value.slice(0, maxArrayItems).map(function (item) {
				return compactJsonPreview(item, options, depth + 1);
			});
			if (value.length > maxArrayItems) {
				arrayOut.last = compactJsonPreview(value[value.length - 1], options, depth + 1);
				arrayOut.omittedItems = value.length - maxArrayItems;
			}
			return arrayOut;
		}
		var keys = Object.keys(value);
		var maxObjectKeys = argInt(options.maxObjectKeys, 20, 1, 200);
		var out = {};
		keys.slice(0, maxObjectKeys).forEach(function (key) {
			out[key] = compactJsonPreview(value[key], options, depth + 1);
		});
		if (keys.length > maxObjectKeys) {
			out.__omittedKeys = keys.length - maxObjectKeys;
			out.__keys = keys.slice(maxObjectKeys, maxObjectKeys + 50);
		}
		return out;
	}

	function compactSchemaType(schema) {
		if (!schema || typeof schema !== "object") {
			return schema === null ? "null" : typeof schema;
		}
		if (schema.type) {
			return String(schema.type);
		}
		if (schema.properties) {
			return "object";
		}
		return "unknown";
	}

	function compactSchemaJoin(prefix, key) {
		return prefix ? prefix + "." + key : String(key);
	}

	function compactSchemaPaths(schema, prefix, out, limit) {
		if (out.length >= limit) {
			return;
		}
		if (!schema || typeof schema !== "object") {
			if (prefix) {
				out.push(prefix);
			}
			return;
		}
		if (schema.type === "array") {
			if (prefix) {
				out.push(prefix);
			}
			compactSchemaPaths(schema.items, prefix, out, limit);
			return;
		}
		var source = schema.properties || schema;
		var keys = Object.keys(source || {}).filter(function (key) {
			return ["type", "items", "properties", "required", "description"].indexOf(key) === -1;
		});
		if (keys.length === 0) {
			if (prefix) {
				out.push(prefix);
			}
			return;
		}
		if (prefix) {
			out.push(prefix);
		}
		keys.forEach(function (key) {
			if (out.length < limit) {
				compactSchemaPaths(source[key], compactSchemaJoin(prefix, key), out, limit);
			}
		});
	}

	function compactSchemaSummary(schema, limit) {
		var paths = [];
		compactSchemaPaths(schema, "", paths, limit || 16);
		return {
			type: compactSchemaType(schema),
			paths: paths
		};
	}

	function compactRuntimeToolValue(request, value, ctx) {
		var args = toolArguments(request);
		var name = toolName(request);
		if (!value || typeof value !== "object") {
			return value;
		}
		if (value.error && (name === "flow-code-run" || name === "code-run")) {
			return compactFlowCodeWriteToolValue(request, value, ctx);
		}
		var out = null;
		function mutableOut() {
			if (!out) {
				out = {};
				Object.keys(value).forEach(function (key) {
					out[key] = value[key];
				});
			}
			return out;
		}
		var detail = responseDetail(request);
		var fullDetail = detail === "full" || detail === "debug";
		var maxResultChars = argInt(args.maxResultChars, 6000, 1000, fullDetail ? 1000000 : 12000);
		if (value.result !== undefined) {
			var chars = jsonChars(value.result);
			var allowHugeResult = fullDetail && argBool(args.allowHugeResult || args.allowUnboundedResult, false);
			var includeFullResult = fullDetail && argBool(args.includeFullResult || args.fullResult || args.allowLarge, false);
			if (chars > maxResultChars && (!includeFullResult || !allowHugeResult)) {
				var resultOut = mutableOut();
				resultOut.result = compactJsonPreview(value.result, {
					maxArrayItems: argInt(args.maxArrayItems, 3, 0, 50),
					maxObjectKeys: argInt(args.maxObjectKeys, 20, 1, 200),
					maxDepth: argInt(args.maxDepth, 5, 1, 12)
				});
				resultOut.resultCompacted = true;
				resultOut.resultChars = chars;
				resultOut.resultHint = "Result exceeded maxResultChars. Use detail:'full' with includeFullResult=true and allowHugeResult=true only when the complete runtime payload is required.";
			}
		}
		if (value.trace !== undefined && (name === "flow-code-run" || name === "code-run") && !argBool(args.includeTrace || args.includeFullTrace || args.fullTrace, false)) {
			var noTraceOut = mutableOut();
			if (value.trace && value.trace.nodes) noTraceOut.traceNodeCount = value.trace.nodes.length;
			delete noTraceOut.trace;
			noTraceOut.traceHint = "Trace omitted by default for code-run. Pass includeTrace=true for compact trace or includeFullTrace=true only for full per-node values.";
		} else if (value.trace !== undefined && !argBool(args.includeFullTrace || args.fullTrace, false)) {
			var maxTraceChars = argInt(args.maxTraceChars, 6000, 1000, 1000000);
			var traceChars = jsonChars(value.trace);
			if (traceChars > maxTraceChars) {
				var traceOut = mutableOut();
				traceOut.trace = compactJsonPreview(value.trace, {
					maxArrayItems: argInt(args.maxArrayItems, 2, 0, 50),
					maxObjectKeys: argInt(args.maxTraceObjectKeys || args.maxObjectKeys, 12, 1, 200),
					maxDepth: argInt(args.maxTraceDepth || args.maxDepth, 4, 1, 12)
				});
				traceOut.traceCompacted = true;
				traceOut.traceChars = traceChars;
				traceOut.traceHint = "Pass includeFullTrace=true only when full per-node runtime values are required.";
			}
		}
		["local", "flow"].forEach(function (scopeKey) {
			if (value[scopeKey] === undefined || argBool(args["includeFull" + scopeKey.charAt(0).toUpperCase() + scopeKey.substring(1)] || args.fullScopes, false)) {
				return;
			}
			var maxScopeChars = argInt(args.maxScopeChars || args.maxFlowChars, 6000, 1000, 1000000);
			var scopeChars = jsonChars(value[scopeKey]);
			if (scopeChars > maxScopeChars) {
				var scopeOut = mutableOut();
				scopeOut[scopeKey] = compactJsonPreview(value[scopeKey], {
					maxArrayItems: argInt(args.maxArrayItems, 3, 0, 50),
					maxObjectKeys: argInt(args.maxScopeObjectKeys || args.maxObjectKeys, 20, 1, 200),
					maxDepth: argInt(args.maxScopeDepth || args.maxDepth, 5, 1, 12)
				});
				scopeOut[scopeKey + "Compacted"] = true;
				scopeOut[scopeKey + "Chars"] = scopeChars;
				scopeOut[scopeKey + "Hint"] = "Pass includeFull" + scopeKey.charAt(0).toUpperCase() + scopeKey.substring(1) + "=true only when complete scope values are required.";
			}
		});
		if ((name === "flow-code-run" || name === "code-run") && value.schemaUpdates !== undefined &&
				!argBool(args.includeSchemaUpdates || args.includeFullSchemaUpdates || args.fullSchemaUpdates, false)) {
			var schemaOut = mutableOut();
			var schemaLimit = argInt(args.maxSchemaUpdates, 5, 0, 50);
			schemaOut.schemaUpdateCount = (value.schemaUpdates || []).length || 0;
			schemaOut.schemaUpdates = (value.schemaUpdates || []).slice(0, schemaLimit).map(function (update) {
				return {
					scope: update.scope,
					node: update.node,
					block: update.block,
					property: update.property,
					file: update.file,
					schema: compactSchemaSummary(update.schema, argInt(args.maxSchemaPaths, 12, 4, 80))
				};
			});
			if ((value.schemaUpdates || []).length > schemaLimit) {
				schemaOut.schemaUpdatesOmitted = value.schemaUpdates.length - schemaLimit;
			}
			schemaOut.schemaUpdatesHint = "Schema updates compacted by default. Pass includeSchemaUpdates=true only when full learned schemas are required.";
		}
			if ((name === "flow-code-run" || name === "code-run") && value.ok !== false && !fullResponse(request)) {
				// Compact by default: the result, the qname and the revision once, unsaved for a draft and a short next.
				// The inputs echo, the name, and the unsaved warning (revision twice more) are in detail:"full".
				var compactRun = mutableOut();
				["name", "inputVariables", "inputDefinitions", "workingCopy", "draft", "responseDetail"].forEach(function (key) {
					if (key !== "name" || compactRun.qname) delete compactRun[key];
				});
				if (value.draft === true) compactRun.unsaved = true;
				compactRun.next = value.draft === true
					? "UNSAVED DRAFT: if the result is right, call code-promote({project,qname,revision})."
					: "Execution completed. Compare the result with the expected outcome and finish the outstanding acceptance checks before reporting completion.";
			} else if ((name === "flow-code-run" || name === "code-run") && value.ok !== false) {
				var runOut = mutableOut();
				if (value.draft === true) {
					runOut.workingCopy = true;
					runOut.unsaved = true;
					delete runOut.draft;
				}
				runOut.next = value.draft === true
					? "PASSED ON DRAFT: code-run proved the working copy. If the returned result matches the user request, call code-promote({project,qname,revision}) now. Do not resend code or rewrite for cosmetic changes."
					: "Execution completed. Compare the result with the expected outcome and finish the outstanding acceptance checks before reporting completion.";
				if (value.draft === true) {
					var warnings = runOut.warnings || [];
					warnings.push({
						severity: "warning",
						code: "FLOW_CODE_UNSAVED_WORKING_COPY",
						revision: value.revision,
						qname: value.qname,
						message: "code-run executed an unsaved working copy.",
						hint: "Resume this exact revision with code-patch or save it with code-promote: " + String(value.revision || "")
					});
					runOut.warnings = warnings;
				}
			} else if (name === "flow-test" && value.ok !== false) {
			var testOut = mutableOut();
			testOut.next = "Saved Flow test completed. Compare the result with the expected outcome and finish the outstanding acceptance checks before reporting completion.";
		}
		var compacted = out || value;
		if ((name === "flow-code-run" || name === "code-run") && compacted && typeof compacted === "object") {
			var runtimeText = "";
			try {
				runtimeText = JSON.stringify(compacted.error || compacted.result || compacted);
			} catch (e) {
				runtimeText = "";
			}
			if (runtimeText.indexOf("Java.type") !== -1 ||
					(runtimeText.indexOf("Java") !== -1 && (runtimeText.indexOf("not defined") !== -1 || runtimeText.indexOf("n'est pas") !== -1))) {
				var hints = compacted.warnings || [];
				hints.push({
					severity: "warning",
					code: "RHINO_USES_PACKAGES_NOT_JAVA_TYPE",
					message: "Rhino blocks do not expose Java.type.",
					hint: "Use Packages.java.lang.ProcessBuilder or Packages.<package.Class> in Rhino 1.9.0, not Java.type(...)."
				});
				compacted.warnings = hints;
			}
		}
		return compacted;
	}

	function compactAnalyzeToolValue(request, value) {
		var args = toolArguments(request);
		if (!value || typeof value !== "object" || responseDetail(request) === "full" || argBool(args.includeFullResponse || args.fullResponse, false)) {
			return value;
		}
		var out = {
			ok: value.ok !== false,
			version: value.version,
			pathCount: (value.paths || []).length,
			readCount: (value.reads || []).length,
			writeCount: (value.writes || []).length,
			nodeCount: (value.nodes || []).length,
			reads: (value.reads || []).slice(0, 30),
			writes: (value.writes || []).slice(0, 30),
			nodes: (value.nodes || []).slice(0, 40).map(function (node) {
				return {
					id: node.id,
					block: node.block,
					reads: (node.reads || []).slice(0, 6),
					writes: (node.writes || []).slice(0, 6)
				};
			}),
			errors: value.errors || [],
			detail: "summary",
			next: "Use detail:'full' only when complete schemas and node analysis are required."
		};
		if (value.returnSchemas && value.returnSchemas.length) {
			out.returnSchemas = value.returnSchemas.slice(0, 5);
		}
		if (value.schemas && Object.keys(value.schemas).length) {
			var schemaKeys = Object.keys(value.schemas).slice(0, 40);
			out.schemaPaths = schemaKeys;
			out.schemaCount = Object.keys(value.schemas).length;
			out.schemaSummaries = {};
			schemaKeys.slice(0, argInt(args.maxSchemaSummaries, 8, 0, 20)).forEach(function (key) {
				out.schemaSummaries[key] = compactSchemaSummary(value.schemas[key], argInt(args.maxSchemaPaths, 16, 4, 80));
			});
		}
		return out;
	}

	function compactRegistration(registration) {
		if (!registration || typeof registration !== "object") {
			return registration;
		}
		var out = {};
		["requested", "registered", "created", "updated", "saved", "projectSaved", "flowDeclarationSaved",
			"saveMode", "refreshed", "schemaCacheCleared", "sessionsReset", "httpSessionTimeout", "sessionNote", "accessibilityNote",
			"qname", "message"].forEach(function (key) {
			if (registration[key] !== undefined && registration[key] !== null && registration[key] !== "") {
				out[key] = registration[key];
			}
		});
			if (registration.studioRefresh) {
				out.studioRefresh = {
					status: registration.studioRefresh.status,
					scheduled: registration.studioRefresh.scheduled,
					refreshed: registration.studioRefresh.refreshed,
					refreshedQName: registration.studioRefresh.refreshedQName,
					message: registration.studioRefresh.message
				};
			}
			if (registration.flagsBeforeFastSaveClean) {
				out.flagsBeforeFastSaveClean = registration.flagsBeforeFastSaveClean;
			}
			if (registration.flagsAfterFastSaveClean) {
				out.flagsAfterFastSaveClean = registration.flagsAfterFastSaveClean;
			}
			if (registration.projectFlagLock && registration.projectFlagLock.acquired !== true) {
				out.projectFlagLock = registration.projectFlagLock;
			}
			return out;
		}

	function compactAnalysis(analysis) {
		if (!analysis || typeof analysis !== "object") {
			return analysis;
		}
		return {
			ok: analysis.ok !== false,
			nodeCount: (analysis.nodes || []).length,
			readCount: (analysis.reads || []).length,
			writeCount: (analysis.writes || []).length,
			reads: (analysis.reads || []).slice(0, 20),
			writes: (analysis.writes || []).slice(0, 20),
			nodes: (analysis.nodes || []).slice(0, 30).map(function (node) {
				return {
					id: node.id,
					block: node.block,
					reads: (node.reads || []).slice(0, 5),
					writes: (node.writes || []).slice(0, 5)
				};
			}),
			errors: analysis.errors || []
		};
	}

	function compactDefinition(definition) {
		if (!definition || typeof definition !== "object") {
			return definition;
		}
		return {
			version: definition.version || 1,
			nodeCount: (definition.nodes || []).length,
			nodes: (definition.nodes || []).slice(0, 30).map(function (node) {
				return {
					id: node.id,
					block: node.block
				};
			})
		};
	}

	function compactChildren(children) {
		return (children || []).slice(0, 20).map(function (child) {
			return {
				name: child.name,
				kind: child.kind,
				type: child.type,
				path: child.path,
				summary: child.summary
			};
		});
	}

	function responseDetail(request) {
		var args = toolArguments(request);
		return String(args.detail || args.mode || args.response || "").toLowerCase();
	}

	// detail:"full" (or "debug", includeFullResponse, fullResponse) returns every field of a compact-by-default answer.
	function fullResponse(request) {
		var args = toolArguments(request);
		var detail = String(args.detail || args.response || "").toLowerCase();
		return detail === "full" || detail === "debug" || argBool(args.includeFullResponse || args.fullResponse, false);
	}

	function wantsFullMutationResponse(request) {
		var args = toolArguments(request);
		var detail = responseDetail(request);
		return detail === "full" ||
			detail === "debug" ||
			argBool(args.includeFullResponse || args.fullResponse || args.verbose, false);
	}

	function compactRequestableSchemaToolValue(request, value) {
		if (!value || typeof value !== "object" || responseDetail(request) === "full") {
			return value;
		}
		if (value.ok === false || value.error) {
			return value;
		}
		var args = toolArguments(request);
		var limit = argInt(args.limit || args.maxPaths, 60, 1, 500);
		var paths = value.paths || [];
		var arrayPaths = value.arrayPaths || [];
		var leafPaths = value.leafPaths || [];
		if (arrayPaths.length) {
			leafPaths = leafPaths.filter(function (entry) {
				return arrayPaths.some(function (arrayPath) {
					return String(entry.path || "").indexOf(String(arrayPath) + ".") === 0;
				});
			});
		}
		var leafLimit = argInt(args.leafLimit || args.maxLeafPaths, 25, 0, 200);
		var out = {
			ok: true,
			target: value.target,
			learned: value.learned === true,
			pathCount: paths.length,
			paths: paths.slice(0, limit),
			arrayPaths: arrayPaths.slice(0, 30),
			leafPaths: leafPaths.slice(0, leafLimit),
			flowScript: value.flowScript,
			responseDetail: "summary",
			next: "Use paths/arrayPaths to write FlowScript expressions. Use detail:'full' only when the complete schema object or sample is required."
		};
		if (paths.length > limit) {
			out.omittedPaths = paths.length - limit;
		}
		if (leafPaths.length > leafLimit) {
			out.omittedLeafPaths = leafPaths.length - leafLimit;
		}
		if ((args.includeSchema === true || args.schema === true) && value.schema && jsonChars(value.schema) < 12000) {
			out.schema = value.schema;
		}
		return out;
	}

	function compactFrontendWriteToolValue(request, value, ctx) {
		if (wantsFullMutationResponse(request) || !value || typeof value !== "object") {
			return value;
		}
		var out = {};
		["ok", "title", "message", "sourceFile", "revision", "oldRevision", "revisionInferred", "proposedPatch", "contentLength",
			"hunks", "errorCount", "warningCount", "written", "writtenFile", "writtenFiles", "writtenBytes",
			"draft", "dirty", "sourceId", "selectionSourcePath", "path", "selectionPath", "parentPath",
			"created", "mutationCount", "refreshed", "schemaRequestable", "schemaLearned"].forEach(function (key) {
			if (value[key] !== undefined && value[key] !== null && value[key] !== "") out[key] = value[key];
		});
		if (typeof value.source === "string") out.sourceChars = value.source.length;
		if (typeof value.code === "string") out.sourceChars = value.code.length;
		if (value.diagnostics) {
			out.diagnostics = (Array.isArray(value.diagnostics) ? value.diagnostics : []).slice(0, 20);
			if (value.diagnostics.length > 20) out.omittedDiagnostics = value.diagnostics.length - 20;
		}
		if (value.error) out.error = compactFlowCodeError(request, value.error, ctx);
		if (value.schema) out.schema = compactSchemaSummary(value.schema, 20);
		if (value.debug) out.debug = compactJsonPreview(value.debug, { maxDepth: 2, maxObjectKeys: 12, maxArrayItems: 8 });
		if (value.studioRefresh) {
			out.studioRefresh = compactJsonPreview(value.studioRefresh, { maxDepth: 2, maxObjectKeys: 12, maxArrayItems: 8 });
		}
		if (value.devSync) {
			out.devSync = compactJsonPreview(value.devSync, { maxDepth: 2, maxObjectKeys: 12, maxArrayItems: 8 });
		}
		out.responseDetail = "summary";
		out.next = value.draft === true
			? "Written as working copies of the loaded project, like Studio edits: they are used by the tree, checks and dev preview, and written to disk when the project is saved. Use code-get to read them again."
			: "Source omitted after validation. Use code-get to read it again, or detail:'full' only for debugging.";
		return out;
	}

	function codeContinuation(request, changes) {
		var origin = request && request.__codeOriginal;
		var args = Object.assign({}, origin ? origin.arguments : toolArguments(request));
		delete args.unifiedSourceCode;
		if (changes.startChar !== undefined || changes.startLine !== undefined) {
			delete args.startLine; delete args.endLine; delete args.startChar;
		}
		if (changes.contractOffset !== undefined) delete args.contractOffset;
		Object.keys(changes).forEach(function (key) { args[key] = changes[key]; });
		return { tool: origin ? origin.name : toolName(request), arguments: args };
	}

	function codeResponseFits(request, value) {
		// Measure both MCP copies of the value (text and structuredContent), with room for finalization.
		return jsonChars({jsonrpc:"2.0",id:request && request.id,result:toolResult(value,{})}) < 15000;
	}

	function boundedCodeRead(request, value) {
		if (!value || value.ok === false || typeof value.code !== "string") return value;
		if (value.partial === true && typeof value.fullCode !== "string") return value;
		var args = toolArguments(request), source = typeof value.fullCode === "string" ? value.fullCode : value.code;
		var hasStart = args.startLine !== undefined && args.startLine !== null && String(args.startLine) !== "";
		var hasEnd = args.endLine !== undefined && args.endLine !== null && String(args.endLine) !== "";
		var hasChar = args.startChar !== undefined && args.startChar !== null && String(args.startChar) !== "";
		var hasContractOffset = args.contractOffset !== undefined && args.contractOffset !== null;
		function reject(code, message) { var error = new Error(message); error.code = code; throw error; }
		if (hasStart !== hasEnd) reject("CODE_RANGE_INCOMPLETE", "A bounded code-get requires both startLine and endLine.");
		if (hasChar && hasStart) reject("CODE_RANGE_INVALID", "Use either a line range or startChar, not both.");
		if ((hasStart || hasChar || hasContractOffset) && args.revision !== undefined && args.revision !== null && String(args.revision) !== "" &&
			String(args.revision) !== String(value.revision))
			reject("CODE_STALE_REVISION", "Source changed since the requested revision. Read its current revision before requesting a range.");
		var starts = [0];
		for (var i = 0; i < source.length; i++) {
			if (source.charAt(i) === "\r") {
				if (source.charAt(i + 1) === "\n") i++;
				starts.push(i + 1);
			} else if (source.charAt(i) === "\n") starts.push(i + 1);
		}
		var out = Object.assign({}, value), start = 1, end = starts.length, asked = end;
		delete out.fullCode;
		if (hasStart) {
			start = Number(args.startLine); end = Number(args.endLine); asked = end;
			if (isFinite(end) && end > starts.length && start <= starts.length) end = starts.length;
			if (!isFinite(start) || !isFinite(end) || Math.floor(start) !== start || Math.floor(end) !== end ||
				start < 1 || end < start || end > starts.length || end - start + 1 > 500)
				reject("CODE_RANGE_INVALID", "Use inclusive one-based bounds inside the " + starts.length + " line source, at most 500 lines.");
		}
		var charStart = hasChar ? Number(args.startChar) : hasStart ? starts[start - 1] : 0;
		if (!isFinite(charStart) || Math.floor(charStart) !== charStart || charStart < 0 || charStart >= source.length && (hasChar || source.length > 0))
			reject("CODE_RANGE_INVALID", "startChar must be a zero-based offset inside the current source.");
		var charEnd = hasStart ? (end < starts.length ? starts[end] - (source.charAt(starts[end]-1) === "\n" && source.charAt(starts[end]-2) === "\r" ? 2 : 1) : source.length) : source.length;
		out.code = source.slice(charStart, charEnd);
		out.totalContentLength = source.length;
		out.contentLength = out.code.length;
		out.totalLines = starts.length;
		if (hasStart) {
			out.partial = true; out.startLine = start; out.endLine = end;
			out.startChar = charStart; out.endChar = charEnd;
			if (asked !== end) out.note = "endLine " + asked + " is past the end of the source: bounded to " + end + ", its last line.";
		} else if (hasChar) {
			out.partial = true; out.startChar = charStart; out.endChar = charEnd;
		}
		return out;
	}

	// A page of the contract of the blocks asked for (contractBlocks), measured on the structured value. One to three
	// blocks of the frontend catalog (Input, Table, DataTable, EntityStat...) fit in one page, complete; larger contracts
	// still continue at contractNextOffset. The final MCP response stays below 16000 characters (finalizeResponse): the
	// rest is left to the continuation, the entity page hint, the text summary and the notices. It was 4800, which cut
	// DataTable after the portable index (bench, 21/11).
	var TARGETED_CONTRACT_PAGE_CHARS = 12000;

	function compactCodeGetContract(request, value) {
		if (!value || value.ok === false) return value;
		var args = toolArguments(request), out = Object.assign({}, value), source = typeof out.code === "string" ? out.code : "";
		var targeted = Array.isArray(args.contractBlocks) ? args.contractBlocks.length > 0 :
			typeof args.contractBlocks === "string" && args.contractBlocks.trim() !== "";
		var metadataOnly = args.contractOffset !== undefined && args.contractOffset !== null;
		var contract = out.authoringContract;
		if (out.partial === true || targeted || metadataOnly || !codeResponseFits(request,out)) {
			delete out.descriptor; delete out.implementationSource;
		}
		var offset = args.contractOffset === undefined ? 0 : Number(args.contractOffset);
		if (!isFinite(offset) || Math.floor(offset) !== offset || offset < 0) {
			var bad = new Error("contractOffset must be a non-negative integer."); bad.code = "CODE_RANGE_INVALID"; throw bad;
		}
		if (targeted || metadataOnly) { delete out.code; delete out.contentLength; out.sourceOmitted = true; }
		// Keep the contract before source text. For a general read, the selected contract is an index;
		// an explicit contractBlocks read retains every property, event and snippet parameter.
		if (contract && (targeted || metadataOnly || jsonChars(out) > 5800 || offset > 0)) {
			var units = [], blocks = contract.blocks || [], tags = [];
			blocks.forEach(function (block) { if (tags.indexOf(block.tag) < 0) tags.push(block.tag); });
			(contract.omittedBlocks || []).forEach(function (tag) { if (tags.indexOf(tag) < 0) tags.push(tag); });
			if (contract.root) units.push({kind:"root",value:targeted ? contract.root : {
				tag:contract.root.tag, properties:contract.root.properties, slots:contract.root.slots
			}});
			if (contract.navigation) units.push({kind:"navigation",value:targeted ? contract.navigation : {readParameter:contract.navigation.readParameter}});
			if (contract.valueSyntax) units.push({kind:"valueSyntax",value:targeted ? contract.valueSyntax : {local:contract.valueSyntax.local}});
			if (contract.missingBlocks) units.push({kind:"missingBlocks",value:contract.missingBlocks});
			if (targeted) {
				// The blocks asked for come first, then the index of the other portable blocks ({id, tag}): a page
				// filled by that index cut DataTable or EntityStat although they fit in one response (bench, 21/11).
				var portables = contract.portableBlocks || [], indexOnly = function (block) { return block && block.properties === undefined; };
				portables.forEach(function (block) { if (!indexOnly(block)) units.push({kind:"portable",value:block}); });
				blocks.forEach(function (block) {
					// The first unit for a block carries its structural contract. A page cut
					// among properties must not make Children or OnSubmit look absent.
					units.push({kind:"block",tag:block.tag,slots:block.slots || [],events:block.events || []});
					Object.keys(block.properties || {}).forEach(function (key) { units.push({kind:"property",tag:block.tag,key:key,value:block.properties[key]}); });
					Object.keys(block.snippets || {}).forEach(function (name) { units.push({kind:"snippet",tag:block.tag,key:name,value:block.snippets[name]}); });
					// what each snippet receives and what each event gives, after the properties
					Object.keys(block.snippetContexts || {}).forEach(function (name) { units.push({kind:"snippetContext",tag:block.tag,key:name,value:block.snippetContexts[name]}); });
					Object.keys(block.eventDescriptions || {}).forEach(function (name) { units.push({kind:"eventDescription",tag:block.tag,key:name,value:block.eventDescriptions[name]}); });
				});
				portables.forEach(function (block) { if (indexOnly(block)) units.push({kind:"portable",value:block}); });
			} else {
				if (Array.isArray(contract.pages)) contract.pages.forEach(function (page) { units.push({kind:"page",value:page}); });
				else if (contract.pages) units.push({kind:"pagesValue",value:contract.pages});
				Object.keys(contract.sources || {}).forEach(function (key) { units.push({kind:"source",key:key,value:contract.sources[key]}); });
				// Portable ids are a small discovery index; keep them on the first contract page.
				(contract.portableBlocks || []).forEach(function (block) { units.push({kind:"portable",value:{id:block.id,tag:block.tag}}); });
				tags.forEach(function (tag) { units.push({kind:"tag",value:tag}); });
				blocks.forEach(function (block) {
					var required = {}, properties = block.properties || {};
					Object.keys(properties).forEach(function (key) { if (String(properties[key]).indexOf("!") !== -1) required[key] = properties[key]; });
					units.push({kind:"blockSummary",value:{tag:block.tag,properties:required,slots:block.slots || []}});
				});
			}
			// Split any indivisible contract unit into JSON fragments. The original unit is
			// reconstructed by joining its parts and JSON.parse, then merged by kind/tag/key.
			var expanded = [];
			units.forEach(function (unit, unitIndex) {
				var serialized = JSON.stringify(unit);
				if (serialized.length <= 1800) expanded.push(unit);
				else {
					var parts = Math.ceil(serialized.length / 1800);
					for (var part = 0; part < parts; part++) expanded.push({kind:"fragment",tag:unit.tag,unitIndex:unitIndex,
						part:part,parts:parts,data:serialized.slice(part*1800,(part+1)*1800)});
				}
			});
			units = expanded;
			if (offset > units.length) { var invalid = new Error("contractOffset is beyond the contract."); invalid.code = "CODE_RANGE_INVALID"; throw invalid; }
			var page = {version:contract.version, detail:targeted ? "blocks" : "index", blocks:[], pages:[], availableBlocks:[], portableBlocks:[], fragments:[], sources:{}, contractOffset:offset, contractTotal:units.length};
			if (targeted && offset === 0) page.syntax = "Properties are tag attributes. Events are On* handlers in Events; named snippets are child tags, and their listed parameters are values scoped to that snippet.";
			if (units.some(function(unit) { return unit.kind === "fragment"; })) page.reconstruction = "Collect fragments by unitIndex across contractOffset pages, sort by part, concatenate data, JSON.parse the result, then merge the resulting kind/tag/key unit with the ordinary blocks, properties, slots, events and snippets.";
			out.authoringContract = page;
			var index = offset;
			function append(unit) {
				var block, j;
				if (unit.kind === "fragment") page.fragments.push(unit);
				else if (unit.kind === "root" || unit.kind === "navigation" || unit.kind === "valueSyntax" || unit.kind === "missingBlocks") page[unit.kind]=unit.value;
				else if (unit.kind === "page") page.pages.push(unit.value);
				else if (unit.kind === "pagesValue") page.pages = unit.value;
				else if (unit.kind === "tag") page.availableBlocks.push(unit.value);
				else if (unit.kind === "portable") page.portableBlocks.push(unit.value);
				else if (unit.kind === "source") page.sources[unit.key] = unit.value;
				else if (unit.kind === "blockSummary") page.blocks.push(unit.value);
				else {
					for (j=0;j<page.blocks.length;j++) if (page.blocks[j].tag === unit.tag) { block=page.blocks[j]; break; }
					if (!block) { block={tag:unit.tag,properties:{},slots:unit.slots || [],events:unit.events || [],snippets:{}}; page.blocks.push(block); }
					if (unit.kind === "property") block.properties[unit.key]=unit.value;
					else if (unit.kind === "slot") block.slots.push(unit.value);
					else if (unit.kind === "event") block.events.push(unit.value);
					else if (unit.kind === "snippet") block.snippets[unit.key]=unit.value;
					else if (unit.kind === "snippetContext") (block.snippetContexts = block.snippetContexts || {})[unit.key]=unit.value;
					else if (unit.kind === "eventDescription") (block.eventDescriptions = block.eventDescriptions || {})[unit.key]=unit.value;
				}
			}
			while (index < units.length) {
				var saved = JSON.stringify(page); append(units[index]);
				// Leave room for the continuation after the last unit, so it cannot evict a source that already fits.
				if (jsonChars(out) > (targeted ? TARGETED_CONTRACT_PAGE_CHARS : out.partial ? 3200 : 6000) && index > offset) { out.authoringContract = page = JSON.parse(saved); break; }
				index++;
			}
			if (targeted) page.blocks.forEach(function(block) {
				var before = units.slice(0, offset).some(function(unit) { return unit.tag === block.tag; });
				var after = units.slice(index).some(function(unit) { return unit.tag === block.tag; });
				if (before || after) block.incomplete = true;
			});
			if (index < units.length) {
				page.contractNextOffset = index;
				page.continuation = codeContinuation(request,{contractOffset:index,revision:out.revision});
				page.next = "Continue with " + JSON.stringify(page.continuation);
			}
			if (targeted && index === units.length) page.complete = true;
		}
		if (contract && !targeted && args.contractOffset === undefined && !out.partial &&
			typeof out.code === "string" && !codeResponseFits(request,out)) {
			// A source read is primary. Defer its contract to a metadata-only continuation when
			// even a compact index page would otherwise force a source that fits to be cut.
			var savedContract = out.authoringContract;
			var metadataContinuation = codeContinuation(request,{contractOffset:0,revision:out.revision});
			out.authoringContract = {
				version:contract.version, detail:"index", contractOffset:0, contractTotal:units.length,
				contractNextOffset:0, continuation:metadataContinuation,
				next:"Continue the contract with " + JSON.stringify(metadataContinuation)
			};
			if (!codeResponseFits(request,out)) out.authoringContract = savedContract;
		}
		if (typeof out.code === "string" && !codeResponseFits(request,out)) {
			var base = out.startChar || 0, room = Math.max(100, 5700 - (jsonChars(out) - jsonChars(out.code)));
			var lineEnd = args.startChar === undefined ? source.lastIndexOf("\n", room - 1) : -1;
			if (lineEnd > 0) {
				room = lineEnd + 1;
				out.startLine = out.startLine || 1;
				out.endLine = out.startLine + source.slice(0,room).split("\n").length - 2;
			}
			out.code = source.slice(0, room); out.partial = true;
			out.startChar = base; out.endChar = base + out.code.length;
			out.contentLength = out.code.length;
			if (out.endChar < out.totalContentLength) {
				out.continuation = codeContinuation(request,{startChar:out.endChar,revision:out.revision});
				out.next = "Read the next source chunk with " + JSON.stringify(out.continuation);
			}
			while (jsonChars(out) > 5800 && out.code.length > 100) {
				out.code = out.code.slice(0,-100);
				if (args.startChar === undefined) {
					var lastNewline = out.code.lastIndexOf("\n");
					if (lastNewline > 0) {
						out.code = out.code.slice(0,lastNewline+1);
						out.endLine = (out.startLine || 1) + out.code.split("\n").length - 2;
					}
				}
				out.endChar = base + out.code.length; out.contentLength = out.code.length;
				out.continuation = codeContinuation(request,{startChar:out.endChar,revision:out.revision});
				out.next = "Read the next source chunk with " + JSON.stringify(out.continuation);
			}
			// A character cut can stop inside the requested line; its former inclusive
			// endLine no longer describes this response.
			delete out.endLine;
		}
		if (out.partial && out.endChar < out.totalContentLength && !out.continuation) {
			out.continuation = codeContinuation(request,{startChar:out.endChar,revision:out.revision});
			out.next = "Read the next source chunk with " + JSON.stringify(out.continuation);
		}
		return out;
	}

	// An unfocused tree with the Flow catalog of every library runs over a million characters (L31F, 20/11): past
	// TREE_OUTLINE_CHARS, its first two levels only, with the ways to read the rest.
	var TREE_OUTLINE_CHARS = 150000;

	function treeOutline(nodes, depth) {
		return (Array.isArray(nodes) ? nodes : []).map(function (node) {
			var out = {};
			["name", "kind", "type", "path", "summary"].forEach(function (key) {
				if (node && node[key] !== undefined && node[key] !== "") out[key] = node[key];
			});
			var children = node && Array.isArray(node.children) ? node.children : [];
			if (children.length) {
				out.childCount = children.length;
				if (depth > 1) out.children = treeOutline(children, depth - 1);
			}
			return out;
		});
	}

	function boundedUnfocusedTree(treeArgs, value) {
		if (treeArgs.allowLarge === true || treeArgs.focusPath || !value || !Array.isArray(value.children)) {
			return value;
		}
		var size = JSON.stringify(value).length;
		if (size <= TREE_OUTLINE_CHARS) {
			return value;
		}
		var out = {};
		Object.keys(value).forEach(function (key) {
			if (key !== "children") out[key] = value[key];
		});
		out.children = treeOutline(value.children, 2);
		out.responseDetail = "outline";
		out.warnings = (Array.isArray(value.warnings) ? value.warnings.slice() : []).concat([{
			code: "TREE_RESPONSE_OUTLINED",
			message: "The unfocused tree is " + size + " characters: only its first two levels are shown."
		}]);
		out.next = "Read one branch with focusPath (a path of this outline); for the blocks, search with flow-catalog and " +
			"read one with flow-block-get instead of includeFlowCatalog. allowLarge:true only for explicit debugging.";
		return out;
	}

	function compactToolValue(request, value, ctx) {
		var name = toolName(request);
		if (name === "code-get" || name === "frontend-svelte-code-get" || name === "flow-code-get" || name === "flow-block-code-get") return compactCodeGetContract(request, boundedCodeRead(request, value));
		if ((name === "frontend-svelte-tree" || name === "authoring-tree") && value && typeof value === "object") {
			var treeArgs = toolArguments(request);
			var boundedTreeRequest = treeArgs.allowLarge !== true &&
				(treeArgs.includeDefinition === true || Number(treeArgs.maxDepth || 0) > 8);
			if (boundedTreeRequest) {
				value.warnings = Array.isArray(value.warnings) ? value.warnings.slice() : [];
				value.warnings.push({
					code: "TREE_RESPONSE_BOUNDED",
					message: "Tree definitions were omitted and depth was limited to 8. Focus one path for exact properties or set allowLarge:true for explicit debugging."
				});
			}
			if (/^(?:full|debug)$/i.test(String(treeArgs.detail || treeArgs.mode || "")) && treeArgs.allowLarge !== true) {
				value.warnings = Array.isArray(value.warnings) ? value.warnings.slice() : [];
				value.warnings.push({
					code: "FULL_TREE_DETAIL_DOWNGRADED",
					message: "Full tree detail was replaced with a bounded inspection response. Focus one path or set allowLarge:true for explicit debugging."
				});
				value.responseDetail = "inspect";
				value.next = "Repeat with an exact focusPath and property. Use allowLarge:true only for explicit debugging."
			}
			return boundedUnfocusedTree(treeArgs, value);
		}
		if (name === "flow-list") {
			return compactFlowListToolValue(request, value);
		}
		if (name === "flow-project-bootstrap") {
			return compactBootstrapToolValue(request, value);
		}
		if (name === "frontend-svelte-action") {
			return compactFrontendActionToolValue(request, value);
		}
		if ((name === "authoring-palette" || name === "frontend-svelte-palette") && value && typeof value === "object" &&
				Object.prototype.toString.call(value.items) === "[object Array]" && responseDetail(request) !== "full") {
			// a candidate is what to insert and how: its documentation, icons and duplicate mutation stay out
			value.items = value.items.map(function (item) {
				var properties = item && item.properties && typeof item.properties === "object" ? item.properties : {};
				var out = {};
				["id", "label", "category", "kind", "description", "provider", "apply"].forEach(function (key) {
					if (item[key] !== undefined && item[key] !== null && item[key] !== "") out[key] = item[key];
				});
				var widgetGuide = item && item.guide || entityWidgetGuide(String(item && (item.tag || item.insert && item.insert.tag) || ""));
				if (widgetGuide) out.guide = widgetGuide;
				var names = Object.keys(properties).filter(function (key) {
					var property = properties[key] || {};
					return key !== "id" && property.hidden !== true && property.category !== "Information";
				});
				// every property, the texts of the interface (labels, placeholders) last: a cut at 24 in alphabetical
				// order dropped source, selectable and selected of a DataTable
				var text = function (key) { return /(?:Label|Text|Placeholder)$/.test(key); };
				names = names.filter(function (key) { return !text(key); }).concat(names.filter(text));
				if (item && item.events && typeof item.events === "object") {
					var handlers = Object.keys(item.events).map(function (key) {
						return String(item.events[key] && item.events[key].handler || ("On" + key.charAt(0).toUpperCase() + key.substring(1)));
					});
					if (handlers.length) out.events = handlers;
				}
				if (names.length) {
					out.properties = names.map(function (key) {
						var property = properties[key] || {};
						return key + ":" + String(property.type || property.kind || "unknown") +
							(Object.prototype.toString.call(property.enum) === "[object Array]" && property.enum.length <= 8
								? "(" + property.enum.join("|") + ")" : "");
					});
				}
				return out;
			});
			value.responseDetail = "compact";
			value.next = "Execute items[].apply unchanged. Use detail:\"full\" only to read a candidate's documentation.";
		}
		if (name === "flow-catalog" && value && typeof value === "object") {
			var catalogArgs = toolArguments(request);
			var need = String(catalogArgs.query || catalogArgs.q || catalogArgs.search || "");
			var namespace = String(catalogArgs.namespace || "").trim();
			if (!value.error && (need || namespace)) {
				try {
					var providers = workspaceBlockProviders(ctx, catalogArgs.project, need, 5, namespace);
					if (providers.length) {
						value.workspaceProviders = providers;
						var catalogGuides = libraryGuides().filter(function (guide) {
							return providers.some(function (provider) { return provider.project === guide.project; });
						}).map(function (guide) { return guide.uri; });
						if (catalogGuides.length) value.workspaceGuides = catalogGuides;
						value.workspaceNext = "These blocks come from workspace projects the project does not reference yet: add one with flow-project-reference({project, reference}) before using its blocks.";
					}
				} catch (e) {
				}
			}
		}
		var codeArgs = toolArguments(request);
		var sourceCodeRequest = codeArgs && (
			codeArgs.sourceFile || codeArgs.sourcePath ||
			String(codeArgs.kind || codeArgs.type || "").toLowerCase() === "source" ||
			(String(codeArgs.target || "").toLowerCase() === "frontend" && !codeArgs.block && !codeArgs.blockName));
		if (sourceCodeRequest && name === "code-promote") return value;
		if (sourceCodeRequest && (name === "code-set" || name === "code-patch" || name === "code-check")) {
			return compactFrontendWriteToolValue(request, value, ctx);
		}
		if (name === "flow-code-set" || name === "flow-code-patch" || name === "flow-code-check" ||
				name === "flow-code-promote" || name === "flow-code-status" || name === "flow-code-discard" ||
				name === "code-set" || name === "code-patch" || name === "code-check" ||
				name === "code-promote" || name === "code-status" || name === "code-discard") {
			if (/^(flow-)?code-(set|patch|check)$/.test(name)) addEntityEmptyFilterWarnings(request, value);
			// code-promote too: it is the answer c8o sync shows
			if (/^(flow-)?code-(set|patch|check|promote)$/.test(name)) addPasswordInputWarnings(request, value);
			return compactFlowCodeWriteToolValue(request, value, ctx);
		}
		if (name === "flow-block-code-set" || name === "flow-block-code-patch") {
			return compactFlowCodeWriteToolValue(request, value, ctx);
		}
		if (name === "flow-test" || name === "flow-code-run" || name === "code-run") {
			return compactRuntimeToolValue(request, value, ctx);
		}
		if (name === "flow-code-analyze" || name === "code-analyze") {
			return compactAnalyzeToolValue(request, value);
		}
		if (name === "flow-requestable-schema") {
			return compactRequestableSchemaToolValue(request, value);
		}
		if (name === "frontend-svelte-code-check" || name === "frontend-svelte-code-set" ||
				name === "frontend-svelte-code-patch" || name === "frontend-svelte-fullsync-schema" ||
				name === "frontend-svelte-mutate" ||
				(name === "authoring-mutate" && String(toolArguments(request).surface || "") === "frontend")) {
			return compactFrontendWriteToolValue(request, value, ctx);
		}
		return value;
	}

	// The tools listed by default (tools/list of an HTTP client without X-Convertigo-Mcp-Tools: all): the ones the
	// agents used in the benchmark runs, the ones their answers send them to (palette apply, draft discard, mocks after
	// UNKNOWN_BLOCK), the server fallbacks for save and execution, and tools-more. Every other tool stays callable by its
	// name, and through tools-more for a client that only calls listed tools.
	var CORE_TOOLS = {};
	["authoring-mutate", "authoring-palette", "authoring-tree",
		"code-check", "code-discard", "code-get", "code-patch", "code-promote", "code-rg", "code-run", "code-set",
		"flow-app-progress", "flow-block-get", "flow-block-mock", "flow-block-mock-list", "flow-catalog", "flow-list",
		"flow-project-bootstrap", "flow-requestable-list", "flow-resource-get", "flow-resource-search", "flow-search", "flow-test",
		"frontend-svelte-action", "frontend-svelte-mutate",
		"project-save", "requestable-execute", "tools-more"].forEach(function (name) {
		CORE_TOOLS[name] = true;
	});
	var TOOL_PROFILE_HEADER = "X-Convertigo-Mcp-Tools";

	// "all" or "core". An explicit profile wins; an HTTP client gets core unless its X-Convertigo-Mcp-Tools header says
	// all; a call without an HTTP request (the server's own, offline harnesses) keeps the complete catalog.
	function toolProfile(ctx, explicit) {
		explicit = String(explicit || "").trim().toLowerCase();
		if (explicit === "all" || explicit === "core") {
			return explicit;
		}
		var http = stableServletRequest(ctx);
		if (!http) {
			return "all";
		}
		var asked = "";
		try {
			asked = String(http.getHeader(TOOL_PROFILE_HEADER) || "").trim().toLowerCase();
		} catch (e) {
		}
		return asked === "all" ? "all" : "core";
	}

	function coreTool(name) {
		return CORE_TOOLS[String(name || "")] === true;
	}

	function coreToolNames() {
		return Object.keys(CORE_TOOLS);
	}

	// The name a client gives tools-more, in its natural forms: flow_cache_info, or the host-prefixed
	// mcp__convertigo-flow__flow-cache-info, is flow-cache-info.
	function toolsMoreName(value) {
		var name = typeof value === "string" ? value.trim() : "";
		var prefixed = name.lastIndexOf("__");
		if (prefixed !== -1) name = name.substring(prefixed + 2);
		return name.replace(/_/g, "-").toLowerCase();
	}

	// tools-more({name, arguments}) runs that tool as its own tools/call: the request is rewritten before the token
	// guard, the trace and the routing, so that every check of a direct call applies to it unchanged.
	function unwrapToolsMore(item) {
		if (!item || typeof item !== "object" || item.method !== "tools/call" || !item.params || item.params.name !== "tools-more") {
			return item;
		}
		var args = item.params.arguments;
		var name = args && typeof args === "object" ? toolsMoreName(args.name) : "";
		if (!name || name === "tools-more") {
			return item;
		}
		var inner = args.arguments;
		if (typeof inner === "string") {
			try { inner = JSON.parse(inner); } catch (notJson) { return item; }
		}
		if (inner === undefined || inner === null) {
			return item;
		}
		if (typeof inner !== "object" || Array.isArray(inner)) {
			return item;
		}
		var params = {};
		Object.keys(item.params).forEach(function (key) {
			if (key !== "name" && key !== "arguments") params[key] = item.params[key];
		});
		params.name = name;
		params.arguments = inner;
		item.params = params;
		item.__flowMcpVia = "tools-more";
		return item;
	}

	function parseRequest(value, ctx) {
		value = value || {};
		if (typeof value === "string") {
			try { value = JSON.parse(value); }
			catch (invalidJson) { return { id: null, __flowMcpProtocolError: { code: -32700, message: "Parse error: invalid JSON." } }; }
		}
		if (!value || typeof value !== "object" || (Array.isArray(value) && !value.length)) {
			return { id: null, __flowMcpProtocolError: { code: -32600, message: "Invalid JSON-RPC request." } };
		}
		var started = Number(System.currentTimeMillis());
		if (Object.prototype.toString.call(value) === "[object Array]") {
			value.forEach(function (item, index) {
				unwrapToolsMore(item);
				if (item && typeof item === "object") {
					item.__flowMcpTraceStart = Number(System.currentTimeMillis());
				}
				traceJsonl(ctx, "request", item || {}, item, {
					batch: true,
					batchIndex: index,
					batchLength: value.length,
					started: started
				});
			});
		} else {
			unwrapToolsMore(value);
			if (value && typeof value === "object") {
				value.__flowMcpTraceStart = started;
			}
			traceJsonl(ctx, "request", value, value, { started: started });
		}
		return value;
	}

	function notification(ctx, request) {
		var response = acceptNotification(ctx);
		traceJsonl(ctx, "response", request || {}, {
			accepted: true,
			noJsonRpcResponse: true
		});
		return response;
	}

	// Relay to the Convertigo MCP (lib_ConvertigoMCP) of the same server: the tools it already provides and that apply
	// to a Flow project are listed and called through this endpoint, so that one MCP serves both. The call goes back
	// to the server over HTTP with the headers of the client (the two endpoints share their tokens).
	var LEGACY_RELAY_TOOLS = {
		"browser-verify": true,
		"databaseobject-schema": true,
		"databaseobject-search": true,
		"databaseobject-tree-get": true,
		"image-describe": true,
		"log-view": true,
		"marketplace-describe": true,
		"marketplace-import": true,
		"marketplace-list": true,
		"project-list": true,
		"project-list-symbols": true,
		"project-save": true,
		"project-security-audit": true,
		"rag-query": true,
		"report-create": true,
		"requestable-execute": true,
		"scheduler-apply": true,
		"scheduler-list": true,
		"subagent-run": true
	};
	// subagent-run: the verifier, and the constructor of the Flow pack only. A constructor relayed here always carries
	// inputs.pack "flow": lib_ConvertigoMCP then runs its Vibe session with the convertigo-flow server alone (the same
	// token and headers), on one side of the project (inputs.scope), never the legacy objects of the Convertigo pack.
	var RELAYED_SUBAGENT_PROFILES = ["verifier", "constructor"];
	var FLOW_CONSTRUCTOR_SCOPES = ["backend", "frontend"];
	var LEGACY_RELAY_HEADERS = ["User-Agent", "Authorization", "X-Convertigo-Agent-Provider", "X-Convertigo-Guidance-Version", "Convertigo-Guidance-Version",
		"MCP-Protocol-Version", "X-Convertigo-Viewer-Debug-Port", "X-Convertigo-Conversation-Id",
		"X-Convertigo-Reveal-Mode", "X-Convertigo-No-Log", "X-Convertigo-Subagent-Run"];
	var LEGACY_RELAY_NOTE = " (Relayed to the Convertigo MCP of this server.)";

	function relayedBrowserDescriptor(copy) {
		var props = copy.inputSchema && copy.inputSchema.properties;
		copy.description = String(copy.description || "") +
			" A new check requires non-empty paths describing the journeys to walk (checks alone is insufficient). " +
			(props && props.inputs
				? 'For a Flow dev viewer, include inputs.project with the application project: {url:"<openUrl from dev.open>",paths:["Open the home page and check its title"],inputs:{project:"MyApp"}}. '
				: 'This browser-verify schema cannot carry inputs.project, which a Flow dev viewer requires. For Flow use subagent-run({profile:"verifier",task:"Verify the home page",inputs:{project:"MyApp",url:"<openUrl from dev.open>",paths:["Open the home page and check its title"]}}); collect its report with subagent-run({runId}). ') +
			"Resume a running check with verificationId alone.";
		if (props && props.paths) props.paths.description = "Required for a new check: non-empty plain-language journeys to walk (prefer an array). checks does not replace paths.";
		if (props && props.inputs) props.inputs.description = String(props.inputs.description || "") +
			" For a Flow dev viewer, include project: the application project name; required before dev.ensure can run.";
		return copy;
	}

	function legacyRelayEnabled() {
		return String(System.getProperty("convertigo.flow.mcp.legacyRelay", "true")).toLowerCase() !== "false";
	}

	function legacyRelayTool(name) {
		return legacyRelayEnabled() && LEGACY_RELAY_TOOLS[String(name || "")] === true;
	}

	// A tool of the Convertigo MCP that this endpoint relays when the relay is on and lib_ConvertigoMCP offers it.
	function legacyRelayName(name) {
		return LEGACY_RELAY_TOOLS[String(name || "")] === true;
	}

	function legacyEndpoint(ctx) {
		var context = ctx && typeof ctx.convertigoContext === "function" ? ctx.convertigoContext() : null;
		var servletRequest = context && context.httpServletRequest;
		if (!servletRequest) {
			throw new Error("The Convertigo MCP relay needs an HTTP request.");
		}
		var scheme = String(servletRequest.getScheme() || "http").toLowerCase() === "https" ? "https" : "http";
		var host = scheme === "https" ? "localhost" : "127.0.0.1";
		return {
			url: scheme + "://" + host + ":" + Number(servletRequest.getLocalPort()) +
				String(servletRequest.getContextPath() || "").replace(/\/+$/, "") + "/api/mcp?jsonOnly=true",
			servletRequest: servletRequest
		};
	}

	function legacyPost(ctx, payload, timeoutSeconds) {
		var endpoint = legacyEndpoint(ctx);
		var HttpRequest = Packages.java.net.http.HttpRequest;
		function post(url) {
			var builder = HttpRequest.newBuilder(Packages.java.net.URI.create(url))
				.timeout(Packages.java.time.Duration.ofSeconds(timeoutSeconds))
				.header("Content-Type", "application/json")
				.header("Accept", "application/json, text/event-stream");
			LEGACY_RELAY_HEADERS.forEach(function (name) {
				var value = endpoint.servletRequest.getHeader(name);
				if (value !== null && value !== undefined && String(value) !== "") {
					builder.header(name, String(value));
				}
			});
			var request = builder.POST(HttpRequest.BodyPublishers.ofString(JSON.stringify(payload), StandardCharsets.UTF_8)).build();
			var client = Packages.java.net.http.HttpClient.newBuilder()
				.connectTimeout(Packages.java.time.Duration.ofSeconds(5)).build();
			return client.send(request, Packages.java.net.http.HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
		}
		var response;
		try { response = post(endpoint.url); }
		catch (error) {
			// A TLS-terminating proxy rewrites getScheme(), not the local connector.
			// Retry only a proven plaintext connector, on this same loopback port/path.
			// Certificate/hostname errors must never select this path.
			if (endpoint.url.indexOf("https://localhost:") !== 0 ||
					String(error).indexOf("Unrecognized SSL message, plaintext connection?") < 0) throw error;
			response = post(endpoint.url.replace("https://localhost:", "http://127.0.0.1:"));
		}
		var body = String(response.body() || "");
		if (Number(response.statusCode()) >= 400 && !/^\s*\{/.test(body)) {
			throw new Error("The Convertigo MCP answered HTTP " + response.statusCode() + ".");
		}
		return JSON.parse(body);
	}

	// A legacy description may illustrate a field with an example taken from one business application (a demo account
	// such as `name.demo / password`): the Flow MCP keeps its catalogue neutral and gives a generic example instead.
	var NEUTRAL_RELAY_EXAMPLE = "For example: sign in as the demo user, open a record, change a field and save it, " +
		"then check that the list shows the new value.";
	function neutralRelayDescriptions(node) {
		if (Array.isArray(node)) {
			node.forEach(neutralRelayDescriptions);
		} else if (node && typeof node === "object") {
			for (var key in node) {
				if (!Object.prototype.hasOwnProperty.call(node, key)) {
					continue;
				}
				if (key === "description" && typeof node[key] === "string" && /\(\w+\.demo \/ \w+\)/.test(node[key])) {
					node[key] = node[key].replace(/For example:[\s\S]*$/, NEUTRAL_RELAY_EXAMPLE);
				} else {
					neutralRelayDescriptions(node[key]);
				}
			}
		}
		return node;
	}

	// The Flow facade of subagent-run: the verifier, and the constructor of one side of a parallel build.
	function relayedSubagentDescriptor(tool) {
		var properties = tool.inputSchema && tool.inputSchema.properties;
		if (properties && properties.profile) {
			properties.profile.enum = RELAYED_SUBAGENT_PROFILES.slice(0);
			properties.profile["default"] = "verifier";
			properties.profile.description = "verifier: functional and visual browser proofs on the Studio viewer, read-only, by a vision model. " +
				"constructor: a write-capable sub-agent with the Flow tools only, for one side of a parallel build " +
				"(flow://guide/fullstack-paperboard); one per scope and project at a time.";
		}
		if (properties && properties.inputs) {
			properties.inputs.description = "verifier: project, the application project required to ensure its dev viewer; url, the viewer URL (openUrl of frontend-svelte-action dev.sync or dev.open); paths: one " +
				"plain-language user journey per item (sign in, go through pages, fill and submit a form); checks: acceptance criteria with the exact " +
				"expected texts; hints: demo accounts, expected values, what just changed; viewport: desktop (default), mobile or <width>x<height>. " +
				"constructor: project (required), scope (required): backend (Flows, project blocks, engine.yaml, tests) or frontend " +
				"(_flow/frontbuilder sources, theme, assets); contracts: the Flows with their inputs and output fields; notes: rules and values that matter.";
		}
		tool.description = String(tool.description || "") + " Flow: profile verifier, or constructor with inputs.scope backend or frontend. " +
			"A call answers within about 50 s (start a constructor with waitSec 5): while it answers status:\"running\", call subagent-run " +
			"again with runId alone.";
		return tool;
	}

	function relayRequestHeader(ctx, name) {
		try {
			var context = ctx && typeof ctx.convertigoContext === "function" ? ctx.convertigoContext() : null;
			var servletRequest = context && context.httpServletRequest;
			var value = servletRequest ? servletRequest.getHeader(name) : null;
			return value === null || value === undefined ? "" : String(value).trim();
		} catch (e) {
			return "";
		}
	}

	function subagentInputs(value) {
		if (value && typeof value === "object" && !Array.isArray(value)) {
			return copyJson(value);
		}
		if (typeof value === "string" && /^\s*\{/.test(value)) {
			try {
				var parsed = JSON.parse(value);
				if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
					return parsed;
				}
			} catch (e) {
			}
		}
		return {};
	}

	function subagentRelayError(code, message, hint, details) {
		var error = new Error(message);
		error.code = code;
		error.hint = hint;
		error.details = details;
		return error;
	}

	// The subagent-run request the relay forwards, or the refusal answered before any hop: {request} or {error}.
	function relayedSubagentRequest(ctx, request) {
		var params = request && request.params || {};
		if (String(params.name || "") !== "subagent-run") {
			return { request: request };
		}
		var args = params.arguments && typeof params.arguments === "object" ? params.arguments : {};
		var profile = String(args.profile === undefined || args.profile === null ? "" : args.profile).trim().toLowerCase();
		if (String(args.runId || "").trim() !== "" || profile === "" || profile === "verifier") {
			return { request: request };
		}
		if (profile !== "constructor") {
			return { error: subagentRelayError("SUBAGENT_PROFILE_NOT_RELAYED", "subagent-run profile " + profile + " is not available through the Flow MCP.",
				"Use profile verifier for a browser proof, or constructor with inputs.scope backend or frontend for one side of a parallel build.",
				{ profile: profile, profiles: RELAYED_SUBAGENT_PROFILES.slice(0) }) };
		}
		if (relayRequestHeader(ctx, "X-Convertigo-Subagent-Run") !== "" || relayRequestHeader(ctx, "X-Convertigo-Subagent-Scope") !== "") {
			return { error: subagentRelayError("SUBAGENT_NESTED", "A constructor sub-agent does not start sub-agents: the main agent does.",
				"Put what is missing in the openIssues of your report.", { profile: profile }) };
		}
		var inputs = subagentInputs(args.inputs);
		var project = String(inputs.project || "").trim();
		var scope = String(inputs.scope || "").trim().toLowerCase();
		if (project === "" || FLOW_CONSTRUCTOR_SCOPES.indexOf(scope) === -1) {
			return { error: subagentRelayError("SUBAGENT_SCOPE_REQUIRED", "A Flow constructor needs inputs.project and inputs.scope backend or frontend: " +
				"the one project it builds in and the side of it that it owns.",
				"subagent-run({profile:\"constructor\", task, inputs:{project:\"<project>\", scope:\"backend\", contracts, notes}, waitSec:5}), " +
				"then the same with scope frontend; see the Parallel Build of flow://guide/fullstack-paperboard/parallel.",
				{ project: project, scope: scope, scopes: FLOW_CONSTRUCTOR_SCOPES.slice(0) }) };
		}
		if (isServerProject(ctx, project)) {
			return { error: subagentRelayError("SUBAGENT_SCOPE_REQUIRED", "A Flow constructor never builds in " + project + ", the project serving this MCP endpoint.",
				"Pass the application project in inputs.project.", { project: project }) };
		}
		inputs.project = project;
		inputs.scope = scope;
		inputs.pack = "flow";
		var forwardedArgs = copyJson(args);
		forwardedArgs.profile = "constructor";
		forwardedArgs.inputs = inputs;
		var forwarded = copyJson(request);
		forwarded.params = copyJson(params);
		forwarded.params.arguments = forwardedArgs;
		return { request: forwarded };
	}

	// requestable-execute (lib_ConvertigoMCP) keeps the first 12 items of each list of the payload (result.truncated,
	// truncatedField, totalItems), and a preview of a payload over 24 000 characters (payloadPreview, payloadBytes). Its
	// text said "result keys: requestable, status, truncated, totalItems, payload": an agent read 12 test cases of 17 as
	// the whole suite. The answer now starts with what is shown, and says how to read the rest.
	var RELAY_TRUNCATION_NEXT = "To read every item: run a Flow with code-run({ qname: \"<project>.<Flow>\", input: {...} }), whose result " +
		"keeps its lists whole up to maxResultChars (6000 characters by default, 12000 at most); or have the requestable return its list " +
		"by pages (offset and limit inputs), or its count with the failed items only, and call requestable-execute for each page.";
	function relayedTruncation(value) {
		var result = value && typeof value === "object" && value.result && typeof value.result === "object" ? value.result : null;
		if (!result || result.truncated !== true) return null;
		var payload = result.payload && typeof result.payload === "object" ? result.payload : null;
		var field = typeof result.truncatedField === "string" ? result.truncatedField : "";
		var list = field && payload && Array.isArray(payload[field]) ? payload[field] : null;
		var out = { truncated: true };
		if (list) {
			// totalItems is the length of the last list of the payload: it counts this list only when it is that one.
			var lists = Object.keys(payload).filter(function (key) { return Array.isArray(payload[key]); });
			var total = lists[lists.length - 1] === field && typeof result.totalItems === "number" && result.totalItems > list.length ? result.totalItems : null;
			out.path = "result.payload." + field;
			out.shown = list.length;
			if (total !== null) out.total = total;
			out.summary = "TRUNCATED: " + (total !== null ? list.length + " of " + total + " items" : "only the first " + list.length + " items") +
				" of " + out.path + " are shown (requestable-execute keeps the first 12 items of each list). Do not count or judge the list from them.";
		} else if (typeof result.payloadPreview === "string") {
			out.path = "result.payloadPreview";
			out.shownChars = result.payloadPreview.length;
			if (typeof result.payloadBytes === "number") out.totalChars = result.payloadBytes;
			out.summary = "TRUNCATED: result.payloadPreview holds the first " + result.payloadPreview.length +
				(out.totalChars ? " of " + out.totalChars : "") + " characters of the payload, cut in the middle of its JSON.";
		} else {
			out.summary = "TRUNCATED: the payload of this answer is incomplete.";
		}
		out.next = RELAY_TRUNCATION_NEXT;
		return out;
	}

	// The text content of a relayed answer that carries structuredContent only. A sub-agent or a verification still
	// running must say how to collect it, also to a client that shows the text content alone.
	function relaySummary(value) {
		if (value && typeof value === "object" && !value.error && /^(?:running|finished)$/.test(String(value.status || "")) &&
				(value.runId || value.verificationId)) {
			var id = value.runId ? "runId=" + value.runId : "verificationId=" + value.verificationId;
			var parts = ["status=" + value.status, id];
			if (value.status === "running") {
				if (value.message) parts.push(String(value.message));
				else parts.push("Call the same tool again with " + (value.runId ? "runId" : "verificationId") + " alone to wait for the report.");
			} else {
				var report = value.report && typeof value.report === "object" ? value.report : value;
				if (report.verdict) parts.push("verdict=" + report.verdict);
				if (report.summary) {
					var summary = String(report.summary);
					parts.push(summary.length > 600 ? summary.substring(0, 600) + "…" : summary);
				}
			}
			parts.push("Use structuredContent for data.");
			return parts.join(". ");
		}
		return textSummary(value === undefined ? {} : value);
	}

	// The relayed tool descriptors, or [] when lib_ConvertigoMCP does not answer (the Flow tools stay available).
	function legacyRelayTools(ctx) {
		if (!legacyRelayEnabled()) {
			return [];
		}
		// Catalog visibility depends on the current caller and feedback consent: a
		// tools/list is kept per caller, relayed headers and consent inputs only
		// (legacyRelayRevision). tools/call still makes only one hop.
		var tools = [];
		try {
			var answer = legacyPost(ctx, { jsonrpc: "2.0", id: "flow-relay-list", method: "tools/list", params: {} }, 30);
			tools = (answer && answer.result && answer.result.tools || []).filter(function (tool) {
				return tool && LEGACY_RELAY_TOOLS[String(tool.name)] === true;
			}).map(function (tool) {
				var copy = neutralRelayDescriptions(JSON.parse(JSON.stringify(tool)));
				copy.description = String(copy.description || "") + LEGACY_RELAY_NOTE;
				if (String(copy.name) === "browser-verify") return relayedBrowserDescriptor(copy);
				return String(copy.name) === "subagent-run" ? relayedSubagentDescriptor(copy) : copy;
			});
		} catch (e) {
			tools = [];
		}
		return tools;
	}

	// The relay answers in JSON only: it sends no progress while lib_ConvertigoMCP works. An MCP client drops a call that
	// sends no response or progress for 300 s (Claude Code), and the agent then reads nothing of why: a relayed
	// requestable-execute waited for a busy Studio and was dropped after 300 s, then the next relayed call too. The relay
	// gives up first and says so.
	var LEGACY_RELAY_TIMEOUT_DEFAULT = 240;

	function legacyRelayTimeoutSeconds() {
		var value = parseInt(String(System.getProperty("convertigo.flow.mcp.legacyRelayTimeoutSeconds", "")), 10);
		return isNaN(value) ? LEGACY_RELAY_TIMEOUT_DEFAULT : Math.max(5, Math.min(value, 290));
	}

	function relayTimedOut(error) {
		try {
			if (error && error.javaException instanceof Packages.java.net.http.HttpTimeoutException) {
				return true;
			}
		} catch (_noJavaException) {
		}
		return /HttpTimeoutException|HttpConnectTimeoutException|request timed out/i.test(String(error && error.message || error));
	}

	// The project a relayed call names: project, or the project of a requestable <project>.<name>.
	function relayedProjectName(request) {
		var args = request && request.params && request.params.arguments || {};
		if (typeof args.project === "string" && args.project.trim() !== "") {
			return args.project.trim();
		}
		var requestable = typeof args.requestable === "string" ? args.requestable.trim() : "";
		return /^[A-Za-z0-9_-]+\./.test(requestable) ? requestable.substring(0, requestable.indexOf(".")) : "";
	}

	/**
	 * What a relayed call that timed out may have waited for, read without waiting more than about 1 s: whether the
	 * Studio UI thread runs a task, and whether the change flag lock of the project is held. Every field is best effort.
	 */
	function studioWaitDiagnostics(projectName) {
		var out = { studioMode: studioMode() };
		if (projectName) {
			try {
				var lock = sharedMap("lib_flow_mcp.projectFlagLocks").get(String(projectName));
				out.projectFlagLock = lock == null ? { locked: false } : { locked: lock.isLocked() === true, queued: Number(lock.getQueueLength()) };
			} catch (_noFlagLock) {
			}
		}
		if (!out.studioMode) {
			return out;
		}
		try {
			var concurrent = Packages.java.util.concurrent;
			var ran = new concurrent.CountDownLatch(1);
			Packages.com.twinsoft.convertigo.eclipse.ConvertigoPlugin.asyncExec(new Packages.java.lang.Runnable({ run: function () {
				ran.countDown();
			}}));
			out.studioUiThreadResponsive = ran.await(1, concurrent.TimeUnit.SECONDS) === true;
		} catch (_noStudioProbe) {
		}
		return out;
	}

	function legacyRelayTimeoutError(request, waited) {
		var name = String(request && request.params && request.params.name || "");
		var details = { tool: name, waitedSeconds: waited };
		var studio = studioWaitDiagnostics(relayedProjectName(request));
		Object.keys(studio).forEach(function (key) {
			details[key] = studio[key];
		});
		var busyStudio = studio.studioUiThreadResponsive === false;
		var error = new Error("The Convertigo MCP did not answer " + name + " within " + waited + " s, so the Flow MCP stopped waiting. " +
			"The call may still be running on the server" + (busyStudio ? ", and the Studio UI thread is not answering: the Studio is busy " +
			"(a Project Explorer reload, or a dialog waiting for an answer)." : "."));
		error.code = "LEGACY_RELAY_TIMEOUT";
		error.hint = (busyStudio ? "Look at the Studio window and answer any dialog. " : "") +
			"Do not repeat the call immediately. Other relayed calls queue behind it. Check a Flow's result with code-run. " +
			"Retry " + name + " once if needed" + (busyStudio ? " when the Studio answers again." : " after the call finishes.");
		if (name === "subagent-run") {
			var runId = String(request.params.arguments && request.params.arguments.runId || "");
			if (runId) details.runId = runId;
			error.hint = runId ? "Call subagent-run with runId alone: " + runId + ". The existing run continues; do not start a second run."
				: "The start may still be running. Do not repeat the task. Recover runId from its activity or SUBAGENT_BUSY, then call subagent-run with runId alone.";
		}
		error.details = details;
		return error;
	}

	function legacyRelayCall(ctx, request) {
		var subagent = relayedSubagentRequest(ctx, request);
		if (subagent.error) {
			return toolError(request, subagent.error, ctx);
		}
		var timeoutSeconds = legacyRelayTimeoutSeconds();
		try {
			if (String(request.params && request.params.name) === "subagent-run") {
				// Each hop collects a bounded slice of the existing asynchronous run. Never stretch an HTTP call
				// across the verifier budget: return its runId and activity, then collect the same run again.
				subagent.request = copyJson(subagent.request);
				timeoutSeconds = Math.max(timeoutSeconds, 10);
				var args = subagent.request.params.arguments || {};
				subagent.request.params.arguments = args;
				if (args.waitSec !== undefined || timeoutSeconds < 55) args.waitSec = Math.max(5, Math.min(argInt(args.waitSec, 50, 5, 280), 50, Math.max(5, timeoutSeconds - 5)));
				var inputs = subagentInputs(args.inputs);
				if (!args.runId && String(args.profile || "verifier") === "verifier" && /\/gw\//.test(String(inputs.url || args.url || ""))) {
					var project = String(inputs.project || args.project || "").trim();
					if (!project) {
						throw subagentRelayError("VERIFIER_PROJECT_REQUIRED", "A Flow dev viewer needs inputs.project before verification.",
							"Pass inputs.project with the application project and inputs.url with its viewer openUrl.", { property: "inputs.project" });
					}
					var prepared = prepareToolArguments(ctx, { params: { name: "frontend-svelte-action", arguments: {
						project: project, actionId: "dev.ensure", wait: true
					} } }, {});
					var ensured = ctx.callBlock("authoring.action", prepared, { trace: false });
					if (!ensured || ensured.ok !== true || ensured.pending === true) {
						throw subagentRelayError("VERIFIER_DEV_UNAVAILABLE", "The application dev viewer is not ready.",
							"Run frontend-svelte-action dev.ensure for " + project + " and resolve its diagnostics before verifying.", ensured || {});
					}
					if (ensured.openUrl) { inputs.url = String(ensured.openUrl); args.inputs = inputs; }
				}
			}
			var answer = legacyPost(ctx, {
				jsonrpc: "2.0",
				id: request.id === undefined ? null : request.id,
				method: "tools/call",
				params: subagent.request.params || {}
			}, timeoutSeconds);
			answer.id = request.id === undefined ? null : request.id;
			// The relay asks jsonOnly=true, and lib_ConvertigoMCP then answers a successful call with structuredContent
			// only. content is required in a CallToolResult: the MCP Python SDK (Vibe) rejects such an answer and the
			// agent sees a transport failure. The summary leaves the data in structuredContent, as for the Flow tools.
			if (answer && answer.result && Object.prototype.toString.call(answer.result.content) !== "[object Array]") {
				answer.result.content = [{
					type: "text",
					text: relaySummary(answer.result.structuredContent)
				}];
			}
			var truncation = answer && answer.result ? relayedTruncation(answer.result.structuredContent) : null;
			if (truncation) {
				answer.result.structuredContent.truncation = truncation;
				var first = answer.result.content[0];
				var lead = truncation.summary + " " + truncation.next;
				if (first && first.type === "text") first.text = lead + "\n" + String(first.text || "");
				else answer.result.content.unshift({ type: "text", text: lead });
			}
			return answer;
		} catch (error) {
			if (error && /^VERIFIER_/.test(String(error.code || ""))) return toolError(request, error, ctx);
			if (relayTimedOut(error)) {
				return toolError(request, legacyRelayTimeoutError(request, timeoutSeconds), ctx);
			}
			return toolError(request, new Error("Convertigo MCP relay failed for " + (request.params && request.params.name) +
				": " + (error && error.message || error) + ". Check that lib_ConvertigoMCP is loaded on this server."), ctx);
		}
	}

	// A constructor sub-agent of a parallel build (relayed subagent-run, profile constructor, Flow pack) owns one side of
	// its project: its session sends X-Convertigo-Subagent-Scope. Its writes to the other side, the project-level
	// operations and the browser proofs are refused: the main agent integrates, saves, proves and keeps PROGRESS.md.
	var SUBAGENT_SCOPES = { backend: true, frontend: true };
	var SUBAGENT_PROGRESS_FILE = "docs/generated/PROGRESS.md";
	var MAIN_AGENT_TOOLS = {
		"browser-verify": true, "flow-project-bootstrap": true, "flow-project-remove": true, "marketplace-import": true,
		"flow-project-symbol-set": true, "project-save": true, "report-create": true, "scheduler-apply": true, "subagent-run": true
	};
	var BACKEND_WRITE_TOOLS = {
		"flow-entity-model-set": true,
		"flow-block-code-patch": true, "flow-block-code-set": true, "flow-block-mock": true, "flow-code-discard": true,
		"flow-code-patch": true, "flow-code-promote": true, "flow-code-set": true, "flow-fullsync-scaffold": true,
		"flow-object-remove": true, "flow-schema-reset": true, "flow-sync-inputs": true
	};
	var FRONTEND_WRITE_TOOLS = {
		"frontend-svelte-action": true, "frontend-svelte-asset-import": true, "frontend-svelte-code-patch": true,
		"frontend-svelte-code-set": true, "frontend-svelte-mutate": true
	};

	function frontendSourceArguments(args) {
		return !!(args.sourceFile || args.sourcePath || String(args.kind || args.type || "").toLowerCase() === "source" ||
			(String(args.target || "").toLowerCase() === "frontend" && !args.block && !args.blockName));
	}

	// The side a tool call writes: "backend", "frontend", "main" (the main agent's own operations) or "" (a read, or
	// a write that belongs to no side).
	function subagentCallSide(name, args) {
		args = args || {};
		if (MAIN_AGENT_TOOLS[name] === true) {
			return "main";
		}
		if (BACKEND_WRITE_TOOLS[name] === true) {
			return "backend";
		}
		if (FRONTEND_WRITE_TOOLS[name] === true) {
			return "frontend";
		}
		if (/^code-(?:set|patch|promote|discard)$/.test(name)) {
			return frontendSourceArguments(args) ? "frontend" : "backend";
		}
		if (name === "authoring-mutate") {
			var surface = String(args.surface || "").toLowerCase();
			if (surface === "frontend" || frontendSourceArguments(args)) {
				return "frontend";
			}
			return surface === "" ? "" : "backend";
		}
		if (name === "flow-resource-patch" || name === "flow-resource-delete") {
			if (String(args.scope || "").toLowerCase() === "engine-internal") {
				return "main";
			}
			var path = String(args.path || "").replace(/\\/g, "/").replace(/^(?:\.\/|\/)+/, "");
			if (path === SUBAGENT_PROGRESS_FILE) {
				return "main";
			}
			if (path.indexOf("_flow/frontbuilder/") === 0) {
				return "frontend";
			}
			return path.indexOf("_flow/") === 0 || path.indexOf("libs/") === 0 ? "backend" : "";
		}
		return "";
	}

	// The refusal of a call outside the scope of the constructor session that sends it, else null.
	function subagentScopeRefusal(ctx, request) {
		var scope = relayRequestHeader(ctx, "X-Convertigo-Subagent-Scope").toLowerCase();
		if (SUBAGENT_SCOPES[scope] !== true) {
			return null;
		}
		var name = toolName(request || {});
		var side = subagentCallSide(name, toolArguments(request || {}));
		if (side === "" || side === scope) {
			return null;
		}
		var error = new Error(side === "main"
			? name + " belongs to the main agent: it integrates both sides, saves the project, runs the browser proofs and keeps " +
				SUBAGENT_PROGRESS_FILE + ". This constructor owns the " + scope + " only."
			: "This constructor owns the " + scope + " of the project: " + name + " writes the " + side +
				", which another constructor or the main agent owns.");
		error.code = "SUBAGENT_SCOPE";
		error.hint = scope === "frontend"
			? "Bind to the Flows as their contract says; put a missing or wrong field (Flow, field, why) in the openIssues of your report."
			: "Keep the agreed inputs and output fields; put what the pages need from the frontend in the openIssues of your report.";
		error.details = { scope: scope, tool: name, side: side };
		return error;
	}

	// Stable results: what tools/list, the guides and skills (resources/read, flow-resource-get of a flow:// uri),
	// flow-catalog and authoring-palette answer stays the same while nothing it is computed from changes. The result is
	// kept as JSON text for every runtime of the server and answered again in the envelope of the new request, with its
	// id. It is kept and served after authentication only: every key starts with the caller jwt.guardRequest records on
	// the HTTP request, a server-side attribute a client cannot send; a request without one (refused, or an expired
	// leased token let through for its handshake) is neither answered from the store nor kept. Each key holds what its
	// result depends on (stableToolsListKey, stableResourceKey, stableToolLookup); a time-to-live bounds what no revision
	// tells (files changed outside Convertigo, the legacy endpoint), any other tool call drops the project answers and
	// flow-cache-clear drops them all. Errors, partial answers, mutations, runs and logs are never kept.
	var STABLE_RESULTS = "lib_flow_mcp.stableResults.v1";
	var STABLE_STATE = "lib_flow_mcp.stableResultsState.v1";
	var STABLE_CALLER_ATTRIBUTE = "com.convertigo.flow.mcp.caller";
	var STABLE_MAX_ENTRIES = 256;
	var STABLE_MAX_CHARS = 8 * 1024 * 1024;
	var STABLE_TTL_MS = { "tools/list": 120000, resource: 600000, tool: 30000 };
	// The request headers an answer may depend on besides its arguments: its presentation (Vibe errors, public URLs,
	// viewer and reveal modes), the agent host and the sub-agent session.
	var STABLE_HEADERS = ["User-Agent", "Host", "X-Forwarded-Proto", "X-Forwarded-Host", "X-Convertigo-Agent-Provider",
		"X-Convertigo-Agent-Profile", "X-Convertigo-Guidance-Version", "Convertigo-Guidance-Version", "MCP-Protocol-Version",
		"X-Convertigo-Viewer-Debug-Port", "X-Convertigo-Reveal-Mode", "X-Convertigo-Subagent-Run", "X-Convertigo-Subagent-Scope"];
	// The tools kept, by the capability they run (mcp.tool.run).
	var STABLE_TOOLS = { "flow-catalog": "block.list", "authoring-palette": "authoring.palette", "frontend-svelte-palette": "authoring.palette" };
	// The tools that write nothing: a call of any other one (a mutation, a run, an unknown tool) drops the kept project
	// answers, which the next calls compute again.
	var STABLE_READ_TOOLS = {};
	["flow-catalog", "authoring-palette", "frontend-svelte-palette", "authoring-tree", "frontend-svelte-tree", "frontend-svelte-actions",
		"flow-block-get", "flow-block-mock-list", "flow-list", "flow-search", "flow-library-search", "flow-resource-get",
		"flow-resource-search", "flow-requestable-list", "flow-requestable-schema", "flow-cache-info", "code-get", "code-rg",
		"code-status", "code-check", "code-analyze", "tags-get", "project-list", "project-list-symbols", "log-view", "rag-query",
		"marketplace-list", "marketplace-describe", "databaseobject-schema", "databaseobject-search", "databaseobject-tree-get",
		"scheduler-list", "image-describe", "browser-verify"].forEach(function (name) {
		STABLE_READ_TOOLS[name] = true;
	});
	var STABLE_RESOURCE_URI = /^flow:\/\/(guide|skills|lib)\/([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*)$/;

	function sha256Hex(text) {
		var digest = Packages.java.security.MessageDigest.getInstance("SHA-256")
			.digest(new Packages.java.lang.String(String(text)).getBytes(StandardCharsets.UTF_8));
		return String(Packages.java.util.HexFormat.of().formatHex(digest));
	}

	function stableServletRequest(ctx) {
		try {
			var context = ctx && typeof ctx.convertigoContext === "function" ? ctx.convertigoContext() : null;
			return context && context.httpServletRequest || null;
		} catch (e) {
			return null;
		}
	}

	// The authenticated caller (kind, scope, user, token id), null for a request without one. A call without an HTTP
	// request is the server's own, authenticated as internal by jwt.authenticateRequest.
	function stableCaller(ctx) {
		var http = stableServletRequest(ctx);
		if (!http) {
			return "internal";
		}
		try {
			var caller = http.getAttribute(STABLE_CALLER_ATTRIBUTE);
			return caller === null || caller === undefined || String(caller) === "" ? null : String(caller);
		} catch (e) {
			return null;
		}
	}

	function stableHeaderValues(ctx, names) {
		var http = stableServletRequest(ctx);
		return names.map(function (name) {
			var value = null;
			try {
				value = http ? http.getHeader(name) : null;
			} catch (e) {
			}
			return name + "=" + (value === null || value === undefined ? "" : String(value));
		});
	}

	function stableFileFingerprint(file) {
		return file && file.isFile() ? canonicalPath(file) + "#" + file.lastModified() + ":" + file.length() : "missing";
	}

	function stableBridge() {
		try {
			var bridge = Packages.com.twinsoft.convertigo.engine.flow.FlowEngineBridge;
			return typeof bridge.cacheGeneration === "function" && typeof bridge.dataGeneration === "function" ? bridge : null;
		} catch (e) {
			return null;
		}
	}

	// The generation of the Flow caches of the server: flow-cache-clear and an engine reloaded change it.
	function stableGeneration() {
		var bridge = stableBridge();
		return bridge ? "generation:" + bridge.cacheGeneration() : "generation:none";
	}

	// What the files of a project answer: the revision of the data caches of every project (a write Convertigo is told
	// about, a project loaded, deployed or reloaded) and of this one, which follows the projects it uses.
	function stableProjectRevision(projectDir) {
		var bridge = stableBridge();
		if (!bridge) {
			return "data:none";
		}
		return "data:" + bridge.dataGeneration() + ":" + (projectDir ? bridge.metadataSourceRevision(String(projectDir)) : "");
	}

	// The code answering: the blocks of the catalog the request runs with (their files, the references and the drafts,
	// lib_flow_engine blocks.__flowCatalogFingerprint), this library, and the cache generation. Null for a catalog of no
	// known revision: nothing is then kept.
	function stableCodeRevision(ctx) {
		var catalog = ctx && ctx.blocks && ctx.blocks.__flowCatalogFingerprint;
		if (!catalog) {
			return null;
		}
		var library = api.__flowFile ? new File(String(api.__flowFile)) : null;
		return sha256Hex(String(catalog)) + "\n" + stableFileFingerprint(library) + "\n" + stableGeneration();
	}

	// The project lib_ConvertigoMCP as loaded: a reload, a deployment or an edit of its tools changes it.
	function legacyProjectRevision() {
		try {
			var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
			if (Engine.theApp == null || Engine.theApp.databaseObjectsManager == null) {
				return "legacy:standalone";
			}
			var project = Engine.theApp.databaseObjectsManager.getLoadedProjectByName("lib_ConvertigoMCP");
			if (project == null) {
				return "legacy:absent";
			}
			var bridge = stableBridge();
			return "legacy:" + System.identityHashCode(project) + ":" + project.getVersion() + ":" + project.getLastChange() + ":" +
				(bridge ? bridge.metadataSourceRevision(String(project.getDirPath())) : "");
		} catch (e) {
			return "legacy:unknown";
		}
	}

	// What lib_ConvertigoMCP reads to list report-create (js/reporting.js resolveMode and tigoMode): the mcp.report.mode
	// and assistant.feedback.policy symbols, the Studio mode, the choice of the user in agents/feedback/settings.json and
	// the server feedback key. Null when they cannot be read: the list is then not kept.
	function feedbackConsentRevision() {
		try {
			var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
			var dbom = Engine.theApp != null ? Engine.theApp.databaseObjectsManager : null;
			var workspace = String(Engine.USER_WORKSPACE_PATH || "");
			var settings = new File(workspace, "agents/feedback/settings.json");
			var settingsDigest = !settings.isFile() ? "missing" : settings.length() > 65536 ? stableFileFingerprint(settings)
				: sha256Hex(String(new Packages.java.lang.String(Files.readAllBytes(settings.toPath()), StandardCharsets.UTF_8)));
			return ["consent", String(Engine.isStudioMode()),
				dbom ? String(dbom.getCompiledValue("${mcp.report.mode=off}")) : "",
				dbom ? String(dbom.symbolsGetValue("assistant.feedback.policy")) : "",
				settingsDigest,
				stableFileFingerprint(new File(workspace, "agents/feedback/server-key")),
				sha256Hex(String(System.getenv("TIGO_FEEDBACK_KEY") || ""))].join("\n");
		} catch (e) {
			return null;
		}
	}

	// What the descriptors relayed from lib_ConvertigoMCP depend on, null when it cannot be told: the headers relayed
	// (the bearer, the provider whose gateway tools leave its catalog, the guidance version...), the endpoint, the
	// legacy project as loaded and the feedback consent.
	function legacyRelayRevision(ctx) {
		if (!legacyRelayEnabled()) {
			return "relay:off";
		}
		var http = stableServletRequest(ctx);
		if (!http) {
			return "relay:none";
		}
		var consent = feedbackConsentRevision();
		if (consent === null) {
			return null;
		}
		var endpoint;
		try {
			endpoint = String(http.getScheme()) + "://" + Number(http.getLocalPort()) + String(http.getContextPath() || "");
		} catch (e) {
			return null;
		}
		return ["relay", endpoint].concat(stableHeaderValues(ctx, LEGACY_RELAY_HEADERS), [legacyProjectRevision(), consent]).join("\n");
	}

	function stableStore() {
		return sharedMap(STABLE_RESULTS);
	}

	function stableEpochCounter() {
		var state = sharedMap(STABLE_STATE);
		state.putIfAbsent("epoch", new Packages.java.util.concurrent.atomic.AtomicLong());
		return state.get("epoch");
	}

	function stableEntry(kind, parts, ttl) {
		return { kind: kind, entry: kind + ":" + sha256Hex(JSON.stringify(parts)), ttl: ttl };
	}

	function stableRead(key) {
		var store = stableStore();
		var kept = store.get(key.entry);
		if (kept == null) {
			return null;
		}
		if (Number(System.nanoTime()) - Number(kept.getKey().getKey()) > key.ttl * 1000000) {
			store.remove(key.entry, kept);
			return null;
		}
		return JSON.parse(String(kept.getValue()));
	}

	function stableWrite(key, value) {
		var text = JSON.stringify(value);
		if (text === undefined || text.length > STABLE_MAX_CHARS / 8) {
			return;
		}
		var Entry = Packages.java.util.AbstractMap.SimpleImmutableEntry;
		var Long = Packages.java.lang.Long;
		var store = stableStore();
		// Stored at System.nanoTime(): one clock for every runtime of the JVM, for the age and the order of the entries.
		store.put(key.entry, new Entry(new Entry(Long.valueOf(System.nanoTime()), Long.valueOf(text.length)),
			new Packages.java.lang.String(text)));
		// Bounded: the oldest entries leave first, past the count or the size.
		var entries = [];
		var chars = 0;
		var iterator = store.entrySet().iterator();
		while (iterator.hasNext()) {
			var each = iterator.next();
			var meta = each.getValue().getKey();
			entries.push({ key: each.getKey(), value: each.getValue(), at: Number(meta.getKey()), chars: Number(meta.getValue()) });
			chars += Number(meta.getValue());
		}
		entries.sort(function (a, b) { return a.at - b.at; });
		for (var i = 0, count = entries.length; i < entries.length && (count > STABLE_MAX_ENTRIES || chars > STABLE_MAX_CHARS); i++) {
			if (store.remove(entries[i].key, entries[i].value)) {
				count--;
				chars -= entries[i].chars;
			}
		}
	}

	// A result worth keeping: a success, complete, without a note meant for this call only.
	function stableSucceeded(response) {
		var result = response && !response.error ? response.result : null;
		if (!result || typeof result !== "object" || result.isError === true) {
			return false;
		}
		var data = result.structuredContent;
		return !(data && typeof data === "object" && (data.error || data.ok === false || data.partial === true ||
			data.operatorNote !== undefined || data.responseBudget !== undefined));
	}

	function stableAnswer(ctx, request, kept) {
		var response = { jsonrpc: "2.0", id: request.id === undefined ? null : request.id, result: kept.result };
		traceJsonl(ctx, "response", request, response);
		return response;
	}

	// tools/list: the Flow descriptors (blocks, this library) and the relayed ones (stableRevision of the relay), for
	// this caller, its headers and its page.
	function stableToolsListKey(ctx, request) {
		var caller = stableCaller(ctx);
		var code = caller === null ? null : stableCodeRevision(ctx);
		var relay = code === null ? null : legacyRelayRevision(ctx);
		if (relay === null) {
			return null;
		}
		var params = request.params && typeof request.params === "object" ? request.params : {};
		return stableEntry("tools/list", [caller, code, relay, String(params.cursor || ""), String(params.limit || ""),
			"profile=" + toolProfile(ctx), "sourceMode=" + String((stableServletRequest(ctx) && stableServletRequest(ctx).getHeader("X-Convertigo-Source-Mode")) || "")].concat(stableHeaderValues(ctx, STABLE_HEADERS)), STABLE_TTL_MS["tools/list"]);
	}

	// The file of a guide or skill: flow://guide/<name> and flow://skills/<skill>/SKILL in this project
	// (_flow/resources/**.md, mcp.resources.read), flow://lib/<project>/<guide> in a loaded library (libraryGuides).
	function stableResourceFile(ctx, uri) {
		var match = STABLE_RESOURCE_URI.exec(String(uri || ""));
		if (!match || /(^|\/)\.\.?(\/|$)/.test(match[2])) {
			return null;
		}
		if (match[1] === "lib") {
			var library = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(match[2]);
			if (!library || library[1] === "lib_flow_mcp") {
				return null;
			}
			var target = loadedProjectTargets().filter(function (each) { return each.project === library[1]; })[0];
			return target ? new File(String(target.projectDir), "_flow/resources/guide/" + library[2] + ".md") : null;
		}
		var root = knownProjectDir(ctx);
		return root ? new File(root, "_flow/resources/" + match[1] + "/" + match[2] + ".md") : null;
	}

	// resources/read of a guide or skill: its uri and the hash of its content, for this caller.
	// Keep deferred full reads separate from externally paged reads, and keep explicit
	// allowLarge reads separate from ordinary pages. The response is finalized before
	// mcp.stable keeps it, so mixing these variants would reuse the wrong shape.
	function stableResourceKey(ctx, request) {
		var uri = String(request.params && request.params.uri || "");
		var file = stableResourceFile(ctx, uri);
		var caller = file && file.isFile() ? stableCaller(ctx) : null;
		var code = caller === null ? null : stableCodeRevision(ctx);
		if (code === null) {
			return null;
		}
		var content = sha256Hex(String(new Packages.java.lang.String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8)));
		// a guide also serves the navigation of the tree, derived from the other guide files
		if (uri.indexOf("flow://guide/") === 0) content += "\n" + guideTreeSignature(ctx);
		var params = request.params || {};
		var variant = request.__flowMcpTraceDeferred === true ? "deferred" : params.allowLarge === true ? "allowLarge" : "bounded";
		return stableEntry("resource", [caller, uri, variant, String(params.startChar || 0), canonicalPath(file), content, code], STABLE_TTL_MS.resource);
	}

	// The kept answer of a request of the mcp.stable block (tools/list, resources/read), or the key to keep it under,
	// computed before its answer; null when it is not kept.
	function stableLookup(ctx, request) {
		var method = request && request.method;
		var key = method === "tools/list" ? stableToolsListKey(ctx, request)
			: method === "resources/read" ? stableResourceKey(ctx, request)
				: null;
		if (!key) {
			return null;
		}
		var kept = stableRead(key);
		return { key: key, response: kept ? stableAnswer(ctx, request, kept) : null };
	}

	// flow-catalog and authoring-palette: their prepared arguments (the target project, its working copies and tag
	// context), what the files of the project answer, the mutations made through this endpoint, the code, the caller
	// and its headers. A call with a deadline of its own is not kept.
	function stableToolLookup(ctx, request, target, args) {
		var name = toolName(request);
		if (STABLE_TOOLS[name] !== target || !args || args.answerBefore !== undefined && args.answerBefore !== null &&
				String(args.answerBefore) !== "") {
			return null;
		}
		var caller = stableCaller(ctx);
		var code = caller === null ? null : stableCodeRevision(ctx);
		if (code === null) {
			return null;
		}
		var key = stableEntry("tool", [name, target, caller, sha256Hex(JSON.stringify(args)), stableProjectRevision(args.projectDir),
			String(stableEpochCounter().get()), code].concat(stableHeaderValues(ctx, STABLE_HEADERS)), STABLE_TTL_MS.tool);
		var kept = stableRead(key);
		return { key: key, response: kept ? stableAnswer(ctx, request, kept) : null };
	}

	function stableKeep(ctx, request, lookup, response) {
		if (lookup && lookup.key && !lookup.response && stableSucceeded(response)) {
			stableWrite(lookup.key, { result: response.result });
		}
	}

	function stableClear(kind) {
		var store = stableStore();
		if (!kind) {
			store.clear();
			return;
		}
		var keys = store.keySet().toArray();
		for (var i = 0; i < keys.length; i++) {
			if (String(keys[i]).indexOf(kind + ":") === 0) {
				store.remove(keys[i]);
			}
		}
	}

	// After a tools/call: a tool that may write drops the kept project answers; flow-cache-clear drops them all.
	// An omitted revision means the last source this authenticated conversation actually read/wrote,
	// never the source at write time. The existing writer still compares it (and rechecks under its lock).
	// Use the bounded, expiring server store; unidentified clients keep the explicit-revision contract.
	function sourceObservationKey(ctx, args, request) {
		var http = stableServletRequest(ctx), caller = stableCaller(ctx), conversation = "", subagent = "";
		if (!http || !caller) return null;
		try { conversation = String(http.getHeader("X-Convertigo-Conversation-Id") || http.getHeader("Mcp-Session-Id") || ""); } catch (e) {}
		if (!conversation) return null;
		try { subagent = String(http.getHeader("X-Convertigo-Subagent-Run") || ""); } catch (e) {}
		var target = args.sourceFile ? "source:" + String(args.sourceFile).replace(/\\/g, "/")
			: /flow-block-code-/.test(toolName(request)) ? "block:" + String(args.block || args.name || "") + ":" + String(args.target || "backend") : "flow:" + String(args.name || args.flow || args.qname || "").split(".").pop();
		if (target === "flow:" || !args.projectDir) return null;
		// No cache generation in the key: every write (a promote, another draft) moves it, and the observation
		// was lost between two edits of the same conversation. A stale observation stays safe: the writer compares it.
		return stableEntry("source-observation", [caller, conversation, subagent, canonicalPath(new File(String(args.projectDir))), target],
			60 * 60 * 1000);
	}

	function observedSourceRevision(ctx, request, args) {
		if (!/(?:^|-)code-(?:set|patch)$/.test(toolName(request)) || args.revision || args.baseRevision || args.baseHash) return false;
		var key = sourceObservationKey(ctx, args, request), observation = key && stableRead(key);
		if (!observation || !observation.revision) return false;
		args.revision = observation.revision;
		return true;
	}

	function rememberSourceRevision(ctx, request, args, result) {
		if (!result || !result.revision) return;
		var name = toolName(request);
		// A promote answers the working revision it leaves: the conversation observed it too.
		if (!/(?:^|-)code-(?:get|set|patch|promote)$/.test(name) ||
			!(result.written === true || /-(?:get|promote)$/.test(name) && result.ok === true)) return;
		if (result.sourceFile && !args.sourceFile) args = Object.assign({}, args, {sourceFile:result.sourceFile});
		var key = sourceObservationKey(ctx, args, request);
		if (key) stableWrite(key, {revision: String(result.revision)});
	}

	function stableToolCalled(name) {
		name = String(name || "");
		if (STABLE_READ_TOOLS[name] === true) {
			return;
		}
		stableEpochCounter().incrementAndGet();
		stableClear(name === "flow-cache-clear" ? "" : "tool");
	}

	var api = {
		// Low-level host services for the private mcp.experience block. No ACE policy in this protocol helper.
		_experienceHost: function (ctx) {
			return { sharedMap: sharedMap, hash: sha256Hex, http: stableServletRequest(ctx), caller: stableCaller(ctx),
				setting: symbolValue("flow.mcp.experience") || configMcpValue(ctx, "experience") || "on",
				session: configMcpValue(ctx, "experienceSession"), engineDir: knownEngineDir(), projectDir: knownProjectDir(ctx),
				targets: loadedProjectTargets, resolveProject: resolveProjectDir };
		},
		jsonRpcResult: jsonRpcResult,
		jsonRpcError: jsonRpcError,
		libraryGuides: libraryGuides,
		libraryGuideText: libraryGuideText,
		guideAlias: guideAlias,
		guideAliasFor: guideAliasFor,
		guideHint: guideHint,
		guidePathUri: guidePathUri,
		knownGuide: knownGuide,
		guideSizeLabel: guideSizeLabel,
		withGuideSizes: withGuideSizes,
		legacyRelayTool: legacyRelayTool,
		legacyRelayName: legacyRelayName,
		legacyRelayTools: legacyRelayTools,
		legacyRelayCall: legacyRelayCall,
		subagentScopeRefusal: subagentScopeRefusal,
		_subagentCallSide: subagentCallSide,
		acceptNotification: acceptNotification,
		parseRequest: parseRequest,
		toolProfile: toolProfile,
		coreTool: coreTool,
		coreToolNames: coreToolNames,
		toolsMoreName: toolsMoreName,
		requestValue: requestValue,
		toolArguments: toolArguments,
		prepareToolArguments: prepareToolArguments,
		observedSourceRevision: observedSourceRevision,
		rememberSourceRevision: rememberSourceRevision,
		_frontendPublicBaseUrl: frontendPublicBaseUrl,
		qualifyAuthoringPath: qualifyAuthoringPath,
		qualifyAuthoringResult: qualifyAuthoringResult,
		authoringFocusAlias: authoringFocusAlias,
		authoringFocusNotFound: authoringFocusNotFound,
		phaseBudget: phaseBudget,
		withNamedFlowSource: withNamedFlowSource,
		searchWorkspace: searchWorkspace,
		registerFlowDbo: registerFlowDbo,
		_sessionReport: sessionReport,
		_accessibilityReport: accessibilityReport,
		_runAccessibilityNote: runAccessibilityNote,
		_textContent: textContent,
		syncFlowInputsDbo: syncFlowInputsDbo,
		_markFastSavedClean: markFastSavedClean,
		applyNamedFlowMutation: applyNamedFlowMutation,
		toolResponse: toolResponse,
		toolError: toolError,
		toolOutputSchema: toolOutputSchema,
		toolResult: toolResult,
		persistSourceMutationResult: persistSourceMutationResult,
		sourceStore: sourceStore,
		unsavedSources: unsavedSources,
		queueSourceNotifications: queueSourceNotifications,
		withSourceDrafts: withSourceDrafts,
		pendingStudioDrafts: pendingStudioDrafts,
		assertProjectSaveAllowed: assertProjectSaveAllowed,
		unknownProjectText: unknownProjectText,
		serverProjectNames: serverProjectNames,
		assertNoUnsavedProjectChanges: assertNoUnsavedProjectChanges,
		unsavedProjectChanges: unsavedProjectChanges,
		withProjectFlagLock: withProjectFlagLock,
		_reloadNotingProjectFlag: reloadNotingProjectFlag,
		_lockProjectFlags: lockProjectFlags,
		_studioReloadNoted: studioReloadNoted,
		_queueStudioReload: queueStudioReload,
		_studioReloadObject: studioReloadObject,
		_studioReloadFrontend: studioReloadFrontend,
		assertFlowNameFree: assertFlowNameFree,
		applySlotSigilProposal: applySlotSigilProposal,
		_relayedTruncation: relayedTruncation,
		frontendCreateSourceSpec: frontendCreateSourceSpec,
		_enrichSveltePaletteMutations: enrichSveltePaletteMutationsForArgs,
		studioRefreshFlowEngine: studioRefreshFlowEngine,
		finalizeResponse: finalizeResponse,
		guideNavigation: guideNavigation,
		boundedUnfocusedTree: boundedUnfocusedTree,
		guideDescription: guideDescription,
		sanitizeForMcp: sanitizeForMcp,
		traceJsonl: traceJsonl,
		runToolBlock: runToolBlock,
		notification: notification,
		stableLookup: stableLookup,
		stableToolLookup: stableToolLookup,
		stableKeep: stableKeep,
		stableToolCalled: stableToolCalled,
		_stableClear: stableClear,
		_stableSize: function () { return Number(stableStore().size()); },
		_normalizeConvertigoYamlObjectHeaders: normalizeConvertigoYamlObjectHeaders,
		_normalizeConvertigoFlowProjectVersion: normalizeConvertigoFlowProjectVersion
	};
	return api;
}())
