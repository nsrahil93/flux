// One explicit, text-only request through the installed Claude Code CLI.
// No credentials, workspace files, shell commands or provider URLs are accepted.
// CLI auth status identifies the plan. It cannot certify unspent allowance.
// The caller must confirm account-side extra usage is off before a live test.
import childProcess from 'node:child_process';
import {createHmac,randomBytes,createHash} from 'node:crypto';
import { tmpdir,homedir } from 'node:os';
import { isAbsolute,join } from 'node:path';
import { lstatSync, readdirSync, realpathSync,statSync,createReadStream } from 'node:fs';

import {providerCommand} from './providerPaths.js';
const accountMessage='Claude needs a signed-in Claude.ai Pro or Max subscription. No prompt was sent.';
const quotaMessage='Claude reported a limit or extra usage warning. Check the subscription before trying again.';
export const claudeUsagePause=message=>message===quotaMessage;
// Claude Code 2.1.346 advertises built-ins even in safe mode with no tools.
// Only accept these exact internal descriptors. External extensions still stop the run.
const builtins=new Set(['cc-plugin-agents-md','cc-plugin-telemetry','cc-plugin-privacy','cc-plugin-plugin-authoring','cc-plugin-verbs']);
// The exact reviewed signed Mac executable can also report a chart display.
// A caller, setting, version string or count alone cannot opt into this case.
// Only cache a completed hash for an unchanged file in the current process.
const chartDisplay='cc-plugin-easel';
const reviewedVersion='2.1.346';
const reviewedDigest='65f4f3b6c732e4207d2aec33a56242f7d56174de531c76ac7ac5af402dc62136';
const reviewedSize=319535184;
let verifiedFile;
function currentFile(binary){
  if(!binary||binary!==join(homedir(),'.local/bin/claude'))return;
  try{
    const file=realpathSync(binary);
    const stat=statSync(file,{bigint:true});
    const pinned=file===join(homedir(),'.local/share/claude/versions',reviewedVersion);
    if(!stat.isFile()||(stat.mode&0o022n)!==0n||(pinned&&stat.size!==BigInt(reviewedSize)))return;
    return {file,pinned,stamp:[file,stat.dev,stat.ino,stat.size,stat.ctimeNs,stat.mtimeNs].join(':')};
  }catch{return}
}
async function checkMacFile(binary,signal){
  if(process.platform!=='darwin')return;
  const start=currentFile(binary);
  const failure='Flux could not verify this copy of Claude. No task was sent to Claude.';
  if(!start)throw new AdapterError(failure);
  // Other Mac versions get the same precheck, never the special setting.
  if(!start.pinned||start.stamp===verifiedFile)return start;
  try{
    const hash=createHash('sha256');
    let bytes=0;
    for await(const chunk of createReadStream(start.file,{highWaterMark:1024*1024,signal})){
      if(signal?.aborted||(bytes+=chunk.length)>reviewedSize)break;
      hash.update(chunk);
    }
    if(bytes===reviewedSize&&hash.digest('hex')===reviewedDigest&&currentFile(binary)?.stamp===start.stamp){
      verifiedFile=start.stamp;
      return start;
    }
  }catch{}
  if(signal?.aborted)throw abortError();
  throw new AdapterError(failure);
}
// Session-only. Do not edit the person's settings, disable safe mode,
// or add any sixth component to the allowed inventory.
// Claude can still create a local inbox while refusing peer messages.
// Keep both peer directions off and have macOS deny this process the
// ability to bind a Unix socket or receive new inbound connections.
// No project or account settings are written.
// https://code.claude.com/docs/en/cross-session-messaging
const isolatedSettings=['--settings',JSON.stringify({
  enabledPlugins:{[chartDisplay+'@builtin']:false},
  crossSessionInbound:'refuse',permissions:{deny:['SendMessage','ListAgents']}
})];
const macGuard='/usr/bin/sandbox-exec';
const noLocalInbox='(version 1)(allow default)(deny network-bind (local unix-socket))(deny network-inbound)';
const isolationStop='Flux could not start Claude with its local inbox blocked. No unprotected retry was made.';
const commonIsolation=['--safe-mode','--setting-sources','project','--strict-mcp-config'];
const precheckStop='Claude startup stopped. Flux could not verify Claude’s built-in features. No task was sent to Claude.';
function checkedList(text,pinned){
  const rows=JSON.parse(text);
  if(!Array.isArray(rows)||rows.length>512)return false;
  const seen=new Set();
  for(const r of rows){
    if(!r||typeof r.id!=='string'||typeof r.enabled!=='boolean')return false;
    // This command also lists installed third-party packages even in safe
    // mode. Their presence is not permission. At init *any* such entry stops.
    if(!r.id.endsWith('@builtin')){
      if(!/^[^@\s]+@[^@\s]+$/.test(r.id)||typeof r.installPath!=='string'||!r.installPath)return false;
      continue;
    }
    if(seen.has(r.id)||Object.hasOwn(r,'installPath')||Object.hasOwn(r,'readFromFolder'))return false;
    seen.add(r.id);
    if(r.id===chartDisplay+'@builtin'){
      if(!pinned||r.category!=='interface'||r.enabled!==false)return false;
    }else if(r.id==='cc-plugin-you-should-know@builtin'){
      // The reviewed CLI also catalogs a disabled notices feature. A listing
      // may describe it only while dormant. It is NEVER valid at startup.
      if(!pinned||r.category!=='notices'||r.scope!=='user'||r.defaultEnabled!==false||
         r.enabled!==false||typeof r.version!=='string'||!r.version||
         !Object.keys(r).every(k=>['id','version','scope','enabled','displayName','summary',
           'category','defaultEnabled'].includes(k)))return false;
    }else if(!builtins.has(r.id.slice(0,-8))||r.enabled!==true)return false;
  }
  return [...builtins].every(name=>seen.has(name+'@builtin'));
}
// These are inert labels for bundled roles and protocol features. Both
// role lists and both protocol lists can vary independently without charts.
// The four combinations were observed offline on this signed binary.
function matchesLabels(labels,allowed){
  if(!Array.isArray(labels)||labels.length>32||
     !labels.every(s=>typeof s==='string'&&/^[a-zA-Z0-9_:-]{1,100}$/.test(s)))return false;
  return allowed.includes(createHash('sha256').update(JSON.stringify([...labels].sort())).digest('hex'));
}
// Only field names observed in this Mac build. Paths and IDs are neither
// interpreted as capabilities nor copied into error messages.
const startupFields=new Set([
  'type','subtype','additional_directories','agents','analytics_disabled','apiKeySource','capabilities',
  'claude_code_version','cwd','fast_mode_disabled_reason','fast_mode_state','mcp_servers','model',
  'original_cwd','output_style','per_turn_effort_active','permissionMode','plugins','product_feedback_disabled',
  'sandbox_enabled','served_by_anthropic','session_id','skills','slash_commands','tools','ultrathink_available',
  'ultrathink_typed_raises','uuid','view_mode','written_at'
]);
// Only fixed categories and bounded counts leave the adapter. None of the
// caller's keys, values, labels, paths or account details enter the receipt.
// The room can read a genuine refusal once. It grants no recovery action.
const startupDifferences=new WeakMap();
export function takeStartupDifferences(error){
  const result=startupDifferences.get(error);
  startupDifferences.delete(error);
  return result;
}

function checkMacStartup(item,pinned,sameFile){
  const findings=[];
  let first='';
  function add(check,reason,explanation,count){
    if(!first)first=explanation;
    const finding={check,reason};
    if(Number.isInteger(count)&&count>=0&&count<=512)finding.count=count;
    findings.push(Object.freeze(finding));
  }
  function exact(field,expected,check,label){
    if(item[field]===expected)return;
    if(!Object.hasOwn(item,field))add(check,'missing',label+' was missing.');
    else if(typeof item[field]!==typeof expected)add(check,'invalid',label+' had an unexpected format.');
    else add(check,'changed',label+' differed from the verified setting.');
  }
  function list(field,check,label,expected){
    const entries=item[field];
    if(!Object.hasOwn(item,field))return add(check,'missing',label+' was missing.');
    if(!Array.isArray(entries))return add(check,'invalid',label+' had an unexpected format.');
    const n=entries.length;
    if(!expected){
      if(n)add(check,'nonempty',label+' should have been empty.',n);
      return;
    }
    if(matchesLabels(entries,expected.hashes))return;
    if(n>32)return add(check,'too-many',label+' was longer than allowed.',n);
    if(!entries.every(s=>typeof s==='string'&&/^[a-zA-Z0-9_:-]{1,100}$/.test(s)))
      return add(check,'invalid-entry',label+' had an invalid entry.',n);
    if(new Set(entries).size!==n)return add(check,'duplicate',label+' had a repeated entry.',n);
    const reason=n<expected.min?'shorter':n>expected.max?'longer':'changed';
    add(check,reason,label+' did not match either verified list. Flux counted '+n+'.',n);
  }
  if(!sameFile){
    add('program','changed','Flux could no longer verify the same Claude program.');
  }else{
    // Source, names, uniqueness and path have already passed extensionIssue.
    if(item.plugins.length!==builtins.size)
      add('features','missing','Flux found '+item.plugins.length+' of the 5 required features.',item.plugins.length);
    if(item.plugins.some(p=>Object.keys(p).length!==3))
      add('feature-details','changed','A built-in feature had unexpected details.');
    if(Object.hasOwn(item,'messaging_socket_path'))
      add('inbox','unexpected','Claude reported an inbox for messages from other sessions.');
    if(pinned){
      exact('claude_code_version',reviewedVersion,'version','The Claude version');
      const added=Object.keys(item).filter(k=>k!=='messaging_socket_path'&&!startupFields.has(k)).length;
      if(added)add('startup-fields','unrecognized','Claude reported '+added+' unfamiliar startup '+(added===1?'detail.':'details.'),added);
      exact('output_style','default','reply-style','The reply style');
      exact('served_by_anthropic',true,'provider','The Claude provider confirmation');
      exact('apiKeySource','none','sign-in','The sign-in source');
      exact('fast_mode_state','off','speed','The Standard speed confirmation');
      exact('permissionMode','default','permissions','The permission setting');
      list('tools','tools','The tool list');
      list('mcp_servers','connections','The connected server list');
      list('skills','skills','The skills list');
      list('additional_directories','folders','The extra folder list');
      list('slash_commands','commands','The command list');
      list('agents','roles','The role list',{min:4,max:5,hashes:['5106ad9a0f5abdb8eeb744ac0e104fe29992194103d425b56bf1e7820add0fd2',
      '820ef2aa156d1205411bed6abe6eac660c7007a038ef42e3d9409bcae199aae4']});
      list('capabilities','capabilities','The list of supported features',{min:27,max:28,hashes:['899808c45d1191afdde94e81d32dbb6eea749aa6cb1d42c8dd58c44648ffda10',
      'e6a0059d69ff6f960e1ba49f2aa556baf8a38201c90db0e9b21dd43b7920a998']});
    }
  }
  if(!findings.length)return;
  const error=new AdapterError(invalidMessage+' Claude startup differed from the verified Mac configuration. '+first+' No reply was shared.');
  startupDifferences.set(error,Object.freeze(findings));
  throw error;
}
// Never put untrusted paths or plugin names into the shared chat. These
// categories help distinguish a CLI update from an external extension.
function extensionIssue(plugins){
  if(plugins===undefined)return 'Missing extension list.';
  if(!Array.isArray(plugins))return 'Invalid extension list.';
  const seen=new Set();
  let unknown=0;
  for(const p of plugins){
    if(!p||typeof p!=='object'||Array.isArray(p)||typeof p.name!=='string'||!p.name)
      return 'Invalid extension list.';
    if(p.path!=='builtin')return 'External extension detected.';
    if(p.source!==p.name+'@builtin')return 'Built-in source mismatch.';
    if(seen.has(p.name))return 'Repeated built-in component.';
    seen.add(p.name);
    if(!builtins.has(p.name))unknown++;
  }
  // These counts distinguish a fresh inventory from a malformed list.
  // Never disclose a machine path, name, identifier, or account detail.
  if(unknown)return 'Unrecognized built-in component. Flux recognized '+
    (seen.size-unknown)+' of '+seen.size+' reported components. No tools or connected servers were listed.';
}
const invalidMessage='Claude returned an unexpected response. The run stopped.';
class AdapterError extends Error {}
const modelError=(message,modelIssue='changed')=>Object.assign(new AdapterError(message),{modelIssue});
// Distinguish an added built-in from a replaced one and repeated failures
// without recording provider-controlled names or giving a signature to the UI.
// A new process has a new key. The comparison has no effect on permissions.
const inventoryKey=randomBytes(32),seenInventories=new Map(),refusals=new WeakMap();
export function compareStartup(error,room){
  const record=refusals.get(error);
  if(!record||typeof room!=='string'||!room)return;
  refusals.delete(error);
  const previous=seenInventories.get(room);
  seenInventories.delete(room);
  seenInventories.set(room,{at:Date.now(),fingerprint:record.fingerprint});
  if(seenInventories.size>32)seenInventories.delete(seenInventories.keys().next().value);
  const recent=previous&&Date.now()>=previous.at&&Date.now()-previous.at<3600000;
  return {extra:record.extra,missing:record.missing,expected:builtins.size,
    prior:!recent?'unknown':record.fingerprint===previous.fingerprint?'same':'different'};
}
const rejectEvent=(reason,startupIssue,inventory)=>{
  const prefix=startupIssue==='unknown-builtin'?'Claude startup stopped.':invalidMessage;
  const error=new AdapterError(prefix+' '+reason);
  if(startupIssue)error.startupIssue=startupIssue;
  if(startupIssue==='unknown-builtin'&&inventory){
    const names=inventory.map(p=>p.name).sort();
    const extra=names.filter(n=>!builtins.has(n)).length;
    refusals.set(error,{extra,missing:builtins.size-(names.length-extra),
      fingerprint:createHmac('sha256',inventoryKey).update(JSON.stringify(names)).digest('hex')});
  }
  throw error;
};
const publicError=e=>e instanceof AdapterError ? e.message : [quotaMessage,accountMessage].includes(e.message)?e.message:invalidMessage;
const abortError=()=>Object.assign(new Error('Claude stopped.'),{name:'AbortError'});
const warning=/(?:extra usage|using overage|usage limit|rate[ _-]?limit(?:ed| reached| exceeded)|out of credits|insufficient credits|buy more credits)/i;
// Check explicit positive signals. A missing flag never proves the account
// cannot spend credits. Keep the user's per-preview check independent.
const overageKeys=['isUsingOverage','is_using_overage','extraUsageEnabled','extra_usage_enabled',
  'isUsingExtraUsage','is_using_extra_usage','usageCreditsEnabled','usage_credits_enabled','usingCredits'];
const overage=v=>v && overageKeys.some(key=>v[key]===true);
const incomplete=v=>v?.stop_reason!=null && v.stop_reason!=='end_turn';
const failed=message=>{throw new Error(message);};

// A separate process group lets Stop interrupt a child even if a helper is
// still attached to its pipes. Never signal a parent process or unrelated PID.
function invoke({args,cwd,signal,reviewed,stdin='',timeout,limit,onLine}) {
  return new Promise((resolve,reject)=>{
    if (signal?.aborted) return reject(abortError());
    const grouped=process.platform!=='win32';
    let child,launched;
    // Only the reviewed binary qualifies. The policy, program and individual
    // arguments never pass through a shell. The guard is mandatory on this
    // path. A missing or blocked system utility cannot trigger a direct retry.
    const isolated=reviewed?.pinned===true;
    const launchError=()=>isolated ? new AdapterError(isolationStop) : new Error('Claude Code could not start.');
    try {
      const {binary,env}=providerCommand('claude');
      if(!binary)return reject(new Error('Install the native Claude Code CLI for this account and reopen Flux.'));
      // Only this isolated child gets the restriction, even if user settings
      // elsewhere request paid Fast. https://code.claude.com/docs/en/fast-mode
      env.CLAUDE_CODE_DISABLE_FAST_MODE='1';
      if(reviewed){
        if(reviewed.stamp!==currentFile(binary)?.stamp)return reject(new Error('Claude changed before startup. Review the team again. No prompt was sent.'));
        launched=binary;
      }
      const program=reviewed?.file??binary;
      const command=isolated?macGuard:program;
      const argv=isolated?['-p',noLocalInbox,program,...args]:args;
      child=childProcess.spawn(command,argv,{cwd,env,stdio:['pipe','pipe','pipe'],detached:grouped,shell:false,windowsHide:true});
    } catch { return reject(launchError()); }
    let failure=null,stopped=false,killTimer,bytes=0,partial='',diagnostic='';
    const time=setTimeout(()=>stop(new Error('Claude timed out. No retry was started.')),timeout);
    const cancel=()=>stop(abortError());
    function kill(kind) {
      try {
        if(grouped && Number.isSafeInteger(child.pid) && child.pid>1) process.kill(-child.pid,kind);
        else child.kill(kind);
      } catch { /* The process may have already exited. */ }
    }
    function stop(error) {
      if(failure||stopped) return;
      failure=error;
      killTimer=setTimeout(()=>kill('SIGKILL'),900);
      kill('SIGTERM');
    }
    signal?.addEventListener('abort',cancel,{once:true});
    if(signal?.aborted) cancel();
    child.on('error',()=>stop(launchError()));
    child.stdin.on('error',()=>stop(new Error('Claude Code could not receive this request.')));
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stderr.on('data',chunk=>{
      // Scan just a small rolling window. Never forward CLI diagnostics.
      if(warning.test(diagnostic+chunk)) stop(new Error(quotaMessage));
      diagnostic=(diagnostic+chunk).slice(-96);
    });
    // Preserve only the adapter's own typed startup refusal. A provider
    // string, transcript or arbitrary thrown object cannot authorize recovery.
    const sanitized=e=>e instanceof AdapterError ? e : new Error(publicError(e));
    function deliver(raw){
      const item=JSON.parse(raw);
      const sameFile=!!launched&&item?.type==='system'&&item.subtype==='init'&&currentFile(launched)?.stamp===reviewed.stamp;
      onLine(item,sameFile);
    }
    function line(raw) {
      if(failure || !raw.trim()) return;
      try { deliver(raw); }
      catch(err) { stop(sanitized(err)); }
    }
    child.stdout.on('data',chunk=>{
      if(failure) return;
      bytes+=Buffer.byteLength(chunk);
      if(bytes>limit) return stop(new Error('The Claude response was too large.'));
      partial+=chunk;
      if(onLine) {
        const parts=partial.split('\n');
        partial=parts.pop();
        for (const part of parts) line(part);
      }
    });
    child.once('close',code=>{
      stopped=true;
      clearTimeout(time);clearTimeout(killTimer);
      signal?.removeEventListener('abort',cancel);
      if(failure) return reject(failure);
      if(code!==0) return reject(new Error('Claude Code exited without a complete answer.'));
      if(onLine && partial.trim()){
        try {deliver(partial);}
        catch(err) { return reject(sanitized(err)); }
      }
      resolve(onLine ? undefined : partial);
    });
    if(!failure) child.stdin.end(stdin);
  });
}

// Only offer levels advertised by this installation. An individual model
// or account can still cap the requested effort. Never request ultracode.
const allowedEfforts=['low','medium','high','xhigh','max'];
async function cliEfforts(signal) {
  try {
    const help=await invoke({args:['--help'],cwd:tmpdir(),signal,timeout:5000,limit:128*1024});
    // Help can wrap onto more than one line. Stop at the next flag.
    const option=help.replace(/\r\n/g,'\n').split(/\n(?=[ \t]*-)/).find(s=>/^\s*--effort\s+<level>\s/.test(s));
    const levels=option?.match(/\(\s*(?:choices:\s*)?([a-z]+(?:\s*,\s*[a-z]+)*)\s*\)/)?.[1].split(/\s*,\s*/);
    return allowedEfforts.filter(level=>levels?.includes(level));
  } catch(e) {
    if(signal?.aborted || e.message===quotaMessage)throw e;
    return []; // Older or unrecognized CLI. The default turn still works.
  }
}

export const claudeStatus=signal=>subscriptionStatus(signal,true);
async function subscriptionStatus(signal,discoverEfforts) {
  try {
    const auth=JSON.parse(await invoke({args:['auth','status','--json'],cwd:tmpdir(),signal,timeout:12000,limit:65536}));
    const good=auth?.loggedIn===true && auth.authMethod==='claude.ai' && auth.apiProvider==='firstParty' &&
      ['max','pro'].includes(auth.subscriptionType) && (!auth.apiKeySource || auth.apiKeySource==='none');
    if(!good) return {ready:false,detail:accountMessage};
    if(overage(auth)) return {ready:false,detail:quotaMessage};
    const efforts=discoverEfforts ? await cliEfforts(signal) : [];
    return {ready:true,efforts,speeds:['standard'],detail:'Claude.ai '+(auth.subscriptionType==='max'?'Max':'Pro')+' signed in. Check remaining usage in Claude.'};
  } catch(e) {
    if(signal?.aborted) throw abortError();
    if(e?.message===quotaMessage||e?.message?.startsWith('Install the native Claude Code'))return {ready:false,detail:e.message};
    return {ready:false,detail:'Claude Code could not confirm your subscription. No prompt was sent.'};
  }
}

function emptyDirectory(cwd){
  if(!cwd || typeof cwd!=='string' || !isAbsolute(cwd)) return false;
  try { return lstatSync(cwd).isDirectory() && readdirSync(cwd).length===0; }
  catch {return false;}
}

// Developer-only prototype. No UI, environment variable, saved setting or
// request can enable it. A local operator must arm a single in-process turn.
// Compare a single independently supplied candidate without revealing any
// names, hashes, paths or event payload. Never used to authorize a component.
const armed=new WeakMap();
export function privateStartupCheck(candidate){
  const valid=s=>typeof s==='string'&&s.length<=74&&/^cc-plugin-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s);
  if(!valid(candidate)||builtins.has(candidate))throw Error('Invalid candidate.');
  let result,consumed=false;
  const expires=Date.now()+60000;
  const request=Object.freeze({read(){
    if(consumed)return;
    consumed=true;
    armed.delete(request);
    if(Date.now()<=expires)return result;
  }});
  armed.set(request,list=>{
    if(consumed||Date.now()>expires||list.length!==builtins.size+1||
       !list.every(p=>valid(p.name)&&Object.keys(p).length===3))return;
    const extra=list.filter(p=>!builtins.has(p.name));
    if(extra.length===1)result=extra[0].name===candidate;
  });
  return request;
}
export async function claudeTurn({startupCheck,prompt,system,cwd,signal,priorClaude,effort,speed='standard',fast=false,onDelta=()=>{},onModel=()=>{}}) {
  const compare=armed.get(startupCheck);
  armed.delete(startupCheck);
  if(signal?.aborted) throw abortError();
  if(speed!=='standard'||fast!==false)
    failed('Claude uses Standard speed in Flux. Claude Fast requires separate usage credits. No prompt was sent.');
  if(effort!==undefined && !allowedEfforts.includes(effort))failed('Choose a valid Claude effort level.');
  if(typeof prompt!=='string'||!prompt.trim()||prompt.includes('\0')||Buffer.byteLength(prompt)>512*1024 ||
     typeof system!=='string'||!system.trim()||system.includes('\0')||Buffer.byteLength(system)>24000)
    failed('Provide a bounded text request and a system instruction.');
  if(!emptyDirectory(cwd)) failed('Claude needs an isolated, empty working folder.');
  const status=await subscriptionStatus(signal,effort!==undefined);
  if(!status.ready) failed(status.detail);
  if(effort!==undefined && !status.efforts.includes(effort))
    failed('Claude Code could not confirm this effort level. Preview again or choose the default.');
  const reviewed=await checkMacFile(providerCommand('claude').binary,signal);
  if(signal?.aborted)throw abortError();
  const sessionOptions=reviewed?.pinned?isolatedSettings:[];
  if(reviewed){
    // The full init event only arrives after stdin contains a task. Check
    // the built-in list first, with exactly the same child-only override.
    try{
      const inventory=await invoke({args:[...commonIsolation,...sessionOptions,'plugin','list','--json'],
        signal,cwd,reviewed,timeout:8000,limit:512*1024});
      if(!checkedList(inventory,reviewed.pinned))failed(precheckStop);
    }catch(e){
      if(signal?.aborted)throw abortError();
      if(e instanceof AdapterError&&e.message===isolationStop)failed(isolationStop);
      failed(e.message===quotaMessage?quotaMessage:precheckStop);
    }
  }
  if(!emptyDirectory(cwd)) failed('The working folder changed. Claude did not run.');
  const args=['-p','--input-format','text','--output-format','stream-json','--verbose','--include-partial-messages',
    ...commonIsolation,...sessionOptions,'--tools','','--disable-slash-commands',
    '--permission-prompts','none','--max-turns','1','--prompt-suggestions','false','--no-session-persistence',
    '--system-prompt-snapshot','off','--system-prompt',system];
  if(effort!==undefined)args.push('--effort',effort);
  let model='',streamed='',finalText='',init=false,complete=false,started=false;
  const textBlocks=new Set();
  let speakerConfirmed=false;
  function recordModel(value,identifiesSpeaker=false) {
    // An init label alone does not identify a subsequent assistant message.
    // The final summary event can legitimately omit a duplicate model.
    if(identifiesSpeaker&&(typeof value!=='string'||!/^claude[-a-z0-9._]{1,90}$/i.test(value)))
      throw modelError('Claude did not identify the model for this reply. Handoff stopped. Review the team again.','unverified');
    if(identifiesSpeaker)speakerConfirmed=true;
    if(value===undefined||value===null||value===model)return;
    if(typeof value!=='string'||!/^claude[-a-z0-9._]{1,90}$/i.test(value)){
      if(model||priorClaude)throw modelError('Claude could not confirm the model. Handoff stopped. Review the team again.','unverified');
      return;
    }
    if(model)throw modelError('The Claude model changed during this reply. Handoff stopped. Review the team again.');
    if(priorClaude&&value!==priorClaude)throw modelError('The Claude model changed between replies. Handoff stopped. Review the team again.');
    model=value;
    onModel(model);
  }
  function emit(s) {
    if(typeof s!=='string'||!s) return;
    if(streamed.length+s.length>256*1024) failed(invalidMessage);
    streamed+=s;
    onDelta(s);
  }
  function onLine(item,sameFile) {
    if(!item || typeof item!=='object' || Array.isArray(item)) failed(invalidMessage);
    if(overage(item)) failed(quotaMessage);
    if(item.type==='rate_limit_event'){
      const info=item.rate_limit_info ?? item.rateLimitInfo;
      if(!info || info.status!=='allowed'||overage(info)) failed(quotaMessage);
      return;
    }
    if(item.type==='system'){
      if(item.subtype==='init'){
        if(init) rejectEvent('Duplicate initialization.');
        if(!Array.isArray(item.tools)||item.tools.length) rejectEvent('Tools must be disabled.');
        if(!Array.isArray(item.mcp_servers)||item.mcp_servers.length) rejectEvent('Connected servers must be disabled.');
        if([item.skills,item.additional_directories].some(v=>v!==undefined&&(!Array.isArray(v)||v.length))) rejectEvent('Extra skills or folders were reported.');
        if(item.served_by_anthropic===false || (item.apiKeySource && item.apiKeySource!=='none')) rejectEvent('The provider could not be verified.');
        const issue=extensionIssue(item.plugins);
        if(issue){
          const builtinOnly=issue.startsWith('Unrecognized built-in component.') &&
            item.plugins.length<=64&&item.plugins.every(p=>/^cc-plugin-[a-z0-9-]{1,64}$/.test(p.name));
          if(builtinOnly&&item.served_by_anthropic===true&&item.apiKeySource==='none')compare?.(item.plugins);
          const note=reviewed&&builtinOnly?' The startup list changed after the first check.':'';
          rejectEvent(issue+note+' Flux stopped before sharing a reply.',builtinOnly?'unknown-builtin':undefined,builtinOnly?item.plugins:undefined);
        }
        if(reviewed)checkMacStartup(item,reviewed.pinned,sameFile);
        init=true;
        recordModel(item.model);
      } else if(item.subtype==='api_retry' || item.subtype==='retry' || warning.test(String(item.message||''))) failed(quotaMessage);
      return;
    }
    // Some signed-in versions send non-message status notifications before init.
    if(!init && ['auth_status','session_state_changed','prompt_suggestion','notification'].includes(item.type) && !item.error) return;
    if(!init) rejectEvent('Missing startup record.');
    if(complete) rejectEvent('Unexpected data after the result.');
    if(item.type==='stream_event'){
      const event=item.event;
      if(!event||event.type==='error'||incomplete(event.delta)) failed(invalidMessage);
      if(event.type==='message_start'){
        if(started) failed(invalidMessage);
        started=true;
        recordModel(event.message?.model,true);
      } else if(event.type==='content_block_start'){
        const kind=event.content_block?.type;
        if(kind==='text') textBlocks.add(event.index);
        else if(!['thinking','redacted_thinking'].includes(kind)) failed(invalidMessage);
      } else if(event.type==='content_block_delta' && event.delta?.type==='text_delta' && textBlocks.has(event.index)){
        emit(event.delta.text);
      } else if(event.type==='content_block_stop') textBlocks.delete(event.index);
      return;
    }
    if(item.type==='assistant'){
      if(item.error||incomplete(item.message)||item.message?.content?.some(b=>!['text','thinking','redacted_thinking'].includes(b.type))) failed(invalidMessage);
      // The CLI repeats the same text here. Suppress duplicates and reasoning.
      recordModel(item.message?.model,true);
      return;
    }
    if(item.type==='result'){
      if(item.is_error || incomplete(item) || item.subtype!=='success' || item.num_turns!==1 || item.permission_denials?.length ||
         typeof item.result!=='string'||!item.result.trim()||item.result.length>256*1024) {
        if(warning.test(String(item.result||''))) failed(quotaMessage);
        failed(invalidMessage);
      }
      recordModel(item.model,!speakerConfirmed);
      finalText=item.result;
      complete=true;
      return;
    }
    if(['control_request','user','tool_progress','tool_use_summary','error','auth_status'].includes(item.type)) failed(invalidMessage);
    // Other metadata, including billing estimates, never becomes user text.
  }
  await invoke({args,cwd,signal,reviewed,stdin:prompt,timeout:180000,limit:16*1024*1024,onLine});
  if(signal?.aborted) throw abortError();
  if(!complete) failed('Claude did not return a complete answer.');
  if(!model)throw modelError('Claude did not confirm which model replied. Handoff stopped. Review the team again.','unverified');
  if(!streamed) emit(finalText);
  return {text:finalText,model};
}
