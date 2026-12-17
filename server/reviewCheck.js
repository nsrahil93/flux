// A reviewer can require a pause. It cannot grant a permission, change
// a task, select a file, or replace a requirement supplied by its owner.
import {createHash} from 'node:crypto';
import {distinctMembers} from './reviewPolicy.js';
import {readDays,readTimes,plainDateFile,strictDateFile,scopedEdit,additionRequirement,outsideFile,placedAddition,additionIntent,changeRequirement,additionSpec,memberSlot,statedValues,carriesMore,plainStated,numberOnlyRequirement,dropsDetail,spellingRequirement,plainNote,textField} from './editScope.js';

const privatePath=/(?:\b[a-z]:[\\/]|\\\\[^\\/\s]+[\\/]|(?:^|[^\w.:])\/(?:Users|home|root|private|var|tmp|etc)\/)[^\\/\s]/i;
export const privateContent=s=>privatePath.test(s)||/(?:^|[^\w])(?:sk-[\w-]{20,}|ghp_[a-zA-Z0-9]{24,})|BEGIN [A-Z ]*PRIVATE KEY|(?:^|[^\w])AGENTS\.md\b|<system-reminder>/.test(s);

const fieldName=/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/;
const hash=text=>createHash('sha256').update(text).digest('hex');
const hashText=hash;
const validKey=s=>fieldName.test(s)&&!['__proto__','prototype','constructor'].includes(s);

function readNumbers(text){
  try{
    const object=JSON.parse(text,(_k,v,ctx)=>typeof v==='number'&&
      (!Number.isSafeInteger(v)||! /^-?(?:0|[1-9][0-9]*)$/.test(ctx?.source??''))?null:v);
    if(object&&typeof object==='object'&&!Array.isArray(object)&&distinctMembers(text,object))return object;
  }catch{}
  return null;
}

// An input or a reply may prevent a save. Only the original task can
// request a calculation. Check the entire sentence, including who is
// asked to act and any condition, before using the range or amount.
// Normalized text is only a reason to pause, never permission to edit.
const refusal=/\b(?:not|never|no|nothing|nobody|without|cannot|refuse\w*|avoid\w*|decline\w*|forbid\w*|prohibit\w*|reject\w*|ignore\w*|cancel\w*|withdraw\w*|withdrawn|revoke\w*|disregard\w*|skip\w*|omit\w*|stop|except|unless|instead|whether|if|when|provided|otherwise|perhaps|maybe|optional|might|possibly|example|hypothetical|actually|alternatively|but|either|or|only if)\b|\bnor\b|\?/i;
const contraction=/\b(?:do|does|did|ca|could|must|would|should|is|wo|sha|are|was|were|have|has|had|need)n['’ʼ]?t\b/i;
const withheld=text=>refusal.test(text)||contraction.test(text);
const numericChange=/\b(?:add|increase|change|set|lower|raise|adjust|alter|use|replace|apply|added|subtract|remove|update|edit|decrease|modify|increment|double|reduce)\b/i;
const mentionsNumber=/\b(?:delay|draft|proposal|number|value|margin|buffer|gap|interval|sum|increase|decrease|milliseconds?)\b|\p{N}/iu;
function withheldEdit(text,field){
  return text.split(/[.!;]\s+|\r?\n/).some(sentence=>withheld(sentence)&&
    (numericChange.test(sentence)||/\b(?:margin|buffer|increase|decrease)\b/i.test(sentence))&&
    (mentionsNumber.test(sentence)||sentence.toLowerCase().includes(field.toLowerCase())));
}
const marginOrder=/^add (?:an? |the )?(?:extra )?(?:margin|buffer)(?: (?:of your choice )?(?:between|in the range) \d+ (?:and|to) \d+(?: ?(?:ms|milliseconds?))?)?(?: to (?:the |your )?(?:first |initial |original )?(?:draft|proposal))?$/i;
const fixedOrder=/^(?:add \d+ ?(?:ms|milliseconds?)(?: to (?:the |your )?(?:first |initial |original )?(?:draft|proposal))?|increase (?:the |your )?(?:first |initial |original )?(?:draft|proposal) by \d+ ?(?:ms|milliseconds?))$/i;
// An amount used as an adjective must still name the draft. The amount
// is checked by the same integer and input checks as "add N ms".
const measuredOrder=/^add (?:an? |the )?(?:extra )?([0-9]{1,16}) ?(?:ms|milliseconds?) (?:margin|buffer) to (?:the |your )?(?:first |initial |original )?(?:draft|proposal)$/i;
function affirmativeOrder(sentence){
  const match=/^(.*?)(\b(?:add|increase)\b.*)$/i.exec(sentence);
  if(!match)return false;
  const prefix=match[1].trim();
  const operation=match[2].replace(/ and pass the verified result to the final (?:builder|writer)$/i,'');
  if(!marginOrder.test(operation)&&!fixedOrder.test(operation)&&!measuredOrder.test(operation))return false;
  if(!prefix)return true;
  return /^(?:(?:(?:auditor|reviewer|builder)[,:] )?please|(?:auditor|reviewer|builder)[,:](?: verify (?:the )?(?:arithmetic|calculation) and)?|(?:take|use) (?:the |your )?(?:first |initial |original )?(?:draft|proposal) and|ask for a review and|ask (?:an? |the )?(?:independent )?(?:reviewer|auditor) to|(?:the )?(?:reviewer|auditor) must)$/i.test(prefix)||
    /^(?:the )?(?:lead|orchestrator) (?:picks|chooses) (?:a )?(?:pause|gap|interval), (?:the )?builder proposes a delay and (?:the )?(?:reviewer|auditor) must$/i.test(prefix);
}
// Only accept a complete request. A second sentence can revoke a first
// sentence in unbounded ways, even without any number or denial in it.
// Unknown context requires the user to clarify the task before saving.
const supportingInstructions=[
  /^(?:keep|preserve) the (?:same |original )?file format(?: unchanged)?$/i,
  /^(?:keep|preserve) the (?:original inputs|first input and draft from the team|same inputs from the first two replies|same initial waiting time throughout)$/i,
  /^use the (?:starting value chosen by the lead|lead['’]s input)$/i,
  /^use the original (?:input|wait) and (?:the )?(?:first |initial )?(?:draft|proposal)$/i,
  /^use (?:the original waiting period|(?:the )?input D) from (?:the )?(?:lead|coordinator) and the (?:first draft|initial proposal)$/i,
  /^if (?:an? |the )?input is missing, report it and stop$/i,
  /^each handoff under [1-9]\d* words$/i,
  /^only the last turn returns the fenced file$/i,
  /^final (?:builder|writer), use the audited delay and preserve the file format$/i,
  /^state D, draft, (?:margin|buffer) and corrected delay$/i
];
// Registration examples may restate the two checks the sample runs on
// the resulting file. A different input or limit needs a new check.
const registrationContext=[
  /^fix (?:the (?:double-click|duplicate registration) bug|duplicate submissions) in (?:the |our )?(?:fictional )?(?:copy of )?registration\.json$/i,
  /^two clicks 180 ms apart must save once$/i,
  /^a deliberate second entry after 2 seconds must work$/i,
  /^keep (?:deliberate|intentional) entries 2 seconds apart$/i
];
// The range, field, unique inputs and strict minimum are also validated
// numerically in timingRule. These patterns bind the entire sentence.
const minimumContext=[
  /^(?:a |an )?(?:gap|interval) exactly equal to [a-z_][a-z0-9_]* is accepted$/i,
  /^(?:(?:orchestrator|lead|you), )?choose (?:a |an |one )?(?:unusual )?(?:integer )?(?:accidental click )?(?:gap|interval) D (?:between|in the range) \d+ (?:and|to) \d+(?: ?(?:ms|milliseconds?))?$/i,
  /^(?:(?:first )?builder, |then )?choose the smallest integer delay that blocks (?:(?:that|this|the) (?:gap|interval)|it)$/i
];
function clearCalculation(raw,clean,target,path){
  if(raw!==clean||!target.addition)return false;
  const sentences=raw.trim().replace(/^\[AI-typed: (?:Codex|Claude)\] +/,'')
    .split(/(?<=[.!?;]) +/).map(s=>s.replace(/[.!;]$/,'').trim());
  const sample=path==='registration.json'&&target.field==='doubleClickMs';
  let orders=0;
  for(const sentence of sentences){
    if(supportingInstructions.some(pattern=>pattern.test(sentence)))continue;
    if(sample&&registrationContext.some(pattern=>pattern.test(sentence)))continue;
    if(target.addition.gap&&minimumContext.some(pattern=>pattern.test(sentence)))continue;
    if(!affirmativeOrder(sentence)||++orders!==1)return false;
  }
  return orders===1;
}


// Parse the field and number once for both the task's file check and
// the conversation. Extracting a number does not authorize saving it.
// "The delay" is shorthand only for the familiar setting on a simple
// file. A genuine field named delay always wins. A second number, a
// nested record or another timer makes inferring a field inappropriate.
function delayKey(source){
  const obj=typeof source==='string'&&readNumbers(source);
  if(!obj)return null;
  if(Object.hasOwn(obj,'delay'))return Number.isSafeInteger(obj.delay)?'delay':null;
  if(!Number.isSafeInteger(obj.doubleClickMs))return null;
  for(const [name,value] of Object.entries(obj)){
    if(name==='doubleClickMs')continue;
    if(!/^(?:label|name|title|description)$/i.test(name)||typeof value!=='string')return null;
  }
  return 'doubleClickMs';
}
function fieldOrder(path,sentence,source){
  const direct=sentence.match(/^(?:(?:edit|update)\s+([\w./-]+\.json)\s+to\s+)?(?:please\s+)?(?:set|change|update)\s+(?:the\s+)?([a-z_][a-z0-9_]{0,63})\s*(?:\s+to\s+|=\s*)(-?(?:0|[1-9]\d{0,15}))(?:\s+(ms|milliseconds?))?$/i);
  const reverse=sentence.match(/^(?:please\s+)?use\s+(-?(?:0|[1-9]\d{0,15}))\s+as\s+(?:the\s+)?([a-z_][a-z0-9_]{0,63})(?:\s+(?:number|value))?$/i);
  const required=sentence.match(/^the\s+required\s+([a-z_][a-z0-9_]{0,63})\s+is\s+(-?(?:0|[1-9]\d{0,15}))(?:\s+(ms|milliseconds?))?$/i);
  if(!direct&&!reverse&&!required)return null;
  const requested=direct?.[2]??reverse?.[2]??required[1];
  const field=direct&&requested==='delay'?(delayKey(source)??requested):requested;
  const digits=direct?.[3]??reverse?.[1]??required[2];
  if(digits==='-0')return null;
  const value=Number(digits);
  if(direct?.[1]&&direct[1]!==path)return null;
  if((direct?.[4]||required?.[3])&&!/(?:ms|milliseconds)$/i.test(field))return null;
  return Number.isSafeInteger(value)?{field,value}:null;
}
function fieldSentences(title){
  return title.split(/(?<=[.!?;])\s+|\r?\n/).map(s=>s.trim().replace(/[.!;]$/,'').trim());
}
export function exactGoals(path,title,source){
  if(!/\.json$/i.test(path))return [];
  const goals=[];
  for(const sentence of fieldSentences(title.replace(/^\[AI-typed: [\w -]{1,48}\]\s*/i,''))){
    const goal=fieldOrder(path,sentence,source);
    if(goal&&!goals.some(x=>x.field===goal.field&&x.value===goal.value))goals.push(goal);
  }
  return goals;
}

// A direct request for a number must stand on its own or include only
// recognized context. An unrelated sentence can take it back, even if
// the file, the requested number and every team member agree.
function clearFieldOrder(path,title,goal,source){
  const sample=path==='registration.json'&&goal.field==='doubleClickMs';
  let found=false;
  for(const line of fieldSentences(title.trim().replace(/^\[AI-typed: (?:Codex|Claude)\]\s+/,''))){
    if(!line)continue;
    const request=fieldOrder(path,line,source);
    if(request){
      if(found||request.field!==goal.field||request.value!==goal.value)return false;
      found=true;continue;
    }
    if(/^(?:return only JSON|keep everything else intact|preserve the file format)$/i.test(line))continue;
    if(sample&&/^(?:fictional event form|implement the fix for the sample sign-up form|update registration\.json for our sample sign-up form)$/i.test(line))continue;
    return false;
  }
  return found;
}

function unclearFieldOrder(path,words,clean,target,goals,source){
  if(!target.sole||!words)return false;
  if(goals.length)return goals.length!==1||words!==clean||!clearFieldOrder(path,words,goals[0],source);
  // An unsupported spelling, unit, question or different path must not
  // silently lose its constraints and become a free choice for the team.
  return !target.handoff&&clean.toLowerCase().includes(target.field.toLowerCase())&&
    /\p{N}/u.test(clean)&&/\b(?:change|set|update|use|required|assign|replace|write)\b/i.test(clean);
}

// Scope is established before any reply. Use a single known field in a
// JSON object. The model never gets to invent the key to check.
export function reviewTarget(path,source,goals=[],title=''){
  if(!/\.json$/i.test(path)||typeof source!=='string')return null;
  const obj=readNumbers(source);
  if(!obj)return null;
  const keys=Object.keys(obj);
  const fields=keys.filter(k=>Number.isSafeInteger(obj[k]));
  const selected=goals.length===1?goals[0].field:fields.length===1?fields[0]:null;
  if(!selected||!validKey(selected)||!fields.includes(selected))return null;
  const target={field:selected,sole:keys.length===1};
  // The task can authorize one calculation. Labels in replies can
  // require a stricter comparison, but cannot supply the operation.
  const words=title.replace(/[ \t\r\n]+/g,' ');
  const fixed=[...words.matchAll(/\b(?:add|increase (?:the |your )?(?:first |initial |original )?(?:draft|proposal) by) ([0-9]{1,16}) ?(?:ms|milliseconds?)(?=[ \t.,;!?]|$)/gi)];
  // Collect adjective-style increments separately. Validate the entire
  // order, including any prefix and trailing text, in clearCalculation.
  const measured=[...words.matchAll(/\badd (?:an? |the )?(?:extra )?([0-9]{1,16}) ?(?:ms|milliseconds?) (?:margin|buffer) to\b/gi)];
  for(const item of measured)if(!fixed.some(m=>m.index===item.index))fixed.push(item);
  const increment=words.match(/\b(?:add|increase)\b/gi)||[];
  const timed=/\b(?:gap|interval)\b/i.test(words)&&/\b(?:margin|buffer)\b/i.test(words)&&
    /\b(?:delay|click|(?:gap|interval) D)\b/i.test(words);
  if(timed){
    target.handoff=true;
    target.addition=fixed.length?null:timingRule(words,selected);
    if(!target.addition)target.unclearTiming=true;
  }else if(/\badd (?:an? |the )?(?:extra )?(?:margin|buffer)\b/i.test(words)){
    // Every team addition, including one without a minimum-delay rule,
    // must go back to the two people who supplied the actual inputs.
    target.handoff=true;
    const ranges=[...words.matchAll(/\badd (?:an? |the )?(?:extra )?(?:margin|buffer) (?:of your choice )?between (\d{1,16}) and (\d{1,16})(?= (?:ms|milliseconds?)\b|[.,;!?](?: |$)|$)/gi)];
    const values=ranges[0]?.slice(1);
    if(increment.length!==1||fixed.length||/\b(?:instead|except|plus|minus|smallest|subtract|or|unless|multiply)\b|[+*/]/i.test(words))target.unclearTiming=true;
    else if(ranges.length===1&&values.every(n=>canonical(n)&&String(Number(n))===n)&&Number(values[0])<=Number(values[1]))
      target.addition={margin:values.map(Number),gap:null};
    else if(/\badd (?:a |the )?margin to the draft[.!]?$/i.test(words)&&!/\b(?:between|range)\b/i.test(words))
      target.addition={margin:null,gap:null};
    else target.unclearTiming=true;
  }else if(fixed.length||increment.length&&/\b(?:draft|proposal|delay|milliseconds?)\b|\d *ms\b/i.test(words)){
    const n=fixed[0]?.[1];
    target.handoff=true;
    if(fixed.length===1&&canonical(n)&&String(Number(n))===n&&
       /\b(?:draft|proposal)\b/i.test(words)&&increment.length===1&&
       !/\b(?:instead|except|subtract|plus|minus|multiply|between|range|smallest|or|unless|never|not)\b|[+*/]|\d\s*-\s*\d/i.test(words))
      target.addition={margin:[Number(n),Number(n)],gap:null,fromDraft:true};
    else target.unclearTiming=true;
  }
  const normalized=words.normalize('NFKC').replace(/[\p{Cf}\u034f\ufe00-\ufe0f*~\x60]/gu,'');
  if(unclearFieldOrder(path,words,normalized,target,goals,source)||
     (target.handoff&&!clearCalculation(words,normalized,target,path))||
     (!target.handoff&&withheldEdit(normalized,selected))){
    target.handoff=true;
    target.addition=null;
    target.unclearTiming=true;
  }
  return target;
}

// A match between two replies confirms their agreement only. The user's
// original instructions decide whether this single value may be changed.
function sampleFix(path,title,field){
  const words=title.trim().replace(/^\[AI-typed: (?:Claude|Codex)\]\s+/,'').replace(/[ \t]+/g,' ');
  return path==='registration.json'&&field==='doubleClickMs'&&
     /^(?:fix|prevent|stop) accidental double[ -](?:clicks|submissions)\. (?:let people register again deliberately|(?:keep|allow) a deliberate second entry after (?:2|two) seconds)[.!]?$/i.test(words);
}
function delegatedNumber(path,title,field){
  const words=title.trim().replace(/^\[AI-typed: (?:Claude|Codex)\]\s+/,'').replace(/[ \t]+/g,' ');
  if(sampleFix(path,title,field))return true;
  // "Find the value" asks for a lookup. "Find an ordinary value"
  // delegates a new choice. A named field must still match exactly.
  if(/^(?:please )?find an? (?:ordinary|appropriate|suitable|sensible|reasonable|better|new|working|safe|valid|good) (?:value|number)[.!]?$/i.test(words))return true;
  const named=/^(?:please )?(?:choose|select|pick) (?:a |the )?new ([a-z_][a-z0-9_]{0,63}) value(?:, please)?[.!]?$/i.exec(words);
  if(named)return named[1]===field;
  const match=/^(?:please )?(?:choose|select|pick|decide on|adjust|update|change|fix|correct|improve|set) (?:(?:an?|the) )?(?:(?:ordinary|appropriate|suitable|sensible|reasonable|better|new|working|safe|valid) )?([a-z_][a-z_0-9]{0,63})(?: for (?:the )?([a-z_][a-z_0-9]{0,63}))?(?:\. The request has no required calculation)?[.!]?$/i.exec(words);
  if(!match)return false;
  const names=(name)=>name===field||/^(?:value|number|setting)$/i.test(name)||
    (/^delay$/i.test(name)&&/(?:wait|delay|ms|milliseconds)$/i.test(field));
  return names(match[1])&&(!match[2]||match[2]===field);
}


// Match the object the user asks us to edit. Merely referring to a file
// somewhere in a sentence ("Make sense of the file") supplies no grant.
function editParts(order){
  const parts=/^(?:please |kindly )?(clean up|[a-z]+) ([\p{L}\p{N}"'“_./].*)$/iu.exec(order);
  if(!parts||!editVerbs.has(parts[1].toLowerCase()))return null;
  return {verb:parts[1].toLowerCase(),body:parts[2]};
}
function originalOrder(title){
  return title.trim().replace(/^\[AI-typed: (?:Codex|Claude)\]\s+/,'')
    .replace(/"(?:[^"\\]|\\.)*"|'[^']*'|“[^”]*”|[ \t]+/gu,m=>/^[ \t]/.test(m)?' ':m)
    .replace(/[.!]$/,'').trim();
}
function settingInstruction(path,source,order){
  if(!/\.json$/i.test(path))return null;
  const fields=typeof source==='string'&&readNumbers(source);
  const parts=editParts(order);
  if(!fields||!parts)return null;
  // A verb such as "add" can mean arithmetic. Never treat an operand,
  // a suggested output or a quoted value as the name of the edit target.
  if(!/^(?:adjust|alter|amend|change|clean up|correct|edit|expand|fix|format|improve|make|reduce|rename|repair|replace|revise|rewrite|set|shorten|simplify|tidy|update)$/.test(parts.verb))return null;
  const body=parts.body.replace(/^(?:the|this|its|my|our) /i,'').replace(/^(?:current|existing) /i,'');
  const raw=body.replace(/^("(?:[a-z_]\w{0,63})"|'(?:[a-z_]\w{0,63})'|“(?:[a-z_]\w{0,63})”)(?= |$|=)/i,m=>m.slice(1,-1));
  const target=/^(?:(?:json )?(?:setting|field|property|key) )?([a-z_][a-z_0-9]{0,63})(?: (?:setting|field|property|value))?(?=$| *=| (?:to|into|as|with|in|on|from|by|for|shorter|clearer|longer|more|less|please)\b)/i.exec(raw);
  if(!target)return null;
  const identifier=target[1];
  if(!validKey(identifier))return null;
  let field=Object.hasOwn(fields,identifier)?identifier:null;
  if(!field){
    const keys=Object.keys(fields).filter(k=>k.toLowerCase()===identifier.toLowerCase());
    if(keys.length>1)return {ambiguous:true};
    field=keys[0]??(/^delay$/i.test(identifier)?delayKey(source):null);
  }
  if(!field)return null;
  return {field,previous:fields[field],tail:raw.slice(target[0].length).trim()};
}
function settingTarget(path,source,order){
  return settingInstruction(path,source,order)?.field??null;
}

// Bind explicit text and true/false requirements to the original task,
// separate from the word the user wants somewhere in the file. A team
// cannot supply a missing value or relax it through agreement.
function literalText(raw){
  if(!raw||raw.length>512||!raw.isWellFormed())return null;
  let value;
  if(raw.startsWith('"')){
    try{value=JSON.parse(raw)}catch{return null}
  }else if(/^'[^']+'$|^“[^“”]+”$/u.test(raw)){
    value=raw.slice(1,-1);
  }else{
    if(!/^[\p{L}\p{N}_][\p{L}\p{N}\p{M} '_+/-]*$/u.test(raw)||
        /\b(?:and|or|otherwise|either|except|but|if|instead|then|please)\b/i.test(raw))return null;
    value=raw;
  }
  if(typeof value!=='string'||!value.trim()||!value.isWellFormed()||/[\p{Cc}\p{Cf}]/u.test(value))return null;
  return value;
}


// A value in a note can be changed only in place. Bind the complete
// before and after versions without storing the original text in a task.
function singleReplacement(kind,source,index,previous,value){
 const next=source.slice(0,index)+value+source.slice(index+previous.length);
 return {kind,field:null,original:hash(source),expected:hash(next)};
}
const unclearTarget=()=>({kind:'target',field:null,unclear:true});
const missingTime=()=>({kind:'clock',field:null,unclear:true});
const writtenHours='one two three four five six seven eight nine ten eleven twelve'.split(' ');
const literalClock=/(?:0?[1-9]|1[0-2])(?::[0-5][0-9])? ?[ap]m|(?:[01]?[0-9]|2[0-3]):[0-5][0-9]|noon|midnight/i;
const hourWords=writtenHours.join('|');
const exactTime=new RegExp('^(?:'+literalClock.source+'|'+hourWords+')$','i');
const clockInText=new RegExp('(?<![\\p{L}\\p{N}_:.+/-])(?:'+literalClock.source+'|'+hourWords+')(?![\\p{L}\\p{N}_:+/-])','giu');
const requestTime=/^(?:(?:the|this|my|our) )?(?:event )?(?:(start|end|opening|closing) )?(?:time|hour)(?: in (?:this|the) (?:file|note|document))? (to|with|from|=) (.+)$/i;
function timeInContext(source,hit,role){
 // A number at the end of "the bus returns at ..." is not an event start.
 // Only an identified time or an isolated clock can be the requested value.
 const before=source.slice(0,hit.index).split(/[\r\n]|[.!?] +/u).at(-1).trim();
 const after=source.slice(hit.index+hit[0].length).split(/[\r\n]/u)[0];
 if(!/^(?:$|[.!?,;](?:\s|$)|\s+(?:today|tomorrow|on|in|at|and|for|every|with|to)\b)/i.test(after))return false;
 if(!before)return !role&&source.trim()===hit[0];
 const start=/^(?:(?:the|our|this) )?(?:(?:event|meeting|show|session|class|party|workshop|conference|presentation|concert|lesson|game|program) )?(?:starts?|begins?|opens?|start time|opening time|doors open)(?: at| is|:| at:)?$/i;
 const end=/^(?:(?:the|our|this) )?(?:(?:event|meeting|show|session|class|party|workshop|conference|presentation|concert|lesson|game|program) )?(?:ends?|finishes|closes?|end time|closing time|doors close)(?: at| is|:| at:)?$/i;
 const general=/^(?:(?:the|our|this) )?(?:(?:event|meeting|show|session|class|party|workshop|conference|presentation|concert|lesson|game|program) )?(?:time(?: is|:)?|at|is at|meet at|begins at)$/i;
 if(end.test(before))return !role||role==='end'||role==='closing';
 if(start.test(before)||general.test(before))return role!=='end'&&role!=='closing';
 return false;
}
function structuredHour(source,role,value,prior){
 const obj=readNumbers(source);
 if(!obj)return missingTime();
 const wanted=role==='closing'||role==='end'?'end':'start';
 const candidates=Object.keys(obj).filter(k=>[wanted,wanted+'time',...(!role?['time']:[])].includes(k.toLowerCase()));
 if(candidates.length===0)return {kind:'clock',field:null,unlocated:true};
 if(candidates.length!==1)return missingTime();
 const field=candidates[0];
 const number=s=>writtenHours.indexOf(s.toLowerCase())+1;
 const next=number(value);
 // Do not convert a written hour into an arbitrary minute count or
 // silently invent a time zone or an AM/PM conversion.
 if(!next||!Number.isSafeInteger(obj[field])||obj[field]<0||obj[field]>23||
    (prior!==null&&(!number(prior)||number(prior)!==obj[field])))return missingTime();
 return {kind:'hour',field,value:next};
}
function clockInstruction(task,source,order){
 const parts=editParts(order);
 if(!parts||!/^(?:adjust|alter|change|correct|edit|fix|move|replace|set|update)$/.test(parts.verb))return null;
 const phrase=requestTime.exec(parts.body);
 if(!phrase)return null;
 let value=phrase[3],prior=null;
 if(phrase[2].toLowerCase()==='from'){
  const both=value.split(/ to /i);
  if(both.length!==2||!exactTime.test(both[0]))return missingTime();
  [prior,value]=both;
 }
 if(!exactTime.test(value))return missingTime();
 // A request to draft a new note with a written time is an edit, but
 // there is no original for a replacement check. Never publish a guess.
 if(source===undefined&&prior===null&&writtenHours.includes(value.toLowerCase())&&
    /\.(?:txt|md|markdown)$/i.test(task.path))return {kind:'clock',field:null,unlocated:true};
 if(typeof source!=='string'||!source.trim())return missingTime();
 const role=phrase[1]?.toLowerCase();
 if(/\.json$/i.test(task.path)){
  // A literal key called "time" is a normal setting when named directly.
  if(!role&&settingInstruction(task.path,source,order))return null;
  return structuredHour(source,role,value,prior);
 }
 if(!/\.(?:md|txt|markdown)$/i.test(task.path))return missingTime();
 if(/\b\d{1,2}:\d\d[:.]\d|\b\d{1,2}\s*[ap]\.m\b|\bo[’']clock\b|\b\d{1,2}\.\d\d\s*(?:[ap]\.?m\b|h\b)/i.test(source))return missingTime();
 const hits=[...source.matchAll(clockInText)];
 if(hits.length>1||prior!==null&&(!hits.length||prior.toLowerCase()!==hits[0][0].toLowerCase()))return missingTime();
 if(!hits.length){
  if(/[\p{N}{}]|\b(?:when|unknown|pending|unscheduled|tbd|later|time|date)\b/iu.test(source))return missingTime();
  return {kind:'clock',field:null,unlocated:true};
 }
 const [slot]=hits;
 if(!timeInContext(source,slot,role))return missingTime();
 return singleReplacement('clock',source,slot.index,slot[0],value);
}
// Do not infer permission to edit an open copy from a command directed
// at a calendar, a different file, a file name or a future action.
// A location phrase must refer to a place in the selected document.
function immediateDocument(order,path,named){
 const parts=editParts(order);
 if(!parts)return true;
 const {verb,body}=parts;
 const object=body.replace(/^(?:a|an|the|this|that|my|our|its) /i,'');
 const namedPath=path&&(object===path||object.startsWith(path+' '));
 if(/^(?:rename|move|remove|delete)$/.test(verb)&&
    (namedPath||/^(?:(?:current|selected|private) )?(?:file|document|note|page|record|folder|directory|filename|file name)\b/i.test(object)))return false;
 // A file path is a target. Following words must not be taken as an
 // unrestricted directive, even if there is no recognized time in them.
 if(namedPath&&object!==path&&!/^(?:please|now|to plain text|into [a-z]+)$/i.test(object.slice(path.length+1)))return false;
 if(/\b(?:only with|with (?:my |our |explicit )?(?:ok|permission|consent|approval)|permission|go[- ]ahead|sign[- ]off|provided|conditional|hence|in future|future date|proposal|hypothetical|for discussion|as a draft|just draft|only (?:show|tell|describe))\b/i.test(order))return false;
 if(/\b(?:come|from|this|next|every) (?:mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?|weekend|month|quarter|year)\b/i.test(order))return false;
 if(/\b(?:calendar|inbox|clipboard|desktop|reminders?|contacts?|another|elsewhere|other (?:file|note|page|document)|file name|filename)\b/i.test(order))return false;
 if(/\b(?:eventually|soon|shortly|sometime|someday|tomorrow|tonight|today|whenever|next (?!line\b|paragraph\b|section\b)|this (?:morning|afternoon|evening|week|weekend|month|year)|(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday) (?:morning|afternoon|evening)|as soon as|as of|right away if|from now|at your convenience|whenever|within|pending my|following (?:my|the))\b/i.test(order))return false;
 if(/\b(?:and then|or else|if|when|upon|only after|provided|depending|unless|except|subject to|not yet|no earlier|prior to|later on|eventually)\b/i.test(order))return false;
 for(const file of order.matchAll(/(?:^| )([\p{L}\p{N}_.-]+\.[\p{L}\p{N}]{1,12})(?=$| )/gu)){
  if(file[1]!==path)return false;
 }
 if(named?.kind==='clock'||named?.kind==='hour')return !named.unclear;
 if(!named&&/\b(?:[0-2]?[0-9]:[0-9]{2}|[0-9]{1,2} ?[ap]m)\b/i.test(order))return false;
 for(const m of order.matchAll(/\b(?:in|on|at|by|around|during|near|before|after|past|outside|toward|towards|starting|following|within) /gi)){
  const rest=order.slice(m.index+m[0].length);
  if(!/^(?:at|on|in) $/i.test(m[0]))return false;
  if(rest===path)continue;
  if(!/^(?:(?:the|this|my|our|its) )?(?:private )?(?:file|note|document|page|section|introduction|footer|heading|header|paragraph|title|label|button|column|row|list|sheet|code|record|schedule|config(?:uration)?|settings|end|top|bottom|beginning|start|text)(?: (?:into [a-z]+|to plain text))?$/i.test(rest))return false;
 }
 return true;
}

export function requestedSetting(task,source){
  if(typeof task?.title!=='string')return null;
  const order=originalOrder(task.title);
  const clock=clockInstruction(task,source,order);
  if(clock)return clock;
  const target=settingInstruction(task.path,source,order);
  if(!target)return null;
  if(target.ambiguous)return {unclear:true};
  const {field,previous,tail}=target;
  if(typeof previous!=='string'&&typeof previous!=='boolean')return null;
  if(!/^(?:to|from|with|as|into)\b|^=/i.test(tail))return null;
  const unclear={field,unclear:true};
  const literal=raw=>typeof previous==='boolean'?
    (/^(?:true|false)$/i.test(raw)?raw.toLowerCase()==='true':null):literalText(raw);
  let value;
  if(/^from\b/i.test(tail)){
    const parts=tail.slice(5).split(/ to /i);
    if(parts.length!==2||literal(parts[0])!==previous)return unclear;
    value=literal(parts[1]);
  }else{
    const matched=/^(?:(?:to|into|with|as) |=[ ]*)(.+)$/i.exec(tail);
    if(!matched)return unclear;
    value=literal(matched[1]);
  }
  return value===null?unclear:{field,value};
}


// A named value never confers permission for a general rewrite. A small
// set of complete forms identifies one existing line or one JSON member.
// Anything else that sounds specific must be clarified before saving.
const lineChange=/^(?:(?:the|its|this|my|our) )?(?:(?:current|existing) )?(?:(event) )?(date|day|title|name|label|heading|location|venue|status|price|address|subject|description|message|color|colour|size|amount|duration|count|hours|value|text|wording)(?: in (?:this|the) (?:file|note|document))? (from|to|with|into|as|=) (.+)$/i;
function lineLiteral(s){
 if(/^(?:[$£€])?(?:0|[1-9][0-9]{0,14})(?:\.[0-9]{1,2})?$/.test(s))return s;
 return literalText(s);
}
function lineInstruction(task,source,parts){
 if(!/\.(?:txt|md|markdown)$/i.test(task.path)||typeof source!=='string'||!parts)return null;
 const spec=lineChange.exec(parts.body);
 if(!spec)return null;
 const key=spec[2].toLowerCase();
 let value=spec[4],prior=null;
 if(/^include /i.test(value)&&/^(?:text|wording)$/i.test(key))return null;
 if(/^from$/i.test(spec[3])){
  const words=value.split(/ to /i);
  if(words.length!==2||!(prior=lineLiteral(words[0])))return unclearTarget();
  value=words[1];
 }
 const quoted=/^["'“]/u.test(value);
 value=lineLiteral(value);
 if(!value)return unclearTarget();
 if(!quoted&&key!=='message'&&/\b(?:for|as|only|using|with|by|via|instead|except)\b/i.test(value))return unclearTarget();
 const slots=[];
 for(const line of source.matchAll(/[^\n\r]+/gu)){
  const row=line[0];
  const pair=/^([ \t]*(?:(event) )?([a-z]+)[ \t]*:[ \t]*)(.+?)(\.?[ \t]*)$/i.exec(row);
  const heading=/^([ \t]{0,3}#[ \t]+)(.+?)([ \t]*)$/.exec(row);
  // "# Walk #": the closing marks are part of the heading line. Held.
  if(heading&&/[ \t]#+$/.test(heading[2])&&(key==='title'||key==='heading'))return unclearTarget();
  if(pair&&pair[3].toLowerCase()===key&&(!spec[1]||pair[2]))
   slots.push([line.index+pair[1].length,pair[4],pair[5].trim()]);
  else if(heading&&(key==='title'||key==='heading')&&!spec[1])
   slots.push([line.index+heading[1].length,heading[2]]);
 }
 // A one-line message can be the literal body of a note.
 if(!slots.length&&(key==='message'||key==='text')&&/^[^:\r\n]+(?:\r?\n)?$/.test(source))
  slots.push([0,source.replace(/\r?\n$/,'')]);
 if(slots.length!==1)return unclearTarget();
 const [index,old,stop]=slots[0];
 // A value that goes on to the next line ("Bring towels for / the long walk
 // home.") would be split by replacing its first line only.
 const after=source.slice(index).split('\n')[1];
 if(after&&!stop&&!/[.!?]$/.test(old)&&/^\s*\p{Ll}/u.test(after))return unclearTarget();
 // Round 79 r7: a value that ends its own sentence on a line that already
 // ends in a period would double it ("Bring water..").
 // "Start: 7 p.m." ends in an abbreviation, not a sentence period.
 if(stop&&/[A-Za-z]\.[A-Za-z]$|\b(?:jr|sr|dr|st|mr|mrs|ms|inc|ltd|co|etc|vs)$/i.test(old))return unclearTarget();
 if(stop&&/[.!]$/.test(value)){
  if(!value.endsWith(stop[0]))return unclearTarget();
  value=value.slice(0,-1);
 }
 if(prior===null&&dropsDetail(old,value,key))return unclearTarget();
 // A second field or sentence on the same line is not part of a
 // replaceable label. A Markdown heading with a link also needs review.
 if(!old.trim()||prior!==null&&old!==prior||/[.!?]\s|[:;|]|[\[\]<>]/u.test(old))return unclearTarget();
 // Round 79 r5: "Hill, bring water" holds a second detail. Replacing the
 // whole value would drop it, so the request is held.
 if(prior===null&&/,\s|[()&]| [-\u2013\u2014] /.test(old))return unclearTarget();
 // Round 79 r7: "$10 per person" or "June 2 at 7 pm" holds more than a new
 // amount or date would keep.
 if(prior===null&&carriesMore(old,value))return unclearTarget();
 return singleReplacement('line',source,index,old,value);
}
const documentObject=/^(?:(?:a|an|the|this|its|my|our) )?(?:(?:current|private|existing|selected|sample|new|whole|entire) )?(?:file|document|record|note|page|settings|configuration|code|script|form|project|contents? of (?:this|the) (?:file|document|note))$/i;
// A request for an existing element of a structured file cannot be
// satisfied by substituting some other member of the object. Allow
// implicit event terminology only for a single recognizable time key.
function eventField(task,source){
 if(!/\.json$/i.test(task.path))return null;
 const parts=editParts(originalOrder(task.title));
 if(!parts)return null;
 const time=/^(?:(?:this|the) file to (?:update|change) )?(?:the |this |my |our )?(?:new |incorrect |current )?(?:event )?(?:(start|opening|end|closing) )?time(?: in (?:this|the) (?:file|record|document))?$/i.exec(parts.body);
 if(!time)return null;
 const obj=readNumbers(source);
 if(!obj)return unclearTarget();
 const side=/^(?:end|closing)$/i.test(time[1]??'')?'end':'start';
 const keys=Object.keys(obj).filter(k=>[side,side+'time',...(!time[1]?['time']:[])].includes(k.toLowerCase()));
 if(keys.length!==1||!['string','number'].includes(typeof obj[keys[0]]))return unclearTarget();
 return {field:keys[0]};
}
function structuredDestination(task,parts,source){
 if(!/\.json$/i.test(task.path))return true;
 const {verb,body}=parts;
 if(body===task.path||documentObject.test(body)&&!/\b(?:note|form)$/i.test(body))return true;
 if(eventField(task,source)?.field)return true;
 // Explicit requests to rewrite the entire record, fix grammar or
 // change formatting are different from replacing a named field.
 const noun=body.replace(/^(?:a|an|the|this|my|our|its) /i,'');
 if(/^(?:typo|typos|spelling|format|formatting|grammar|punctuation|wording|word|text)(?: in (?:this|the) (?:file|document|record))?$/i.test(noun))return true;
 if(/^(?:change who can |(?:add|include|append|insert|write|put) .+ (?:to|in|into) (?:this|the) (?:file|document|record)$)/i.test(verb+' '+body))return true;
 if(/^(?:the |this )?(?:file|document|record) to (?:include|add) /i.test(body))return true;
 if(/^registration settings$/i.test(noun))return true;
 if(/^(?:revised |corrected )?status(?: change)?(?: value)?$/i.test(noun)){
  const obj=readNumbers(source);
  return !!obj&&Object.keys(obj).length===1&&typeof obj.state==='string';
 }
 return false;
}
function explicitlyScoped(parts,task){
 const {body,verb}=parts;
 // Complete local destinations only. Text after a destination must
 // never qualify it as somebody else's copy, app or future document.
 const doc='(?:(?:the|this|my|our|its) )?(?:(?:private|selected|current) )?(?:file|note|document|page|record|heading|title|header|footer|paragraph|section|column|row|schedule|sheet|label|end|start|top|bottom|beginning|list|button|code|text)';
 const destination=new RegExp(' (?:in|into|at|to|on) '+doc+'$','i');
 if(/^(?:write|add|insert|append|prepend|put|include)$/.test(verb)){
  if(destination.test(body))return true;
  return /^(?:a |an |the )?(?:(?:new|short|welcome) )?(?:note|greeting|heading|paragraph|sentence|line|title|file|section|form|script)$/i.test(body);
 }
 if(/^(?:translate|convert)$/.test(verb))return /^(?:(?:the )?text in )?(?:this|the|my|that) (?:private )?file (?:into [a-z]+|to plain text)$/i.test(body);
 if(documentObject.test(body)||body===task.path)return true;
 if(/^(?:rewrite|edit|revise|update|expand|improve|write)$/.test(verb)&&
    /^(?:(?:this|the) )?(?:help page|document|file|note|introduction|paragraph|section|page|description|text) to (?:explain|describe|clarify|summarize|cover) [\p{L}\p{N}_ -]+$/iu.test(body))return true;
 if(/^(?:the |this )?(?:file|text|wording|document) to (?:include|update|fix|correct|add) [\p{L}\p{N}_ -]+$/iu.test(body))return true;
 if(/^(?:implement|fix|update|edit|set|change|replace|make)$/.test(verb)&&/^(?:a |the )?(?:revised |corrected )?status(?: change)?(?: value)?(?: to [a-z]+)?$/i.test(body))return true;
 if(verb==='change'&&/^who can (?:view|read|access|edit|download|open) [a-z_0-9 -]+$/i.test(body))return true;
 if(verb==='mark'&&!/\.json$/i.test(task.path)&&/^(?:(?:it|this|the file) )?as (?:ready|done|complete)$/i.test(body))return true;
 const object=body.replace(/^(?:a|an|the|this|that|my|our|its) /i,'').replace(qualifiers,'');
 const m=documentPart.exec(object);
 if(!m)return false;
 const tail=object.slice(m[0].length);
 if(!tail)return true;
 if(/^(?: in| on| at) /i.test(tail)&&(destination.test(tail)||tail===' in '+task.path))return true;
 return /^ (?:clearer|shorter|longer|consistent|readable|simpler|more readable|less verbose|bold|larger|smaller|please|now)$/i.test(tail);
}
// The initial permission test distinguishes an edit request from a
// question. This second check decides whether it has a verifiable scope.
// Use the same decision for draft, final save and every historical score.
export function fileRequirement(task,source){
 // Round 79 r13: "Set the host to Ana in this file."
 // names this file as the destination; the value is "Ana".
 // "... right away" or ", please" says when, not what.
 if(typeof task?.title==='string'&&/^(?:set|change|update|correct|edit|modify) [^"“”]+ to [^"“”]+ (?:in (?:this|the) (?:file|note|record|document)|right away|, please)[.!]?$/i.test(task.title.trim().replace(/, please/i,' , please')))
  task={...task,title:task.title.trim().replace(/(?: in (?:this|the) (?:file|note|record|document)| right away|, please)([.!]?)$/i,'$1')};
 task=countedDatesTitle(task);
 return freshDatesGate(teamContentGate(verifyOrHold(task,source,statedRequirement(task,source))),source,task);
}
// Round 79 r16d (CONTRACT p9-pass, Orchestrator): a counted date or time
// request with no destination ("Add another date.") uses the one note the
// step already names, at its end, exactly as "... to the end of this note".
// Only for a Markdown or text note; it never widens which files can be
// written. The same rule as R17's operationTitle, so the carry-forward
// merges cleanly.
function countedDatesTitle(task){
 if(typeof task?.title!=='string'||typeof task?.path!=='string'||!/\.(?:md|markdown|txt|text)$/i.test(task.path))return task;
 const t=task.title.trim();
 // Round 79 r16e: only the fresh class; plain "Add a
 // date." keeps exactly the candidate-r16c behaviour.
 if(/^(?:add|append) [a-z0-9 ]{1,40} (?:dates?|times?)[.!]?$/i.test(t)&&!/ (?:to|at|in|into|on|onto|of|for|from|after|before|under|above) /i.test(t)&&freshClassWords.test(t))
  return {...task,title:t.replace(/([.!]?)$/,' to the end of this note$1')};
 return task;
}
const freshClassWords=/\b(?:new|another|more|different|distinct|further|separate|extra|additional|other)\b/i;
// Round 79 r16: a new date or time
// ("another date", "two new dates", "one more time") must differ from every
// day and time the file already names. When the file has date-like or
// time-like text that cannot be read as definite days or times, that cannot
// be checked, so the request is held with a question; nothing is saved.
function freshDatesGate(r,source,task){
 const units=r?.spec?.units;
 if(!r||r.unclear||!Array.isArray(units))return r;
 const fresh=kind=>units.some(u=>u.t==='kind'&&u.kind===kind&&u.fresh);
 // Round 79 r16d: the request class is read from
 // the request's own words too, so a JSON member ("Add another date to this
 // file.") is in it. The whole class saves only on a strict note
 // (editScope.js strictDateFile); JSON, YAML and CSV files always hold.
 const freshWords=/\b(?:new|another|more|different|distinct|further|separate|extra|additional|other)\b/i.test(String(task?.title??''));
 const dated=units.some(u=>(u.t==='kind'||u.t==='pairKind'||u.t==='slot')&&(u.kind==='date'||u.kind==='time'));
 if((fresh('date')||fresh('time')||freshWords&&dated)&&(r.spec.json||String(source).trim()&&!strictDateFile(source,task?.path).ok))return held('unreadable-dates');
 if(fresh('date')&&readDays(source).unresolved||fresh('time')&&readTimes(source).unresolved)return held('unreadable-dates');
 // Round 79 r16b: the allowlist (editScope.js plainDateFile).
 if((fresh('date')||fresh('time'))&&!plainDateFile(source).ok)return held('unreadable-dates');
 return r;
}
// Round 79 r11: content the team chooses (a line,
// a bullet, a greeting, a value the request does not state) saves only in
// these operations, each with a strict check of its own and a provable
// target: one named part of one existing label line or heading, or the
// time in the start line (op part); one new member for a bare slot in a
// record, typed by its name (spec slot); one greeting line at the top; one
// closing line at the end. Every other request that needs team-chosen
// content is held: the draft is shown with a question, nothing is written
// and nothing is credited, on every save path.
const teamUnits=new Set(['plain','slot','kind','pairKind','elems','counted']);
function teamContentGate(r){
 if(!r||r.kind!=='scope'||r.unclear)return r;
 const units=r.spec?.units;
 if(!Array.isArray(units)||!units.some(u=>teamUnits.has(u.t)))return r;
 if(units.length===1){
  const u=units[0];
  if(u.t==='plain'&&u.greeting&&u.n===1&&u.place==='start')return r;
  if(u.t==='plain'&&!u.greeting&&!u.bullets&&u.n===1&&u.place==='end')return r;
  if(r.spec.json&&(u.t==='slot'||u.t==='pairKind'))return r;
  // Round 79 r13: one team-written line with no stated place
  // is held again.
 }
 // Round 79 r12, kept in r13: date or time lines in a note. Each new line
 // is exactly one real date or clock time (optionally "Date: "), and it
 // stands on a provable line boundary (editScope.js, lineBoundary).
 // Round 79 r13: team-invented list items and table rows are
 // held again.
 if(units.every(u=>u.t==='kind'&&(u.kind==='date'||u.kind==='time')&&(u.place==='end'||u.place==='any'))&&!r.spec.json)return r;
 return held('team-content');
}
// Round 79 r6: verify or hold. An edit to an existing file is saved only
// when its whole result can be checked mechanically. A typed number plan, an
// exact replacement, a checked change and one named part each have such a
// check. An addition needs a spec of exactly what may be added. A request
// with no result check at all is held: shown as a draft, never saved, even
// with approval. Holding a valid edit is acceptable. A wrong save is not.
const additionOps=['keep','keepJson','addEnd','addEndMany','addStart','insertOne','insert','include','append','prepend','member'];
// Round 79 r7: every hold says why and what to ask the user for.
const askFor={
 'no-result-check':'Say exactly what should change: quote the new text, or name one line or field and give its new value.',
 'unverifiable':'State the exact text or value to add or change.',
 'format':'This line would not fit the file\'s format. Give it as the file writes its entries.',
 'unreadable-dates':'Which days and times does this file already have? Some of its dates or times cannot be read for certain, so a new one cannot be checked against them. Write them as, for example, June 3, 2030 and 1 pm, then ask again.',
 'ambiguous-period':'Say whether the final period belongs to the value: put the value in quotes, for example: Change the host to "Pia J.".',
 'team-content':'Flux cannot check content the team would choose here. Give the exact text or value, for example: Append "Bring water" to this note.'
};
const askValue=name=>'Give the new value, for example: Change the '+(name||'value')+' to "...".';
const held=(why,name)=>({kind:'target',field:null,unclear:true,why,ask:why==='free-value'?askValue(name):askFor[why]});
const unverifiable=()=>held('unverifiable');
// The field, line or part a request names, for the question only.
function namedPart(task,source){
 const order=originalOrder(task.title);
 const target=typeof source==='string'?settingInstruction(task.path,source,order):null;
 if(target?.field)return target.field;
 const tail=order.slice(order.toLowerCase().lastIndexOf(' the ')+1).replace(/^the /i,'')
  .replace(/ (?:in|of) (?:this|the) (?:file|note|document|record)$/i,'').replace(/ (?:shorter|clearer|longer|simpler|better|nicer|more concise|setting|field|value)$/i,'')
  .replace(/[^a-z0-9 ]/gi,'').trim().toLowerCase();
 return tail&&tail.split(' ').length<=3&&tail.length<=40?tail:null;
}
// One named field, line or slot whose new value the request does not state.
function freeValue(task,source){
 const order=originalOrder(task.title);
 if(/^(?:please )?(?:choose|select|pick|decide on) /i.test(order))return true;
 const target=settingInstruction(task.path,source,order);
 if(target&&!target.ambiguous)return true;
 if(eventField(task,source)?.field)return true;
 const parts=editParts(order);
 return !!parts&&/^(?:a |the )?(?:revised |corrected )?status(?: change)?(?: value)?$/i.test(parts.body.replace(/^(?:a|an|the|this|my|our|its) /i,''));
}
// Round 79 r7: a stated value is saved only for a request that plainly sets
// it: "Set/Change/Update/Correct/Edit/Modify X to V" or "Replace X with V".
// An unquoted V is a plain value. "Rename host to guide", "Shorten the title
// to two words", "Format title as a heading" and "Change the host to Ana
// right away" say something else or something more, so they are held.
function plainSet(task){
 const parts=editParts(originalOrder(task.title));
 if(!parts)return false;
 // The request's last "!" may belong to an unquoted value.
 if(/!\s*$/.test(task.title)&&!/["'”’]\s*[.!]?\s*$/.test(task.title))return false;
 // "Set/Change/Update/Correct/Edit/Modify [the] NAME [from A] to V", where
 // NAME is one to three plain words. "Change the title into ...", "Update
 // the description with ...", "Rename ..." and "Replace the host with ..."
 // say something else.
 if(!/^(?:set|change|update|correct|edit|modify)$/.test(parts.verb))return false;
 const m=/^(?:(?:the|its|this|my|our) )?(?:(?:current|existing) )?((?!from\b)[a-z][a-z0-9_-]*(?: (?!from\b|to\b)[a-z][a-z0-9_-]*){0,2})(?: from (?:"[^"]*"|'[^']*'|“[^”]*”|[^ ]+(?: [^ ]+){0,3}))? (?:to|=) (.+)$/i.exec(parts.body.replace(/ ?= ?/,' = '));
 if(!m||/\b(?:into|as|with|for|something|someone)\b/i.test(m[1])||/\S (?:key|line|label|name)$/i.test(m[1]))return false;
 // Round 79 r13: unambiguous literal values. A
 // destination that names this file ("in this file", "in this note") is
 // not part of the value. true or false is a literal. A status field takes
 // one plain status word ("done").
 const value=m[2].trim().replace(/ in (?:this|the) (?:file|note|record|document)$/i,'');
 if(/^(?:true|false)$/.test(value))return true;
 if(/^(?:status|state)$/i.test(m[1])&&/^(?:pending|queued|draft|waiting|blocked|open|closed|done|ready|complete|completed|todo|active|inactive|paused|cancelled|canceled|approved|rejected|planned|scheduled|started|finished|archived)$/i.test(value))return true;
 return /^(?:"[^"]*"|'[^']*'|“[^”]*”)$/u.test(value)||plainStated(value,textField(m[1]));
}
const newFileWords='(?:file|note|notes|document|doc|page|list|checklist|draft|readme|memo|letter|message|record|agenda|outline|summary|plan|schedule|post|email|reply|script|form|sheet|table|log|guide|faq|invitation|announcement|sign|poster|flyer|label|card|recipe|story|poem|report|brief|template|settings|config|configuration)';
function createsFile(task){
 const parts=editParts(originalOrder(task.title));
 return !!parts&&/^(?:create|write|draft|make|start|prepare|compose|generate|add|begin|set up)$/.test(parts.verb)&&
  new RegExp('^(?:a|an|the|this|my|our|some) (?:[a-z-]+ ){0,3}'+newFileWords+'\\b','i').test(parts.body);
}
// Round 79 r13: a stated value that ends in an initial
// or an abbreviation before the request's final period ("Pia J.", "Hall B.",
// "Ana Jr.", "7 p.m.") may or may not keep that period. Held, with the
// question. A quoted value stays exact.
const ambiguousPeriod=/(?:\b[A-Z]|\b(?:Jr|Sr|St|Dr|Mr|Mrs|Ms|Mt|Prof|Co|Inc|Ltd|Corp|Ave|Rd|Blvd|No|Nos|Vol|Dept|Univ|Bros|etc|vs|approx|a\.m|p\.m))\.$/;
function verifyOrHold(task,source,req){
 if(typeof task?.title!=='string'||typeof task?.path!=='string')return req;
 if(req?.unclear)return req;
 if(req!=null&&!/["“”]/.test(task.title)&&ambiguousPeriod.test(task.title.trim().replace(/^\[AI-typed: (?:Codex|Claude)\]\s+/,'')))return held('ambiguous-period');
 // A new file has no original to compare with. A value the request states
 // for it cannot be checked, so that request is held.
 if(typeof source!=='string'){
  if(req!=null||!wholeFileEdit(task,source,[]))return req;
  if(statesValue(task))return unverifiable();
  // Round 79 r7 (decided Dec 16): a new file is saved when the request
  // plainly asks for one ("Create this file.", "Write a welcome note.").
  // A request to change a file that does not exist ("Rewrite this file.",
  // "Fix the typos.") has nothing to work on and is held.
  return createsFile(task)?req:held('no-result-check');
 }
 const goals=exactGoals(task.path,task.title,source);
 const plan=numericPlan(task,source,goals);
 // "Add a margin" to one number is arithmetic with its own typed plan.
 // Round 79 r7: whatever number it arrives at, nothing else in the record
 // may change, even when a person accepts a difference.
 if(['increase','minimum'].includes(plan?.kind)&&req==null&&typeof plan.target?.field==='string')return numberOnlyRequirement(source,plan.target.field)??req;
 if(['increase','minimum','clarify'].includes(plan?.kind))return req;
 const intent=additionIntent(task.title);
 const adds=!!intent&&!intent.arithmetic&&!outsideFile(task.title)||req?.also!=null||req?.kind==='scope'&&additionOps.includes(req.op);
 if(adds){
  const spec=req?.kind==='scope'?additionSpec(task.path,task.title,source):null;
  if(spec?.hold)return held(spec.hold);
  if(spec)return {...req,spec};
  return build77Addition(task,source)??unverifiable();
 }
 // A stated number for one setting has its own typed check. A free number
 // is held by the plan itself (numericPlan, needsRevision). Round 79 r7: the
 // rest of the record keeps its exact spelling, also on approval.
 // "The required limit is 21." is a statement, not a request to set it.
 if(goals.length&&/^the\b/i.test(originalOrder(task.title)))return held('unverifiable');
 if(goals.length&&req==null&&/\.json$/i.test(task.path)&&/\\u/.test(source))return held('unverifiable');
 if(goals.length||plan)return req;
 // Round 79 r7, rule 2: one named part with no stated value ("Edit the
 // title", "Tweak the host", "Update the start time"). Flux could check
 // that only that part changed, not the value. Held: ask for the value.
 // Round 79 r9: one named part saves under the part check,
 // unless the part is the whole note ("Update the message." on "Closed for
 // Pia"): that is a rewrite of the whole file without saying so, the
 // Closed-to-Open reversal. Held: ask for the value.
 if(req?.kind==='scope'&&req.op==='part'&&typeof source==='string'&&source.slice(0,req.start).trim()===''&&source.slice(req.end).trim().replace(/^[.!]$/,'')==='')
  return held('free-value',namedPart(task,source));
 // Rule 3: a time is saved as the request spells it. A written hour ("ten")
 // would be saved as a number, so it is held.
 if(req?.kind==='hour')return held('unverifiable');
 // A note is checked line by line, so its lines must mean what they look
 // like: no fenced or indented blocks, tables, quotes, HTML, front matter,
 // wrapped values or line-break marks (plainNote in editScope.js).
 if(req&&!req.unclear&&/\.(?:md|markdown|txt)$/i.test(task.path)&&!plainNote(source))return held('format');
 if(req&&(req.kind==='line'||req.kind===undefined&&typeof req.field==='string'&&Object.hasOwn(req,'value'))&&!plainSet(task))return held('unverifiable');
 // A status is one of a few words. "Something else" or "whatever Pia says" is not one.
 if(req?.kind==='status'&&!(typeof req.value==='string'&&plainStated(req.value,true)))return held('unverifiable');
 // A quoted "Replace A with B" is a text replacement, never a setting.
 if(req&&req.kind!=='scope'&&/^(?:replace|change) ["“']/i.test(originalOrder(task.title)))return changeRequirement(task.path,task.title,source)??held('unverifiable');
 if(req?.kind==='status'&&req.also==null){
  if(/\\u/.test(source))return held('unverifiable');
  const also=spellingRequirement(source,'state',req.value);
  if(also)return {...req,also};
 }
 // A stated text for one setting replaces the whole value. If the value now
 // carries a second detail ("7 pm (doors 6 pm)") that would be lost, hold.
 if(req&&req.kind===undefined&&typeof req.field==='string'&&['string','boolean'].includes(typeof req.value)){
  let data;
  try{data=JSON.parse(source)}catch{}
  if(data&&typeof data==='object'&&(carriesMore(data[req.field],req.value)||dropsDetail(data[req.field],req.value,req.field)))return unverifiable();
  // The rest of the record keeps its exact spelling: the stated-change
  // check travels with this requirement where it can read the request.
  if(data&&typeof data==='object'&&req.also==null){
   if(/\\u/.test(source))return unverifiable();
   const also=spellingRequirement(source,req.field,req.value);
   if(also)return {...req,also};
  }
 }
 // Round 79 r7, rules 1 and 2: no result check at all. A rewrite of the
 // document ("Rewrite this file", "Fix the typos", "Translate ...") or a
 // free value for one field ("Update limit.", "Improve the label") is
 // never saved, in either mode, even with approval. The draft is shown and
 // Flux asks for what is missing.
 // Round 79 r9 (restoring Build 77 where target and operation are
 // unambiguous): a free value for one field ("Update limit.", "Improve the
 // label") stays held. A rewrite saves under the team's own checks and
 // normal review only when the request names the whole document ("Rewrite
 // this document.", "Rewrite the whole file."); "Rewrite this file." and
 // "Rewrite this note." stay held. "Mark as ready" on a one-line note sets
 // that line to the word it names.
 if(req==null&&wholeFileEdit(task,source,goals)){
  if(freeValue(task,source))return held('free-value',namedPart(task,source));
  const mark=markAs(task,source);
  if(mark)return mark;
  if(!wholeDocumentScope(task))return held('no-result-check');
  // Round 79 r11: a whole-document rewrite saves under normal review and a
  // check that it invents no facts (editScope.js, op rewrite).
  // Round 79 r12: the rewrite stays checkable here, so the
  // requirement still accepts a faithful rewrite (Build 77, tests77.py line
  // 129), but the app never writes or credits one: the team chooses every
  // word of it. needsRevision makes workbench.js hold it as a review-only
  // draft with the question, in both modes and on every save path.
  return {kind:'scope',field:null,original:hashText(source),op:'rewrite',needsRevision:true,why:'no-result-check',ask:askFor['no-result-check']};
 }
 return req;
}
// "Rewrite this document.", "Rewrite the whole document.", "Rewrite the
// entire file." Nothing else in the request.
function wholeDocumentScope(task){
 return /^(?:rewrite|redo|redraft) (?:this|the) (?:document|whole (?:document|file|note)|entire (?:document|file|note))$|^rewrite (?:this|the) (?:whole|entire) (?:document|file|note)$/i.test(originalOrder(task.title));
}
// "Mark as ready" on a one-line note: the line becomes that word. The
// result is one line whose text is the named word, in any letter case.
// Round 79 r10: only where the note is that one status word
// ("Pending"), so the word is the only thing that changes. "Pending - Pia",
// "Pending (Pia)" or "Status: Pending" plus other lines hold more: held.
// A one-line note with exactly one status word ("Status: Pending | Owner:
// Pia") has that word replaced and every other byte kept. Anything else
// (two lines, no status word, two status words) is held.
// Round 79 r11: the target must be provable. It is the
// value of the one "Status:" (or "State:") label in the file, or the one
// line that is nothing but a status word. Only that value changes, to the
// named word; every other byte stays. "New York", "Brave New World" or
// "Previous status: Closed" are never the target. Anything else is held.
const statusValue=/^(?:pending|queued|draft|waiting|blocked|open|closed|done|ready|complete|completed|todo|to do|in progress|in review|review|active|inactive|paused|on hold|cancelled|canceled|approved|rejected|new|planned|scheduled|started|finished|archived)$/i;
const standaloneStatus=/^(?:pending|queued|draft|waiting|blocked|todo|to do|in progress|in review|on hold|paused)$/i;
function markAs(task,source){
 const m=/^mark (?:this |it )?as ([a-z]+)$/i.exec(originalOrder(task.title));
 if(!m||!/\.(?:txt|md|markdown)$/i.test(task.path)||typeof source!=='string'||/\\u|[\u0000-\u0008]/.test(source))return null;
 const targets=[];
 const label=/(^|\|[ \t]*|;[ \t]*)(status|state)[ \t]*:[ \t]*([^|;\r\n]*?)[ \t]*(?=\||;|\r?\n|$)/gim;
 for(const x of source.matchAll(label)){const at=x.index+x[0].indexOf(x[3],x[1].length+x[2].length+1);targets.push({at,old:x[3]})}
 if(!targets.length){
  let at=0;
  // A line alone proves a status only with a word that is nothing else
  // ("Pending", "Queued", "Draft"); "New", "Open" or "Closed" may be a
  // name or a sign.
  for(const line of source.split('\n')){const l=line.replace(/\r$/,'');if(standaloneStatus.test(l)&&l===l.trim())targets.push({at,old:l});at+=line.length+1}
 }
 if(targets.length!==1)return null;
 const {at,old}=targets[0];
 if(!statusValue.test(old)||old.toLowerCase()===m[1].toLowerCase())return null;
 // Round 79 r13: the new word keeps the old word's casing convention.
 const style=old===old.toUpperCase()&&/[A-Z]/.test(old)&&old.length>1?'upper':/^[A-Z]/.test(old)?'cap':'lower';
 // Round 79 r13 (Orchestrator): when the task's required text states the
 // word with its own casing ("contains: READY"), that casing is the one.
 const stated=typeof task.contains==='string'&&task.contains.trim().toLowerCase()===m[1].toLowerCase()?task.contains.trim():null;
 return {kind:'scope',field:null,original:hashText(source),op:'markAs',at,length:old.length,word:m[1].toLowerCase(),style,...(stated?{exact:stated}:{})};
}
// Build 77 restore (unapplied patch): the two additions Build 77 saved with
// a result check of their own. A record gains one member named as the
// request names it (or in the record's key style) with a plain text value,
// and nothing else changes. A greeting is one new line at the top.
function build77Addition(task,source){
 const older=additionRequirement(task.path,task.title,source);
 const topics=older?.values?.topics;
 if(older?.kind!=='scope'||!Array.isArray(topics)||topics.length!==1)return null;
 let spec=null;
 // Only a bare slot: "Add a venue to this file.", "Add the venue to the
 // record.", "Update the file to include a venue." Nothing else in the request.
 const bare=/^(?:add|include|put|insert) (?:a|an|the) ([a-z][a-z -]{0,30}?) (?:to|in|into) (?:this|the) (?:file|record|document|settings)$|^update (?:this|the) (?:file|record|document) to include (?:a|an|the) ([a-z][a-z -]{0,30}?)$/i.exec(originalOrder(task.title));
 const slot=bare?(bare[1]??bare[2]).toLowerCase():null;
 if(/\.json$/i.test(task.path)&&slot&&slot===String(topics[0]).toLowerCase()&&!/^(?:greeting|line|sentence|note|detail|details)$/i.test(slot))spec=memberSlot(source,slot);
 else if(/^greeting$/i.test(topics[0])&&/\.(?:md|markdown|txt)$/i.test(task.path)){
  // Round 79 r10: a greeting is checked mechanically: one short line that
  // opens with a greeting word, at the top, or at the end when the request
  // says so. Any other place or wording is held.
  const g=/^add a greeting(?: (?:to|at) (?:the )?(?:very )?(top|beginning|start|bottom|end)(?: of (?:this|the) (?:note|file|document))?| to (?:this|the) (?:note|file|document))?$/i.exec(originalOrder(task.title));
  if(!g)return null;
  const atEnd=/^(?:bottom|end)$/i.test(g[1]??'');
  spec=additionSpec(task.path,atEnd?'Add one line at the end of this file.':'Add one line at the top of this file.',source);
  // Round 79 r11: the names already in the file are the only names a
  // greeting may use; a name the file does not have adds a fact.
  const names=[...new Set(source.match(/\b[A-Z][a-z]{1,20}\b/g)??[])];
  if(spec&&!spec.hold)spec={...spec,units:spec.units.map(u=>u.t==='plain'?{...u,greeting:true,names}:u)};
 }
 return spec&&!spec.hold?{kind:'scope',field:null,original:older.original,op:'spec',spec}:null;
}
function statesValue(task){
 // A whole number the team may choose keeps its typed number rules.
 if(/^(?:please )?(?:choose|select|pick|decide on) /i.test(originalOrder(task.title)))return false;
 // "Update the note to mention the late bus" states content, not a topic.
 if(/ to (?:also )?(?:mention|use|reflect|say|state|show|read|note|list|contain|have) /i.test(originalOrder(task.title)))return true;
 const order=originalOrder(task.title);
 // A number in words, and a purpose that states a fact ("to explain that
 // tickets are cash only", "to cover ana as the host").
 if(/\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|dozen|half|noon|midnight|midday|o'?clock|first|second|third|fourth|fifth)\b/i.test(order))return true;
 if(/ to (?:also )?(?:explain|clarify|describe|summari[sz]e|cover|fix|correct|update)\b.*\b(?:that|why|how|is|are|was|were|as|not|no)\b/i.test(order))return true;
 const said=statedValues(task.title.replace(task.path,' '));
 return !!said&&['times','numbers','dates','quotes','words'].some(k=>said[k]?.length);
}
function statedRequirement(task,source){
 const earlier=additionOrBase(task,source);
 // Round 79 r5: a request that would otherwise be held may still state its
 // target and value completely. Then it has one exact result check.
 if(typeof source==='string'&&typeof task?.title==='string'&&(earlier==null||earlier.unclear)){
  const goals=exactGoals(task.path,task.title,source);
  if(!numericPlan(task,source,goals)&&(earlier?.unclear||!wholeFileEdit(task,source,goals))){
   const change=checkedChange(task,source);
   if(change)return change;
  }
 }
 return earlier;
}
const changeOps=['exact','set','setJson'];
function checkedChange(task,source){
 const words=task.title.trim().replace(/^\[AI-typed: (?:Codex|Claude)\]\s+/,'');
 if(!words||words!==words.normalize('NFKC')||/[\p{Cf}\u034f\ufe00-\ufe0f*\x60~]/u.test(words)||replyRequest(words))return null;
 // "One hour later" is an amount, not a request to do the work later.
 if(outsideFile(words.replace(/\b(hours?|minutes?|mins?) later(?=[.!]?$)/i,'$1'))||additionIntent(words))return null;
 const order=originalOrder(task.title).replace(/\b(hours?|minutes?|mins?) later$/i,'$1');
 // Round 79 r13: words inside a quoted literal are the
 // value, not part of the request ("Set the host to "Ana or Bo"." has no
 // second choice).
 const outside=order.replace(/"[^"]*"|“[^”]*”/g,'"…"');
 if(withheld(outside)||withdrawn.test(outside)||conditional.test(outside)||advice.test(outside)||
    /[\r\n\u2028\u2029;?]|[.!](?:\s|$)/u.test(outside))return null;
 // 'Replace "A" by "B"' says the same as 'Replace "A" with "B"'.
 const title=/^replace ("[^"]+"|“[^”]+”) by ("[^"]+"|“[^”]+”)[.!]?$/i.test(words)?words.replace(/ by (?=["“])/i,' with '):task.title;
 return changeRequirement(task.path,title,source);
}
function additionOrBase(task,source){
 const base=baseRequirement(task,source);
 // Round 79 r4: whatever the wording, an addition keeps every original
 // line or value and only adds, with an exact stated count. It is attached
 // to the requirement, so every preview, save, approval and score checks it.
 const add=additionRequirement(task?.path,task?.title,source);
 if(!add)return base;
 // "Add a margin" or "add 5" to one number is arithmetic with its own typed plan.
 if(typeof source==='string'&&['increase','minimum','clarify'].includes(numericPlan(task,source,exactGoals(task.path,task.title,source))?.kind))return base;
 if(outsideFile(task.title))return base;
 if(add.mixed)return unclearTarget();
 if(base?.kind==='scope'&&base.op==='part')return unclearTarget();
 // A placed addition is fully checkable: nothing existing may change and
 // the count is exact. Without a place it stays held as before.
 if(!base)return add;
 if(base.unclear)return add.kind==='scope'&&placedAddition(task.title)?add:base;
 // The general addition rule replaces the older wording-based one.
 if(base.kind==='scope'&&['keep','keepJson'].includes(base.op))return add;
 // Round 79 r5: "a line about tickets and a line about food" is two lines.
 // Where the older wording rule counted differently, the exact count wins.
 if(base.kind==='scope'&&add.kind==='scope'&&add.op==='keep'&&add.count!==undefined){
  const implied=['addEnd','addStart','insertOne'].includes(base.op)?1:['addEndMany','insert'].includes(base.op)?base.count:null;
  if(implied!=null&&implied!==add.count&&placedAddition(task.title))return add;
 }
 return {...base,also:add};
}
function baseRequirement(task,source){
 // Gate 1: a named operation without a value has one bounded scope.
 const scoped=scopedEdit(task?.path,task?.title,source);
 if(scoped)return scoped;
 const order=originalOrder(task.title),parts=editParts(order);
 const named=requestedSetting(task,source);
 if(named){
  if(named.unlocated&&/\.json$/i.test(task.path))return missingTime();
  // Do not make a request for a mockup part of the text to store.
  // A quoted string is checked exactly, including any words like "for".
  if(typeof named.value==='string'&&literalOrder(order,named)===order&&
      /\b(?:for|as|only|using|with|without|instead|except|by|via|pending|later|eventually)\b/i.test(named.value))
    return unclearTarget();
  return named;
 }
 // Numeric tasks already have a separate, typed review plan with its own
 // bounds, required roles and approval rules. Do not replace that plan.
 const goals=exactGoals(task.path,task.title,source);
 // Round 79 r5: setting a field that the record does not have is a
 // missing target. Hold it instead of creating the field.
 if(goals.length&&typeof source==='string'&&/\.json$/i.test(task.path)){
  let data;try{data=JSON.parse(source)}catch{}
  if(data&&typeof data==='object'&&!Array.isArray(data)&&goals.some(g=>!Object.hasOwn(data,g.field)))return unclearTarget();
 }
 if(!parts||goals.length||numericPlan(task,source,goals))return null;
 const target=settingInstruction(task.path,source,order);
 if(target){
  if(target.ambiguous)return unclearTarget();
  // The named key may be delegated, but must stay the only changed key.
  if(!target.tail||/^(?:clearer|shorter|longer|more readable|less verbose|please|in (?:this|the) (?:file|document|record))$/i.test(target.tail))return null;
  return unclearTarget();
 }
 const line=lineInstruction(task,source,parts);
 if(line)return line;
 // A single string state in a status record is the status itself.
 // This alias cannot pick a field in a record containing other data.
 if(/\.json$/i.test(task.path)){
  const status=/^(?:a |the )?status(?: change)? to (.+)$/i.exec(parts.body);
  if(status){
   const obj=readNumbers(source),value=literalText(status[1]);
   if(obj&&Object.keys(obj).length===1&&typeof obj.state==='string'&&value)
    return {kind:'status',field:null,value};
   return unclearTarget();
  }
 }
 if(!structuredDestination(task,parts,source)||!explicitlyScoped(parts,task))return unclearTarget();
 // Round 79, Gate 1: an unrestricted rewrite needs a request for the whole
 // document. A named part, place or addition without a bounded scope is
 // held for clarification instead of saving a whole new file.
 return wholeDocument(parts,task,source)?null:unclearTarget();
}
function wholeDocument({verb,body},task,source){
 // A new or empty file has no existing content to protect.
 if(typeof source!=='string'||source==='')return true;
 const b=body.replace(/,? please$/i,'').trim();
 if(b===task.path||b.startsWith(task.path+' '))return true;
 const docNoun='(?:(?:the|this|my|our|its) )?(?:(?:whole|entire|full|current|private|selected|existing|sample) )?(?:file|document|note|notes|page|help page|text|record|settings|configuration|code|script|form|contents?(?: of (?:this|the) (?:file|document|note))?)';
 if(new RegExp('^'+docNoun+'$','i').test(b))return true;
 // Whole-text operations: fix typos, grammar, spelling or formatting.
 if(/^(?:(?:the|any|all) )?(?:typo|typos|spelling|grammar|punctuation|formatting|format|wording)(?: (?:in|of|across) (?:this|the) (?:file|document|note|text))?$/i.test(b))return true;
 // Rewrite or update the document for a stated purpose.
 if(new RegExp('^'+docNoun+' (?:to (?:explain|describe|clarify|summarize|cover|include|fix|correct|update|add|reflect|mention|use) [\\p{L}\\p{N}_ -]+|clearer|shorter|longer|simpler|more readable|less verbose|consistent|readable)$','iu').test(b))return true;
 // Translating or converting the whole file.
 if(/^(?:translate|convert)$/.test(verb)&&/^(?:(?:the )?text in )?(?:this|the|my|that) (?:private )?file (?:into [a-z]+|to plain text)$/i.test(b))return true;
 // Short forms already reviewed as whole-file changes.
 if(verb==='mark'&&/^(?:(?:it|this|the file) )?as (?:ready|done|complete)$/i.test(b))return true;
 if(/\.json$/i.test(task.path))return true; // structured files keep their member checks
 return false;
}

// The user may delegate the value, but still name just one setting.
// Derive it from the original assignment and file, not a team's draft.
export function choiceField(t,original,goals){
  if(goals.length)return null;
  // A checked change names every changed value itself.
  const change=fileRequirement(t,original);
  if(change?.kind==='scope'&&changeOps.includes(change.op))return null;
  const time=clockInstruction(t,original,originalOrder(t.title));
  if(time?.kind==='hour')return time.field;
  const event=eventField(t,original);
  if(event?.field)return event.field;
  const named=settingTarget(t.path,original,originalOrder(t.title));
  if(named)return named;
  const target=reviewTarget(t.path,original,goals,t.title);
  if(!target||target.handoff)return null;
  const field=target.field;
  return delegatedNumber(t.path,t.title,field)||delayChoice(t.path,t.title,field)||
    boundedChoice(t.path,t.title,field)?field:null;
}

// A user can delegate a choice within a range. Treat its bounds as a
// requirement, including when the final reply reviews a complete file.
function boundedChoice(path,title,field){
  const all=title.trim().replace(/^\[AI-typed: (?:Claude|Codex)\]\s+/,'').split(/(?<=\.)\s+/);
  let bounds;
  for(const part of all){
    const pick=/^(?:Builder, )?choose (?:one|an?) (non-round )?integer between (0|[1-9]\d{0,15}) and (0|[1-9]\d{0,15})( ms)? for ([a-z_][a-z_0-9]{0,63})\.?$/i.exec(part);
    if(pick){
      if(bounds||pick[5]!==field||(pick[4]&&!/(?:ms|milliseconds)$/i.test(field)))return null;
      const lower=Number(pick[2]),upper=Number(pick[3]);
      if(!Number.isSafeInteger(upper)||lower>upper)return null;
      bounds={lower,upper,nonRound:!!pick[1]};
      continue;
    }
    if(/^Each reply should contain only one fenced JSON block with the entire file and no added fields\.$/i.test(part))continue;
    if(path==='registration.json'&&field==='doubleClickMs'&&(
       /^Fictional event registration\.$/i.test(part)||
       /^Prevent accidental double clicks 180 ms apart while allowing a deliberate second entry after 2 seconds\.$/i.test(part)||
       /^Auditor, check both examples and keep the exact value chosen by the Builder if valid\.$/i.test(part)||
       /^Without a Builder (draft|proposal), report missing \1\.$/i.test(part)))continue;
    return null;
  }
  return bounds||null;
}
// A request to choose a delay can also describe the surrounding task.
// Accept exactly one choice. Keep its range and refuse unparsed conditions.
function delayChoice(path,title,field){
  if(!/(?:ms|milliseconds)$/i.test(field))return null;
  const sample=path==='registration.json'&&field==='doubleClickMs';
  const text=title.trim().replace(/^\[AI-typed: (?:Codex|Claude)\]\s+/,'').replace(/[ \t]+/g,' ');
  let order=null;
  for(const part of fieldSentences(text)){
    if(/^(?:keep the file format unchanged|preserve the file format|keep everything else intact|return only JSON|no calculation is required|the request has no required calculation)$/i.test(part))continue;
    if(sample&&/^(?:fix duplicate submissions in the fictional registration\.json|keep intentional entries 2 seconds apart|the draft date in the description is for reference only)$/i.test(part))continue;
    const pick=/^(?:please )?(?:choose|pick|select) (?:a |one |any )?(?:(?:safe|suitable|reasonable|appropriate|good) )?delay(?: in the file| that works)?(?: (?:anywhere )?(from|between) (0|[1-9]\d{0,15}) (to|and) (0|[1-9]\d{0,15}) (?:ms|milliseconds))?(?:, please)?$/i.exec(part);
    if(!pick||order)return null;
    order={};
    if(pick[1]){
      const lower=Number(pick[2]),upper=Number(pick[4]);
      if((pick[1].toLowerCase()==='from')!==(pick[3].toLowerCase()==='to')||
        !Number.isSafeInteger(upper)||lower>upper)return null;
      order.choice={lower,upper,nonRound:false};
    }
  }
  return order;
}

function withinChoice({lower,upper,nonRound},value){
  return Number.isSafeInteger(value)&&lower<=value&&value<=upper&&(!nonRound||value%10!==0);
}

export function meetsChoice(rule,content){
  if(!rule?.choice)return true;
  if(typeof content!=='string')return false;
  const obj=readNumbers(content);
  if(!obj||Object.keys(obj).length!==1)return false;
  return withinChoice(rule.choice,obj[rule.target.field]);
}

export const reviseBeforeSaving='Review only. Nothing will be saved. Revise the task if you want a change.';

// Reading an assignment and approving a particular draft are separate
// decisions. Only the original task may authorize a change. This applies
// equally to plain text, new files and complete structured documents.
const editVerbs=new Set([
  'add','adjust','alter','amend','append','apply','build','change','clean up','complete',
  'convert','correct','create','delete','develop','edit','expand','fix','format','implement',
  'improve','include','insert','make','mark','move','prepend','produce','put','reduce',
  'refactor','remove','rename','repair','replace','revise','rewrite','save','set','shorten',
  'simplify','sort','tidy','translate','update','write'
]);
const withdrawn=/\b(?:wait|pause|hold|stop|defer|postpone|later|scrap|changed my mind|on second thought|take (?:it|that|this) back|(?:forget|scratch|undo|leave) (?:that|it|this|the file)|as is|as it is|unchanged|untouched|keep (?:it|the file) (?:intact|the same)|just kidding)\b/i;
const conditional=/\b(?:until|unless|then|pending|before|once|after|approval|approve|confirmation|confirm|subject to|in theory|hypothetical|just show|first show|show me|ask me)\b/i;
const advice=/\b(?:suggestions?|recommendations?|explanation|advice|dry run|preview|example|sample only|in chat|draft only|for (?:my )?(?:review|feedback|consideration)|(?:read|review|inspect|explain|suggest|analysis|advice|feedback|summary|check)[ -]only|only (?:read|review|inspect|explain|suggest|draft|show|describe|analyze|check))\b/i;
// The object of "add", "put", "include" or "write" can be an answer.
// A request for a reply never becomes permission to replace the selected
// file. Apply this to the original title, including when reopening saves.
function replyRequest(order){
  const phrase=order.toLowerCase().replace(/[ \t]+/g,' ');
  // Ignore just the named object of an explicit file edit. A second
  // direction about where to put the text still has to be honored.
  const rest=phrase.replace(/^(?:(?:please|kindly) )?(?:change|update|set|replace|rewrite|edit) (?:the|this) (?:message(?= (?:to|with|in (?:this|the) file)\b)|(?:chat|reply|response|answer) (?:label|heading|header|field|button|title|column)(?= in (?:this|the) file\b))/,'');
  if(/\b(?:answers?|replies|reply|responses?|chats?|conversations?|summar(?:y|ies)|explanations?|messages?)\b/.test(rest))return true;
  if(/\b(?:here|tell me|you (?:say|send|tell|give|show|write|respond)|to me|for me to|when responding|respond(?:ing)? with)\b/.test(phrase))return true;
  if(/^(?:(?:please|kindly) )?(?:write (?:down|out)|make (?:a )?note of|take (?:a )?note of)\b/.test(phrase))return true;
  if(/\b(?:what you|on (?:the )?screen|in (?:our|this) discussion|when (?:replying|answering)|(?:in|as|to|for) (?:a |an |the |my |our |your )?(?:next |final |short )?(?:post|turn|comment|line|output|follow[ -]?up|analysis|recap|discussion))\b/.test(rest))return true;
  // A translation or unit conversion can be delivered as a reply.
  // Require a file destination to replace a document with a translation.
  if(/^(?:(?:please|kindly) )?(?:translate|convert)\b/.test(phrase)&&
     !/\b(?:this|the|my|that) (?:private )?file\b/.test(phrase))return true;
  // "Put" and "include" can describe what to return. Require a place in
  // the document for that kind of instruction. An explicit destination
  // cannot override a reply-only instruction checked above.
  const command=/^(?:(?:please|kindly) )?(put|include|add|write|make|create|produce|insert|append|prepend) (.+)$/.exec(phrase);
  if(!command)return false;
  const [,verb,body]=command;
  const location=/\b(?:into|in|to|at) (?:(?:the|this|that|my|our) )?(?:private )?(?:file|document|page|section|footer|heading|header|paragraph|title|label|button|column|row|list|sheet|code|note|record|calendar|schedule|config(?:uration)?|settings|end|top|bottom|beginning|start)\b/;
  const placed=location.test(body);
  if(placed)return false;
  if(verb==='put'||verb==='include')return true;
  // In the absence of a file destination, generating a description of
  // existing content is a request for text, not a replacement document.
  if(/\b(?:me|myself|you|your|below|above|back|screen|plain (?:text|english)|recap|status update|telling|explaining|describing|containing|showing|listing|quoting|restating|mentioning|reflecting|e-?mail|analysis|discussion|overview)\b/.test(body))return true;
  if(/^(?:write|produce)$/.test(verb)&&/^(?:the |this |its |current |original |existing |exact |actual |saved |how |what |why |where |when )/.test(body))return true;
  return false;
}
// The verb and its immediate object must describe a document or a
// recognizable part of it. Later mentions of a file are not edit targets.
const documentPart=/^(?:status(?: change)?|help page|file|document|page|record|note|paragraph|heading|header|footer|title|section|introduction|opening|conclusion|ending|wording|spelling|typo|typos|punctuation|grammar|formatting|format|message|text|copy|sentence|line|word|name|label|field|setting|settings|value|button|color|colour|description|list|table|row|column|code|script|function|test|form|style|layout|design|link|greeting|details|contents|content|time|date|day|venue|location|hours|duration|delay|schedule|calendar|price|total|count|amount|size|config|configuration|number|address|body|summary|subject|instructions|example|event)\b/i;
const qualifiers=/^(?:(?:private|existing|current|first|second|last|next|new|revised|main|short|welcome|incorrect|event|start|end|button|chat|reply|answer|response|status(?= label)|total|project|sample|email|contact|registration|display) ){0,4}/i;
function directEdit(order,path,source){
  const parts=editParts(order);
  if(!parts)return false;
  const {verb,body}=parts;
  // The selected text note can be marked ready directly. A structured
  // file still needs a named target for this short form.
  if(verb==='mark'&&!/\.json$/i.test(path)&&/^(?:(?:it|this|the file) )?as (?:ready|done|complete)$/i.test(body))return true;
  // Round 79 r9: "Rewrite the whole document" names the whole file.
  if(/^(?:rewrite|redo|redraft)$/.test(verb)&&/^(?:this|the) (?:whole|entire) (?:document|file|note)$/i.test(body))return true;
  if(/^(?:me|us|you|him|her|them|someone|sure|log|history|of|on|about)\b/i.test(body))return false;
  if(/^(?:make|write|create|produce)$/i.test(verb)&&
     /\b(?:summar\w+|report|note of|overview|assessment|analysis|review|comparison|critique|plan|outline|proposal|list of|response|reply|diagnosis|draft|demo|ideas?)\b/i.test(body))return false;
  if(verb==='add'&&(/^(?:up|together|these|those|both|all|two|the (?:two|first|second|numbers|values|amounts|prices))\b/i.test(body)||
     /\b(?:together|plus|and tell|and show)\b/i.test(body)))return false;
  if(settingTarget(path,source,order))return true;
  // A request to change access still goes through the separate
  // consequential-change review. It cannot save automatically.
  if(verb==='change'&&/^who can (?:view|read|access|edit|download|open) [a-z_0-9 -]+$/i.test(body))return true;
  // Do not guess between timers in a structured file.
  if(/\.json$/i.test(path)&&/^(?:(?:the|this) )?delay(?: |$)/i.test(body)&&!delayKey(source))return false;
  const object=body.replace(/^(?:a|an|the|this|that|my|our|its) /i,'');
  if(path&&object.startsWith(path)&&(object.length===path.length||object[path.length]===' '))return true;
  // Put and include require an actual destination. For add, a source
  // such as "in the file" does not turn a calculation into an edit.
  if(/^(?:put|include|write|insert|append|prepend|add)$/.test(verb)){
    const place=/\b(?:into|in|to|at) (?:(?:the|this|that|my|our) )?(?:private )?(?:file|document|page|section|footer|heading|header|paragraph|title|label|button|column|row|list|sheet|code|note|record|calendar|schedule|config(?:uration)?|settings|end|top|bottom|beginning|start)\b/i;
    if(verb!=='add'&&place.test(body))return true;
    if(verb==='add'&&/\b(?:to|into|at) /i.test(body)&&place.test(body))return true;
    if(verb==='put'||verb==='include')return false;
  }
  // Require the whole noun phrase, so "my understanding of the file"
  // cannot match "file". Limit what can follow a recognized object.
  const match=documentPart.exec(object.replace(qualifiers,''));
  if(!match)return false;
  const rest=match.input.slice(match[0].length);
  if(/^contents?$/i.test(match[0])&&/^ of (?:this|the) (?:file|document|note)$/i.test(rest))return true;
  if(verb==='make')return /^ (?:clearer|shorter|longer|consistent|readable|simpler|more readable|less verbose|bold|larger|smaller)$/i.test(rest);
  return !rest||/^ (?:to|with|in|from|into|by|at|on|for|as|using|named|called|above|below|please)\b/i.test(rest);
}
function literalOrder(order,named){
 // Quotes may protect the literal value of a checked setting only.
 // Pauses outside it, including after a closing quote, are still binding.
 return named&&!named.unclear&&typeof named.value==='string'?
  order.replace(/(?:^| )(?:"(?:[^"\\]|\\.)*"|'[^']*'|“[^”]*”)$/u,m=>literalText(m.trim())===named.value?' value':m):order;
}
// Round 79 r4: a pure addition to this file has a complete result check.
function checkableAddition(t,source){
 const words=t.title.trim().replace(/^\[AI-typed: (?:Codex|Claude)\]\s+/,'');
 if(!words||words!==words.normalize('NFKC')||/[\p{Cf}\u034f\ufe00-\ufe0f*\x60~]/u.test(words)||replyRequest(words))return false;
 if(outsideFile(words)||!placedAddition(words))return false;
 const add=additionRequirement(t.path,t.title,source);
 return !!add&&!add.mixed&&add.kind==='scope';
}
function wholeFileEdit(task,source,goals){
 const {path,title}=task;
 // Never turn a hidden separator or a quoted or normalized order into permission.
 const words=title.trim().replace(/^\[AI-typed: (?:Codex|Claude)\]\s+/,'');
 if(!words||words!==words.normalize('NFKC')||/[\p{Cf}\u034f\ufe00-\ufe0f*\x60~]/u.test(words))return false;
 if(replyRequest(words))return false;
 const named=requestedSetting(task,source);
 if(named?.unclear||(named&&goals.length))return false;
 const target=settingInstruction(path,source,originalOrder(title));
 // Explicit numeric settings already have an integer parser. Do not
 // fall back to an unrestricted edit if the value could not be parsed.
 if(target&&!named&&/^(?:to|from|into|with|as)\b|^=/i.test(target.tail)&&
    (goals.length!==1||goals[0].field!==target.field))return false;
 if(goals.length){
   if(goals.some(g=>g.field==='delay')&&delayKey(source)!=='delay')return false;
   return goals.length===1&&clearFieldOrder(path,words,goals[0],source);
 }
 // An unknown unit or a malformed number is not an unrestricted file edit.
 if(/\.json$/i.test(path)&&/\b(?:delay|doubleClickMs)\b/i.test(words)&&/\p{N}/u.test(words))return false;
 const order=literalOrder(originalOrder(title),named);
 // The source value in "from Pending to ..." is data only if the
 // named field actually has that value. Keep every other pause in force.
 const conditions=named&&target&&/^from pending to /i.test(target.tail)?order.replace(/ from pending to /i,' from value to '):order;
 if(withheld(order)||withdrawn.test(order)||conditional.test(conditions)||advice.test(order)||
    /[\r\n\u2028\u2029;]|[.!](?:\s|$)/u.test(order))return false;
 // Choosing a value for a named delay also works when the file has labels.
 // A generic "choose" cannot authorize rewriting arbitrary text.
 if(/^(?:please )?(?:choose|select|pick|decide on) /i.test(order)){
   const target=reviewTarget(path,source,goals,words);
   return !!target&&!target.handoff&&delegatedNumber(path,words,target.field);
 }
 // An exact old date in "from Thursday to Friday" is part of a
 // checked substitution, not a condition on when to perform the work.
 const exactLine=lineInstruction(task,source,editParts(order));
 const scope=exactLine?.kind==='line'?order.replace(/ from .+? to /i,' to ').replace(/ (to|with) (?:today|tonight|tomorrow)$/i,' $1 value'):order;
 if(!immediateDocument(scope,path,named))return false;
 // The time parser consumes the complete sentence, including its target.
 if(named?.kind==='clock'||named?.kind==='hour')return true;
 return directEdit(order,path,source);
}

export function revisionNeeded(t,source,goals,plan){
  if(!t||typeof t.title!=='string')return true;
  if(plan)return !!plan.needsRevision;
  t=countedDatesTitle(t);
  const scoped=scopedEdit(t.path,t.title,source);
  if(scoped&&!scoped.unclear)return false;
  if(checkableAddition(t,source))return false;
  if(wholeFileEdit(t,source,goals))return false;
  const change=fileRequirement(t,source);
  // Round 79 r8: "above the heading" is checked by the addition spec even
  // where the older place parser does not know the words.
  if(change?.kind==='scope'&&change.spec&&/\b(?:above|before) the (?:heading|title|h1|first heading)\b/i.test(t.title))return false;
  return !(change?.kind==='scope'&&changeOps.includes(change.op));
}

// Stored with the task revision before selecting a team. No reply or
// client option can add a rule. Its fingerprint includes the original
// task and file, so a new version needs a new check even for the same sum.
export function numericPlan(t,source,goals){
  const target=reviewTarget(t.path,source,goals,t.title);
  if(!target?.sole)return null;
  const kind=target.unclearTiming?'clarify':target.addition?.gap?'minimum':
    target.addition?'increase':goals.length?'exact':'compare';
  const delay=kind==='compare'&&delayChoice(t.path,t.title,target.field);
  const choice=kind==='compare'&&(delay?.choice||boundedChoice(t.path,t.title,target.field));
  // Round 79 r7, rule 2: a free number has no result check. It is held
  // unless the request gives a range (checked) or it is the registration
  // sample's own request, whose two behavior checks test the result.
  const free=kind==='compare'&&!choice&&!sampleFix(t.path,t.title,target.field)&&(!!delay||delegatedNumber(t.path,t.title,target.field));
  // Round 79 r11: a margin the team chooses with no stated amount or range
  // ("Add a margin to the draft.") is held. A stated amount ("Add 5 ms"), a
  // stated range ("between 3 and 9 ms") and the registration sample's own
  // request keep their checks.
  const teamNumber=kind==='increase'&&!target.addition?.margin&&!target.addition?.gap&&!sampleFix(t.path,t.title,target.field);
  const needsRevision=kind==='clarify'||teamNumber||(kind==='compare'&&!choice&&!sampleFix(t.path,t.title,target.field));
  const origin=hash(JSON.stringify([t.project,t.key,t.version,t.path,t.base,t.title,goals]));
  return {version:1,origin,kind,target,...(choice?{choice}:{}),...(needsRevision?{needsRevision:true}:{}),...(free?{ask:askValue(target.field)}:{}),
    ...(target.handoff?{roles:['Orchestrator','Builder','Auditor','Builder']}:{}),
    ...(goals.length?{goals}:{})};
}
export function ruleSummary(plan){
  if(plan?.needsRevision)return typeof plan.ask==='string'?'Review only. Nothing will be saved. '+plan.ask:reviseBeforeSaving;
  if(plan?.choice){
    const {lower,upper,nonRound}=plan.choice;
    return 'Choose a whole number from '+lower+' to '+upper+(nonRound?' that does not end in zero.':'.');
  }
  if(!plan?.target?.handoff)return '';
  if(plan.kind==='clarify')return 'Flux cannot verify this calculation yet. Revise the task or check the draft yourself.';
  const {margin,gap}=plan.target.addition;
  const unit=/(?:ms|milliseconds)$/i.test(plan.target.field)?' ms':'';
  const add=!margin?'a positive margin':margin[0]===margin[1]?String(margin[0])+unit:'a margin between '+margin[0]+' and '+margin[1]+unit;
  const base=gap?'The first number must be '+gap[0]+' to '+gap[1]+unit+'. The draft must be one higher. ':'';
  return base+'The reviewer must use the team’s original numbers and add '+add+' to the first draft. If Flux cannot confirm every step, you decide what to save.';
}

// Preserve the exact bounds. If the assignment looks like a timing
// calculation but its meaning cannot be verified, keep the draft.
// Neither an answer nor an earlier reply can fill in missing task limits.
function timingRule(words,field){
  const matches=re=>Array.from(words.matchAll(re));
  const rule=matches(/\b(?:gap|interval) exactly equal to ([a-z_][a-z0-9_]*) is accepted\b/gi);
  if(rule.length!==1||rule[0][1]!==field||
     matches(/\bsmallest integer delay that blocks\b/gi).length!==1)return null;
  const range=rows=>{
    if(rows.length!==1)return null;
    const [lo,hi]=rows[0].slice(1);
    return [lo,hi].every(n=>canonical(n)&&n===String(Number(n)))&&Number(lo)<=Number(hi)?[Number(lo),Number(hi)]:null;
  };
  // Reject repeated constraints even if only one uses a recognized form.
  if(matches(/\b(?:gap|interval) D\b/gi).length!==1||matches(/\badd (?:an? |the )?(?:extra )?(?:margin|buffer)\b/gi).length!==1)return null;
  const gap=range(matches(/\b(?:gap|interval) D (?:between|in the range) (\d{1,16}) (?:and|to) (\d{1,16})(?= (?:ms|milliseconds?)\b|[.,;!?](?: |$)|$)/gi));
  const margin=range(matches(/\badd (?:an? |the )?(?:extra )?(?:margin|buffer) (?:of your choice )?(?:between|in the range) (\d{1,16}) (?:and|to) (\d{1,16})(?= (?:ms|milliseconds?)\b|[.,;!?](?: |$)|$)/gi));
  return gap&&margin?{gap,margin}:null;
}

export function instructions(target,role){
  if(!target)return '';
  if(target.unclearTiming)return 'The instruction for this number needs clarification. Explain what needs review. Do not propose a checked value.';
  if(target.whole){
    if(role===target.role)return (role==='Auditor'?
      'Check the draft against the user’s requirements. If you can recommend one complete file, return that file':
      'Give the reviewer a complete draft')+
      ' in one fenced block. Use only the file contents. No surrounding prose or metadata. If you cannot, explain the problem without a fenced block.';
    return (role==='Auditor'?'Review the complete Builder draft.':'Check the Auditor’s proposed file.')+
      ' Verify it against the user’s requirements. Keep identical file contents if correct. Differences and missing drafts will wait for a person. Never waive a required check.';
  }
  if(role==='Auditor')return 'Check the final whole number for '+target.field+
    (target.addition?'. State '+(target.handoff?'D: N, ':'')+'Draft: N, Margin: N and Result: N on separate lines. The result must equal draft plus margin.'+
      (target.handoff&&!target.addition.margin?' Use a positive margin.':''):
      '. If an explanation is needed, use separate lines like Draft: N, Margin: N and Result: N.')+
    ' Use plain integers. End with exactly one plain line in this format, replacing N with the integer you recommend: Flux-check: '+
    target.field+'=N. If uncertain, omit that line and explain what needs review. Do not address the Final Builder or repeat the instruction. Never quote another check line.';
  return 'Respect the user’s requirements first. Check '+target.field+
    ' against the Auditor’s final Flux-check line. Never copy a check line into the file. If the two conflict, explain the conflict without a file.';
}

// The last line supplies the number. An explanation may only veto it.
// Recognize complete clauses, not keywords or the last number in prose.
// Unknown wording is a draft. Keep earlier transcripts readable, including
// their draft inputs, example observations, and optional handoff.
const integer='-?(?:0|[1-9][0-9]{0,15})';
const amount='('+integer+')(?: *ms)?';
const exactNumber=new RegExp('^'+amount+'$','i');
const calculation=new RegExp('^'+amount+' *([+*-]) *'+amount+' *= *'+amount+'$','i');
const labelName='([a-z_][a-z0-9_]{0,63}|(?:corrected|final|recommended) (?:answer|delay|value|result))';
const labelled=new RegExp('^'+labelName+'(?: *[:=] *| +is +| +)'+amount+'$','i');
const canonical=n=>n!=='-0'&&Number.isSafeInteger(Number(n));
function input(notes,key,n){
  if(!notes)return true;
  if(Object.hasOwn(notes,key))return false;
  notes[key]=BigInt(n);
  return true;
}
function sumAgrees(notes,rule,value){
  if(!rule)return true;
  const within=(n,limits)=>!limits||(limits.every(Number.isSafeInteger)&&n>=limits[0]&&n<=limits[1]);
  const {draft,margin,gap}=notes;
  if(draft===undefined||margin===undefined||draft+margin!==BigInt(value)||!within(margin,rule.margin))return false;
  if(notes.equation&&(notes.equation[0]!==draft||notes.equation[1]!==margin))return false;
  if(rule.fromDraft){
    if(gap===undefined||notes.observations.length)return false;
    if(rule.observed&&(gap!==BigInt(rule.observed[0])||draft!==BigInt(rule.observed[1])))return false;
  }
  if(rule.gap){
    if(gap===undefined||!within(gap,rule.gap)||draft!==gap+1n)return false;
    for(const [n,accepted] of notes.observations)if((n>=BigInt(value))!==accepted)return false;
  }
  return true;
}
function agrees(clause,field,value,notes){
  if(clause.length>512)return false;
  const label=labelled.exec(clause);
  if(label){
    const [,name,number]=label;
    if(!canonical(number))return false;
    if(name.toLowerCase()===field.toLowerCase())return name===field&&number===value;
    if(/^(?:draft|margin)$/i.test(name))return input(notes,name.toLowerCase(),number);
    if(/^(?:gap|D)$/i.test(name))return input(notes,'gap',number);
    if(/^(?:input|original|previous)$/i.test(name))return true;
    return /^(?:(?:corrected|final|recommended) )?(?:answer|delay|value|result|recommendation|corrected|final|use|set|recommend)$/i.test(name)&&number===value;
  }
  const equation=calculation.exec(clause.replace(/^(?:(?:corrected|final) )?(?:result|delay|value|answer) *[:=] */i,''));
  if(equation){
    const [,a,op,b,result]=equation;
    if(result!==value||!canonical(a)||!canonical(b))return false;
    const x=BigInt(a),y=BigInt(b);
    if(notes){
      if(op!=='+'||notes.equation)return false;
      notes.equation=[x,y];
    }
    return (op==='+'?x+y:op==='-'?x-y:x*y)===BigInt(value);
  }
  const bare=exactNumber.exec(clause);
  if(bare)return bare[1]===value;
  if(/^(?:other )?examples?: /i.test(clause)){
    return clause.slice(clause.indexOf(':')+1).split(',').every(part=>{
      const n=exactNumber.exec(part.trim());
      return n&&canonical(n[1]);
    });
  }
  // A sample observation describes an input, not a recommendation.
  const pair=/^(?:expected )?([0-9]{1,16}) and ([0-9]{1,16}) (accepted|blocked)$/i.exec(clause);
  if(pair){
    if(!canonical(pair[1])||!canonical(pair[2]))return false;
    for(const n of pair.slice(1,3))notes?.observations.push([BigInt(n),pair[3].toLowerCase()==='accepted']);
    return true;
  }
  if(/^(?:not executed|draft verified|verified|checked|keep one review|I tested the proposed timing)$/i.test(clause))return true;
  if(/^(?:keep )?(?:two-space indent|single key|integer value)$/i.test(clause))return true;
  const draft=/^an equal gap is accepted, so ([0-9]{1,16}) is the smallest blocking delay$/i.exec(clause);
  return !!draft&&canonical(draft[1])&&input(notes,'draft',draft[1]);
}
function explanationAgrees(prose,{field,addition},value){
  const notes=addition?{observations:[]}:null;
  // Never normalize signs, digits or invisible separators into accepted text.
  const body=prose
    .replace(/^(?:\*\*Auditor:\*\*|Auditor:|Draft verified:) +/i,'')
    .replace(/(Draft *= *[0-9]{1,16} ms) is correct, since a gap is blocked only when below the delay\./gi,'$1.')
    .trim();
  if(!body)return !addition;
  if(/[^\x20-\x7e\n\t]/.test(body))return false;
  for(const sentence of body.split(/(?:\.(?=\s|$)|;|\n)/)){
    const text=sentence.trim();
    if(!text)continue;
    const parts=/^(?:(?:other )?examples?: |an equal gap is accepted, so )/i.test(text)?[text]:text.split(/, +/);
    if(!parts.every(part=>agrees(part.trim(),field,value,notes)))return false;
  }
  return sumAgrees(notes,addition,value);
}

// Only a complete, final instruction can recommend a value. Some older
// transcripts use the single-key wording instead of the Flux-check line.
export function recommendation(target,text){
  if(!target||target.unclearTiming||typeof text!=='string'||text.length>40000||/```|~~~/.test(text))return null;
  const lines=text.trim().split(/\r?\n/),last=lines.pop();
  const strict=/^Flux-check: ([a-zA-Z_][a-zA-Z0-9_]{0,63})=(-?(?:0|[1-9][0-9]{0,15}))$/.exec(last);
  const legacy=target.sole&&/^\*\*Final Builder:\*\* set `([a-zA-Z_][a-zA-Z0-9_]{0,63})` to (-?(?:0|[1-9][0-9]{0,15})), (?:the only key|schema unchanged)\.$/.exec(last);
  const match=strict||legacy;
  if(!match||match[1]!==target.field||!Number.isSafeInteger(Number(match[2]))||match[2]==='-0')return null;
  // Normalize prose only to detect extra instructions. It cannot supply
  // the value. The formal last line and any bare echo must match the raw
  // text. In particular a second check in typographic markup still stops.
  let prose=lines.join('\n').trimEnd();
  const plain=prose.normalize('NFKC').replace(/[\p{Cf}\u034f\ufe00-\ufe0f*_`~]/gu,'').replace(/\p{Pd}/gu,'-');
  if(/flux[\s-]*check\s*:/iu.test(plain))return null;
  const addressed=[...plain.matchAll(/(?<![\p{L}\p{N}])final[\s-]*builder(?![\p{L}\p{N}])/giu)];
  if(addressed.length){
    if(!strict||addressed.length!==1)return null;
    // An exact historical handoff may echo the number or refer to it.
    // Remove only that suffix, then check the remaining explanation too.
    const echo=/(?:^|\n)(?:\*\*Final Builder:\*\*|Final Builder:) (?:set|use) (-?[0-9]{1,16})(?:, keep format)?\.$/.exec(prose);
    const reference=/(?:^|[ \n])Final Builder: (?:set only that value, keep format|see the conclusion below)\.$/;
    if(echo){
      if(!target.sole||echo[1]!==match[2])return null;
      prose=prose.slice(0,echo.index);
    }else{
      const ref=reference.exec(prose);
      if(!ref)return null;
      prose=prose.slice(0,ref.index);
    }
  }
  if(!explanationAgrees(prose,target,match[2]))return null;
  return {value:Number(match[2]),format:strict?'field':'single-key'};
}

// Only an explicit handoff needs the two earlier numbers. Accept labels
// on their own, or the complete, earlier timing handoff. Never take the
// first plausible number out of an explanation or an unfinished reply.
export function inputInstructions(target,role){
  if(!target?.handoff||target.unclearTiming)return '';
  if(target.addition&&!target.addition.gap){
    if(role==='Orchestrator')return 'Give the original input as D: N on one line. Use a plain integer. If it is unavailable, report that and stop.';
    if(role==='Builder')return 'Give only D: N and Draft: N on separate lines. Repeat the original input and give the first draft before any addition. Use plain integers.';
  }
  if(role==='Orchestrator')return 'Give the chosen gap on one line only, in the form D: N. Replace N with a plain integer.';
  if(role==='Builder')return 'Give only two lines, D: N and Draft: N. Repeat the chosen gap and supply the smallest blocking delay as plain integers. If the gap is unclear, report that and stop.';
  return '';
}
const leadLabel=/^D *[:=] *(0|[1-9][0-9]{0,15})(?: *ms)?\.?$/i;
const draftLabel=/^D *[:=] *(0|[1-9][0-9]{0,15})(?: *ms)?(?: *[.,;] *| *\r?\n *)Draft *[:=] *(0|[1-9][0-9]{0,15})(?: *ms)?\.?$/i;
const leadNote=/^\*\*D = ([1-9][0-9]{0,15}) ms\.\*\* Goal: \x60[a-z_][a-z0-9_-]{0,79}\.json\x60 saves once per accidental double-click\.\n\nFirst Builder: choose the smallest integer \x60([a-z_][a-z0-9_]{0,63})\x60 that blocks \1 \(a gap equal to the delay is accepted\)\.\n\nAuditor: verify, add a ([0-9]{1,16})[–-]([0-9]{1,16}) ms margin, stay under ([0-9]{1,16})\.\n\nFinal Builder: return the file only\.$/i;
const draftNote=/^\*\*First Builder: D = ([1-9][0-9]{0,15}) ms, draft = ([1-9][0-9]{0,15}) ms\.\*\*\n\n- ([0-9]{1,16}) and \1 ms: blocked\.\n- \2 and ([0-9]{1,16}) ms: accepted\.\n\nAuditor: verify the minimum and add a ([0-9]{1,16})[–-]([0-9]{1,16}) ms margin\.$/i;
// Accept bold around a complete label line only. Keep original bytes
// in the evidence and never remove punctuation inside a number.
function plainLabels(text){
  return text.replace(/^\*\*([^*\r\n]+)\*\*(?=\r?$)/gm,'$1');
}
function handoff(target,earlier,body,candidate){
  if(!Array.isArray(earlier)||earlier.length!==2)return {digest:null,matches:false};
  const [a,b]=earlier;
  if(!earlier.every(x=>x&&typeof x.text==='string'&&x.text.length<=40000))return {digest:null,matches:false};
  const digest=hash(JSON.stringify(earlier.map(x=>[x.role,x.author,x.text])));
  const held={digest,matches:false};
  if(!candidate||a.role!=='Orchestrator'||b.role!=='Builder'||
     !earlier.every(x=>['codex','claude','local'].includes(x.author)&&x.text.length<=1024))return held;
  const first=leadLabel.exec(plainLabels(a.text))||leadNote.exec(a.text);
  const second=draftLabel.exec(plainLabels(b.text))||draftNote.exec(b.text);
  if(!first||!second||first[1]!==second[1]||!canonical(first[1])||!canonical(second[2]))return held;
  const d=Number(first[1]),draft=Number(second[2]);
  if(target.addition&&!target.addition.gap){
    if(first.length!==2||second.length!==3)return held;
    // Signed arithmetic alone cannot authorize an increase. Compare to
    // the original draft, including when rechecking an older result.
    // Explicit amounts and ranges still use the user's own limits.
    if(!target.addition.margin&&candidate.value<=draft)return held;
    const fixed={...target,addition:{...target.addition,fromDraft:true,observed:[d,draft]}};
    return {digest,matches:!!recommendation(fixed,body)};
  }
  if(!target.addition?.gap||d+1!==draft)return held;
  const margin=(lo,hi)=>target.addition.margin?.[0]===Number(lo)&&target.addition.margin[1]===Number(hi);
  if(first.length>2&&(first[2]!==target.field||!margin(first[3],first[4])||candidate.value>=Number(first[5])))return held;
  if(second.length>3&&(Number(second[3])>=draft||Number(second[4])<draft||!margin(second[5],second[6])))return held;
  // The original recommendation already passed the task's full ranges.
  // Narrowing the gap to one value can only veto it, never create a pass.
  const fixed={...target,addition:{...target.addition,gap:[d,d]}};
  return {digest,matches:!!recommendation(fixed,body)};
}

// Treat a number from either earlier speaker as a possible input.
// Unstructured quantities can only veto an automatic decision. Do not
// turn prose into a value or trust a check line from the wrong role.
function declaresInputs(earlier,body,target,candidate){
  if(!Array.isArray(earlier))return false;
  const clean=text=>text.normalize('NFKC').replace(/[\p{Cf}\u034f\ufe00-\ufe0f*_~\x60]/gu,'');
  if(earlier.some((item,index)=>{
    if(typeof item?.text!=='string'||item.text.length>40000)return true;
    if(/^Flux-check: [a-z_][a-z_0-9]{0,63}=-?(?:0|[1-9][0-9]{0,15})$/i.test(item.text))return false;
    // An earlier complete, identical single-field file already
    // proposes this result. Reject extra keys and ambiguous JSON.
    const block=/^\x60\x60\x60(?:json)?\r?\n([\s\S]+)\r?\n\x60\x60\x60$/.exec(item.text);
    if(block&&candidate){
      const file=readNumbers(block[1]);
      if(file&&Object.keys(file).length===1&&Object.hasOwn(file,target.field)&&file[target.field]===candidate.value)return false;
    }
    // An ordinal matching this reply's position is not a quantity.
    // Only ignore a complete turn label. Keep decimals and any values.
    const prose=clean(item.text).replace(/\b(?:turn|handoff) ([12])\.(?= |$)/i,
      (label,n)=>Number(n)===index+1?'':label);
    return /\p{N}/u.test(prose)||/\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million)\b(?=[ -](?:ms\b|milliseconds?\b|hundred\b|thousand\b|million\b))/i.test(prose);
  }))return true;
  const prose=clean(body);
  return /\bDraft(?:\s*[:=]|\s+is)?\s*-?\d/i.test(prose)&&
    /\b(?:D|gap|margin)(?:\s*[:=]|\s+is)?\s*-?\d/i.test(prose);
}

// A saved statement is scoped to this reply and this file revision.
// Resuming must recover the same statement, never the last Auditor in a room.
export function statement(binding,line,run,body,earlier){
  const target=binding.reviewTarget;
  if(target.whole)return {line,run,task:binding.key,version:binding.version,source:binding.sourceHash,
    role:target.role,whole:true,digest:hash(body)};
  const rule=binding.numberRule;
  const proposed=rule?.needsRevision?null:recommendation(target,body);
  const candidate=rule?.choice&&!withinChoice(rule.choice,proposed?.value)?null:proposed;
  const pinned=rule?.kind==='exact'&&rule.goals?.length===1&&rule.goals[0].field===target.field&&
    Number.isSafeInteger(rule.goals[0].value)&&rule.goals[0].value===candidate?.value;
  const requireInputs=target.handoff||(!pinned&&declaresInputs(earlier,body,target,candidate));
  const prior=requireInputs?handoff(target,earlier,body,candidate):null;
  return {line,run,task:binding.key,version:binding.version,source:binding.sourceHash,field:target.field,
    digest:hash(body),...(rule?{rule:hash(JSON.stringify(rule))}:{}),...(target.unclearTiming?{unclearTiming:true}:{}),...(prior?{handoff:prior}:{}),recommendation:prior&&!prior.matches?null:candidate};
}
export function verifiedStatement(binding,row,earlier){
  if(binding.numberRule&&binding.reviewTarget.field&&!Array.isArray(earlier))return null;
  if(!row||row.role!==(binding.reviewTarget.role||'Auditor')||row.state!=='done'||!row.body)return null;
  try{
    const expected=statement(binding,row.id,row.run,row.body,earlier);
    return JSON.stringify(JSON.parse(row.meta).statement)===JSON.stringify(expected)?expected:null;
  }catch{return null}
}

export function compareReview(check,content){
  if(!check)return null;
  const self=check.self===true;
  const edited=check.generated?hash(content)!==check.generated:false;
  if(check.whole){
    const author=check.role==='Builder'?'builder':'reviewer';
    const available=!!check.evidence&&!!check.fileDigest;
    const matches=available&&hash(content)===check.fileDigest;
    const label=matches?(self?'The same model proposed identical contents on both passes.':'The builder and reviewer proposed identical file contents.'):
      !available?'Flux could not verify a complete file from the '+author+'.':
      check.role==='Builder'?'The final reviewer’s file differs from the builder’s draft.':
      'The draft differs from the reviewer’s file.';
    return {whole:true,self,role:check.role,available,expected:null,actual:null,matches,
      label:matches&&edited?'Your edit matches the '+author+'’s file.':label,
      line:check.evidence?.line??null,digest:check.evidence?.digest??null,
      fileDigest:check.fileDigest??null,edited};
  }
  const {field,evidence}=check;
  const expected=evidence?.recommendation?.value;
  const obj=readNumbers(content);
  const actual=obj&&Object.hasOwn(obj,field)&&Number.isSafeInteger(obj[field])?obj[field]:null;
  const known=Number.isSafeInteger(expected);
  const extra=!!check.sole&&obj&&Object.keys(obj).length!==1;
  const matches=known&&expected===actual&&!extra;
  const label=matches?'Matches the reviewed value for '+field+' · '+expected:
    extra?'The reviewer checked only '+field+'. Your draft has other fields.':
    evidence?.unclearTiming?'Flux could not confirm the calculation. Revise the task to give one rule or check the numbers yourself.':
    evidence?.handoff?.matches===false?'Flux could not verify the original input, draft and calculation across the team’s replies.':
    check.missingInputs?'This team did not supply every step of the calculation. Check the draft before saving.':
    !known?'Flux could not verify a single reviewed number for '+field+'.':
    'The reviewer recommended '+expected+' for '+field+'. '+(actual===null?
      'The draft has no matching whole number.':'The draft uses '+actual+'.');
  return {field,edited,self,...(extra?{extra:true}:{}),expected:known?expected:null,actual,matches,label,line:evidence?.line??null,
    digest:evidence?.digest??null};
}

// Return one bounded, readable line pair. It is a pointer into the file,
// never a patch. Only the exact, validated full text can enter the editor.
export function firstDifference(left,right){
 if(typeof left!=='string'||typeof right!=='string'||left===right)return null;
 const a=left.split('\n'),b=right.split('\n');
 let index=0;
 while(index<a.length&&index<b.length&&a[index]===b[index])index++;
 const x=Array.from(a[index]??''),y=Array.from(b[index]??'');
 let head=0,tail=0;
 while(head<x.length&&head<y.length&&x[head]===y[head])head++;
 while(tail<x.length-head&&tail<y.length-head&&x.at(-1-tail)===y.at(-1-tail))tail++;
 const show=(points,length)=>{
   const missing=index>=length;
   if(missing)return {missing:true};
   const end=points.length-tail;
   const take=(start,stop)=>points.slice(start,stop).join('');
   const before=(head>44?'…':'')+take(Math.max(0,head-44),head);
   const after=take(end,end+44)+(tail>44?'…':'');
   const change=take(head,Math.min(end,head+112))+(end-head>112?'…':'');
   return {before,change,after,missing:false};
 };
 return {line:index+1,left:show(x,a.length),right:show(y,b.length)};
}
