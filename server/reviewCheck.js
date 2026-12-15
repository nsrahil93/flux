// A reviewer can require a pause. It cannot grant a permission, change
// a task, select a file, or replace a requirement supplied by its owner.
import {createHash} from 'node:crypto';
import {distinctMembers} from './reviewPolicy.js';

const privatePath=/(?:\b[a-z]:[\\/]|\\\\[^\\/\s]+[\\/]|(?:^|[^\w.:])\/(?:Users|home|root|private|var|tmp|etc)\/)[^\\/\s]/i;
export const privateContent=s=>privatePath.test(s)||/(?:^|[^\w])(?:sk-[\w-]{20,}|ghp_[a-zA-Z0-9]{24,})|BEGIN [A-Z ]*PRIVATE KEY|(?:^|[^\w])AGENTS\.md\b|<system-reminder>/.test(s);

const fieldName=/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/;
const hash=text=>createHash('sha256').update(text).digest('hex');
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
function fieldOrder(path,sentence){
  const direct=sentence.match(/^(?:(?:edit|update)\s+([\w./-]+\.json)\s+to\s+)?(?:please\s+)?(?:set|change|update)\s+(?:the\s+)?([a-z_][a-z0-9_]{0,63})\s*(?:\s+to\s+|=\s*)(-?(?:0|[1-9]\d{0,15}))(?:\s+(ms|milliseconds?))?$/i);
  const reverse=sentence.match(/^(?:please\s+)?use\s+(-?(?:0|[1-9]\d{0,15}))\s+as\s+(?:the\s+)?([a-z_][a-z0-9_]{0,63})(?:\s+(?:number|value))?$/i);
  const required=sentence.match(/^the\s+required\s+([a-z_][a-z0-9_]{0,63})\s+is\s+(-?(?:0|[1-9]\d{0,15}))(?:\s+(ms|milliseconds?))?$/i);
  if(!direct&&!reverse&&!required)return null;
  const field=direct?.[2]??reverse?.[2]??required[1];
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
export function exactGoals(path,title){
  if(!/\.json$/i.test(path))return [];
  const goals=[];
  for(const sentence of fieldSentences(title.replace(/^\[AI-typed: [\w -]{1,48}\]\s*/i,''))){
    const goal=fieldOrder(path,sentence);
    if(goal&&!goals.some(x=>x.field===goal.field&&x.value===goal.value))goals.push(goal);
  }
  return goals;
}

// A direct request for a number must stand on its own or include only
// recognized context. An unrelated sentence can take it back, even if
// the file, the requested number and every team member agree.
function clearFieldOrder(path,title,goal){
  const sample=path==='registration.json'&&goal.field==='doubleClickMs';
  let found=false;
  for(const line of fieldSentences(title.trim().replace(/^\[AI-typed: (?:Codex|Claude)\]\s+/,''))){
    if(!line)continue;
    const request=fieldOrder(path,line);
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

function unclearFieldOrder(path,words,clean,target,goals){
  if(!target.sole||!words)return false;
  if(goals.length)return goals.length!==1||words!==clean||!clearFieldOrder(path,words,goals[0]);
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
  if(unclearFieldOrder(path,words,normalized,target,goals)||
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
function delegatedNumber(path,title,field){
  const words=title.trim().replace(/^\[AI-typed: (?:Claude|Codex)\]\s+/,'').replace(/[ \t]+/g,' ');
  if(path==='registration.json'&&field==='doubleClickMs'&&
     /^(?:fix|prevent|stop) accidental double[ -](?:clicks|submissions)\. (?:let people register again deliberately|(?:keep|allow) a deliberate second entry after (?:2|two) seconds)[.!]?$/i.test(words))return true;
  const match=/^(?:please )?(?:find|choose|select|pick|decide on|adjust|update|change|fix|correct|improve|set) (?:(?:an?|the) )?(?:(?:ordinary|appropriate|suitable|sensible|reasonable|better|new|working|safe|valid) )?([a-z_][a-z_0-9]{0,63})(?: for (?:the )?([a-z_][a-z_0-9]{0,63}))?(?:\. The request has no required calculation)?[.!]?$/i.exec(words);
  if(!match)return false;
  const names=(name)=>name===field||/^(?:value|number|setting)$/i.test(name)||
    (/^delay$/i.test(name)&&/(?:wait|delay|ms|milliseconds)$/i.test(field));
  return names(match[1])&&(!match[2]||match[2]===field);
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
    const pick=/^(?:please )?(?:choose|pick|select) (?:a |one |any )?(?:(?:safe|suitable|reasonable|appropriate) )?delay(?: in the file)?(?: (?:anywhere )?(from|between) (0|[1-9]\d{0,15}) (to|and) (0|[1-9]\d{0,15}) (?:ms|milliseconds))?$/i.exec(part);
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

export const reviseBeforeSaving='Flux cannot confirm permission to change this file. Revise the task before saving.';

// Keep a task restriction separate from a draft mismatch. A checkbox
// accepting a different draft can never grant a new task permission.
export function revisionNeeded(t,source,goals,plan){
  if(plan?.needsRevision)return true;
  if(plan)return false;
  if(typeof t.title!=='string')return true;
  const clean=t.title.normalize('NFKC').replace(/[\p{Cf}\u034f\ufe00-\ufe0f*~\x60]/gu,'');
  if(goals.length&&(!clearFieldOrder(t.path,t.title,goals[0])||goals.length!==1))return true;
  // Text and larger files can follow a whole-file comparison. Explicit
  // requests to make no edits still take precedence over that comparison.
  return /\b(?:review|read|inspect|explain|suggest|advice|analysis|feedback|summary|draft)[ -]only\b|\bonly (?:review|read|explain|inspect|suggest)\b|\b(?:unchanged|untouched|as it is|as is|leave it alone|scrap that|cancel that|wait for (?:my |an? )?approval|changed my mind|no (?:file )?(?:edits?|changes?|writes?|saves?))\b/i.test(clean)||
    /\b(?:do not|don['’]?t|must not|never|cannot|can['’]?t) (?:make (?:any )?(?:edits?|changes?)|save|change|update|alter|write|replace|edit|apply|modify|touch|set)\b/i.test(clean);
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
  const needsRevision=kind==='clarify'||(kind==='compare'&&!delay&&!choice&&!delegatedNumber(t.path,t.title,target.field));
  const origin=hash(JSON.stringify([t.project,t.key,t.version,t.path,t.base,t.title,goals]));
  return {version:1,origin,kind,target,...(choice?{choice}:{}),...(needsRevision?{needsRevision:true}:{}),
    ...(target.handoff?{roles:['Orchestrator','Builder','Auditor','Builder']}:{}),
    ...(goals.length?{goals}:{})};
}
export function ruleSummary(plan){
  if(plan?.needsRevision)return reviseBeforeSaving;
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
