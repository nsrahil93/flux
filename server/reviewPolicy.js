// Only the server's test runner can contribute evidence. A reply, approval,
// provider availability check or claim made inside a message earns no credit.
import {createHash} from 'node:crypto';
import {localVersion} from './pace.js';
let store;
const scoreSources=new WeakMap();
// Earlier runs classified the entire model prompt, including generated
// instructions, source text and draft replies. Retain those receipts but
// never use their incompatible labels to choose an agent for a new task.
// Version 2 gave some files a success even when a reviewer disagreed.
// Leave those results on disk, but let only the stricter checks influence
// future assignments. Also ignore old conversations finished after upgrade.
// Version 3 treated matching self-checks as successful reviews and
// numerical disagreement alone as a failure. Keep those records visible
// in past runs, but don't let those incompatible outcomes steer assignments.
const routingVersion=4;
export function initReviewPolicy(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS room_verified_results (
    check_id TEXT PRIMARY KEY, run TEXT NOT NULL, line INTEGER NOT NULL UNIQUE,
    task TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL,
    passed INTEGER NOT NULL CHECK(passed IN (0,1)), created INTEGER NOT NULL
  )`);
  // Up to build 40 an approved preview could receive a positive result
  // before it was saved. Retain those rows, but keep unsaved successes out
  // of future team selection, even when the user later revises the task.
  // Per-check flags live beside other private application records. Keep
  // the M1 workspace schema and its strict launcher fingerprint unchanged.
  // Only the save path can transition a pending flag to true. A malformed
  // record must not restore a score. These keys are not user preferences.

  const has=name=>db.prepare("SELECT 1 FROM sqlite_master WHERE name=? AND type='table'").get(name);
  if(has('work_items'))db.exec(`INSERT OR IGNORE INTO settings(key,value)
    SELECT 'pending-score:'||v.check_id,'false' FROM room_verified_results v JOIN work_items w ON w.run=v.run
    WHERE v.passed=1 AND w.receipt IS NULL AND w.status IN ('draft','blocked')`);
  if(has('work_revisions'))db.exec(`INSERT OR IGNORE INTO settings(key,value)
    SELECT 'pending-score:'||v.check_id,'false' FROM work_revisions h JOIN room_verified_results v
    ON v.run=CASE WHEN json_valid(h.snapshot) THEN json_extract(h.snapshot,'$.run') END
    WHERE v.passed=1 AND CASE WHEN json_valid(h.snapshot)
    THEN json_extract(h.snapshot,'$.receipt') IS NULL AND json_extract(h.snapshot,'$.status') IN ('draft','blocked')
    ELSE 0 END`);
  // This per-connection list never changes the workspace schema or
  // rewrites earlier receipts. An unavailable ledger can be retried on open.
  db.exec('CREATE TEMP TABLE IF NOT EXISTS unmatched_scores(check_id TEXT PRIMARY KEY)');
  // Start with no trusted historical successes. A pending flag changing
  // by itself must never make an unchecked row eligible. This also keeps
  // the gap before the private workspace mounts safe in either order.
  db.exec(`INSERT OR IGNORE INTO temp.unmatched_scores(check_id)
    SELECT check_id FROM room_verified_results WHERE passed=1`);
  store=db;
  if(scoreSources.has(db))reconcilePastScores(db,scoreSources.get(db));
}

// Compare a saved reply with the independent run plan on reopen. The
// old line, its model score and a pre-42 receipt could all agree on the
// wrong author. For new saves, also keep a digest in the private receipt.
// This is a consistency check, not a signature against a database rewrite.
export function savedReplyDigest(line){
 return createHash('sha256').update(JSON.stringify([line.id,line.run,line.room,
   line.role,line.provider,line.model,line.state,line.meta,line.body])).digest('hex');
}
function matchesOriginalRun(row,author,lines){
 try{
   if(!author||row.status!=='done'||author.role!==row.role||
      author.provider!==row.provider||author.model!==row.model)return false;
   const roster=JSON.parse(row.roster);
   const [request,...replies]=lines.all(row.room,row.run);
   if(!Array.isArray(roster)||!roster.length||roster.length>4||roster.length!==replies.length||
      request?.provider!=='you'||request.state!=='done'||replies.at(-1).id!==row.line)return false;
   const plan=JSON.parse(request.meta);
   if(JSON.stringify(plan.turns)!==row.roster||plan.review?.task!==row.task)return false;
   const final=replies.at(-1);
   if(Object.hasOwn(author,'replyDigest')&&author.replyDigest!==savedReplyDigest(final))return false;
   return roster.every((turn,i)=>{
     const line=replies[i],meta=JSON.parse(line.meta);
     if(!turn||line.state!=='done'||line.role!==turn.role||line.provider!==turn.provider||
        !line.model||!line.body?.trim()||meta.stage!==turn.stage||meta.task!==turn.task||
        JSON.stringify(meta.pace)!==JSON.stringify(turn.pace))return false;
     if(turn.provider==='local')return line.model===turn.model&&
       /^[a-f0-9]{64}$/.test(meta.localDigest)&&meta.localDigest===turn.localVersion?.digest;
     if(!['codex','claude'].includes(turn.provider))return false;
     // Some hosted providers identify their model only after the first
     // reply. An older, unpinned author cannot be established from a name.
     const expected=turn.pace?.model??turn.model;
     return expected?expected===line.model:line.id!==row.line||!!author.replyDigest;
   });
 }catch{return false}
}

// An earlier build awarded some successes at preview time. Neither the
// task status nor a later human save proves that the proposal was accepted.
// Check the issuing project even when the task moved on or was undone.
export function reconcilePastScores(db,readProposals){
 scoreSources.set(db,readProposals);
 if(db!==store)return;
 verifySavedScores(db,readProposals);
}
function verifySavedScores(db,readProposals,only){
 const groups=new Map();
 const lines=db.prepare(`SELECT id,run,room,role,provider,model,body,state,meta FROM room_lines
   WHERE room=? AND run=? AND provider IN ('you','codex','claude','local') ORDER BY id`);
 const rows=db.prepare(`SELECT v.check_id,v.run,v.line,v.task,v.provider,v.model,l.role,l.room,m.project,r.roster,r.status
   FROM room_verified_results v LEFT JOIN room_lines l ON v.line=l.id AND v.run=l.run
   LEFT JOIN rooms m ON l.room=m.id LEFT JOIN room_runs r ON r.id=v.run AND r.room=l.room
   WHERE v.passed=1 ${only?'AND v.check_id=?':''} AND NOT EXISTS
    (SELECT 1 FROM settings p WHERE p.key='pending-score:'||v.check_id AND p.value IS NOT 'true')`);
 for(const row of rows.iterate(...(only?[only]:[]))){
   if(!groups.has(row.project))groups.set(row.project,[]);
   groups.get(row.project).push(row);
 }
 const exclude=db.prepare('INSERT OR IGNORE INTO temp.unmatched_scores VALUES(?)');
 const permit=db.prepare('DELETE FROM temp.unmatched_scores WHERE check_id=?');
 for(const [project,claims] of groups){
   let receipts;
   try{if(Number.isSafeInteger(project)&&project>0)receipts=readProposals(project)}catch{}
   for(const row of claims){
     const author=receipts?.get(row.check_id);
     const verified=matchesOriginalRun(row,author,lines);
     (verified?permit:exclude).run(row.check_id);
   }
 }
}

// Submit one complete, objective test batch per generated artifact. Keep the
// first result, so repeating a check on one reply cannot inflate its weight.
export function recordVerifiedOutcome({run,line,checkId,passed}={}) {
  if(typeof run!=='string'||!run||!Number.isSafeInteger(line)||line<1||
     typeof checkId!=='string'||!checkId.trim()||checkId.length>220||typeof passed!=='boolean')
    throw new Error('Use a saved reply and a verified check result.');
  const reply=store.prepare(`SELECT l.provider,l.model,l.meta FROM room_lines l
    JOIN room_runs r ON r.id=l.run AND r.room=l.room
    WHERE l.id=? AND l.run=? AND r.status='done' AND l.state='done'
      AND l.provider IN ('codex','claude','local') AND length(trim(l.body))>0`).get(line,run);
  const review=reply&&JSON.parse(reply.meta)?.review;
  if(review?.draftOnly||[2,3].includes(review?.routingVersion))return false;
  if(review?.routingVersion!==routingVersion||!review.task||!reply.model) throw new Error('This completed run has no attributable model reply.');
  // Round 79 r5: a reply without a known model ID earns no score either way.
  if(unknownModel(reply.model))return false;
  // The same model repeating a proposal adds no independent evidence.
  // Mandatory tests still count a real failure, including on a self-check.
  if(passed&&review.kind==='self')return false;
  // Round 79 r6: only a single response or a confirmed separate review can
  // earn a success. A review that was downgraded, is still unconfirmed or
  // has any other label earns none. A real failure still counts.
  if(passed&&!['none','independent'].includes(review.kind))return false;
  const task=review.task;
  const result=store.prepare(`INSERT INTO room_verified_results
    (check_id,run,line,task,provider,model,passed,created) VALUES (?,?,?,?,?,?,?,?)
    ON CONFLICT DO NOTHING`).run(checkId,run,line,task,reply.provider,reply.model,Number(passed),Date.now());
  if(passed&&!result.changes){
    // A verified, unchanged save may finish a pending build 40 draft.
    // An edited, unverified or personal save never reaches this point.
    // A second save on the same line can represent a different proposal.
    // Only the original proposal may revive its own historical result.
    const pending=store.prepare(`UPDATE settings SET value='true' WHERE value='false' AND key IN
      (SELECT 'pending-score:'||check_id FROM room_verified_results WHERE check_id=? AND
       run=? AND line=? AND task=? AND provider=? AND model=? AND passed=1)`)
      .run(checkId,run,line,task,reply.provider,reply.model);
    if(pending.changes){
      store.prepare('INSERT OR IGNORE INTO temp.unmatched_scores VALUES(?)').run(checkId);
      const reader=scoreSources.get(store);
      if(reader)verifySavedScores(store,reader,checkId);
    }
  }
  return result.changes===1;
}

// Roadmap Gate 1: keep learning from past runs off. Past results never
// rank or pick a model, and a success never relaxes review. Only a verified
// failure may add review. Verified history is still recorded, recomputed
// and shown, but a credited win cannot change any choice.
export const learningFromHistory=false;

// Local evidence follows the exact installed version. Keep the old receipts
// available, but never let a reused label inherit another model's results.
export function verifiedHistory(localVersions) {
  const rows=store.prepare(`SELECT v.task,v.provider,v.model,SUM(v.passed) passed,COUNT(*) total,
      CASE WHEN v.provider='local' AND json_valid(l.meta)
        THEN coalesce(json_extract(l.meta,'$.localDigest'),
          -- Pre-34 failures still warn the exact file that failed. Require
          -- a unique slot from its saved roster. No retroactive successes.
          CASE WHEN v.passed=0 AND json_valid(r.roster) THEN
            (SELECT CASE WHEN count(*)=1 THEN json_extract(j.value,'$.localVersion.digest') END
             FROM json_each(r.roster) j WHERE CASE WHEN j.type='object' THEN
               json_extract(j.value,'$.provider')='local' AND json_extract(j.value,'$.model')=v.model
               AND json_extract(j.value,'$.role')=l.role AND json_extract(j.value,'$.stage')=json_extract(l.meta,'$.stage')
               AND json_type(j.value,'$.localVersion.size')='integer'
               AND json_extract(j.value,'$.localVersion.size') BETWEEN 1 AND 9007199254740991
             ELSE 0 END)
          END) END AS localDigest
    FROM room_verified_results v
    JOIN room_lines l ON l.id=v.line AND l.run=v.run AND l.provider=v.provider AND l.model=v.model
    JOIN room_runs r ON r.id=v.run AND r.room=l.room
    WHERE l.state='done' AND r.status='done' AND
      NOT EXISTS (SELECT 1 FROM temp.unmatched_scores u WHERE u.check_id=v.check_id) AND
      NOT EXISTS (SELECT 1 FROM settings p WHERE p.key='pending-score:'||v.check_id AND p.value IS NOT 'true') AND
      CASE WHEN json_valid(l.meta) THEN json_extract(l.meta,'$.review.routingVersion')=?
        AND json_extract(l.meta,'$.review.task')=v.task
        AND json_extract(l.meta,'$.review.draftOnly') IS NOT 1
        AND json_extract(l.meta,'$.review.kind') IN ('none','independent','self')
        AND (v.passed=0 OR json_extract(l.meta,'$.review.kind')!='self')
        ELSE 0 END
    GROUP BY v.task,v.provider,v.model,localDigest`).all(routingVersion);
  return rows.filter(row=>row.provider!=='local'||(
    typeof row.localDigest==='string' && /^[a-f0-9]{64}$/.test(row.localDigest) &&
    (!localVersions||localVersions.get(row.model)===row.localDigest)
  )).map(({localDigest,...row})=>row);
}

// Review status: a separate reviewer on the team is only
// ASSIGNED until a verified receipt exists. Stored records (the request and step
// records, the task) carry the assigned wording. The verified label is shown
// only while the run holds a usable verified result: a saved, checked receipt
// whose credit counts (the same rules as verifiedHistory). No file saved,
// receipts missing on reopen, Undo, or a pending approval: assigned, never
// verified. The decision kind stays 'independent', so routing and credit rules
// are unchanged; only the wording and the verified flag differ.
export const ASSIGNED_REVIEWER='Separate reviewer assigned (not yet verified)';
export const VERIFIED_REVIEWER='Separate reviewer';
export function assignedReview(review){
  if(!review||typeof review!=='object'||Array.isArray(review)||review.kind!=='independent')return review;
  if(review.label===ASSIGNED_REVIEWER&&review.verified===false)return review;
  return {...review,label:ASSIGNED_REVIEWER,verified:false};
}
export function verifiedRuns(){
  const rows=store.prepare(`SELECT DISTINCT v.run,v.provider,
      CASE WHEN v.provider='local' AND json_valid(l.meta) THEN json_extract(l.meta,'$.localDigest') END AS localDigest
    FROM room_verified_results v
    JOIN room_lines l ON l.id=v.line AND l.run=v.run AND l.provider=v.provider AND l.model=v.model
    JOIN room_runs r ON r.id=v.run AND r.room=l.room
    WHERE v.passed=1 AND l.state='done' AND r.status='done' AND
      NOT EXISTS (SELECT 1 FROM temp.unmatched_scores u WHERE u.check_id=v.check_id) AND
      NOT EXISTS (SELECT 1 FROM settings p WHERE p.key='pending-score:'||v.check_id AND p.value IS NOT 'true') AND
      CASE WHEN json_valid(l.meta) THEN json_extract(l.meta,'$.review.routingVersion')=?
        AND json_extract(l.meta,'$.review.task')=v.task
        AND json_extract(l.meta,'$.review.draftOnly') IS NOT 1
        AND json_extract(l.meta,'$.review.kind')='independent'
        ELSE 0 END`).all(routingVersion);
  return new Set(rows.filter(r=>r.provider!=='local'||(typeof r.localDigest==='string'&&/^[a-f0-9]{64}$/.test(r.localDigest))).map(r=>r.run));
}
// Display only: the verified label for a run that holds a usable verified result.
export function shownReview(review,run,verified){
  if(!review||typeof review!=='object'||Array.isArray(review)||review.kind!=='independent')return review;
  let runs=verified;
  if(!runs){try{runs=verifiedRuns()}catch{runs=new Set()}}
  return run&&runs.has(run)?{...review,label:VERIFIED_REVIEWER,verified:true}:assignedReview(review);
}

// Display-time corrections only. Never rewrite a historical message,
// approval, compared value, saved file, receipt or checkpoint.
export function localPair(turns){
  if(!Array.isArray(turns))return null;
  const builder=turns.find(t=>t?.role==='Builder');
  const auditor=turns.find(t=>t?.role==='Auditor');
  if(builder?.provider!=='local'||auditor?.provider!=='local')return null;
  const a=localVersion(builder.localVersion)?.digest,b=localVersion(auditor.localVersion)?.digest;
  if(a&&b&&a===b)return 'same';
  if(!a||!b||!builder.model||!auditor.model||builder.model===auditor.model)return 'unknown';
  return 'different';
}
export function localDisplay(review,identity){
  if(!review||review.kind!=='independent'||!['same','unknown','missing'].includes(identity))return review;
  const same=identity==='same';
  const message=identity==='missing'?'Flux could not find the original team for this task.':
    same?'The two names on this earlier run point to the same local version. This was a self-check.':
    'Flux did not save enough information to verify a second local version for this earlier run.';
  return {...review,kind:same?'self':'unverified',label:same?'Self-check only':'Reviewer unverified',
    identityNote:identity,reason:message+(review.requiresHuman?' Human review is still required.':'')};
}
export function localComparison(comparison,identity){
  if(!comparison||!['same','unknown','missing'].includes(identity))return comparison;
  return {...comparison,identityNote:identity,self:identity==='same'};
}

// A checkpoint can include only the remaining slots. Call this on the
// complete, original roster. A resume cannot upgrade an uncertain review.
export function confirmLocalReview(turns,review){
  const pair=localPair(turns);
  if(!pair||review?.kind==='self')return;
  if(review?.kind!=='independent'||pair!=='different')
    throw Object.assign(new Error('Flux cannot verify a different local reviewer. Your previous work is saved. Preview a new request.'),{status:409});
}

// Where a hosted provider cannot identify its model before the first turn,
// report provider-level evidence explicitly. Never mix installed local models.
export function performance(rows,task,provider,model) {
  const history={passed:0,total:0,scope:model?'model':'provider'};
  for(const row of rows) {
    if(row.task!==task||row.provider!==provider||((model||provider==='local')&&row.model!==model)) continue;
    history.passed+=row.passed;
    history.total+=row.total;
  }
  return history;
}

// Prioritize repeated, measured results over name hints. A tiny sample still
// triggers extra review after a failed check but cannot by itself win routing.
export function byEvidence(history) {
  if(history.total<3) return 0;
  return (history.passed+1)/(history.total+2)-0.7;
}

const consequential=/\b(?:deploy\w*|production|release(?![ _-]+notes?\b)|publish\w*|push|merge|send|delete|remove|erase|wipe|drop|overwrite|migrat\w*|payment\w*|pay|charge|transfer|refund|credentials?|secrets?|passwords?|permissions?|auth(?:orization|entication)?|security|personal data|medical|legal|financial)\b/i;
// A conservative indicator for review, never an authorization check. Inspect
// the request, current source, previous drafts and proposed bytes independently.
// Separate identifier words so canRead, can_read and can-read agree.
// Parse the real document before it is escaped into an agent prompt. Walk
// every level, including arrays. A field is sensitive even if its value is
// false or unchanged. Removing it can re-enable a permissive default.
const keyWords=new Set(('access gate gates gated entitlement entitlements principal principals audience audiences grantees acl acls rbac policy policies auth login signin mfa 2fa sso password passwords credentials token tokens secret secrets key keys claims scope scopes security permission permissions public private visibility visible anonymous admin admins administrator administrators owner owners role roles member members viewers viewer readers reader writers writer editors editor group groups guests guest invite invites export exports exportable read write modify edit grant grants right rights privilege privileges allow allowed deny denied allowlist whitelist blocklist blacklist restricted unrestricted restrictions sharing share shared download downloads audience allowedusers').split(' '));
function accessKey(key){
  const tokens=key.normalize('NFKC').replace(/([A-Z]+)([A-Z][a-z])/g,'$1 $2')
    .replace(/([a-z0-9])([A-Z])/g,'$1 $2').toLowerCase().split(/[^a-z0-9]+/);
  return tokens.some(t=>keyWords.has(t))||
    /(?:allow|permission|export|visibility|access|privilege|admin|viewers|readers|writers|ispublic|canedit|canread|canwrite|signupopen|requireslogin)/.test(tokens.join(''));
}
// JSON.parse keeps the last occurrence of a repeated key. Count member
// separators outside strings in the known-valid input and compare that to
// the number of object members that survived parsing, including in arrays.
// This also catches escaped aliases without rejecting keys in sibling objects.
export function distinctMembers(text,parsed){
  let count=0,inString=false;
  for(let i=0;i<text.length;i++){
    const ch=text[i];
    if(inString&&ch==='\\'){i++;continue}
    if(ch==='"')inString=!inString;
    else if(!inString&&ch===':')count++;
  }
  const pending=[parsed];
  while(pending.length){
    const obj=pending.pop();
    if(!obj||typeof obj!=='object')continue;
    const keys=Object.keys(obj);
    if(!Array.isArray(obj))count-=keys.length;
    for(const key of keys)if(typeof obj[key]==='object')pending.push(obj[key]);
  }
  return count===0;
}
const audienceValue=/^(?:all|staff|guests?|organis(?:ers?|ations?)|organizers?|members?|authenticated|anonymous|owners?|internal|external|everyone|anyone|nobody|world|invite[-_ ]only|private|public|\*)$/i;
function accessFields(input) {
  if(typeof input!=='string'||!/^\s*[\[{]/.test(input))return false;
  let parsed;
  try{parsed=JSON.parse(input)}catch{return false}
  if(!distinctMembers(input,parsed))return true;
  const pending=[parsed];
  while(pending.length){
    const obj=pending.pop();
    if(!obj||typeof obj!=='object')continue;
    for(const key of Object.keys(obj)){
      if(!Array.isArray(obj)&&accessKey(key))return true;
      if(typeof obj[key]==='string'&&audienceValue.test(obj[key].trim()))return true;
      if(typeof obj[key]==='object')pending.push(obj[key]);
    }
  }
  return false;
}
// Unknown schema changes on existing JSON also pause for inspection. Edits
// that only replace ordinary values, such as a delay, can still run unattended.
export function structureChanged(path,source,proposed) {
  if(!/\.json$/i.test(path)||typeof source!=='string'||!source.length)return false;
  try{
    const pending=[[JSON.parse(source),JSON.parse(proposed)]];
    while(pending.length){
      const [a,b]=pending.pop();
      if(typeof a!==typeof b||(a===null)!==(b===null)||Array.isArray(a)!==Array.isArray(b))return true;
      if(a===null||typeof a!=='object')continue;
      const keys=Object.keys(a);
      if(keys.length!==Object.keys(b).length)return true;
      for(const key of keys){
        if(!Object.hasOwn(b,key))return true;
        pending.push([a[key],b[key]]);
      }
    }
    return false;
  }catch{return true}
}
function inspectAccess(value){
  if(accessFields(value))return true;
  const text=String(value??'').replace(/\\u([0-9a-f]{4})/gi,(_,code)=>String.fromCharCode(parseInt(code,16)))
    .normalize('NFKC').replace(/([a-z0-9])([A-Z])/g,'$1 $2').replace(/[_-]/g,' ').toLowerCase();
  const policy=/\b(?:access|acl|rbac|admin(?:istrator)?s?|roles?|privileges?|permissions?|visibility|grant(?:s|ed|ing)?|revok\w*|restrict\w*|authori[sz]\w*|anonymous|public(?:ly)?|private|read only|write enabled|exportable|visible to|staff only|members only|invite only)\b/;
  const audience=/\b(?:anyone|everyone|anybody|everybody|all users|who (?:can|may|is allowed|should|gets|sees|views|reads|edits|exports)|any user|guests? (?:can|may|should)|(?:restrict|limit|only|exclusive to)\b.{0,65}\b(?:staff|guests?|users?|editors?|organizers?|volunteers?|members?|viewers?|attendees?|participants?|people|clients?|team|others?))\b/;
  const delegation=/\b(?:allow(?:ed|ing)?|letting|let|enable|give|permit)\b.{0,65}\b(?:read|write|edit|modify|see|view|list|manage|share|download|export|invite|update|upload|control|rights?)\b/;
  const actions=/\b(?:(?:can|may|allowed to|able to|right to|let|permit)\s+(?:read|write|edit|modify|see|view|list|manage|share|change|download|export|invite|update|upload)|(?:share|export|download)\s+(?!(?:default|const|function|class|type|interface|let|var|async)\b)(?:\S+\s+){0,6}(?:files?|data|users?|reports?|contacts?|entries|records?|registrations?|attendees?|rosters?|results?|lists?|emails?|csv))\b/;
  const keys=/\b(?:allow|deny|readers?|writers?|editors?|allowed (?:users?|groups?|emails?)|allow (?:guests?|anonymous|public|read|write|edit))["']?\s*[:=]/;
  const login=/\b(?:sign in|log in|login|two factor|2fa|mfa|authentication|single sign on|world readable|open enrol+ment|promote\w*|as (?:an? |the )?owner|ownership|outsiders?)\b/;
  const audienceChange=/\b(?:unlock|lock|hide|unhide|open|show|disable|enable|expose|stop|turn off|make available)\b.{0,85}\b(?:staff|guests?|volunteers?|team|organizers?|organisers?|participants?|members?|users?|editors?|readers?|outsiders?|export\w*|everyone|unlisted|visible to)\b/;
  const exportRule=/\b(?:exports? (?:allow\w*|enable\w*|disable\w*|permissions?|for|by|rights?)|allow\w* export\w*|(?:guests?|users?|volunteers?) export\w*|allowed to export)\b/;
  const field=/\b(?:viewers?|owners|guests?|groups?|export|allowed|roles?|visible|can edit|can view|can export|permissions?|visibility|privileges?)["'”’]?\s*[:=]/;
  const ownerLine=/^\s*["']?owner["']?\s*[:=]/m;
  // Also inspect simple configuration assignments outside JSON. This is a
  // conservative prompt for approval, not a full YAML or TOML parser.
  const gate=/\b(?:gates?|gated|entitlements?|audiences?|principals?|grantees?)\b/;
  const values=/(?:^|\n)\s*(?:-\s*)?[\w .-]+[:=]\s*["']?(?:all|staff|guests?|organizers?|organisers?|members?|owners?|authenticated|internal|external|anyone|everyone|world|nobody|\*)["']?\s*(?:#.*)?(?:\n|$)/;
  return gate.test(text)||values.test(text)||ownerLine.test(text)||login.test(text)||audienceChange.test(text)||exportRule.test(text)||field.test(text)||policy.test(text)||audience.test(text)||delegation.test(text)||actions.test(text)||keys.test(text);
}
const technical=new Set(['coding','quality assurance','data analysis','research','project planning']);
export function assessRequest(text,task,{reviewRequired=false,context='',target}={}) {
  // This heuristic only increases oversight. It never grants tool access,
  // changes permissions or removes the need for a versioned approval.
  const inputs=[text,context,target?.title,target?.path].filter(Boolean);
  const accessChange=inputs.some(inspectAccess);
  const high=reviewRequired||accessChange||inputs.some(input=>consequential.test(input));
  // Source size can increase review depth, but only the actual request sets
  // the number of steps. All material continues to contribute to risk above.
  const intent=target?.title??text;
  const steps=(intent.match(/(?:^|\n)\s*(?:[-*]|\d+[.)])\s+|\b(?:then|also|and)\b/gi)||[]).length;
  const complex=text.length>1200||steps>=3||/\b(?:architecture|end.to.end|multi.agent|cross.platform|refactor|integration)\b/i.test(intent);
  const standard=complex||!!target||technical.has(task)||text.length>340||steps>=1||/\b(?:review|verify|audit|test|validate|double.check)\b/i.test(intent);
  return {task,accessChange,risk:high?'high':'low',requiresHuman:Boolean(high),complexity:complex?'complex':standard?'standard':'simple'};
}

export function describeReview(assessment,turns,history,reason='',connections={}) {
  const builder=turns.find(t=>t.role==='Builder')||turns[0];
  const auditor=turns.find(t=>t.role==='Auditor');
  // Round 79 r4: two providers that name the same model are one model.
  const reportedModel=t=>t.model||connections?.[t.provider]?.model;
  // Round 79 r5: a reviewer counts as separate only when both model IDs are
  // known and differ. Unknown identity is confirmed after the replies, never assumed.
  const plain=auditor&&builder.provider===auditor.provider&&builder.model===auditor.model;
  const unknown=auditor&&!plain&&[builder,auditor].some(t=>unknownModel(reportedModel(t)));
  const sameId=auditor&&!plain&&!unknown&&sameModel(reportedModel(builder),reportedModel(auditor));
  const shared=sameId&&builder.provider!==auditor.provider;
  const same=plain||sameId;
  const kind=!auditor?'none':same?'self':unknown?'unverified':'independent';
  const label={none:'Single response',self:'Self-reviewed',independent:'Separate reviewer',unverified:'Reviewer not yet confirmed'}[kind];
  const parts=[reason];
  // Review status: registered names that are not one plain model and not two known, different families.
  if(sameId&&!plainlySame(reportedModel(builder),reportedModel(auditor))) parts.push('Flux counts a separate reviewer only for two known, different model families, so this is a self-check, not an independent review.');
  else if(shared) parts.push('Both providers report the same model ID, so this is a self-check, not an independent review.');
  else if(sameId) parts.push('Both steps report the same model ID, so this is a self-check, not an independent review.');
  else if(same) parts.push('The same model gets a fresh review prompt. This is a self-check. Agreeing with itself cannot improve its ranking.');
  if(assessment.accessChange) parts.push('Check who can view or change the data. You must review this edit before it is saved.');
  else if(assessment.requiresHuman) parts.push('A person must review any consequential change before it happens.');
  if(history.total) parts.push(history.passed+' of '+history.total+' '+assessment.task+' '+(history.total===1?'draft':'drafts')+' passed file checks for this '+history.scope+'. The review type is shown separately.');
  const planned=parts.filter(Boolean).join(' ')||'Using your selected roles.';
  if(kind!=='unverified')return {...assessment,routingVersion,kind,label,history,reason:planned};
  return {...assessment,routingVersion,kind,label,history,plannedKind:'independent',modelIdentity:'pending',plannedReason:planned,
    reason:[reason,'Flux does not know which model the reviewer or builder will use yet. It counts as a separate review only if both replies report different, known models.',
      ...parts.slice(1)].filter(Boolean).join(' ')};
}

// Round 79 r4: the record of each step names its actual model. A step
// whose model is unknown, or a builder and reviewer from different
// providers that report the same model ID, can never count as an
// independent review, whatever the plan said before the run.
// Review status: one model under another name is still one model, and the
// check fails fully closed. Two names count as different
// models only when their family words differ: the words left after removing every
// token that is not a family word. Removed: every number and every token that
// starts with a digit (versions, sizes, '4o', '8x7b', dates, snapshots, '4bit'),
// the digits inside a word ('llama3' is 'llama', 'v2' is 'v'), single letters when
// a longer family word is present ('7-b', 'o1-mini'), quantization, precision and
// format tags ('q4_K_M', 'fp16', '.gguf', 'awq', 'mlx'), variant suffixes
// ('instruct', 'it', 'chat', 'base'), 'latest', 'preview' and similar words, vendor,
// org and path prefixes (also Windows and Bedrock), a content digest and Bedrock
// deployment suffixes. Letter case, Unicode compatibility forms, accents, every
// dash, space, invisible or format character and punctuation are folded first. A
// name with a letter or digit outside ASCII after folding cannot be compared and
// counts as unknown. So the same family in another size or version is one model:
// no separate reviewer (an accepted over-denial); different families ('gpt' and
// 'claude', 'sonnet' and 'opus', 'flash' and 'pro', 'mini', 'coder') stay separate.
const NOISE=new Set(['latest','preview','exp','experimental','snapshot','stable','default','current','release','version','ver','rev','deployment',
  'anthropic','openai','google','models','publishers','meta','mistralai','amazon','aws','bedrock','azure','vertex','vertexai','microsoft','nvidia',
  'cohere','ai21','huggingface','hf','ollama','lmstudio','local','us','eu','apac','global',
  'gguf','ggml','safetensors','onnx','mlx','awq','gptq','exl2','bin','quant','quantized',
  'fp','bf','int','bit','q','k','v','sha','instruct','instruction','inst','it','chat','base','community',
  // Review status: more quantization, format and provider-tag words, so the fallback never separates on them.
  'xl','ud','bnb','mxfp','nf','exl','hqq','eetq','dwq','tq','dynamic','cpu','free','nitro','beta','thinking']);
const fold=m=>String(m??'').normalize('NFKC').toLowerCase().normalize('NFD').replace(/[\p{M}\p{Cf}]/gu,'').normalize('NFKC').trim();
function identityKey(s){
  if(/[^\x00-\x7f]/.test(s.replace(/[^\p{L}\p{N}]/gu,'')))return null;
  const t=s.replace(/[^a-z0-9]+/g,'-')
    .replace(/(^|-)(?:i?q\d(?:-(?:k|0|1))?(?:-(?:xxs|xs|s|m|l|xl|nl))?|fp(?:4|8|16|32)|bf16|f16|f32|int[48]|[48]bit)(?=-|$)/g,'$1')
    .replace(/(^|-)(?:19|20)\d{2}-?(?:0?[1-9]|1[0-2])-?(?:0?[1-9]|[12]\d|3[01])(?:t\d{1,2}(?:-?\d{2}){0,2}z?)?(?=-|$)/g,'$1');
  const words=[];
  for(const w of t.split('-').filter(Boolean)){
    if(/^\d/.test(w))continue;
    for(const x of w.split(/\d+/))if(x&&!NOISE.has(x))words.push(x);
  }
  return (words.some(x=>x.length>1)?words.filter(x=>x.length>1):words).join('');
}
const prefixes=[f=>f.replace(/^.*[\/\\]/,''),f=>f.replace(/@?sha(?:1|256|512)?[:-][0-9a-f]+$/,''),f=>f.replace(/^(?:[a-z]{2,6}\.)?[a-z][a-z0-9-]*\.(?=[a-z])/,''),f=>f.replace(/-v\d+:\d+$/,'')];
// Every reading of a name (with and without each prefix or suffix rule).
export function modelReadings(m){
  let forms=new Set([fold(m)]);
  for(const p of prefixes)forms=new Set([...forms,...[...forms].map(p)]);
  return new Set([...forms].map(identityKey));
}
// Patch-5 comparison: one model when any reading of one matches any reading of the other.
const sameFamilyWords=(a,b)=>{const rb=modelReadings(b);return [...modelReadings(a)].some(k=>k!==null&&rb.has(k));};
// Review status: a structural rule for unregistered names instead of another
// word list. Drop anything from '@' on and any 'provider/' prefix, split both names into tokens,
// and read them as ONE model when either token set is contained in the other
// ('yi-1.5-9b-chat' vs 'yi-1.5-9b-chat-groq', '...-imatrix', '...-ov', '...@openrouter').
// Residual risk: two unregistered names that each carry a different unknown token.
const nameTokens=m=>new Set(fold(m).replace(/@.*$/,'').replace(/^.*[\/\\]/,'').split(/[^a-z0-9]+/).filter(Boolean));
const tokensContained=(a,b)=>{const x=nameTokens(a),y=nameTokens(b);const within=(p,q)=>[...p].every(t=>q.has(t));return within(x,y)||within(y,x);};
export const modelId=m=>[...modelReadings(m)].sort().join(' ');
// Round 79 r5: a provider name stands in for a model that never reported its ID.
const placeholders=new Set(['',...['unknown','claude','codex','ollama','local','local model'].flatMap(m=>[...modelReadings(m)])]);
export const unknownModel=m=>[...modelReadings(m)].some(k=>k===null||placeholders.has(k));
// Review status: an explicit family registry decides
// whenever EITHER name holds a registered family word. Then a reviewer is separate
// only when both names map to known, different families; a name maps to a family
// only when it holds words of exactly one family, so no family, two families (a
// distill such as 'DeepSeek-R1-Distill-Qwen') or a placeholder is not independent.
// Same family in any size, version, quantization, tag or variant is one model
// ('sonnet', 'opus' and 'haiku' are all claude). Only when NEITHER name holds a
// registered family word (unregistered local or fixture models such as
// 'test-coder' and 'test-general') does the patch-5 family-word comparison above
// decide. Residual risk: two unregistered names for the same weights that differ
// only in an unknown word still count as separate models.
const FAMILIES={
  claude:['claude','sonnet','opus','haiku'],
  gpt:['gpt','chatgpt'],
  gemini:['gemini'],
  gemma:['gemma','codegemma','paligemma','medgemma','shieldgemma','recurrentgemma'],
  llama:['llama','codellama','llamaguard'],
  qwen:['qwen','qwq','qvq','codeqwen'],
  mistral:['mistral','mixtral','codestral','ministral','magistral','devstral','pixtral','mathstral'],
  phi:['phi'],
  deepseek:['deepseek'],
  grok:['grok'],
  command:['command'],
  granite:['granite'],
  falcon:['falcon'],
  olmo:['olmo'],
  glm:['glm','chatglm'],
  kimi:['kimi'],
  nemotron:['nemotron'],
  jamba:['jamba'],
};
const ALIAS=new Map(Object.entries(FAMILIES).flatMap(([f,ws])=>ws.map(w=>[w,f])));
// Review status: names are split before matching, so a CamelCase or glued name cannot
// hide its family word ('ClaudeOpus', 'claudeopus4', 'GoogleGeminiFlash'). Each run of
// letters is read as glued known words when it splits fully into them: family words,
// tier words, the ignored words above and these common variant words. Otherwise its
// CamelCase parts are read one by one. A part that still does not split but holds a
// family word inside it ('qwenmerge') makes the name's family ambiguous, never known.
const KNOWN_PARTS=new Set([...ALIAS.keys(),...NOISE,'instant','flash','pro','mini','nano','lite','turbo','max','plus',
  'ultra','vision','coder','code','small','medium','large','tiny','reasoning','distill','omni','fast','air','guard','math','next','open']);
function gluedParts(low){
  // Fewest known words of two or more letters that spell the whole run, or null.
  const best=new Array(low.length+1).fill(null);best[0]=[];
  for(let i=0;i<low.length;i++)if(best[i])for(let j=i+2;j<=low.length;j++){
    const w=low.slice(i,j);
    if(KNOWN_PARTS.has(w)&&(!best[j]||best[j].length>best[i].length+1))best[j]=[...best[i],w];
  }
  return best[low.length];
}
const hidesFamily=low=>[...ALIAS.keys()].some(w=>w.length>3?low.includes(w):low.startsWith(w)||low.endsWith(w));
function nameWords(m){
  const s=String(m??'').normalize('NFKC').normalize('NFD').replace(/[\p{M}\p{Cf}]/gu,'').normalize('NFKC').trim();
  const words=[];let hidden=false;
  for(const run of s.split(/[^A-Za-z]+/).filter(Boolean)){
    const low=run.toLowerCase(),whole=gluedParts(low);
    if(whole){words.push(...whole);continue}
    for(const part of run.replace(/([a-z])([A-Z])/g,'$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g,'$1 $2').split(' ')){
      const p=part.toLowerCase(),parts=p.length>1?gluedParts(p):null;
      if(parts)words.push(...parts);
      else if(hidesFamily(p))hidden=true;
    }
  }
  return {words,hidden};
}
// The registered families named in a name ('o1', 'o3' and 'o4' are the o-series);
// '?' marks a family word hidden in an unknown word.
function familiesIn(m){
  const found=new Set();
  const s=fold(m);
  // An o-series word counts only when it opens the name after vendor and path words
  // ('o1', 'openai/o3-mini'); in 'marco-o1' it is a label.
  const lead=s.split(/[^a-z0-9]+/).filter(t=>t&&!NOISE.has(t))[0];
  if(/^o\d+$/.test(lead??''))found.add('o-series');
  const {words,hidden}=nameWords(m);
  if(hidden)found.add('?');
  // The provider word 'claude' names the family only with model evidence: a tier
  // word, or 'claude' opening the name (or a path, '.' or ':' part) right before its
  // version ('claude-2', 'anthropic/claude-3.5-sonnet'). In 'fixture-claude-1' or
  // 'claude-original' it is a label, and the patch-5 comparison decides.
  const evidence=words.some(w=>['sonnet','opus','haiku','instant'].includes(w))||/(?:^|[\/.:@])claude[-_. ]?v?\d/.test(s);
  for(const word of words)if(ALIAS.has(word)&&(word!=='claude'||evidence))found.add(ALIAS.get(word));
  return found;
}
// The one registered family of a name, or null (none, two or more, hidden, or unknown).
export function modelFamily(m){
  const found=familiesIn(m);
  return found.size===1&&!found.has('?')&&!unknownModel(m)?[...found][0]:null;
}
const registered=(a,b)=>familiesIn(a).size>0||familiesIn(b).size>0;
// A separate reviewer: two known, different families; or, when neither name is
// registered, names whose family words differ (patch 5) and neither of whose token
// sets holds the other (patch 8).
export const separateModels=(a,b)=>{
  if(unknownModel(a)||unknownModel(b))return false;
  if(registered(a,b)){const f=modelFamily(a),g=modelFamily(b);return f!==null&&g!==null&&f!==g;}
  return !sameFamilyWords(a,b)&&!tokensContained(a,b);
};
// Not provably separate: the same model for review purposes.
export const sameModel=(a,b)=>!separateModels(a,b);
// The plain "same model ID" wording: unregistered names (as in patch 5), one name,
// or one known family. Otherwise Flux says it cannot confirm two families.
export const plainlySame=(a,b)=>{
  if(!registered(a,b)||fold(a)===fold(b))return true;
  const f=modelFamily(a);return f!==null&&f===modelFamily(b);
};
// lines: {role,provider,model,state}. partial=true checks only the carried
// replies of a resume preview and never treats the missing reviewer as final.
export function reportedReview(review,lines,{partial=false}={}){
  const pending=review?.kind==='unverified'&&review.plannedKind==='independent'&&review.modelIdentity==='pending';
  if((review?.kind!=='independent'&&!pending)||!Array.isArray(lines))return review;
  const agents=lines.filter(l=>['codex','claude','local'].includes(l.provider));
  const builders=agents.filter(l=>l.role==='Builder'),auditors=agents.filter(l=>l.role==='Auditor');
  const unknown=[...builders,...auditors].some(l=>unknownModel(l.model));
  const shared=!unknown&&builders.some(b=>auditors.some(a=>sameModel(a.model,b.model)));
  const plain=shared&&builders.some(b=>auditors.some(a=>plainlySame(a.model,b.model)));
  // A reviewer that never finished gave no review, whatever was planned.
  const missing=!unknown&&!shared&&(!builders.length||!auditors.some(a=>a.state===undefined||a.state==='done'));
  if(!unknown&&!shared&&(!missing||partial)){
    if(!pending||missing)return review;
    const {plannedKind,modelIdentity,plannedReason,...rest}=review;
    return {...rest,kind:'independent',label:'Separate reviewer',reason:plannedReason||review.reason};
  }
  const {plannedReason,...rest}=review;
  return {...rest,kind:'unverified',plannedKind:'independent',modelIdentity:unknown?'unknown':shared?'shared':'missing',
    label:'Review not independent',requiresHuman:true,
    reason:unknown?'A step did not report its model, so Flux cannot confirm an independent review. A person must review this result.':
      shared&&plain?'The builder and the reviewer reported the same model ID, so this is not an independent review. A person must review this result.':
      shared?'Flux cannot confirm that the builder and the reviewer are two known, different model families, so this is not an independent review. A person must review this result.':
      'The reviewer did not finish, so this result has no independent review. A person must review this result.'};
}
