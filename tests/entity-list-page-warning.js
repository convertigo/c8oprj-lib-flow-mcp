load(new java.io.File(arguments[0], 'tests/support/guide-family.js'));
// Real engine diagnostics through the compact MCP response of each backend code operation.
var root=String(new java.io.File(arguments[0]).getCanonicalPath()),engineDir=String(arguments[1]);
var File=java.io.File,FU=Packages.org.apache.commons.io.FileUtils,checks=0;
function read(p){return String(FU.readFileToString(new File(p),'UTF-8'));}
var negative=String(java.lang.System.getenv('FLOW_MCP_EXPECT_BASELINE')||'')==='true',results=[];
function assert(v,m){checks++;if(!v)throw Error(m);}
// check() records a regression (new behaviour) or a contract (no false positive) without stopping the run.
function check(v,m,regression){checks++;results.push({name:m,passed:!!v,regression:regression!==false});print((v?'PASS ':'FAIL ')+m);}
// The temporary project sits beside the sibling libraries, as a workspace project referencing them.
var temp=java.nio.file.Files.createTempDirectory(new File(engineDir).getCanonicalFile().getParentFile().getParentFile().toPath(),'entity-page-').toFile();
FU.writeStringToFile(new File(temp,'c8oProject.yaml'),'projectName: lib_flow_sql\nprojectName: lib_flow_crud_data\nprojectName: lib_flow_entity\n','UTF-8');
var app={getDirPath:function(){return String(temp);},getSequencesList:function(){return new java.util.ArrayList();},getFlowEngine:function(){return {isEngineSourceDirty:function(){return false;},getSourceDrafts:function(){return new java.util.LinkedHashMap();}};}};
var fakeEngine={isStudioMode:function(){return false;},theApp:{databaseObjectsManager:{getOriginalProjectByName:function(){return app;},getAllProjectNamesList:function(){var l=new java.util.ArrayList();l.add('App');return l;}}}};
var mocked={java:Packages.java,org:Packages.org,com:{twinsoft:{convertigo:{engine:{Engine:fakeEngine}}}}};
var mcp=(function(Packages){return eval(read(root+'/_flow/lib/mcp.js'));})(mocked);
try {
 var __flowEngineDir=engineDir,__flowProjectDir=String(temp),engine=eval(read(engineDir+'/Engine.js'));
 function respond(tool,args,value){return mcp.toolResponse({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:tool,arguments:args}},value,{}).result.structuredContent;}
 function set(name,body){
  var code='const _flow = { sourceVersion: 2 }\n\nfunction '+name+'({ input, config, result }) {\n'+body+'\n}\n';
  var args={projectDir:String(temp),name:name,code:code},value=JSON.parse(String(engine.flowCodeSet(JSON.stringify(args))));
  assert(value.ok,'code-set compiles '+name+': '+JSON.stringify(value.error||value.diagnostics));
  return respond('code-set',args,value);
 }
 function info(out){return (out.diagnostics||[]).filter(function(d){return d.code==='FLOWSCRIPT_LIST_PAGE_UNCHECKED';});}
 var readPage = '  local.page = entity.list({ entity: "Order", checkAccess: true, options: { limit: 8 } })\n';
 var rows = '  result.items = local.page.rows';
 var message = 'Reads 8 records at most, and the answer does not say if more remain.';
 var unchecked = set('orders_list', readPage + rows);
 var found = info(unchecked);
 check(found.length === 1 && found[0].severity === 'info' && found[0].path === '/nodes/0' &&
  found[0].line === 4 && found[0].message === message && /hasMore/.test(found[0].hint), 'code-set keeps the information');
 check(!(unchecked.warnings || []).some(function (d) { return d.code === 'ENTITY_LIST_PAGE_UNCHECKED'; }), 'the legacy notice is gone');
 var omitted = set('DefaultList', readPage.replace('options: { limit: 8 }', 'options: {}') + rows);
 check(info(omitted)[0].message === 'Reads one page of records, as no limit is written, and the answer does not say if more remain.',
  'an omitted limit uses the contract, with no guessed page size');
 var guard = '  if (local.page.hasMore) {\n    throw { code: "TOO_MANY_ROWS", message: "Narrow the filter", status: 413 }\n  }\n';
 check(info(set('CheckedList', readPage + guard + rows)).length === 0, 'a hasMore check is enough', false);
 check(info(set('PagedList', readPage.replace('limit: 8', 'limit: 8, offset: input.offset || 0') + rows)).length === 0, 'an explicit offset pages', false);
 check(info(set('TotalList', readPage + rows + '\n  result.total = local.page.total')).length === 0, 'returning total exposes the page', false);
 check(info(set('ResultPage', readPage + '  return local.page')).length === 0, 'the whole page returned keeps hasMore', false);
 check(info(set('CountOnly', readPage + '  result.n = local.page.rows.length')).length === 0, 'a count retains its existing diagnostic', false);
 check(info(set('Lookup', readPage.replace('limit: 8', 'limit: 1') + rows)).length === 0, 'a single row lookup stays silent', false);

 function call(method,args){return JSON.parse(String(engine[method](JSON.stringify(args))));}
 var args = { projectDir: String(temp), name: 'CheckedList' };
 var draft = call('flowCodeGet', args);
 var patch = Object.assign({}, args, { revision: draft.revision, edits: [{ oldText: guard, newText: '' }] });
 var patched = call('flowCodePatch', patch);
 check(patched.ok && info(respond('code-patch', patch, patched))[0].message === message, 'code-patch keeps the same information');
 var checkArgs = { projectDir: String(temp), name: 'orders_list' };
 var checked = call('flowCodeCheck', checkArgs);
 check(checked.ok && info(respond('code-check', checkArgs, checked))[0].message === message, 'code-check keeps the same information');
 var promote = Object.assign({}, checkArgs, { revision: checked.revision });
 var saved = call('flowCodePromote', promote);
 check(saved.ok && info(respond('code-promote', promote, saved))[0].message === message, 'code-promote keeps the information when synchronizing the saved source');
 var mixed = Object.assign({}, checkArgs, { code: draft.code.replace(guard, '  result.tag = input.tag\n'), maxDiagnostics: 1 });
 var limited = respond('code-check', mixed, call('flowCodeCheck', mixed));
 check(limited.ok && limited.diagnostics.length === 1 && limited.diagnostics[0].severity === 'warning' &&
  limited.diagnosticCount > 1 && limited.hasMore, 'warnings take precedence within the MCP display limit');
 var refused=respond('code-set',{projectDir:String(temp),name:'Broken',code:'x'},{ok:false,error:{code:'FLOWSCRIPT_PARSE_FAILED',message:'x'}});
 check(info(refused).length===0,'a refused source is not linted',false);
 // The guide teaches the same contract the warning names.
 var guide=guideFamily(root,'entities');
 check(/## Lists: filters and pages/.test(guide)&&/FLOWSCRIPT_LIST_PAGE_UNCHECKED/.test(guide)&&/ENTITY_LIST_INCOMPLETE/.test(guide)&&/\bpage\.hasMore/.test(guide)&&/nextOffset/.test(guide),'guide documents the information and runtime warning');
 check(/\{field: value\}/.test(guide)&&/relations\s+included/.test(guide),'guide documents the short filter form on relations');
 check(/return \{ scope: \{ requesterId: input\.request\.user \} \}/.test(guide)&&/actorProvider/.test(guide)&&/ENTITY_RELATION_LABELS_OMITTED/.test(guide),'guide shows the role scope, the actor provider and omitted relation labels');
 // C1, C2, C4 of the 05/11 review: neutral refusals, writes that do not touch the relation, absent filter values.
 check(guide.indexOf('A create or update that neither sets nor changes such a relation does not read its target and succeeds; any write that sets or changes it, including to null, is refused.')>=0,'guide states which writes need a refused relation target');
 check(guide.indexOf('A create also sets it when a default, an auto rule, the policy scope or the Possédé owner fills it.')>=0,'guide states that server-filled values set the relation');
 check(/Relation non autorisée\."\s+naming only `details\.field`/.test(guide)&&/a 404 still fails the read/.test(guide),'guide states the neutral relation refusal');
 check(/an absent value is\s+`ENTITY_FILTER_INVALID`/.test(guide),'guide states that an absent filter value is an error');
 // An empty filter object is refused at run time: code-set says so where the filter is written (21/11, L36F).
 function empty(out){return (out.warnings||[]).filter(function(w){return w.code==='ENTITY_FILTER_EMPTY';});}
 var literal=empty(set('EmptyFilter','  result.page = entity.list({ entity: "Ticket", checkAccess: true, options: { filter: {}, limit: 20 } })'));
 check(literal.length===1&&literal[0].line===4&&/leave filter out or pass null/.test(literal[0].hint),'an empty filter object is warned at code-set');
 check(empty(set('FallbackFilter','  result.page = entity.exportCsv({ entity: "Ticket", options: { filter: input.status ? { status: input.status } : {} } })')).length===1,'an empty object as the fallback of a filter is warned');
 var fixed=set('NullFilter','  result.page = entity.list({ entity: "Ticket", checkAccess: true, options: { filter: input.status ? { status: input.status } : null, limit: 20 } })');
 check(empty(fixed).length===0&&empty(set('EmptyGroup','  result.page = entity.list({ entity: "Ticket", options: { filter: { and: [] } } })')).length===0,'null and an empty group are not warned',false);
 check(/For no filter, leave `filter` out or pass `null`/.test(guide)&&/ENTITY_FILTER_EMPTY/.test(guide),'guide gives the form of no filter and names the warning');
 var failed=results.filter(function(r){return !r.passed;}),regressions=results.filter(function(r){return r.regression;});
 var passed=negative?failed.length===regressions.length&&failed.every(function(r){return r.regression;}):failed.length===0;
 print(JSON.stringify({passed:passed,baseline:negative,checks:checks,regressionChecks:regressions.length,failures:failed.map(function(r){return r.name;})}));
 if(!passed)throw Error('entity-list-page-warning failed');
 print('entity-list-page-warning OK ('+checks+' checks)');
} finally {FU.deleteDirectory(temp);}
