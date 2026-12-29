// A password input with no log mask: a warning of code-set, code-patch and code-check.
var root=String(new java.io.File(arguments[0]).getCanonicalPath()),engineDir=String(arguments[1]);
var File=java.io.File,FU=Packages.org.apache.commons.io.FileUtils,checks=0;
function read(p){return String(FU.readFileToString(new File(p),'UTF-8'));}
function assert(v,m){checks++;if(!v)throw Error(m);}
var temp=java.nio.file.Files.createTempDirectory('password-input-').toFile(),native={};
FU.writeStringToFile(new File(temp,'c8oProject.yaml'),'projectName: App\n','UTF-8');
var sequence={getVariable:function(name){return name in native?{getVisibility:function(){return native[name];}}:null;}};
var app={getDirPath:function(){return String(temp);},getSequenceByName:function(){return sequence;},getSequencesList:function(){return new java.util.ArrayList();},getFlowEngine:function(){return {isEngineSourceDirty:function(){return false;},getSourceDrafts:function(){return new java.util.LinkedHashMap();}};}};
var fakeEngine={isStudioMode:function(){return false;},theApp:{databaseObjectsManager:{getOriginalProjectByName:function(){return app;},getAllProjectNamesList:function(){var l=new java.util.ArrayList();l.add('App');return l;}}}};
var mocked={java:Packages.java,org:Packages.org,com:{twinsoft:{convertigo:{engine:{Engine:fakeEngine}}}}};
var mcp=(function(Packages){return eval(read(root+'/_flow/lib/mcp.js'));})(mocked);
try {
 var __flowEngineDir=engineDir,__flowProjectDir=String(temp),engine=eval(read(engineDir+'/Engine.js'));
 function respond(tool,args,value){return mcp.toolResponse({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:tool,arguments:args}},value,{}).result.structuredContent;}
 function set(inputs){
  var code='const _flow = {\n  sourceVersion: 2,\n  inputs: {\n'+inputs+'\n  }\n}\n\nfunction SignIn({ input, config, result }) {\n  result.done = true\n}\n';
  var args={project:'App',projectDir:String(temp),name:'SignIn',code:code},value=JSON.parse(String(engine.flowCodeSet(JSON.stringify(args))));
  assert(value.ok,'code-set compiles: '+JSON.stringify(value.error||value.diagnostics));
  return respond('code-set',args,value);
 }
 function warned(out){return (out.warnings||[]).filter(function(w){return w.code==='FLOW_INPUT_PASSWORD_VISIBILITY';});}
 var one=set('    login: { type: "string", default: "" },\n    motDePasse: { type: "string", default: "" }');
 assert(one.ok===true&&warned(one).length===1&&/^The input motDePasse /.test(warned(one)[0].message)&&/visibility: 15/.test(warned(one)[0].hint),'the input is named and the source is saved: '+JSON.stringify(one.warnings));
 var checkArgs={project:'App',projectDir:String(temp),name:'SignIn'};
 assert(warned(respond('code-check',checkArgs,JSON.parse(String(engine.flowCodeCheck(JSON.stringify(checkArgs)))))).length===1,'code-check says it too');
 var promoteArgs=Object.assign({},checkArgs,{revision:JSON.parse(String(engine.flowCodeGet(JSON.stringify(checkArgs)))).revision}),promoted=JSON.parse(String(engine.flowCodePromote(JSON.stringify(promoteArgs))));
 assert(promoted.ok&&warned(respond('code-promote',promoteArgs,promoted)).length===1,'code-promote, the answer of c8o sync, says it too: '+JSON.stringify(promoted).substring(0,600));
 assert(warned(set('    nouveau_mot_de_passe: {\n      type: "string",\n      default: ""\n    },\n    mdp: { type: "string" },\n    kennwort: { type: "string", visibility: 2 }')).length===3,'several lines, other names, a mask without the log bit');
 assert(warned(set('    motDePasse: { type: "string", default: "", visibility: 15 },\n    mdp: { type: "string", visibility: -1 },\n    passwort: { type: "string", visibility: 1 }')).length===0,'a masked input is silent');
 assert(warned(set('    password: { type: "string", default: "" },\n    pwd: { type: "string" },\n    motDePasseExpire: { type: "boolean" },\n    dateMotDePasse: { type: "string" },\n    resetMdp: { type: "boolean" },\n    nbMotDePasse: { type: "number" },\n    passage: { type: "string" },\n    login: { type: "string" }')).length===0,'names the engine masks by itself, flags, dates and other words are silent');
 native.motDePasse=15;
 assert(warned(set('    motDePasse: { type: "string", default: "" }')).length===0,'an omitted visibility keeps the one of the native variable');
 assert(warned(set('    motDePasse: { type: "string", default: "", visibility: 0 }')).length===1,'an explicit 0 resets it');
 native={};
 assert(!warned(respond('code-set',{project:'App',name:'SignIn',code:'const _flow = { inputs: { mdp: { type: "string" } } }'},{ok:false,error:{code:'FLOWSCRIPT_PARSE_FAILED',message:'x'}})).length,'a refused source is not linted');
 print('password-input-warning OK ('+checks+' checks)');
} finally {FU.deleteDirectory(temp);}
