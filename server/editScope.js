// Gate 1 (round 79): a bounded edit scope for requests that name an
// operation but not a value. "Edit the title", "Append "Welcome"" and
// "Add a venue" each permit one exact kind of change. Everything else in
// the file must survive byte for byte. The requirement stores hashes and
// offsets only, never the original text, and is rechecked at every save,
// on every historical score and after Undo.
import {createHash} from 'node:crypto';
import {distinctMembers} from './reviewPolicy.js';

const hash=text=>createHash('sha256').update(text).digest('hex');
const unclear=()=>({kind:'target',field:null,unclear:true});
const textFile=/\.(?:txt|md|markdown)$/i;
const doc='(?:this|the) (?:file|note|document)';
const quoted=/^(?:"([^"\r\n]{1,200})"|“([^”\r\n]{1,200})”)$/u;
const clock=/^(?:0?[1-9]|1[0-2])(?::[0-5][0-9])? ?[ap]m$/i;

// Collapse spacing outside quotes only. Quoted text is kept byte for byte.
function order(title){
 let o=String(title).trim().replace(/^\[AI-typed: (?:Codex|Claude)\]\s+/,'')
  .replace(/"[^"]*"|“[^”]*”|[ \t]+/gu,m=>/^[ \t]/.test(m)?' ':m).replace(/[.!]$/,'').trim();
 // Courtesy words carry no scope.
 o=o.replace(/^(?:please|kindly),? /i,'').replace(/,? please$/,'').replace(/[.!]$/,'').trim();
 // Round 79 r5: 'North Dock' is quoted text, exactly like "North Dock".
 if(!/["“”]/u.test(o))o=o.replace(/(^|[\s(])'([^'"\r\n]{2,200})'(?=$|[\s).,!?])/g,'$1"$2"');
 return o;
}
export const normalizedOrder=order;
function literal(raw){
 const m=quoted.exec(raw);
 const value=m&&(m[1]??m[2]);
 if(!value||!value.trim()||value!==value.trim()||/[\p{Cc}\p{Cf}]/u.test(value))return null;
 return value;
}

// One labeled line or one top-level Markdown heading. A label that is
// missing, repeated or shares its line with another field is unclear.
function partSlot(source,part,eventOnly){
 const slots=[];
 const key=part.toLowerCase();
 for(const line of source.matchAll(/[^\n]*/g)){
  const raw=line[0].replace(/\r$/,'');
  if(!raw)continue;
  const pair=/^([ \t]*((?:[a-z]+ )?[a-z]+)[ \t]*:[ \t]*)(.+?)([.!]?[ \t]*)$/i.exec(raw);
  const heading=/^([ \t]{0,3}#[ \t]+)(?!#)(.+?)([ \t]*)$/.exec(raw);
  if(pair){
   const label=pair[2].toLowerCase();
   if(label===key||label==='event '+key)slots.push({start:line.index+pair[1].length,value:pair[3]});
  }else if(heading&&(key==='title'||key==='heading')&&!eventOnly){
   slots.push({start:line.index+heading[1].length,value:heading[2],heading:true});
  }
 }
 // A one-line note with no labels is itself the message or text.
 if(!slots.length&&/^(?:message|text|line|sentence)$/.test(key)&&/^[^:\r\n]+(?:\r?\n)?$/.test(source)&&!/^[ \t]{0,3}#/.test(source))
  slots.push({start:0,value:source.replace(/\r?\n$/,'')});
 if(slots.length!==1)return null;
 const slot=slots[0];
 if(!slot.value.trim()||/[.!?]\s|[:;|]|[\[\]<>]/u.test(slot.value))return null;
 return slot;
}
function clockSlot(source){
 const hits=[];
 for(const line of source.matchAll(/[^\n]*/g)){
  // Round 79 r5: the time must be the start's own. It sits in the same
  // clause as the word, and that clause is not about closing or ending.
  const cuts=[0,...[...line[0].matchAll(/[.!?;,](?=\s|$)/g)].map(m=>m.index+1),line[0].length];
  for(let i=0;i+1<cuts.length;i++){
   const clause=line[0].slice(cuts[i],cuts[i+1]);
   const word=/\bstart(?:s|ing)?\b/i.exec(clause);
   if(!word)continue;
   for(const m of clause.matchAll(/\b(?:0?[1-9]|1[0-2])(?::[0-5][0-9])? ?[ap]m\b/gi)){
    const between=m.index>word.index?clause.slice(word.index,m.index):clause.slice(m.index,word.index)+' close';
    if(/\b(?:unknown|tbd|unset|pending|clos(?:e|es|ed|ing)|end(?:s|ed|ing)?|finish(?:es|ed)?|until|deadline)\b|\bnot (?:set|known|decided)\b/i.test(between))continue;
    hits.push({start:line.index+cuts[i]+m.index,value:m[0]});
   }
  }
 }
 const all=[...source.matchAll(/\b(?:0?[1-9]|1[0-2])(?::[0-5][0-9])? ?[ap]m\b/gi)];
 return hits.length===1&&all.length===1?hits[0]:null;
}

// Spec section 4: "For an addition, preserve the old content in its
// original order." Any request whose operation is an addition keeps every
// existing line (text) or every existing value (JSON). A stated count of
// new lines must match exactly.
const numberWords={one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,eleven:11,twelve:12};
const countNoun='(?:lines?|sentences?|items?|bullets?|bullet points?|entries|entry|rows?|notes?|reminders?|points?|names?|tasks?|steps?|guests?|questions?|tips?|facts?|ideas?|examples?|options?|rules?|links?|quotes?|lines of text)';
const multiNoun=/^(?:list|table|section|schedule|agenda|checklist|paragraph|paragraphs|details|information|info|lines|notes|sentences|items|bullets|content|text|summary|description|faq|instructions)$/i;
function addition(o){
 if(!fileDestination(o))return false;
 if(/^(?:also |then |now )?(?:add up|add together)\b/i.test(o))return false;
 // "Add 15 minutes to the start time" is arithmetic on a value, not new content.
 if(/^(?:also |then |now )?add (?:\d|(?:an?|one|two|three|four|five|ten|fifteen|thirty) (?:minutes?|hours?|days?|weeks?|percent)\b)/i.test(o))return false;
 return /^(?:also |then |now )?(?:add|append|insert|include|attach|prepend|tack on|put|write|mention|list)\b/i.test(o)||
  /^(?:update|change|edit|revise|rewrite|expand|amend|modify|fix) (?:this|the|my|our) (?:file|note|document|record|page|text) to (?:also )?(?:include|add|mention|list|contain|have)\b/i.test(o)||
  /^(?:make sure|ensure) (?:that )?(?:this|the) (?:file|note|document|record|page) (?:also )?(?:includes?|mentions?|lists?|contains?|has)\b/i.test(o);
}
// Only an explicit destination in the bound file. A reply, chat, other
// file or later step is never a file addition.
function fileDestination(o){
 if(/\b(?:your|reply|replies|replying|answer|response|respond|message|chat|email|summary|discussion|conversation|screen|output|post|analysis|other file|another file|calendar)\b/i.test(o))return false;
 return /(?: (?:to|in|into) (?:this|the) (?:file|note|document|record|page|settings)| (?:to|at) the (?:very )?(?:end|bottom|top|beginning|start)(?: of (?:this|the) (?:file|note|document|record|page))?)$/i.test(o)||
  /^(?:(?:update|change|edit|revise|rewrite|expand|amend|modify|fix) )?(?:this|the|my|our) (?:file|note|document|record|page|text) to (?:also )?(?:include|add|mention|list|contain|have)\b/i.test(o)||
  /^(?:make sure|ensure) (?:that )?(?:this|the) (?:file|note|document|record|page) /i.test(o);
}
// A named part as the destination ("to the title") changes an existing
// value. Leave those to the part and value rules.
function partDestination(o){
 const m=/ (?:to|in|into|on|under|below|after|before) (?:the|this|my|our) ([a-z]+(?: [a-z]+)?)$/i.exec(o);
 return !!m&&!/^(?:file|note|notes|document|doc|record|page|end|bottom|top|beginning|start|list|schedule|agenda|checklist|very end|very top|settings)$/i.test(m[1]);
}
function statedCount(o){
 const m=new RegExp('\\b('+numberPattern+') (?:(?:new|short|more|extra|brief|separate|additional|simple|quick|friendly|closing|final|opening|bullet|[a-z]+) ){0,2}'+countNoun+'\\b','i').exec(o);
 if(m)return numberValue(m[1]);
 const single=/\b(?:add|append|insert|include|attach|prepend|tack on|put|write|mention|list|contain|have) (?:a|an|one|a single) (?:(?:new|short|brief|extra|separate|single|simple|quick|friendly|closing|final|opening|welcome) )*([a-z-]+)\b/i.exec(o);
 if(single&&!multiNoun.test(single[1]))return 1;
 return null;
}
function addedPlace(o){
 if(/^(?:also |then |now )?prepend\b/i.test(o)||/ (?:to|at) the (?:very )?(?:top|beginning|start)(?: of (?:this|the) (?:file|note|document))?$/i.test(o))return 'start';
 if(/^(?:also |then |now )?append\b/i.test(o)||/ (?:to|at) the (?:very )?(?:end|bottom)(?: of (?:this|the) (?:file|note|document))?$/i.test(o))return 'end';
 return 'any';
}

export function scopedEdit(path,title,source){
 if(typeof path!=='string'||typeof title!=='string'||typeof source!=='string')return null;
 const o=order(title);
 if(!o||/[\r\n;]/.test(o))return null;
 const base={kind:'scope',field:null,original:hash(source)};
 if(/\.json$/i.test(path)){
  const m=new RegExp('^(?:(?:add|include) (?:a|an|the) ([a-z][a-z0-9_]{0,40}) (?:to|in|into) (?:this|the) (?:file|record|document|settings)|update (?:this|the) (?:file|record|document) to include (?:a|an|the) ([a-z][a-z0-9_]{0,40}))$','i').exec(o);
  if(!m){
   // Any other addition to a structured record keeps every existing value.
   if(addition(o)&&!/\btime\b/i.test(o)&&!partDestination(o)){
    let data;
    try{data=JSON.parse(source)}catch{return unclear()}
    if(!data||typeof data!=='object'||!distinctMembers(source,data))return unclear();
    return {...base,op:'keepJson'};
   }
   return null;
  }
  const key=(m[1]??m[2]);
  if(/^(?:new|line|note|detail|details|setting|field|value|property)$/i.test(key))return unclear();
  let data;
  try{data=JSON.parse(source)}catch{return unclear()}
  if(!data||typeof data!=='object'||Array.isArray(data)||!distinctMembers(source,data))return unclear();
  if(Object.keys(data).some(k=>k.toLowerCase()===key.toLowerCase()))return unclear();
  if(!/\}\s*$/.test(source))return unclear();
  return {...base,op:'member',key,empty:Object.keys(data).length===0};
 }
 // Round 79 r9: "Rewrite the whole document" names the whole file, not a part.
 if(/^(?:rewrite|redo|redraft) (?:this|the) (?:whole|entire) (?:document|file|note)$/i.test(o))return null;
 if(!textFile.test(path)){
  // Other text formats: an addition keeps every existing line.
  if(addition(o)&&!partDestination(o)&&!/[\0]/.test(source))return keep(base,o);
  return null;
 }
 const lit='("[^"]+"|“[^”]+”)';
 const end='(?:(?:to|at) the (?:very )?(?:end|bottom)(?: of '+doc+')?|to the end)';
 const top='(?:(?:to|at) the (?:very )?(?:top|beginning|start)(?: of '+doc+')?)';
 const into='(?:(?:to|in|into) '+doc+')';
 let m;
 // Quoted text: exactly that text as one new line, in the named place.
 if((m=new RegExp('^(append|add|put|insert|include|write|prepend) '+lit+'(?: ('+end+'|'+top+'|'+into+'))?$','i').exec(o))){
  const verb=m[1].toLowerCase(),place=m[3]??'',text=literal(m[2]);
  if(!text)return unclear();
  if(!place&&!['append','prepend'].includes(verb))return null; // may be a reply
  const atTop=new RegExp('^'+top+'$','i').test(place),atEnd=new RegExp('^'+end+'$','i').test(place);
  if(verb==='prepend'?atEnd:verb==='append'&&atTop)return unclear();
  if(verb==='prepend'||atTop)return {...base,op:'prepend',text};
  if(verb==='append'||atEnd||/^to /i.test(place)&&verb==='add')return {...base,op:'append',text};
  return {...base,op:'include',text};
 }
 // Any other quoted addition aimed at this file has no checkable place.
 if(new RegExp('^(?:append|add|put|insert|include|write|prepend) .*'+lit+'.*\\b(?:file|note|document|top|end|beginning|bottom|start)$','i').test(o))return unclear();
 // Unspecified new content. "A line" means exactly one new line.
 const one='(?:a|an|one) (?:(?:new|short|brief|closing|final|opening|extra|single|friendly|welcome) ){0,3}(line|sentence|greeting|reminder|note|sign-off|tagline)';
 const many='(?:(?:the|some|a few|two|three|four|five|six|seven|eight|nine|ten|[2-9]|1[0-9]|20) )?(?:new |short |more |extra |brief |separate |additional )*(?:event )?(?:details|lines|sentences|notes|paragraph|information|info|items|bullets|bullet points|reminders|entries|rows)';
 if((m=new RegExp('^(?:add|append|insert|put|write|include|prepend) (?:('+one+')|('+many+'))(?: (?:about|for|saying|on|with|mentioning) [^"“”]{1,80}?)?(?: ('+end+'|'+top+'|'+into+'))?$','i').exec(o))){
  const single=!!m[1],noun=(m[2]??'').toLowerCase(),place=m[4]??'';
  if(!place&&!(single&&noun==='greeting'))return null; // no destination: may be a reply
  const verb=o.split(' ')[0].toLowerCase();
  const atTop=verb==='prepend'||new RegExp('^'+top+'$','i').test(place)||(!place||new RegExp('^'+into+'$','i').test(place))&&noun==='greeting';
  const atEnd=verb==='append'&&!atTop||new RegExp('^'+end+'$','i').test(place);
  if(atTop&&atEnd)return unclear();
  const count=single?1:statedCount(o);
  if(atTop)return single?{...base,op:'addStart'}:{...base,op:'keep',place:'start',...(count?{count}:{})};
  if(atEnd)return single?{...base,op:'addEnd'}:{...base,op:'addEndMany',...(count?{count}:{})};
  return {...base,op:single?'insertOne':'insert',...(count?{count}:{})};
 }
 // A named part whose new value the team may choose. The part must be one
 // labeled line or a single top heading. Anything else is unclear.
 const docWords=/^(?:file|note|notes|document|doc|page|text|content|contents|whole|entire|copy|wording|body|draft|thing|it)$/i;
 m=/^(?:(edit|revise|update|rewrite|improve|change|correct|shorten|adjust|alter|amend|modify|fix|reword|rephrase|tweak|refine|polish|redo|replace|clean up|tidy)|make|fix the (?:typo|typos|spelling|misspelling) in) (?:the|this|my|our) ((?:event )?[a-z]+(?: (?!shorter|clearer|more|simpler|better|nicer|in\b|of\b)[a-z]+)?)( shorter| clearer| more concise| simpler| better| nicer)?(?: (?:in|of) (?:this|the) (?:file|note|document))?$/i.exec(o);
 if(m&&(!!m[3])===/^make\b/i.test(o)&&!docWords.test(m[2].replace(/^event /i,''))){
  const raw=m[2].toLowerCase(),eventOnly=/^event /.test(raw),part=raw.replace(/^event /,'');
  if(/^(?:typo|typos|spelling|grammar|punctuation|formatting|format|style|tone|layout)$/.test(part))return null;
  const clockPart=/^(?:start time|time|starting time)$/.test(part);
  const slot=clockPart?clockSlot(source):partSlot(source,part,eventOnly);
  if(!slot)return unclear();
  const shorter=m[1]?.toLowerCase()==='shorten'||/shorter|more concise/i.test(m[3]??'');
  return {...base,op:'part',start:slot.start,end:slot.start+slot.value.length,
   ...(clockPart?{clock:true}:{}),...(slot.heading?{heading:true}:{}),
   ...(/^fix the (?:typo|typos|spelling|misspelling) in/i.test(o)?{typo:true}:{}),...(shorter?{shorter:true}:{})};
 }
 // Any other addition: every existing line survives in order.
 if(addition(o)&&!partDestination(o))return keep(base,o);
 return null;
}
function keep(base,o){
 const count=statedCount(o);
 return {...base,op:'keep',place:addedPlace(o),...(count?{count}:{})};
}

// Every original value survives. Objects may gain members, arrays may
// gain elements, but no existing scalar, member or element may change.
function contains(a,b){
 if(a===null||typeof a!=='object')return Object.is(a,b);
 if(b===null||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
 if(Array.isArray(a)){
  let j=0;
  for(const item of a){
   while(j<b.length&&!same(item,b[j]))j++;
   if(j>=b.length)return false;
   j++;
  }
  return true;
 }
 // Spec section 4: the old content stays in its original order.
 const ka=Object.keys(a),kb=Object.keys(b).filter(k=>Object.hasOwn(a,k));
 return ka.length===kb.length&&ka.every((k,i)=>k===kb[i]&&contains(a[k],b[k]));
}
// Number tokens of a JSON text, outside strings, exactly as written.
function numberTokens(text){
 return String(text).replace(/"(?:[^"\\]|\\.)*"/g,'""').match(/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g)??[];
}
// Round 79 r7: the top-level members of a JSON object exactly as written,
// with the text between them. A saved record keeps every untouched member,
// separator and bracket character for character: 12 does not become 12.0,
// a key is not respelled with an escape and the layout is not redone.
function rawMembers(text){
 const s=String(text);let i=0;
 const ws=()=>{while(i<s.length&&' \t\r\n'.includes(s[i]))i++};
 const str=()=>{
  if(s[i]!=='"')return false;
  for(i++;i<s.length&&s[i]!=='"';i++)if(s[i]==='\\')i++;
  if(i>=s.length)return false;
  i++;return true;
 };
 const value=()=>{
  if(s[i]==='"')return str();
  if(s[i]==='{'||s[i]==='['){
   let depth=0;
   while(i<s.length){
    const c=s[i];
    if(c==='"'){if(!str())return false;continue}
    if(c==='{'||c==='[')depth++;
    else if(c==='}'||c===']'){depth--;if(!depth){i++;return true}}
    i++;
   }
   return false;
  }
  const m=/^[-+0-9.eEa-z]+/.exec(s.slice(i,i+64));
  if(!m)return false;
  i+=m[0].length;return true;
 };
 ws();
 if(s[i]!=='{')return null;
 i++;
 const head=s.slice(0,i),members=[];
 let gap=i;
 ws();
 if(s[i]==='}')return {head,members,tail:s.slice(gap)};
 for(;;){
  ws();
  const ks=i;
  if(!str())return null;
  const ke=i;
  ws();
  if(s[i]!==':')return null;
  i++;ws();
  const vs=i;
  if(!value())return null;
  let key;
  try{key=JSON.parse(s.slice(ks,ke))}catch{return null}
  members.push({key,keyRaw:s.slice(ks,ke),colon:s.slice(ke,vs),valueRaw:s.slice(vs,i),raw:s.slice(ks,i),before:s.slice(gap,ks)});
  gap=i;ws();
  if(s[i]===','){i++;continue}
  if(s[i]==='}')return {head,members,tail:s.slice(gap)};
  return null;
 }
}
// Round 79 r7: the record as written, with some members changed, removed or
// added. Spaces and line breaks between members may change (a team may lay
// the record out again), but every key and value keeps its exact spelling:
// 12 does not become 12.0, "Ana" is not written with an escape, and a nested
// value is not respelled. `changed` maps a key to its new value text, `gone`
// is a removed key and `fresh` lists the new keys with their value text.
const tight=raw=>String(raw).replace(/"(?:[^"\\]|\\.)*"|[ \t\r\n]+/g,m=>m[0]==='"'?m:'');
function sameRecordText(original,text,{changed=new Map(),gone=null,fresh=new Map()}={}){
 const a=rawMembers(original),b=rawMembers(text);
 if(!a||!b||tight(a.head)!=='{'||tight(b.head)!=='{'||tight(b.tail)!=='}'||!/^\s*\}\s*$/.test(b.tail))return false;
 const kept=a.members.filter(m=>m.key!==gone);
 const old=b.members.filter(m=>!fresh.has(m.key));
 if(old.length!==kept.length||old.length+fresh.size!==b.members.length)return false;
 for(let i=0;i<kept.length;i++){
  const x=kept[i],y=old[i];
  if(x.key!==y.key||x.keyRaw!==y.keyRaw)return false;
  if(changed.has(x.key)){if(tight(y.valueRaw)!==changed.get(x.key))return false}
  // Layout inside a nested value may change; its text, numbers and escapes may not.
  else if(tight(x.valueRaw)!==tight(y.valueRaw))return false;
 }
 // Line breaks and tabs only where the record already has them.
 if(/\r/.test(text)&&!/\r/.test(original)||/\t/.test(text)&&!/\t/.test(original))return false;
 for(const m of b.members){
  if(fresh.has(m.key)&&(m.keyRaw!==JSON.stringify(m.key)||m.valueRaw!==fresh.get(m.key)))return false;
 }
 return true;
}
function keepsNumbers(original,text,dropped=[]){
 const have=new Map();
 for(const t of numberTokens(text))have.set(t,(have.get(t)??0)+1);
 const gone=[...dropped];
 for(const t of numberTokens(original)){
  const n=have.get(t)??0;
  if(n>0){have.set(t,n-1);continue}
  const i=gone.indexOf(t);
  if(i<0)return false;
  gone.splice(i,1);
 }
 return true;
}
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)||contains(a,b)&&contains(b,a);
// Lines added to the original, in order. Null when any original line is
// missing or changed.
function addedLines(original,text){
 const a=original.split('\n'),b=text.split('\n');
 let i=0;
 const extra=[],where=[];
 for(let k=0;k<b.length;k++){
  if(i<a.length&&b[k]===a[i]){i++;continue}
  extra.push(b[k]);where.push(i);
 }
 if(i!==a.length)return null;
 return {extra,where,total:a.length};
}

// Each quoted text in the request appears more often than before.
function addsLiterals(text,req,original){
 if(req.literals===undefined)return true;
 if(!Array.isArray(req.literals))return false;
 const seen=(t,x)=>t.split(x).length-1;
 return req.literals.every(x=>typeof x==='string'&&x&&seen(text,x)>seen(original,x));
}
function distance(a,b){
 const row=Array.from({length:b.length+1},(_,i)=>i);
 for(let i=1;i<=a.length;i++){
  let prev=row[0];row[0]=i;
  for(let j=1;j<=b.length;j++){
   const t=row[j];
   row[j]=Math.min(row[j]+1,row[j-1]+1,prev+(a[i-1]===b[j-1]?0:1));
   prev=t;
  }
 }
 return row[b.length];
}
const oneLine=/^[^\r\n]*\S[^\r\n]*$/;
// Control characters, line separators, and spaces or marks that look like an
// ordinary space or like nothing at all.
const oddCharacter=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u0085\u00a0\u00ad\u115f\u1160\u1680\u180e\u2000-\u200f\u2028-\u202f\u205f-\u2064\u2800\u3000\u3164\ufeff\uffa0]/;

export function matchesScope(text,req,original){
 if(!req||req.kind!=='scope'||req.unclear||req.field!==null)return false;
 if(typeof text!=='string'||typeof original!=='string'||hash(original)!==req.original||text===original)return false;
 // Round 79 r6: a requirement that carries a spec is met only by exactly
 // the stated units. The older checks below still apply as well.
 if(req.spec!==undefined&&!matchesSpec(text,req.spec,original))return false;
 // No line separator or control character may enter the file unseen.
 if(oddCharacter.test(text)&&!oddCharacter.test(original))return false;
 const eol=/\r\n/.test(original)?'\r\n':'\n';
 switch(req.op){
  case 'part':{
   const {start,end}=req;
   if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<=start||end>original.length)return false;
   const prefix=original.slice(0,start),suffix=original.slice(end),old=original.slice(start,end);
   if(text.length<prefix.length+suffix.length||!text.startsWith(prefix)||!text.endsWith(suffix))return false;
   const mid=text.slice(prefix.length,text.length-suffix.length);
   if(!mid.trim()||mid!==mid.trim()||/[\r\n]/.test(mid)||mid===old)return false;
   if(req.heading&&mid.startsWith('#'))return false;
   if(!req.clock&&/[:;|]|[.!?]\s/.test(mid))return false;
   if(req.clock&&!clock.test(mid))return false;
   if(req.shorter&&mid.length>=old.length)return false;
   if(!req.shorter&&!req.typo&&!req.clock){
    // Round 79 r5: the named value itself changes. Cutting off or adding
    // a second detail is not a change of it, and other details stay.
    const a=old.toLowerCase().replace(/[.!\s]+$/,''),b=mid.toLowerCase().replace(/[.!\s]+$/,'');
    if(a.startsWith(b)||b.startsWith(a))return false;
    const was=old.split(/,\s*/),now=mid.split(/,\s*/);
    if(was.length>1&&(now.length!==was.length||was[0]===now[0]||was.slice(1).some((x,i)=>x!==now[i+1])))return false;
   }
   if(req.typo){const d=distance(old,mid);if(d<1||d>Math.max(2,Math.floor(old.length/4)))return false;}
   // Round 79 r9: a part that holds a whole date keeps holding a real date
   // ("May 4", never "June 31" or "May 4 at 9 pm").
   if(wholeDate(old.replace(/[.!\s]+$/,''))&&!wholeDate(mid.replace(/[.!\s]+$/,'')))return false;
   // Round 79 r6: the new value is one value. It does not bring a second
   // detail in brackets, after a comma or a dash, and a date or a time
   // stays a whole date or time.
   const brings=re=>re.test(mid)&&!re.test(old);
   if(brings(/,/)||brings(/[()\[\]{}]/)||brings(/ [-\u2013\u2014] /)||brings(/&/))return false;
   if(!req.clock&&brings(/\d/)||brings(/^(?:not|no|never|none)\b/i))return false;
   const bare=v=>v.replace(/[.!]$/,'');
   if(wholeKind('date',bare(old))&&!wholeKind('date',bare(mid)))return false;
   if(wholeKind('time',bare(old))&&!wholeKind('time',bare(mid)))return false;
   return true;
  }
  case 'append':{
   if(typeof req.text!=='string')return false;
   const head=original===''||original.endsWith('\n')?original:original+eol;
   return text===head+req.text+eol||!original.endsWith('\n')&&text===head+req.text;
  }
  case 'prepend':
   return typeof req.text==='string'&&text===req.text+eol+original;
  case 'addEnd':{
   const head=original===''||original.endsWith('\n')?original:original+eol;
   if(!text.startsWith(head))return false;
   const added=text.slice(head.length);
   return oneLine.test(added.endsWith(eol)?added.slice(0,-eol.length):added)&&(added.endsWith(eol)||!original.endsWith('\n'));
  }
  case 'addEndMany':{
   const head=original===''||original.endsWith('\n')?original:original+eol;
   if(!text.startsWith(head)||!text.endsWith(eol))return false;
   const added=text.slice(head.length,-eol.length).split(eol);
   if(req.count!==undefined&&added.filter(l=>l.trim()).length!==req.count)return false;
   return added.length>=1&&added.some(l=>l.trim())&&added.every(l=>oneLine.test(l)||!l.trim());
  }
  case 'addStart':{
   if(!text.endsWith(original))return false;
   const added=text.slice(0,text.length-original.length);
   return added.endsWith(eol)&&oneLine.test(added.slice(0,-eol.length));
  }
  case 'include':
  case 'insertOne':
  case 'insert':{
   const a=original.split('\n'),b=text.split('\n');
   if(b.length<=a.length)return false;
   if(req.op!=='insert'&&b.length!==a.length+1)return false;
   if(req.op==='include'&&typeof req.text!=='string')return false;
   let i=0;
   const extra=[];
   for(const line of b){
    if(i<a.length&&line===a[i])i++;
    else extra.push(line);
   }
   if(req.op==='include'&&(extra.length!==1||extra[0].replace(/\r$/,'')!==req.text))return false;
   if(req.count!==undefined&&extra.filter(l=>l.replace(/\r$/,'').trim()).length!==req.count)return false;
   return i===a.length&&extra.length===b.length-a.length&&extra.every(l=>oneLine.test(l.replace(/\r$/,'')))&&
    text.endsWith('\n')===original.endsWith('\n');
  }
  // Build 77 restore: the spec above is the whole check.
  case 'spec':
   return req.spec!==undefined;
  // "Mark as ready": the one line becomes that word; the final line break stays as it was.
  case 'rewrite':{
   // Round 79 r11: an explicit whole-document rewrite may reword the file
   // but brings no new fact: no name, number, date, place, address or claim
   // that the original does not have.
   if(!text.trim())return false;
   const low=original.toLowerCase();
   const has=w=>new RegExp('(?:^|[^\\p{L}\\p{N}])'+w.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?:$|[^\\p{L}\\p{N}])','u').test(low);
   for(const n of text.match(/\d+/g)??[])if(!has(n))return false;
   if(/@|https?:|www\./i.test(text)&&!/@|https?:|www\./i.test(original))return false;
   for(const x of text.matchAll(/(^|[^.!?\n]\s+)([A-Z][\p{L}'’-]*)/gmu)){const w=x[2].toLowerCase();if(x[1]!==''&&!has(w))return false}
   for(const w of text.match(/\b[A-Z]{2,}\b/g)??[])if(!has(w.toLowerCase()))return false;
   for(const w of text.toLowerCase().match(/\b(?:january|february|march|april|may|june|july|august|september|october|november|december|monday|tuesday|wednesday|thursday|friday|saturday|sunday|today|tomorrow|tonight|yesterday|cancel\w*|postpon\w*|reschedul\w*|delay\w*|closed|free|paid|refund\w*|sold|moved|relocated|guarantee\w*|deadline|price|cost|fee|tickets?)\b/g)??[])if(!has(w))return false;
   return true;
  }
  case 'markAs':{
   // Round 79 r11: only the status value at its proven place changes, to
   // the named word in any letter case; every other byte stays.
   const {at,length,word}=req;
   if(typeof word!=='string'||!Number.isSafeInteger(at)||!Number.isSafeInteger(length)||at<0||length<1||at+length>original.length)return false;
   const prefix=original.slice(0,at),suffix=original.slice(at+length);
   if(text.length!==prefix.length+word.length+suffix.length||!text.startsWith(prefix)||!text.endsWith(suffix))return false;
   const got=text.slice(at,at+word.length);
   // Round 79 r13: the new
   // word follows the original word's casing exactly: "Pending" gives
   // "Ready", "PENDING" gives "READY", "pending" gives "ready". Anything
   // else is refused.
   const cap=word[0].toUpperCase()+word.slice(1),upper=word.toUpperCase();
   // Unless the task's required text states the word with its own casing:
   // then exactly that ("contains: READY" gives "READY").
   if(typeof req.exact==='string')return got===req.exact;
   return got===(req.style==='upper'?upper:req.style==='lower'?word:cap);
  }
  case 'keep':{
   if(!addsLiterals(text,req,original))return false;
   if(req.values!==undefined&&!carriesValues(addedText(original,text,false),req.values))return false;
   if(original===''){
    const lines=text.split('\n').filter(l=>l.replace(/\r$/,'').trim());
    return lines.length>0&&(req.count===undefined||lines.length===req.count);
   }
   const r=addedLines(original,text);
   if(!r)return false;
   const real=r.extra.filter(l=>l.replace(/\r$/,'').trim());
   if(!real.length)return false;
   if(req.count!==undefined&&real.length!==req.count)return false;
   if(req.place==='end'&&r.where.some(w=>w<r.total-(original.endsWith('\n')?1:0)))return false;
   if(req.place==='start'&&r.where.some(w=>w!==0))return false;
   if(req.place==='edges'&&r.where.some(w=>w!==0&&w<r.total-(original.endsWith('\n')?1:0)))return false;
   if(req.startCount!==undefined){
    const top=r.extra.filter((l,i)=>r.where[i]===0&&l.replace(/\r$/,'').trim()).length;
    if(top!==req.startCount||real.length-top!==req.endCount)return false;
   }
   for(const [topics,top] of [[req.startTopics,true],[req.endTopics,false]]){
    if(topics===undefined)continue;
    const side=r.extra.filter((l,i)=>(r.where[i]===0)===top).join('\n');
    if(!carriesValues(side,{topics}))return false;
   }
   if(req.bullets!==undefined&&!(req.bullets===true&&real.every(l=>/^[ \t]*(?:[-*+\u2022\u2013] |\d{1,3}[.)] )\S/.test(l))))return false;
   return true;
  }
  case 'keepJson':{
   if(!addsLiterals(text,req,original))return false;
   if(req.values!==undefined&&!carriesValues(addedText(original,text,true),req.values))return false;
   let before,after;
   try{before=JSON.parse(original);after=JSON.parse(text)}catch{return false}
   if(!after||typeof after!=='object'||Array.isArray(after)!==Array.isArray(before)||!distinctMembers(text,after))return false;
   if(!contains(before,after)||same(before,after))return false;
   // Every number is still written as it was. A reader that rounds a
   // long number must not hide a change to it.
   if(!keepsNumbers(original,text))return false;
   if(req.within!==undefined){
    if(typeof req.within!=='string'||Array.isArray(before)||!Object.hasOwn(before,req.within))return false;
    const ka=Object.keys(before),kb=Object.keys(after);
    if(ka.length!==kb.length||ka.some(k=>k!==req.within&&JSON.stringify(before[k])!==JSON.stringify(after[k])))return false;
    const a=before[req.within],b=after[req.within];
    if(req.side!==undefined&&Array.isArray(a)){
     if(!Array.isArray(b)||b.length<=a.length)return false;
     const part=req.side==='end'?b.slice(0,a.length):req.side==='start'?b.slice(b.length-a.length):null;
     if(!part||JSON.stringify(part)!==JSON.stringify(a))return false;
    }
   }
   return req.count===undefined||jsonAdded(before,after)===req.count;
  }
  case 'exact':
  case 'set':
  case 'setJson':
  case 'numberOnly':
  case 'spelling':
   return matchesChange(text,req,original);
  case 'member':{
   if(typeof req.key!=='string'||!/^[a-z][a-z0-9_]{0,40}$/i.test(req.key))return false;
   const close=original.lastIndexOf('}');
   const tail=original.slice(close);
   const head=original.slice(0,close).replace(/\s*$/,'');
   if(!text.startsWith(head)||!text.endsWith(tail)||text.length<head.length+tail.length)return false;
   const mid=text.slice(head.length,text.length-tail.length);
   const piece=new RegExp('^\\s*'+(req.empty?'':',')+'\\s*"'+req.key+'"\\s*:\\s*(.+?)\\s*$','s').exec(mid);
   if(!piece)return false;
   let value;
   try{value=JSON.parse(piece[1])}catch{return false}
   if(!(typeof value==='string'&&value.trim()||typeof value==='number'&&Number.isFinite(value)||typeof value==='boolean'))return false;
   try{const all=JSON.parse(text);return distinctMembers(text,all)&&Object.hasOwn(all,req.key)}catch{return false}
  }
 }
 return false;
}

// Round 79 r4: a result check that holds whatever the request's wording.
// Any request to add content keeps every original line (text) or value
// (JSON) unchanged and in order, and allows only additions. A stated count
// of new items must match exactly, in digits or words. A request that both
// adds and changes or removes content is held. It is attached to every
// requirement, so an approval, a preview or a score cannot bypass it.
const small={zero:0,one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,
 eleven:11,twelve:12,thirteen:13,fourteen:14,fifteen:15,sixteen:16,seventeen:17,eighteen:18,nineteen:19};
const decades={twenty:20,thirty:30,forty:40,fifty:50,sixty:60,seventy:70,eighty:80,ninety:90};
const smallWord='(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen)';
const decadeWord='(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)';
const underHundred='(?:'+decadeWord+'(?:[- ](?:one|two|three|four|five|six|seven|eight|nine))?|'+smallWord+')';
export const numberPattern='(?:\\d{1,3}|(?:(?:a|one|two|three|four|five|six|seven|eight|nine|ten) |half a )?dozen|(?:a|one|two|three|four|five|six|seven|eight|nine) hundred(?: and)?(?: '+underHundred+')?|'+underHundred+')';
export function numberValue(raw){
 const w=String(raw).toLowerCase().trim().replace(/\s+/g,' ');
 if(/^\d{1,3}$/.test(w))return Number(w);
 let d=/^(?:(a|one|two|three|four|five|six|seven|eight|nine|ten) |(half a ))?dozen$/.exec(w);
 if(d)return d[2]?6:12*(d[1]&&d[1]!=='a'?small[d[1]]:1);
 let m=/^(a|one|two|three|four|five|six|seven|eight|nine) hundred(?: and)?(?: (.+))?$/.exec(w);
 if(m){const rest=m[2]?numberValue(m[2]):0;return rest==null?null:(m[1]==='a'?1:small[m[1]])*100+rest}
 if(Object.hasOwn(small,w))return small[w];
 m=new RegExp('^('+decadeWord+')(?:[- ](one|two|three|four|five|six|seven|eight|nine))?$').exec(w);
 if(m)return decades[m[1]]+(m[2]?small[m[2]]:0);
 return null;
}
const addVerb='(?:put|puts|putting|add|adds|adding|added|append|appends|appending|appended|insert|inserts|inserting|inserted|include|includes|included|attach|attaching|prepend|prepends|prepending|prepended|tack(?:ing)? on|also (?:mention|list|note|say|write|put|state))';
const unit='(?:minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?|seconds?|secs?|percent|per cent|%|dollars?|cents?|degrees?|am|pm|a\\.m\\.|p\\.m\\.|o\'clock)';
const changeWord=/\b(?:remove|removes|removing|delete|deletes|deleting|drop|drops|dropping|cut|cuts|erase|erasing|clear|clearing|replace|replaces|replacing|rewrite|rewrites|rewriting|rename|renaming|move|moving|swap|swapping|shorten|shortening|trim|trimming|reorder|reordering|sort|sorting|merge|merging|condense|summarize|summarise|change|changes|changing|update|updating|edit|editing|set|setting|modify|modifying|fix|fixing|correct|correcting|reword|rephrase|convert|converting|instead|rather than|keep only|only keep|overwrite|reset|empty|shrink|reduce|lower|raise|increase|decrease)\b/;
const fewWords=/^(?:few|couple|bit|little|lot|lots|number|handful|bunch|some)$/;
function plainRequest(title){
 return order(title).replace(/"[^"]*"|“[^”]*”|'[^'\r\n]{2,}'/gu,'""').toLowerCase().replace(/\s+/g,' ');
}
function quotedOrCount(verb,object){
 if(/^""/.test(object))return 1;
 if(/^(?:no|zero)\b/.test(object))return 0;
 if(/\b(?:blank|empty)\b/.test(object))return null;
 const lead='(?:in |on |back |also )?(?:another |exactly |just |only |precisely |a total of |total of )?';
 const n=new RegExp('^'+lead+'('+numberPattern+')\\b(?!\\s*(?:'+unit+'|:|\\.\\d|,\\d)(?:\\b|$))(?!\\s*(?:to|onto|from)\\b)').exec(object);
 if(n)return numberValue(n[1]);
 const one=/^(?:in |on |back |also )?(?:a|an|one|a single|another|one more|one new|a new|a second|a third)\s+(?:(?:new|short|brief|extra|separate|single|simple|quick|friendly|closing|final|opening|welcome|more|bullet|second|third|last|first|small) )*([a-z-]+)/.exec(object);
 if(one&&!multiNoun.test(one[1])&&!fewWords.test(one[1]))return 1;
 return null;
}
// Null: no addition. {arithmetic}: a number added to a value, left to the
// typed number checks. {mixed}: adds and changes in one request, held.
export function additionIntent(title){
 if(typeof title!=='string')return null;
 let o=plainRequest(title);
 // A prohibition is not a request to add.
 o=o.replace(new RegExp('\\b(?:do not|don\'t|dont|never|without|no need to|no|not|nor|nothing|none)\\s+(?:\\w+\\s+){0,2}?'+addVerb+'\\b(?:\\s+\\w+){0,3}','g'),' ').replace(/\s+/g,' ').trim();
 if(!new RegExp('\\b'+addVerb+'\\b').test(o))return null;
 if(/\badd(?:ing)? (?:up|together)\b/.test(o)||
   new RegExp('\\badd\\s+(?:-?\\d[\\d.,]*|'+numberPattern+')\\s+(?:and|plus|\\+)\\s+(?:-?\\d|'+numberPattern+')').test(o)||
   /\badd\s+(?:(?:the|these|those|all|both|my|our|each|every|all of the|the two|the three|the first|the second|first|second|and|of|[a-z]+ and [a-z]+)\s+)*(?:numbers?|values?|amounts?|prices?|totals?|costs?|figures?|sums?|scores?|digits?|fees?|counts?|quantities|balances?|subtotals?)\b(?!\s+(?:row|line|column|field|entry|section))/.test(o)||new RegExp('\\b(?:add|adding)\\s+(?:-?\\$?\\d[\\d.,]*%?|'+numberPattern+'|an?|another)\\s+(?:more\\s+)?(?:'+unit+'\\b|to\\b|onto\\b)').test(o))
  return {arithmetic:true};
 // The added content's own description may contain any word.
 const head=o.replace(/\b(?:saying|that says|which says|reading|about|explaining|reminding|telling|asking|describing|with the (?:text|words)|that reads|called|titled|named|for)\b.*?(?=(?:,|\band\b|\bthen\b|$))/g,' ')
  .replace(/^(?:(?:update|change|edit|revise|expand|amend|modify|fix) )?(?:this|the|my|our) (?:file|note|document|record|page|text|list) to (?:also )?/,'')
  .replace(/^(?:make sure|ensure) (?:that )?/,'');
 if(changeWord.test(head))return {mixed:true};
 const nextObject='\\band (?=(?:a|an|the|another|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|some|more|\\d|""))';
 const described=o.replace(new RegExp('\\b(?:saying|that says|which says|reading|about|explaining|reminding|telling|asking|describing|with the (?:text|words)|that reads|called|titled|named|for|with)\\b.*?(?=(?:,|;|'+nextObject+'|\\bthen\\b|$))','g'),' ').replace(/\s+/g,' ');
 const clauses=described.split(/,|;|\bthen\b|\balso (?=(?:add|append|insert|include|prepend))/).map(s=>s.trim()).filter(Boolean);
 let count=0,known=true,starts=0,ends=0,adds=0,verb='',zero=false,startLines=0,endLines=0,bulleted=0;
 const startWords=[],endWords=[];
 for(const c of clauses){
  const at=c.search(new RegExp('\\b'+addVerb+'\\b'));
  let objects;
  if(at>=0){
   const v=new RegExp('^'+addVerb+'\\s*').exec(c.slice(at));
   verb=v[0].trim();
   objects=c.slice(at+v[0].length).split(new RegExp(nextObject)).map(x=>x.trim()).filter(Boolean);
  }else if(verb&&/^and\b/.test(c)){objects=[c.replace(/^and\s*/,'')]}
  else continue;
  if(!objects.length)objects=[''];
  // A destination after the last object applies to the earlier ones.
  const tail=/\b(?:(?:to|at|on|in|into|under|below|above|after|before) (?:the|this|my|our) .*)$/.exec(objects[objects.length-1])?.[0]??'';
  objects=objects.map(x=>/\b(?:to|at|on|in|into|under|below|above|after|before) (?:the|this|my|our) /.test(x)?x:(x+' '+tail).trim());
  for(const object of objects){
   adds++;
   const n=quotedOrCount(verb,object);
   if(n==null)known=false;else count+=n;
   if(n===0)zero=true;
   if(/\bbullet(?:s|ed)?\b|\bbullet points?\b/.test(object))bulleted++;
   const fileEnd=/(?:^|\s)(?:to|at|on) the (?:very )?(?:end|bottom)(?: of (?:this|the|my|our) (?:file|note|document|page|text))?(?:\s|$)/.test(object+' ')&&!/(?:end|bottom) of (?:the|this|my|our) (?!file|note|document|page|text)\w/.test(object);
   const fileTop=/(?:^|\s)(?:to|at|on) the (?:very )?(?:top|beginning|start)(?: of (?:this|the|my|our) (?:file|note|document|page|text))?(?:\s|$)/.test(object+' ')&&!/(?:top|beginning|start) of (?:the|this|my|our) (?!file|note|document|page|text)\w/.test(object);
   const noTarget=!/\b(?:to|in|into|under|below|above|after|before|on|of) (?:the|this|my|our) (?!file|note|document|page|text|end|bottom|top|beginning|start|very)\w/.test(object);
   if(fileTop||/^prepend/.test(verb)&&noTarget){starts++;startLines+=n??NaN;startWords.push(...requestWords(object,false))}
   else if(fileEnd||/^append/.test(verb)&&noTarget){ends++;endLines+=n??NaN;endWords.push(...requestWords(object,false))}
  }
 }
 if(!adds)return null;
 // "Append zero lines" asks for nothing that could be saved.
 if(zero)return {mixed:true};
 const place=starts&&!ends&&starts===adds?'start':ends&&!starts&&ends===adds?'end':starts||ends?(starts+ends===adds?'edges':'any'):'any';
 return {place,...(known&&count>0?{count}:{}),
  // Top and bottom together: each end receives its own stated number.
  ...(place==='edges'&&Number.isSafeInteger(startLines)&&Number.isSafeInteger(endLines)?{startCount:startLines,endCount:endLines}:{}),
  ...(place==='edges'&&startWords.length?{startTopics:startWords}:{}),...(place==='edges'&&endWords.length?{endTopics:endWords}:{}),
  ...(bulleted&&bulleted===adds?{bullets:true}:{}),verb:verb.split(' ')[0]};
}
// New array elements and object members, counted once each.
function jsonAdded(a,b){
 if(a===null||typeof a!=='object')return 0;
 if(Array.isArray(a))return b.length-a.length;
 let n=0;
 for(const k of Object.keys(b))n+=Object.hasOwn(a,k)?jsonAdded(a[k],b[k]):1;
 return n;
}
export function additionRequirement(path,title,source){
 const add=additionIntent(title);
 // A new file has nothing to keep.
 if(!add||add.arithmetic||typeof source!=='string'||typeof path!=='string')return null;
 if(add.mixed)return add;
 const quotedText=[...order(title).matchAll(/"([^"\r\n]{1,200})"|“([^”\r\n]{1,200})”/gu)].map(m=>m[1]??m[2]).filter(x=>x.trim());
 const isJson=/\.json$/i.test(path)&&source.trim()!=='';
 let data=null,within=null;
 if(isJson){
  try{data=JSON.parse(source)}catch{return {mixed:true}}
  if(!data||typeof data!=='object'||!distinctMembers(source,data))return {mixed:true};
  // A named list or group of the record is the only place that may grow.
  if(!Array.isArray(data)){
   const named=requestWords(title,true).map(singular);
   const keys=Object.keys(data).filter(k=>data[k]&&typeof data[k]==='object'&&named.includes(singular(squash(k))));
   if(keys.length>1)return {mixed:true};
   if(keys.length)within=keys[0];
  }
 }
 const values=statedValues(title,add.count,{source,within,path});
 const base={kind:'scope',field:null,original:hash(source),...(quotedText.length?{literals:quotedText}:{}),...(values?{values}:{})};
 if(/\.json$/i.test(path)){
  if(!isJson)return {...base,op:'keep',place:'any',...(add.count?{count:add.count}:{})};
  const side=/^append/.test(add.verb)||add.place==='end'?'end':/^prepend/.test(add.verb)||add.place==='start'?'start':null;
  return {...base,op:'keepJson',...(add.count?{count:add.count}:{}),...(within?{within,...(side?{side}:{})}:{})};
 }
 if(/\0/.test(source))return {mixed:true};
 return {...base,op:'keep',place:add.place,...(add.count?{count:add.count}:{}),
  ...(add.startCount!==undefined?{startCount:add.startCount,endCount:add.endCount}:{}),
  ...(add.startTopics?{startTopics:add.startTopics}:{}),...(add.endTopics?{endTopics:add.endTopics}:{}),...(add.bullets?{bullets:true}:{})};
}
export function jsonAddedCount(original,text){
 try{return jsonAdded(JSON.parse(original),JSON.parse(text))}catch{return -1}
}

// A request aimed at a reply, another place or a later time does not ask
// for an addition to this file now.
export function outsideFile(title){
 const o=plainRequest(String(title??''));
 return /\b(?:your|reply|replies|answer|response|respond|message|chat|email|e-mail|discussion|conversation|screen|output|post|analysis|other file|another file|calendar|tell me|show me|for me)\b/.test(o)||
  /\b(?:after|once|when|whenever|if|unless|until|before) (?:i|we|you|they|it|he|she|someone|the user|approved|confirmed)\b|\bnext (?:week|time|month|year|turn)\b|\blater\b|\btomorrow\b|\beventually\b/.test(o);
}
// The request names where the new content goes, or uses a verb that
// only applies to a document.
export function placedAddition(title){
 const o=plainRequest(String(title??''));
 return new RegExp('\\b(?:append|appends|appending|prepend|prepends|prepending|insert|inserts|inserting)\\b').test(o)||
  /\b(?:to|in|into|at|on|onto|under|below|above|after|before) (?:the|this|my|our) (?:very )?[a-z]/.test(o);
}

// Round 79 r5: every value the request states must appear in what was
// added. Times compare by the clock ("7 pm" is "7:00 PM", never "2 pm"),
// numbers by value, names and quoted text by their words.
const monthWord='(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const dayWord='(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?';
function clockTimes(text){
 const out=[],t=String(text).toLowerCase();
 const used=[];
 for(const m of t.matchAll(/\b(\d{1,2})(?:[:.]([0-5]\d))?\s?(a\.?m\.?|p\.?m\.?)(?![a-z])/g)){
  let h=Number(m[1]);const min=Number(m[2]??0),pm=m[3][0]==='p';
  if(h<1||h>12)continue;
  if(h===12)h=0;
  out.push((h+(pm?12:0))*60+min);used.push([m.index,m.index+m[0].length]);
 }
 for(const m of t.matchAll(/\b([01]?\d|2[0-3]):([0-5]\d)\b(?!\s?(?:a\.?m|p\.?m))/g)){
  if(used.some(([a,b])=>m.index>=a&&m.index<b))continue;
  out.push(Number(m[1])*60+Number(m[2]));used.push([m.index,m.index+m[0].length]);
 }
 for(const m of t.matchAll(/\b(noon|midday|midnight)\b/g)){out.push(m[1]==='midnight'?0:720);used.push([m.index,m.index+m[0].length])}
 return {times:out,used};
}
function plainNumbers(text,skip=[]){
 const out=[];
 for(const m of String(text).matchAll(/(?<![\w.])-?\d+(?:[.,]\d+)*(?![\w]|\.\d)/g)){
  if(skip.some(([a,b])=>m.index>=a&&m.index<b))continue;
  const n=Number(m[0].replace(/,(?=\d{3}\b)/g,''));
  if(Number.isFinite(n))out.push(n);
 }
 return out;
}
const valueStop=/^(?:the|this|that|file|note|document|record|page|list|table|line|lines|row|rows|and|for|with|end|top|bottom|start|beginning|please|new|one|two|three|its|our|your|then|also|into|onto|from|after|before|under|above|below|each|every|all|any|some|more|very)$/;
// Round 79 r5: the subject of an addition. "A line about parking", "a
// sponsor" and "a date" each name what the new content is about. Words
// that only describe the request, a count, a kind of item or the document
// carry no subject.
const genericWords=new Set(('a an the this that these those my our your its it to in into onto on at of for with and or also then please kindly so is are be was were will has have as by from each every some any few couple just only exactly total both here there now too well '+
 'put puts putting add adds adding added append appends appending appended insert inserts inserting inserted include includes included attach attaching prepend prepends prepending prepended tack tacking mention mentions list note say write state update change edit revise expand amend modify fix make sure ensure '+
 'file files document record page text table doc settings top bottom beginning very whole '+
 'line lines sentence sentences item items bullet bullets bulleted point points row rows entry entries paragraph paragraphs section sections detail details information info content contents word words field fields value values key keys member members column columns setting element elements thing things something anything everything stuff '+
 'notes reminder reminders name names task tasks step steps guest guests question questions tip tips fact facts idea ideas example examples option options rule rules link links quote quotes '+
 'heading headings title subtitle summary description intro introduction conclusion overview comment comments caption disclaimer footer header signature tagline slogan motto joke '+
 'new short brief extra another more additional further different distinct single quick small final closing opening separate simple friendly nice polite little tiny last first second third next blank empty '+
 'saying says reading reads about regarding mentioning explaining describing reminding telling asking called titled named which that dozen hundred half').split(' '));
const destinationPhrase=/\b(?:to|at|on|in|into|onto|under|below|above|after|before|from)\s+(?:the|this|my|our)\s+(?:very\s+)?(?:end|bottom|top|beginning|start)(?:\s+of\s+(?:the|this|my|our)\s+[a-z]+)?/g;
const containerPhrase=/\b(?:to|in|into|onto|under|below|inside|within|after|before|above|beside|next to|underneath|beneath)\s+(?:the|this|my|our)\s+([a-z][a-z0-9-]*)(?:\s+(?:list|section|array|group|table|heading|block|field|column|part|line|row|entry|item|bullet|paragraph|sentence|title|note))?(?=\s*(?:$|,|;|\band\b|\bin\b|\bof\b|\bat\b|\bon\b))/g;
function singular(w){
 w=String(w).replace(/'s$/,'');
 if(/ies$/.test(w)&&w.length>4)return w.slice(0,-3)+'y';
 if(/(?:ses|xes|zes|ches|shes)$/.test(w))return w.slice(0,-2);
 return /s$/.test(w)&&!/ss$/.test(w)&&w.length>3?w.slice(0,-1):w;
}
function wordRoot(w){
 const one=singular(w),cut=one.replace(/(?:ing|ed)$/,'');
 return cut.length>=4?cut:one;
}
function requestWords(title,withContainers){
 let o=plainRequest(title).replace(/""/g,' ').replace(destinationPhrase,' ');
 const held=[];
 o=o.replace(containerPhrase,(m,w)=>{if(!genericWords.has(w))held.push(w);return ' '});
 // "Thirteen singers", "a few stalls": a counted plural names the kind
 // of item, not words the new items must repeat.
 o=o.replace(new RegExp('\\b((?:'+numberPattern+'|few|some|several|many|more|couple of|multiple)\\s+(?:(?:more|new|extra|additional|further|separate|different|distinct|other)\\s+)*)([a-z][a-z-]*s)\\b','g'),(m,lead,w)=>{
  if(/ss$/.test(w)||numberValue(w)!=null)return m;
  if(!genericWords.has(w))held.push(w);
  return lead;
 });
 const {used}=clockTimes(o);
 for(const [a,b] of [...used].reverse())o=o.slice(0,a)+' '+o.slice(b);
 const words=o.split(/[^a-z0-9'-]+/).map(w=>w.replace(/^['-]+|['-]+$/g,'').replace(/'s$/,'')).filter(w=>/^[a-z]/.test(w)&&w.length>=3&&!genericWords.has(w)&&
  numberValue(w)==null&&!new RegExp('^(?:'+monthWord+'|'+dayWord+'|am|pm|noon|midnight|midday)$').test(w));
 return [...new Set(withContainers?[...words,...held]:words)];
}
const dateLike=new RegExp('\\b(?:'+monthWord+'|'+dayWord+')\\b|\\b\\d{1,2}[\\/.-]\\d{1,2}(?:[\\/.-]\\d{2,4})?\\b|\\b\\d{4}-\\d{2}-\\d{2}\\b|\\b(?:today|tomorrow|tonight)\\b','i');
const greetLike=/\b(?:hello|hi|hey|welcome|greetings|dear|good (?:morning|afternoon|evening|day))\b/i;
const byeLike=/\b(?:goodbye|good-bye|bye|farewell|see you|take care|thanks|thank you|cheers|regards|until next time|safe travels|good night)\b/i;
const moneyLike=/[$\u20ac\u00a3]\s?\d|\b\d+(?:\.\d+)?\s?(?:dollars?|usd|eur|euros?|pounds?|cents?)\b/i;
const topicKinds={date:t=>dateLike.test(t),day:t=>dateLike.test(t),time:t=>clockTimes(t).times.length>0,
 greeting:t=>greetLike.test(t),welcome:t=>greetLike.test(t),hello:t=>greetLike.test(t),
 farewell:t=>byeLike.test(t),goodbye:t=>byeLike.test(t),'sign-off':t=>byeLike.test(t),signoff:t=>byeLike.test(t),
 price:t=>moneyLike.test(t),cost:t=>moneyLike.test(t),fee:t=>moneyLike.test(t),
 email:t=>/\S@\S/.test(t),url:t=>/https?:\/\//i.test(t)};
function carriesTopic(text,low,topic){
 if(typeof topic!=='string'||!topic)return false;
 if(Object.hasOwn(topicKinds,topic)&&topicKinds[topic](text))return true;
 const want=singular(topic),root=wordRoot(topic);
 // "co-host" may be written cohost or co host.
 if(topic.includes('-')&&low.replace(/[\s_-]+/g,'').includes(singular(topic.replace(/-/g,''))))return true;
 return low.split(/[^a-z0-9'-]+/).some(w=>w&&(singular(w)===want||root.length>=4&&w.startsWith(root)));
}
export function statedValues(title,count,{source,within,path}={}){
 const raw=order(String(title??''));
 const quotes=[...raw.matchAll(/"([^"\r\n]{1,200})"|“([^”\r\n]{1,200})”/gu)].map(m=>m[1]??m[2]).filter(x=>x.trim());
 const bare=raw.replace(/"[^"]*"|“[^”]*”/gu,' ');
 const {times,used}=clockTimes(bare);
 const numbers=plainNumbers(bare,used);
 // Number words that are values, not the count of new items.
 const words=[...bare.toLowerCase().matchAll(new RegExp('\\b(?:of|to|is|at|as|for|=|:)\\s+('+numberPattern+')\\b(?!\\s?(?:a\\.?m|p\\.?m|:))','g'))].map(m=>numberValue(m[1])).filter(n=>n!=null&&!/^\d/.test(String(n))||n!=null);
 const nums=[...numbers];
 for(const n of words)if(!nums.includes(n)&&!/\d/.test(''))nums.push(n);
 if(count!==undefined){const i=nums.indexOf(count);if(i>=0&&!new RegExp('\\b(?:of|to|is|at|as|=|:)\\s+'+count+'\\b').test(bare))nums.splice(i,1)}
 // Names: capitalized words after the first word, and short stated values.
 const names=new Set();
 const tokens=bare.split(/[^A-Za-z0-9'-]+/).filter(Boolean);
 tokens.slice(1).forEach(w=>{if(/^[A-Z][a-z]{1,}$/.test(w)&&!valueStop.test(w.toLowerCase())&&!new RegExp('^'+monthWord+'$|^'+dayWord+'$','i').test(w))names.add(w.toLowerCase())});
 const dates=[...bare.toLowerCase().matchAll(new RegExp('\\b('+monthWord+'|'+dayWord+')\\b','g'))].map(m=>m[1].slice(0,3));
 const plain=bare.replace(/[.!]$/,'');
 const stopAt='(?= (?:to|in|into|at|on|under|after|before|below|above) (?:the|this|my|our)\\b|,|;|$)';
 const phrases=[];
 const said=new RegExp('\\b(?:saying|that says|which says|reading|that reads|with the text|with the words|named|called|titled)\\s+(.+?)'+stopAt,'i').exec(plain);
 // A sentence that states a time or number may be paraphrased; its value may not.
 if(said&&!clockTimes(said[1]).times.length&&!plainNumbers(said[1]).length)phrases.push(said[1]);
 const rowFor=/\b(?:rows?|entry|entries|items?|columns?|fields?|records?|bullets?|tasks?|guests?|names?|seats?|slots?|lines?) for ((?!the\b|a\b|an\b|each\b|every\b|all\b)[a-z0-9]+(?: and [a-z0-9]+)*)/i.exec(plain);
 if(rowFor)phrases.push(rowFor[1].replace(/\band\b/gi,' '));
 // A bare object names the thing itself: "Add games to the tags".
 const bareObject=new RegExp('^(?:also |then |now )?'+addVerb+'\\s+((?!a\\b|an\\b|the\\b|some\\b|more\\b|another\\b|any\\b|this\\b|that\\b|these\\b|those\\b|my\\b|our\\b|in\\b|on\\b|to\\b|up\\b|together\\b)[a-z][a-z0-9-]*(?: [a-z][a-z0-9-]*){0,2}?)(?= (?:to|in|into|as|at|under|after|before) (?:the|this|my|our|a|an)\\b)','i').exec(plain);
 if(bareObject&&numberValue(bareObject[1].split(' ')[0])==null&&!/\b(?:details?|information|info|content|contents|text|lines|notes|items|rows|context|examples|comments|spacing|padding|emphasis|sections|headings|bullets|numbers|links|data|something|anything|everything|stuff|it|them|one|two|three)\b/i.test(bareObject[1]))phrases.push(bareObject[1]);
 const of=new RegExp('\\b([a-z]+) of ((?!the\\b|this\\b|that\\b|these\\b|those\\b|a\\b|an\\b|our\\b|my\\b)[a-z0-9]+(?: [a-z0-9]+){0,2})'+stopAt,'i').exec(plain);
 if(of&&!/^(?:list|set|couple|number|few|lot|lots|summary|table|section|kind|type|line|row|pair|bunch|copy|total|series|group|end|top|bottom|start|beginning|rest|part|bit|piece)$/i.test(of[1]))phrases.push(of[2]);
 for(const phrase of phrases)
  for(const w of phrase.toLowerCase().split(/[^a-z0-9'-]+/))
   if(w.length>=3&&!valueStop.test(w)&&!/^\d+$/.test(w)&&!/^(?:am|pm)$/.test(w)&&numberValue(w)==null)names.add(w);
 // Subjects. A column name of a table is structure, not new content.
 const header=typeof source==='string'&&/\.(?:csv|tsv)$/i.test(String(path??''))?source.split('\n')[0].toLowerCase().split(/[^a-z0-9]+/).map(singular):[];
 const table=typeof source==='string'&&/\.(?:csv|tsv)$/i.test(String(path??''));
 // In a table a column's name ("a quantity of 50") is not repeated in a row.
 const columns=table?[...bare.toLowerCase().matchAll(/\b([a-z]+) of (?=\d|[a-z]+\b)/g)].map(m=>m[1]):[];
 // What a statement says about this file's own subject may leave the subject out.
 const context=said&&typeof source==='string'?requestWords(said[1],false).filter(w=>carriesTopic(source,source.toLowerCase(),w)):[];
 let topics=requestWords(title,false).filter(w=>!(within&&singular(w)===singular(squash(within)))&&!header.includes(singular(w))&&!columns.includes(w));
 if(context.length&&(times.length||nums.length||topics.some(w=>!context.includes(w))))topics=topics.filter(w=>!context.includes(w));
 const v={};
 if(topics.length)v.topics=topics;
 if(times.length)v.times=[...new Set(times)];
 if(nums.length)v.numbers=[...new Set(nums)];
 if(names.size)v.words=[...names];
 if(dates.length)v.dates=[...new Set(dates)];
 if(quotes.length)v.quotes=quotes;
 return Object.keys(v).length?v:null;
}
// The added text carries every stated value.
export function carriesValues(added,values){
 if(values==null)return true;
 if(typeof values!=='object'||Array.isArray(values))return false;
 const text=String(added),low=text.toLowerCase();
 const {times,used}=clockTimes(text);
 if(values.times!==undefined&&!(Array.isArray(values.times)&&values.times.every(t=>times.includes(t))))return false;
 if(values.numbers!==undefined){
  const have=plainNumbers(text,used);
  const wordsIn=[...low.matchAll(new RegExp('\\b'+numberPattern+'\\b','g'))].map(m=>numberValue(m[0]));
  if(!(Array.isArray(values.numbers)&&values.numbers.every(n=>have.includes(n)||wordsIn.includes(n))))return false;
 }
 if(values.words!==undefined&&!(Array.isArray(values.words)&&values.words.every(w=>typeof w==='string'&&new RegExp('(?<![a-z0-9])'+w.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?![a-z0-9])').test(low))))return false;
 if(values.dates!==undefined&&!(Array.isArray(values.dates)&&values.dates.every(d=>typeof d==='string'&&new RegExp('\\b'+d,'i').test(low))))return false;
 if(values.quotes!==undefined&&!(Array.isArray(values.quotes)&&values.quotes.every(q=>typeof q==='string'&&text.includes(q))))return false;
 if(values.topics!==undefined&&!(Array.isArray(values.topics)&&values.topics.every(t=>carriesTopic(text,low,t))))return false;
 return true;
}
// Text of everything a JSON result added: new members with their names
// and new array elements.
function jsonAddedText(a,b,out=[]){
 if(a===null||typeof a!=='object')return out;
 if(Array.isArray(a)){
  let j=0;const kept=new Set();
  for(const item of a){while(j<b.length&&!same(item,b[j]))j++;kept.add(j);j++}
  b.forEach((x,i)=>{if(!kept.has(i))out.push(JSON.stringify(x))});
  return out;
 }
 for(const k of Object.keys(b)){
  if(Object.hasOwn(a,k))jsonAddedText(a[k],b[k],out);
  else out.push(JSON.stringify(k).slice(1,-1).replace(/([a-z])([A-Z])/g,'$1 $2').replace(/[_-]+/g,' ')+': '+(typeof b[k]==='string'?b[k]:JSON.stringify(b[k])));
 }
 return out;
}
export function addedText(original,text,json){
 if(json){try{return jsonAddedText(JSON.parse(original),JSON.parse(text)).join('\n')}catch{return ''}}
 if(original==='')return text;
 const r=addedLines(original,text);
 return r?r.extra.join('\n'):'';
}

// Round 79 r5: a change, replacement or removal that states its target and
// its value has one complete result check. Every stated value must appear
// exactly in the named place and nothing else in the file may differ. A
// target that is missing or repeated, or a value that is vague, is not
// checkable here and stays held.
const vagueValue=/\b(?:or|and|if|unless|maybe|perhaps|instead|but|not|no|then|actually|except|only|please|later|tomorrow|today|tonight|eventually|for|as|using|with|by|via|about|around|roughly|approximately|whatever|something|someone|anything|tbd|earlier|sooner|better|different|new|another|other|same|it|them|keep|leave|until|when|after|before|once|pending|either|both|each|every|any|some|more|less|higher|lower|bigger|smaller|longer|shorter|next|previous|last|first|to|from|than|plus|minus|times|double|half|twice|whichever|etc|at|on|in|within|soon|sometime|sometimes|asap|now)\b/i;
const wholeWords=/^(?:file|note|notes|document|doc|page|text|content|contents|everything|all|list|record|table|line|lines|row|rows|entry|entries|item|items|rest|whole|thing|data|settings|section|paragraph)$/i;
// Round 79 r7: an unquoted value is a name, a number, a time, a date or a
// few plain words. Words that tell Flux what to do with the value, when to
// do it, or that stand in for a value ("Ana right away", "the top",
// "something shorter", "uppercase", "be confirmed") are not a value. Such a
// request is held. A value in quotes is taken exactly as written.
const instructionWord=/\b(?:the|this|that|these|those|my|our|your|its|his|her|their|some|any|each|every|all|both|another|other|it|them|we|you|one|ones|something|someone|somebody|anything|anyone|everything|nothing|whatever|whichever|whoever|whenever|wherever|same|different|else|is|are|was|were|be|been|being|do|does|did|has|have|had|will|would|should|could|must|might|can|mean|think|guess|say|says|said|read|reads|show|shows|mention|mentions|match|matches|reflect|reflects|sound|sounds|make|makes|fit|fits|keep|leave|tidy|fix|and|or|but|if|unless|until|when|while|once|then|so|plus|minus|also|too|now|later|soon|sooner|today|tomorrow|tonight|yesterday|morning|afternoon|evening|afterwards|afterward|right|away|immediately|asap|everywhere|anywhere|somewhere|always|never|not|no|only|just|maybe|perhaps|probably|please|thanks|thank|instead|rather|twice|thrice|times|more|less|fewer|most|least|better|best|worse|shorter|longer|clearer|simpler|friendlier|catchier|nicer|bigger|smaller|higher|lower|earlier|ahead|behind|uppercase|lowercase|capitalized|capitals|caps|bold|italic|italics|underlined|case|format|formatted|style|heading|list|table|words?|letters?|characters?|digits?|half|double|even|odd|number|about|around|roughly|approximately|tbd|tba|etc|whether|confirmed|changed|moved|notified|thanked|updated|removed|deleted|decided|of|named|called)\b/i;
// Round 79 r7, second red team: a list of words to refuse never ends ("Ana
// again", "Ana pls", "exactly 7 pm", "simply Ana"). So an unquoted value is
// accepted only in a shape Flux can recognize: one time, date, weekday,
// amount or number, or a name written with a capital on every word ("Ana",
// "North Hall", "Hall B", "Pier 4"). Anything else must be put in quotes.
const nameWord="(?:[A-Z][A-Za-z0-9'\u2019]*(?:-[A-Z][A-Za-z0-9'\u2019]*)*|[A-Z]|\\d{1,4}[A-Za-z]?)";
const nameLike=new RegExp('^(?:[A-Z]'+"[A-Za-z0-9'\u2019]*(?:-[A-Z][A-Za-z0-9'\u2019]*)*|\\d{1,4}[A-Z]{1,2})"+'(?: '+nameWord+'){0,4}$');
const standIn=/^(?:none|null|nil|empty|blank|auto|automatic|default|unknown|random|any|anything|tbd|tba|tbc|na|same|usual|yours|mine|ours|theirs|whatever|something|nothing|everything|ditto|likewise|placeholder|todo|pending review|later|soon|now|asap|please|thanks|cheers)$/i;
// Words that qualify, time or soften a value instead of being part of it
// ("Ana again", "Ana till Friday", "exactly 7 pm", "simply Ana", "Ana pls").
const qualifier=/\b(?:again|starting|start|till|til|until|thru|through|from|since|pls|plz|thx|ty|cheers|ok|okay|fyi|btw|exactly|simply|just|merely|precisely|approximately|approx|roughly|really|very|basically|literally|currently|temporarily|permanently|tentatively|ideally|already|forever|henceforth|effective|maybe|perhaps|probably|possibly|hopefully|definitely|certainly|going|forward|onwards|instead|also|too|either|neither|whichever|closest|closer|similar|like|ish|kind|sort|via|per|each|every|everyone|everybody|nobody|noone|default|usual|normal|standard)\b/i;
// Round 79 r7, second red team: a list of words to refuse never ends, so
// an unquoted value is accepted only in a shape Flux can recognize: one time,
// date, weekday, amount or number, or a name written with a capital on every
// word ("Ana", "North Hall", "Hall B", "Pier 4"). Only for a text field (a
// message, title, label, description, status and the like) are a few plain
// words also a value ("Ready for Saturday", "Open daily"), and then none of
// them may be an instruction, a qualifier or a stand-in. Anything else must
// be put in quotes.
// In a text field ("Ready again", "Open every day") fewer words qualify.
const textQualifier=/\b(?:starting|till|til|until|thru|since|pls|plz|thx|ty|cheers|ok|okay|fyi|btw|exactly|simply|merely|precisely|approximately|approx|roughly|basically|literally|currently|temporarily|permanently|tentatively|ideally|henceforth|effective|maybe|perhaps|probably|possibly|hopefully|definitely|certainly|forward|onwards|instead|closest|closer|similar|like|ish|via)\b/i;
export function plainStated(raw,text=false){
 const v=String(raw).trim();
 if(!v||v.length>60||standIn.test(v)||cutEnd(v))return false;
 if(valueKind(v))return true;
 if((text?textQualifier:qualifier).test(v)||v.split(' ').some(w=>standIn.test(w)))return false;
 if(/(?:^|\s)(?:a|an)(?:\s|$)|(?:^|\s)I(?:\s|$)/.test(v))return false;
 // One plain lower-case word ("casual", "twelve") is a value too.
 if(/^[a-z]+(?:-[a-z]+)?$/.test(v)&&numberValue(v)!=null)return true;
 if(text&&/^[A-Z0-9][A-Za-z0-9 '\u2019&\/-]{0,59}$/.test(v)&&!/[\/&]$/.test(v)&&v.split(' ').length<=6&&!instructionWord.test(v)&&
    !/\b[A-Z]{3,}\b|^H[1-6]$/.test(v)&&!/^(?:English|Spanish|Swedish|Danish|Finnish|Polish|Turkish|Irish|Scottish|British|French|German|Dutch|Italian|Russian|Chinese|Japanese|Korean|Portuguese|Arabic|Hebrew|Hindi|Greek|Latin|Thai|Vietnamese|Norwegian|Icelandic|Welsh|Bold|Italic|Upper|Lower|Title|Sentence|Camel|Snake|Kebab)(?: ?case)?$/i.test(v))return true;
 // "ALLCAPS", "H2" or "Spanish" may name a format or a language, not a value.
 if(/\b[A-Z]{3,}\b|^H[1-6]$/.test(v)||/^(?:English|Spanish|Swedish|Danish|Finnish|Polish|Turkish|Irish|Scottish|British|French|German|Dutch|Italian|Russian|Chinese|Japanese|Korean|Portuguese|Arabic|Hebrew|Hindi|Greek|Latin|Thai|Vietnamese|Norwegian|Icelandic|Welsh|Bold|Italic|Upper|Lower|Title|Sentence|Camel|Snake|Kebab)(?: ?case)?$/i.test(v))return false;
 return nameLike.test(v)&&!instructionWord.test(v.toLowerCase())&&!v.split(' ').some(w=>standIn.test(w));
}
// The request's last period or "!" is cut before parsing, so an unquoted
// value that may have ended with it ("7 p.m.", "Ana Jr.", "Live!") cannot be
// told apart. Such values are held; quoting them works.
const cutEnd=v=>/[A-Za-z]\.[A-Za-z]|\b(?:jr|sr|dr|st|mr|mrs|ms|mt|ft|inc|ltd|co|corp|etc|vs|no|approx|dept|ave|rd|blvd|esq|phd|md|prof|gen|capt|sgt|lt|col|rev)$/i.test(v);
export const textField=part=>wholeText.test(String(part??'').trim().replace(/^(?:the|this|our|my|its) /i,''));
function statedValue(raw,part){
 const lit=literal(raw);
 if(lit)return {text:lit,exact:true};
 const v=String(raw).trim();
 if(/[.:]$/.test(v)||!plainStated(v,textField(part)))return null;
 return {text:v};
}
// Round 79 r7, rule 4: what Flux can tell about a YAML file without parsing
// it. A flat list of "key: value" lines takes plain values only. Anything
// else (nesting, lists, quotes, comments, anchors) is held.
export const yamlFile=/\.ya?ml$/i;
export const yamlFlat=source=>String(source).split('\n').map(l=>l.replace(/\r$/,'')).every(l=>!l.trim()||/^[A-Za-z_][A-Za-z0-9_ -]*: +[^\s#"'&*!|>%@`\[{][^#"']*$/.test(l));
export const yamlPlain=v=>typeof v==='string'&&(/^(?:[1-9]|1[0-2]) (?:am|pm)$/i.test(v)||/^[A-Za-z][A-Za-z0-9 ._\/-]*$/.test(v)&&!/^(?:true|false|null|yes|no|on|off|y|n)$/i.test(v)&&!/[ .\/-]$/.test(v)||/^(?:0|[1-9]\d*)$/.test(v));
// Round 79 r7, second red team: a note is checked line by line, so it must
// be a file whose lines mean what they look like: headings, "Label: value"
// lines, simple list items and plain lines. Anything a line check cannot
// see through (a fenced or indented block, a table, a quote, HTML, front
// matter, an underline heading or rule, a link definition, a line break
// mark, bold or code marks, a byte order mark) makes every change to that
// file a held request.
const listItem=/^(?:[-*+] |\d{1,3}[.)] )/;
export function plainNote(source){
 const text=String(source);
 if(/^\ufeff/.test(text))return false;
 const lines=text.split('\n').map(l=>l.replace(/\r$/,''));
 for(let i=0;i<lines.length;i++){
  const l=lines[i];
  if(!l.trim())continue;
  if(/^[ \t]/.test(l)||/[ \t]$|\\$/.test(l))return false;
  if(/^(?:```|~~~|>|<|\||\+\+\+|\[[^\]]*\]:)/.test(l)||/^(?:=+|-+|\*{3,}|_{3,}|(?:[-*_] ?){3,})\s*$/.test(l))return false;
  if(/ \| |<!--|-->|<\/?[A-Za-z][^>]*>|\*\*|__|`|\]\(/.test(l))return false;
  if(/^#{1,6}(?:\s|$)/.test(l)&&(/\s#+\s*$|\{[^}]*\}\s*$/.test(l)||!/^#{1,6} \S/.test(l)))return false;
  // A plain line straight after a list item would join that item.
  if(i>0&&listItem.test(lines[i-1])&&!listItem.test(l))return false;
 }
 return true;
}
// Every name a slot of this file already goes by, in the forms a new label
// could collide with: "Start time" also covers "start", "Event date" covers
// "date", "guests" covers "guest", a heading or a label on a line of its own
// counts too.
const reduced=f=>{
 const out=new Set([f,singular(f)]);
 for(const x of [...out]){out.add(x.replace(/^event(?=.)/,''));out.add(x.replace(/(?<=.)(?:time|date|name)$/,''))}
 for(const x of [...out])out.add(singular(x));
 return [...out].filter(Boolean);
};
function slotForms(source,data){
 const out=new Set();
 if(data&&typeof data==='object'){for(const k of Object.keys(data))for(const f of reduced(squash(k)))out.add(f);return out}
 for(const raw of String(source).split('\n')){
  const l=raw.replace(/\r$/,'');
  const m=/^[ \t]*(?:[-*+] |\d{1,3}[.)] )?[*_"']*([A-Za-z][A-Za-z0-9 _-]{0,40}?)[*_"']*[ \t]*[:\uff1a]/.exec(l)??/^#{1,6}[ \t]+(.+?)[ \t#]*$/.exec(l);
  if(m)for(const f of reduced(squash(m[1])))out.add(f);
 }
 return out;
}
const takenSlot=(forms,label)=>reduced(squash(String(label).replace(/^(?:first|second|third|fourth|fifth|new|another|extra|additional|other|next|last|main|backup) /i,''))).some(f=>forms.has(f));
// Round 79 r8, rule 1: a new key in a record (JSON, YAML) is data, so it is
// written as the request spells it ("co-host" stays "co-host", "room" is not
// "Room"), or in the record's own key style when that style is clear: all
// one lower-case word, camelCase, snake_case or kebab-case. In a record
// whose style is mixed, only the request's own spelling is accepted.
// "A start time of 7 pm" may still be written "start", the r6 allowance for
// a clock time.
function keyStyle(keys){
 if(!keys.length)return null;
 if(keys.every(k=>/^[a-z][a-z0-9]*$/.test(k)))return 'lower';
 if(keys.every(k=>/^[a-z][a-zA-Z0-9]*$/.test(k)))return 'camel';
 if(keys.every(k=>/^[a-z][a-z0-9_]*$/.test(k)))return 'snake';
 if(keys.every(k=>/^[a-z][a-z0-9-]*$/.test(k)))return 'kebab';
 return null;
}
export function newKeys(label,kind,keys){
 const exact=String(label).trim().replace(/\s+/g,' ');
 if(!exact)return null;
 const out=new Set([exact]);
 const words=exact.split(' ');
 if(words.length>1&&words.every(w=>/^[a-z][a-z0-9]*$/.test(w))){
  const style=keyStyle(keys);
  if(style==='camel')out.add(words[0]+words.slice(1).map(w=>w[0].toUpperCase()+w.slice(1)).join(''));
  if(style==='snake')out.add(words.join('_'));
  if(style==='kebab')out.add(words.join('-'));
 }
 if(kind==='time'&&words.length===2&&words[1]==='time'&&/^[a-z][a-z0-9]*$/.test(words[0]))out.add(words[0]);
 // The request's own spelling is always one clear answer, so no label is
 // left without one; any other spelling is refused.
 return [...out];
}
// Round 79 r8, rule 2: every key below the top level of a record.
function nestedKeys(x,depth=0,out=[]){
 if(x&&typeof x==='object'){
  for(const [k,v] of Array.isArray(x)?x.map((v,i)=>[null,v]):Object.entries(x)){
   if(k!=null&&depth>0)out.push(k);
   nestedKeys(v,depth+1,out);
  }
 }
 return out;
}
// The lines of a Markdown file's front matter, if it has one.
function frontMatter(source){
 const lines=String(source).split('\n').map(l=>l.replace(/\r$/,''));
 if(lines[0]!=='---')return null;
 const end=lines.indexOf('---',1);
 return end<0?{from:0,to:lines.length}:{from:0,to:end};
}
const squash=s=>String(s).toLowerCase().replace(/([a-z])([A-Z])/g,'$1$2').replace(/[\s_-]+/g,'');
function partForms(part){
 const p=String(part).trim().toLowerCase().replace(/\s+/g,' ');
 const forms=new Set([p]);
 for(const f of [...forms]){
  const a=/^event (?:date|time|day|start|end|location|venue|place|start time|end time)$/.test(f)?f.replace(/^event /,''):f;forms.add(a);
  // "The code name" is not the line "Code". Only words that name the slot
  // itself, or its kind (checked in wrongKind), are dropped.
  for(const g of [f,a])forms.add(g.replace(/ (?:time|date|field|value|line|setting|entry|row|key|item)$/,''));
 }
 return [...forms].filter(f=>f&&!wholeWords.test(f)).map(squash);
}
// Labeled lines of a plain text file: "Start: 7 pm".
function labeledLines(source){
 const out=[];
 source.split('\n').forEach((raw,line)=>{
  // Trailing spaces (a Markdown line break) belong to the line, not the value.
  const m=/^([ \t]*(?:[-*+] )?([A-Za-z][A-Za-z0-9 _-]{0,40}?)[ \t]*:[ \t]*)(\S.*?)(\.?[ \t]*)\r?$/.exec(raw);
  // A second field, sentence or detail on the line makes the value unclear.
  if(m)out.push({line,label:squash(m[2]),prefix:m[1],value:m[3],suffix:m[4],
   plain:!/[.!?]\s|[:;|]|[\[\]<>]|,\s|[()&]| [-\u2013\u2014] |\band\b/i.test(m[3].replace(/\b\d{1,2}:\d{2}\b/g,''))});
 });
 return out;
}
function findLabel(source,part){
 const forms=partForms(part);
 if(!forms.length)return null;
 const hits=labeledLines(source).filter(l=>forms.includes(l.label)||forms.includes(l.label.replace(/^event/,'')));
 if(hits.length!==1||!hits[0].plain)return null;
 // "Description: Bring towels for / the long walk home." goes on to the next
 // line. Changing or removing only the first line would split it.
 const next=source.split('\n')[hits[0].line+1]?.replace(/\r$/,'');
 if(next&&!/[.!?]$/.test(hits[0].value+hits[0].suffix.trim())&&/^\s*\p{Ll}/u.test(next))return null;
 return hits[0];
}
function findKey(data,part){
 const forms=partForms(part);
 if(!forms.length)return null;
 const hits=Object.keys(data).filter(k=>forms.includes(squash(k)));
 return hits.length===1?hits[0]:null;
}
const clockOnly=/^(?:\d{1,2}(?:[:.][0-5]\d)?\s?(?:a\.?m\.?|p\.?m\.?)|(?:[01]?\d|2[0-3]):[0-5]\d|noon|midnight|midday)$/i;
const plainNumber=/^-?\d+(?:\.\d+)?$/;
function statedNumber(want){
 const w=String(want).trim();
 if(plainNumber.test(w))return Number(w);
 return numberValue(w);
}
// The result states the same value. Spelling of a time or a number may
// differ ("9 PM", "9:00 pm"), its value may not.
function sameValue(want,got,exact){
 if(typeof want!=='string'||typeof got!=='string'||!got||got!==got.trim()||/[\r\n]/.test(got))return false;
 if(exact)return want===got;
 // Round 79 r7: a stated value is saved as the request spells it. "7 pm"
 // is not "7:00 PM", "twelve" is not "12" and 007 is not 7. Every character
 // counts: another kind of space is another value.
 return want===got;
}
// The old value holds a time or a number plus something else ("7 pm sharp",
// "$10"). A bare new time or number would drop the rest, so it is held.
// Round 79 r7: "Hall A near the dock" or "$10 per person" has a second
// detail after a linking word. Replacing a place, date, time or amount
// with a bare new value would drop it. Text fields (a message, a title, a
// description) are replaced whole, as asked.
const detailWord=/ (?:near|at|by|on|in|with|from|behind|beside|next to|opposite|per|each|until|after|before|via|off|outside|inside|upstairs|downstairs)\b/i;
const wholeText=/(?:^|[ _-])(?:message|text|description|note|notes|title|summary|status|state|label|name|heading|subject|motto|tagline|wording|caption|greeting|theme|tip|reminder|announcement|comment|remark|slogan|dress code)$/i;
export function dropsDetail(old,next,part){
 if(typeof old!=='string'||typeof next!=='string'||wholeText.test(String(part??'').trim()))return false;
 return !atomic(old)||detailWord.test(old)&&!detailWord.test(next);
}
export function carriesMore(old,next){
 return typeof old==='string'&&typeof next==='string'&&(/[.!?]\s|[;|]|[\[\]<>]|,\s|[()&]| [-\u2013\u2014] |\band\b/i.test(old)||keepsMore(old,next));
}
// Round 79 r7: a stated time, date, weekday, amount or number replaces a
// value of that same kind and nothing more. "$10 per person", "June 2 at 7
// pm" or "Friday 7 pm" holds more than the new value would keep.
function valueKind(v){
 const s=String(v).trim();
 if(clockOnly.test(s)&&clockTimes(s).times.length===1)return 'time';
 if(wholeDate(s))return 'date';
 if(/^(?:mon|tues|wednes|thurs|fri|satur|sun)day$/i.test(s))return 'day';
 if(/^[$\u20ac\u00a3]\s?\d+(?:[.,]\d+)?$/.test(s)||/^\d+(?:[.,]\d+)?\s?(?:dollars?|euros?|pounds?|usd|eur|cents?)$/i.test(s))return 'money';
 if(/^\d+(?:\.\d+)? ?(?:%|percent)$/i.test(s))return 'percent';
 if(plainNumber.test(s))return 'number';
 return null;
}
// A value that is one thing: a time, date, amount or number, one word, or a
// name. "Hall A above the cafe", "Pia 555-0100", "Pia / lead guide" and
// "9 adults 4 kids" hold a second detail that a new value would drop.
function atomic(v){
 const s=String(v).trim().replace(/\.$/,'');
 if(valueKind(s))return true;
 if(/[\/+&,;()|=<>\[\]{}*_`#\\]| [-\u2013\u2014] /.test(s))return false;
 if(!/\s/.test(s))return true;
 return nameLike.test(s)&&!/\d{3,}/.test(s)&&s.split(' ').length<=4;
}
function keepsMore(old,next){
 const kind=valueKind(next);
 return !!kind&&valueKind(String(old).replace(/[.!]$/,''))!==kind;
}
// "The event date" may not be read as the line "Event: Picnic". A part named
// with "time" or "date" matches a shorter label only when that label holds a
// whole time or date.
function wrongKind(part,name,value){
 const p=String(part).trim().toLowerCase().replace(/^(?:the|this|our|my) /,''),kind=/ time$/.test(p)?'time':/ date$/.test(p)?'date':null;
 if(!kind||squash(name)===squash(p)||squash(name)===squash(p.replace(/^event /,'')))return false;
 // An hour kept as a plain number ("start": 9) is a time too.
 if(kind==='time'&&Number.isSafeInteger(value)&&value>=0&&value<=24&&/^(?:start|end|open|close|begin|finish|starts|ends|opens|closes|doors)$/.test(squash(name)))return false;
 return !(typeof value==='string'&&wholeKind(kind,value.replace(/[.!]$/,'')));
}
// Round 79 r7: only verbs that set a value. "Move the host to the top",
// "Rename host to guide" and "The host should be thanked" are not requests
// to store "the top", "guide" or "thanked".
const setVerb='(?:set|change|update|correct|edit|modify)';
function setClause(c,needVerb){
 let m;
 // "Make the event start at 9 pm" states a time. "Make the tour start at
 // Pier 4" does not.
 if((m=/^make (?:the|this|our|my) [a-z]+ (start|end|begin|open|close) at (.+)$/i.exec(c))&&['time','date','day'].includes(valueKind(m[2])))return {part:m[1],value:m[2]};
 // "Move the start to 8 pm" moves a time or a date. "Move the host to the
 // top" moves a line and is not a stated value.
 if((m=/^(?:move|reschedule|shift|push|bring) (?:the |this |our |my )?([a-z][a-z0-9 _-]{0,40}?)(?: from (.+?))? to (.+)$/i.exec(c))&&['time','date','day'].includes(valueKind(m[3])))return {part:m[1],from:m[2],value:m[3]};
 m=new RegExp('^(?:'+setVerb+' )'+(needVerb?'':'?')+'(?:the |this |our |my )?([a-z][a-z0-9 _-]{0,40}?)(?: from (.+?))? (?:to|=) (.+)$','i').exec(c);
 return m?{part:m[1],from:m[2],value:m[3]}:null;
}
export function spellingRequirement(source,key,value){
 if(typeof source!=='string'||typeof key!=='string'||!rawMembers(source))return null;
 return {kind:'scope',field:null,op:'spelling',key,value,original:hash(source)};
}
export function numberOnlyRequirement(source,key){
 if(typeof source!=='string'||typeof key!=='string')return null;
 try{const d=JSON.parse(source);if(!d||typeof d!=='object'||Array.isArray(d)||!Number.isSafeInteger(d[key]))return null}catch{return null}
 if(!rawMembers(source))return null;
 return {kind:'scope',field:null,op:'numberOnly',key,original:hash(source)};
}
// The text without one line. Removing the last line of a file that has no
// final line break also removes the break before it.
function dropLine(lines,at){
 const rest=lines.filter((_,i)=>i!==at);
 if(at===lines.length-1&&lines[at]!==''&&rest.length)rest[rest.length-1]=rest[rest.length-1].replace(/\r$/,'');
 return rest.join('\n');
}
export function changeRequirement(path,title,source){
 if(typeof path!=='string'||typeof title!=='string'||typeof source!=='string'||!source.trim()||/\0/.test(source))return null;
 let o=order(title);
 if(!o||/[\r\n;?]/.test(o))return null;
 if(/!\s*$/.test(title)&&!/["”]\s*[.!]?\s*$/.test(title))return null;
 // Lower case only: "Top of the List" and "Art Everywhere" are values.
 o=o.replace(/ (?:in|of|throughout|across) (?:this|the|my|our) (?:whole |entire )?(?:file|note|document|record|list|settings|table)$/,'').replace(/ everywhere$/,'').trim();
 const base={kind:'scope',field:null,original:hash(source)};
 const json=/\.json$/i.test(path);
 let data=null;
 if(json){
  try{data=JSON.parse(source)}catch{return null}
  if(!data||typeof data!=='object'||Array.isArray(data)||!distinctMembers(source,data))return null;
  // A number that does not survive reading, or a key or text written with
  // an escape, cannot be compared safely.
  if(/\\u/.test(source))return null;
  // A number that does not survive reading cannot be compared safely.
  if(numberTokens(source).some(t=>String(Number(t))!==t))return null;
 }
 const table=/\.(?:csv|tsv)$/i.test(path);
 if(!json&&!table&&!textFile.test(path)&&!yamlFile.test(path))return null; // code and other formats
 const yaml=yamlFile.test(path);
 if(yaml&&!yamlFlat(source))return null;
 if(textFile.test(path)&&!plainNote(source))return null;
 const matter=null;
 const lit='("[^"\\r\\n]{1,200}"|“[^”\\r\\n]{1,200}”)';
 let m;
 // Replace "A" with "B": every occurrence, and nothing else.
 // Round 79 r7: only "Replace A with B" and "Change A to B". "Substitute A
 // for B" and "Swap A with B" mean something else.
 if((m=new RegExp('^(?:replace '+lit+' with|change '+lit+' to) '+lit+'$','i').exec(o))){
  m=[m[0],m[1]??m[2],m[3]];
  const a=literal(m[1]),b=literal(m[2]);
  if(!a||!b||a===b||a.length<2||!source.includes(a)||b.includes(a)&&source.includes(b))return null;
  if(oddCharacter.test(b)||(yaml||matter)&&!(yamlPlain(a)&&yamlPlain(b)))return null;
  if(textFile.test(path)&&source.split('\n').some(l=>l.includes(a)&&markup.test(l.split(a).join(b))&&!markup.test(l)))return null;
  // Round 79 r6: "Lee" inside "Leeds" may or may not be meant. Held.
  const esc=a.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  if(new RegExp((/^[\p{L}\p{N}]/u.test(a)?'[\\p{L}\\p{N}]':'(?!)')+esc+'|'+esc+(/[\p{L}\p{N}]$/u.test(a)?'[\\p{L}\\p{N}]':'(?!)'),'u').test(source))return null;
  // "Lee" in "Lee-Ann" is part of another name.
  if(new RegExp('[\\p{L}\\p{N}]-'+esc+'|'+esc+'-[\\p{L}\\p{N}]','u').test(source))return null;
  // Every occurrence stands alone: after a space or an opening mark, before
  // a space or closing punctuation. "30" in "6/30", in a web address or in a
  // file path is part of something longer.
  for(let at=source.indexOf(a);at>=0;at=source.indexOf(a,at+a.length)){
   const before=at?source[at-1]:'',after=source.slice(at+a.length,at+a.length+2);
   if(before&&!/[\s"'\u201c(]/.test(before))return null;
   // "O'Lee": an apostrophe after a letter is part of the name.
   if(/['\u2019]/.test(before)&&at>1&&/[\p{L}\p{N}]/u.test(source[at-2]))return null;
   if(after&&!/^(?:[\s"'\u201d)]|[.,;:!?](?:[\s"'\u201d)]|$))/.test(after))return null;
  }
  // A label, a key or a column name is not text to replace.
  if(json?(function keys(x){return !!x&&typeof x==='object'&&(Array.isArray(x)?x.some(keys):Object.entries(x).some(([k,v])=>k.includes(a)||keys(v)))})(data):
     table?source.split('\n')[0].includes(a):
     source.split('\n').some(l=>{const c=/^[^:\uff1a]{0,60}[:\uff1a]/.exec(l);return !!c&&c[0].includes(a)||/^#{1,6}\s/.test(l)&&false}))return null;
  // Separators and quotes in a table would change its cells.
  if(table&&/[,;\t"\r\n]/.test(a+b))return null;
  // Digits inside a longer number ("90" in "90.50") are ambiguous too.
  if(/^\d/.test(a)&&new RegExp('\\d[.,]'+esc).test(source)||/\d$/.test(a)&&new RegExp(esc+'[.,]\\d').test(source))return null;
  const expected=source.split(a).join(b);
  if(json){
   // The record must still read as a record, and only its text changes.
   let next;
   try{next=JSON.parse(expected)}catch{return null}
   if(!next||typeof next!=='object'||Array.isArray(next)||!distinctMembers(expected,next)||/["\\]/.test(a+b))return null;
  }
  return {...base,op:'exact',expected:hash(expected)};
 }
 // Arithmetic on one named number, or a named time moved by a stated
 // amount. The result is computed here, so only that value can be saved.
 const amount='('+numberPattern+'|\\d{1,6})';
 let calc=null;
 if((m=new RegExp('^(increase|raise|bump|grow|decrease|lower|reduce) (?:the |this |our |my )?([a-z][a-z0-9 _-]{0,40}?) by '+amount+'$','i').exec(o))){
  const n=statedNumber(m[3]);
  if(n==null||n<=0)return null;
  const up=/^(?:increase|raise|bump|grow)$/i.test(m[1]);
  calc={part:m[2],number:v=>up?v+n:v-n};
 }else if((m=/^(double|triple|halve) (?:the |this |our |my )?([a-z][a-z0-9 _-]{0,40})$/i.exec(o))){
  const f=m[1].toLowerCase();
  calc={part:m[2],number:v=>f==='double'?v*2:f==='triple'?v*3:v%2===0?v/2:null};
 }else if((m=new RegExp('^(?:move|push|shift|make|set|change) (?:the |this |our |my )?([a-z][a-z0-9 _-]{0,40}?) (?:(?:back|forward|up|ahead) )?(?:by )?(?:'+amount+'|(an?)|(half an)) (hours?|minutes?|mins?) (later|earlier|sooner)$','i').exec(o))){
  const n=m[4]?0.5:m[3]?1:statedNumber(m[2]);
  if(n==null||n<=0||m[4]&&!/^hour/i.test(m[5]))return null;
  const delta=Math.round(n*(/^hour/i.test(m[5])?60:1))*(/^later$/i.test(m[6])?1:-1);
  calc={part:m[1],clock:text=>{
   const t=/^(\d{1,2})(?:([:.])([0-5]\d))?(\s?)(a\.?m\.?|p\.?m\.?)$/i.exec(text);
   if(!t)return null;
   const now=clockTimes(text).times;
   if(now.length!==1)return null;
   const next=now[0]+delta;
   if(next<0||next>=1440)return null;
   const h=Math.floor(next/60),min=next%60,pm=h>=12;
   const half=(t[5][0]===t[5][0].toUpperCase()?(pm?'P':'A'):(pm?'p':'a'))+t[5].slice(1);
   return String(h%12===0?12:h%12)+(min||t[3]!==undefined?(t[2]??':')+String(min).padStart(2,'0'):'')+t[4]+half;
  }};
 }
 if(calc){
  if(wholeWords.test(calc.part.trim()))return null;
  const number=v=>{const r=calc.number?.(v);return Number.isSafeInteger(r)&&r!==v?r:null};
  if(json){
   const key=findKey(data,calc.part);
   if(!key)return null;
   const now=data[key];
   if(calc.number){
    const r=Number.isSafeInteger(now)?number(now):null;
    return r==null?null:{...base,op:'setJson',targets:[{key,type:'number',value:r}]};
   }
   const r=typeof now==='string'?calc.clock(now.trim()):null;
   return r==null?null:{...base,op:'setJson',targets:[{key,type:'string',value:r}]};
  }
  const slot=findLabel(source,calc.part);
  if(!slot)return null;
  const r=calc.number?(/^-?(?:0|[1-9]\d{0,14})$/.test(slot.value)?number(Number(slot.value)):null):calc.clock(slot.value);
  return r==null?null:{...base,op:'set',targets:[{line:slot.line,prefix:slot.prefix,suffix:slot.suffix,value:String(r)}]};
 }
 // Remove one named line, member or quoted list line.
 if((m=new RegExp('^(?:remove|delete) (?:'+lit+'|(?:the|this|our|my) ([a-z][a-z0-9 _-]{0,40}?))(?: (?:line|field|entry|row|item|setting|key|member))?(?: (?:from|in|of) (?:the|this|our|my) (file|note|document|record|settings|list))?$','i').exec(o))){
  // "From the list" names a place only for a quoted line. "Remove the host
  // from the list" may mean a list that mentions the host.
  if(/^list$/i.test(m[3]??'')&&!m[1])return null;
  // "The last line", "the blank line", "the duplicate entry" name a place or
  // a kind of line, not a label.
  if(m[2]&&/^(?:first|last|top|bottom|middle|second|third|fourth|fifth|final|next|previous|blank|empty|duplicate|whole|entire|same|other|old|new|extra|remaining|rest|only|opening|closing)\b/i.test(m[2]))return null;
  // "The host name" or "the seats value" may mean the value only.
  if(m[2]&&/\s(?:value|name|text|number|info|details?|entry)$/i.test(m[2]))return null;
  if(table)return null;
  if(m[1]){
   const text=literal(m[1]);
   if(!text||json)return null;
   const lines=source.split('\n');
   const hits=lines.map((l,i)=>l.replace(/\r$/,'').replace(/^[ \t]*(?:[-*+] |\d{1,3}[.)] )?/,'').trimEnd()===text?i:-1).filter(i=>i>=0);
   if(hits.length!==1||lines.length<2)return null;
   return {...base,op:'exact',expected:hash(dropLine(lines,hits[0]))};
  }
  if(json){
   const key=findKey(data,m[2]);
   if(!key||Object.keys(data).length<2||wrongKind(m[2],key,data[key]))return null;
   const next={...data};delete next[key];
   return {...base,op:'exact',json:true,gone:key,expected:hash(JSON.stringify(next))};
  }
  const slot=findLabel(source,m[2]);
  const lines=source.split('\n');
  if(!slot||lines.filter(l=>l.trim()).length<2||wrongKind(m[2],slot.label,slot.value))return null;
  return {...base,op:'exact',expected:hash(dropLine(lines,slot.line))};
 }
 if(table)return null;
 // One or more named values, each set to a stated value.
 const clauses=o.split(/,? and |, /);
 const targets=[];
 for(let i=0;i<clauses.length;i++){
  const c=setClause(clauses[i].trim(),i===0);
  if(!c||wholeWords.test(c.part.trim()))return null;
  // "The host line" or "the host key" could mean the label, not its value.
  if(/\s(?:line|key|field|entry|row|setting|item|value|label)$/i.test(c.part.trim()))return null;
  const value=statedValue(c.value,c.part);
  if(!value||oddCharacter.test(value.text))return null;
  if(json){
   const key=findKey(data,c.part);
   if(!key||targets.some(t=>t.key===key)||wrongKind(c.part,key,data[key]))return null;
   const now=data[key];
   if(c.from!==undefined){
    const was=statedValue(c.from);
    if(!was||!(typeof now==='string'&&sameValue(was.text,now.trim(),was.exact)||typeof now==='number'&&statedNumber(was.text)===now))return null;
   }
   if(typeof now==='number'){
    // The existing number rule stands: digits only, written plainly.
    const n=!value.exact&&/^(?:0|-?[1-9]\d{0,15})$/.test(value.text)?Number(value.text):null;
    if(n==null||!Number.isSafeInteger(n)||n===now)return null;
    targets.push({key,type:'number',value:n});
   }else if(typeof now==='string'){
    // Round 79 r6: a value that carries a second detail is not replaced whole.
    if(/[.!?]\s|[;|]|[\[\]<>]|,\s|[()&]| [-\u2013\u2014] |\band\b/i.test(now)||keepsMore(now,value.text)||dropsDetail(now,value.text,c.part))return null;
    if(sameValue(value.text,now,value.exact))return null;
    targets.push({key,type:'string',value:value.text,...(value.exact?{exact:true}:{})});
   }else return null;
  }else{
   const slot=findLabel(source,c.part);
   if(!slot||targets.some(t=>t.line===slot.line)||wrongKind(c.part,slot.label,slot.value))return null;
   // "Start: 7 p.m." ends in an abbreviation, not in a sentence period.
   if(slot.suffix.startsWith('.')&&cutEnd(slot.value))return null;
   // In YAML, and in the front matter of a note, only a plain value fits.
   if((yaml||matter&&slot.line>matter.from&&slot.line<matter.to)&&!(yamlPlain(value.text)&&!/[.!]/.test(slot.suffix)&&/^[A-Za-z_][A-Za-z0-9_ -]*: +$/.test(slot.prefix)))return null;
   if(oddCharacter.test(value.text))return null;
   // A value that ends in a period on a line that ends in one would double it.
   let text=value.text;
   if(/[.!]$/.test(text)&&/^[.!]/.test(slot.suffix)){
    if(!text.endsWith(slot.suffix[0]))return null;
    text=text.slice(0,-1);
   }
   if(c.from!==undefined){
    const was=statedValue(c.from);
    if(!was||!sameValue(was.text,slot.value,was.exact))return null;
   }
   if(sameValue(value.text,slot.value,value.exact)||keepsMore(slot.value,value.text)||dropsDetail(slot.value,value.text,c.part))return null;
   targets.push({line:slot.line,prefix:slot.prefix,suffix:slot.suffix,value:text,...(value.exact?{exact:true}:{})});
  }
 }
 if(!targets.length)return null;
 return {...base,op:json?'setJson':'set',targets};
}
export function matchesChange(text,req,original){
 switch(req.op){
  case 'exact':{
   if(typeof req.expected!=='string')return false;
   if(!req.json)return hash(text)===req.expected;
   try{
    const d=JSON.parse(text);
    return !!d&&typeof d==='object'&&!Array.isArray(d)&&distinctMembers(text,d)&&hash(JSON.stringify(d))===req.expected&&
     typeof req.gone==='string'&&typeof original==='string'&&sameRecordText(original,text,{gone:req.gone});
   }catch{return false}
  }
  case 'set':{
   if(!Array.isArray(req.targets)||!req.targets.length)return false;
   const a=original.split('\n'),b=text.split('\n');
   if(a.length!==b.length)return false;
   const at=new Map(req.targets.map(t=>[t?.line,t]));
   if(at.size!==req.targets.length)return false;
   for(let i=0;i<a.length;i++){
    const t=at.get(i);
    if(!t){if(a[i]!==b[i])return false;continue}
    if(typeof t.prefix!=='string'||!t.prefix||!a[i].startsWith(t.prefix)||!b[i].startsWith(t.prefix))return false;
    const tail=(typeof t.suffix==='string'?t.suffix:'')+(a[i].endsWith('\r')?'\r':'');
    if(!/^[.!]?[ \t]*\r?$/.test(tail)||!b[i].endsWith(tail)||b[i].length<t.prefix.length+tail.length)return false;
    if(!sameValue(t.value,b[i].slice(t.prefix.length,b[i].length-tail.length),t.exact===true))return false;
   }
   return [...at.keys()].every(i=>Number.isSafeInteger(i)&&i>=0&&i<a.length);
  }
  case 'spelling':{
   // Round 79 r7: travels with a stated value for one member. When the
   // values are right, every other member keeps its exact spelling. When
   // they are not, the value check reports it.
   let after,before;
   try{after=JSON.parse(text);before=JSON.parse(original)}catch{return true}
   if(!after||typeof after!=='object'||Array.isArray(after)||after[req.key]!==req.value)return true;
   const others=o=>JSON.stringify(Object.entries(o).filter(([k])=>k!==req.key));
   if(!before||typeof before!=='object'||others(before)!==others(after)||JSON.stringify(Object.keys(before))!==JSON.stringify(Object.keys(after)))return true;
   return sameRecordText(original,text,{changed:new Map([[req.key,JSON.stringify(req.value)]])});
  }
  case 'numberOnly':{
   // Round 79 r7: arithmetic on one number. Whatever the result, it is the
   // same record with only that number changed, written plainly.
   let before,after;
   try{before=JSON.parse(original);after=JSON.parse(text)}catch{return false}
   const k=req.key;
   if(typeof k!=='string'||!before||!after||typeof before!=='object'||typeof after!=='object'||Array.isArray(after)||!Object.hasOwn(before,k)||!Object.hasOwn(after,k))return false;
   const v=after[k];
   if(!Number.isSafeInteger(v)||v<0||v===before[k])return false;
   return sameRecordText(original,text,{changed:new Map([[k,String(v)]])});
  }
  case 'setJson':{
   if(!Array.isArray(req.targets)||!req.targets.length)return false;
   let before,after;
   try{before=JSON.parse(original);after=JSON.parse(text)}catch{return false}
   if(!before||!after||typeof before!=='object'||typeof after!=='object'||Array.isArray(before)||Array.isArray(after)||!distinctMembers(text,after))return false;
   const ka=Object.keys(before),kb=Object.keys(after);
   if(ka.length!==kb.length||ka.some((k,i)=>k!==kb[i]))return false;
   const at=new Map(req.targets.map(t=>[t?.key,t]));
   if(at.size!==req.targets.length||[...at.keys()].some(k=>typeof k!=='string'||!Object.hasOwn(before,k)))return false;
   if(!keepsNumbers(original,text,req.targets.filter(t=>t.type==='number').map(t=>String(before[t.key]))))return false;
   for(const k of ka){
    const t=at.get(k);
    if(!t){if(JSON.stringify(before[k])!==JSON.stringify(after[k]))return false;continue}
    if(t.type==='number'){
     if(!Number.isSafeInteger(t.value)||after[k]!==t.value)return false;
    }else if(t.type==='string'){
     if(typeof after[k]!=='string'||!sameValue(t.value,after[k],t.exact===true))return false;
    }else return false;
   }
   // The number is written plainly, not as 55.0 or 5.5e1, and the rest of
   // the record is left as written.
   return sameRecordText(original,text,{changed:new Map(req.targets.map(t=>[t.key,t.type==='number'?String(t.value):JSON.stringify(t.value)]))});
  }
 }
 return false;
}

// Round 79 r6: verify or hold. An addition is saved only when the request
// parses into ordered units that can each be checked mechanically, and the
// result is exactly those units in the stated place with nothing else
// changed. A request that does not parse has no spec and is held: shown as
// a draft, never saved, even with approval.
//   quoted text ...................... one line (or list item), exact
//   a line saying X .................. one line; first letter and the final
//                                      period may differ, nothing else
//   a LABEL of VALUE, LABEL named V .. "Label: value" or a new JSON member
//                                      whose whole value is the stated one
//   N lines, rows, items, bullets .... count, shape and place only
//   N dates, N times, an end time .... each new line or value is wholly
//                                      that kind
// A label that already exists, a counted noun that cannot be checked
// ("two locations"), a topic ("a line about parking"), a kind of text ("a
// greeting") and a slot whose value is left to the team ("add a venue",
// "add a location") do not parse.
// Round 79 r7: "the list" is the document only in a record, where a list is
// then found by name, and "the table" only in a table file. In a note "the
// end of the list" is not the end of the file, so that request is held.
const specDocs={text:'(?:file|note|document|doc|record|page|text|settings|event)',json:'(?:file|note|document|doc|record|page|text|settings|event|list)',table:'(?:file|note|document|doc|record|page|text|settings|event|table)'};
const specDoc=specDocs.json;
const specOwner='(?:this|the|my|our)';
const specPlaces=Object.fromEntries(Object.entries(specDocs).map(([kind,doc])=>[kind,{
 end:new RegExp('^(.+?) (?:to|at|on) the (?:very )?(?:end|bottom)(?: of '+specOwner+' '+doc+')?$','i'),
 top:new RegExp('^(.+?) (?:to|at|on) the (?:very )?(?:top|beginning|start)(?: of '+specOwner+' '+doc+')?$','i'),
 inDoc:new RegExp('^(.+?) (?:to|in|into|on) '+specOwner+' '+doc+'$','i')}]));
const specRel=/^(.+?) (after|under|below|beneath|underneath|before|above) the ([a-z][a-z0-9 _-]{0,30}?)(?: line| field| entry| row| key| member)?$/i;
const specList=/^(.+?) (?:to|in|into|onto) the ([a-z][a-z0-9_-]*(?: [a-z][a-z0-9_-]*)?)(?: list| array| group)?$/i;
// "Simple" and "quick" describe the text and cannot be checked, so a line
// described that way is held.
const specAdj='(?:(?:new|more|extra|separate|different|distinct|additional|single|plain|further|closing|final|last|opening|first|short|brief) )*';
// "A short line" is read as one sentence of at most 60 characters.
const specShort=core=>/\b(?:short|brief) /i.test(core);
// "A final line" goes at the end and "an opening line" at the top.
const specEdge=core=>/\b(?:closing|final|last) /i.test(core)?'end':/\b(?:opening|first) /i.test(core)?'start':null;
const specCount='(?:(?:exactly|just|only|precisely|a total of) )?(?:a single|one more|another|an|a(?! dozen| hundred)|'+numberPattern+')';
const specPlain='(?:lines?|sentences?|items?|rows?|entries|entry|bullets?|bullet points?)';
const specUnitStart='(?:a|an|the|another|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\\d|\\u0001)';
const specLabelStop=/^(?:line|lines|sentence|sentences|item|items|row|rows|entry|entries|bullet|bullets|point|points|note|notes|list|set|couple|number|few|lot|lots|summary|table|section|kind|type|pair|bunch|copy|total|series|group|rest|part|bit|piece|file|document|record|page|text|thing|value|field|key|label|heading|paragraph|reminder|comment|mention|detail|details|something|anything|minimum|maximum|touch|hint|word|words|choice|selection|variety|range|photo|picture|image|drawing|sketch|review|sense|sign|proof|story|tale|point|matter|member|head|portion|share|handful|column|property|majority|minority|variant|draft|example|sample|mix|blend|change|update)$/i;
const specMonth='(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
const specWeekday='(?:(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?\\.?,? )?';
const specDay='(?:0?[1-9]|[12]\\d|3[01])(?:st|nd|rd|th)?';
const monthNumber=w=>'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ').indexOf(w.toLowerCase().slice(0,3))+1;
const dayNames='sun mon tue wed thu fri sat'.split(' ');
// A whole date that exists: June 31 and February 30 are not dates, and a
// weekday is only accepted with a year it can be checked against.
function wholeDate(text){
 let m,day,month,year=null,weekday=null;
 if((m=new RegExp('^('+specWeekday+')('+specMonth+') ('+specDay+')(?:,? (\\d{4}))?$','i').exec(text))){weekday=m[1];month=monthNumber(m[2]);day=parseInt(m[3],10);year=m[4]?Number(m[4]):null}
 else if((m=new RegExp('^('+specWeekday+')('+specDay+') ('+specMonth+')(?: (\\d{4}))?$','i').exec(text))){weekday=m[1];day=parseInt(m[2],10);month=monthNumber(m[3]);year=m[4]?Number(m[4]):null}
 else if((m=/^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.exec(text))){year=Number(m[1]);month=Number(m[2]);day=Number(m[3])}
 else if((m=/^(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])(?:\/(\d{4}))?$/.exec(text))){month=Number(m[1]);day=Number(m[2]);year=m[3]?Number(m[3]):null}
 else return false;
 if(!month||!day||year!=null&&year<1000)return false;
 const leap=year==null||year%4===0&&(year%100!==0||year%400===0);
 if(day>[31,leap?29:28,31,30,31,30,31,31,30,31,30,31][month-1])return false;
 if(weekday){
  if(year==null)return false;
  if(dayNames[new Date(Date.UTC(year,month-1,day)).getUTCDay()]!==weekday.toLowerCase().slice(0,3))return false;
 }
 return true;
}
const wholeKind=(kind,value)=>typeof value==='string'&&value===value.trim()&&(kind==='date'?wholeDate(value):kind==='time'?clockOnly.test(value)&&clockTimes(value).times.length===1:false);
// The stated label as one word or with single spaces, hyphens or underscores
// between its words. "start_", " start" and "-fee-" are other names.
const labelShape=/^[A-Za-z][A-Za-z0-9]*(?:[ _-][A-Za-z0-9]+)*$/;
const isLabel=(written,labels,words)=>{
 if(typeof written!=='string'||!labelShape.test(written)||!Array.isArray(labels)||!labels.includes(squash(written)))return false;
 // "f e e" is not "fee": separators only where the stated label has words.
 const parts=written.split(/[ _-]/);
 return parts.length===1||!Array.isArray(words)||words.some(w=>sameJson(w,parts.map(x=>x.toLowerCase())));
};
function unitCount(raw){
 const w=String(raw).toLowerCase().replace(/^(?:exactly|just|only|precisely|a total of) /,'');
 if(/^(?:a|an|a single|another|one more)$/.test(w))return 1;
 const n=numberValue(w);
 return Number.isSafeInteger(n)&&n>=1&&n<=500?n:null;
}
// A new label is written as stated. Only "start time" with a clock value
// may drop the word "time" ("Start: 3 pm").
function newLabelForms(label,kind){
 const p=String(label).trim().toLowerCase().replace(/\s+/g,' ');
 const forms=new Set([squash(p)]);
 if(kind==='time'&&p.endsWith(' time'))forms.add(squash(p.slice(0,-5)));
 return [...forms].filter(Boolean);
}
function specValue(raw,quotes){
 const q=/^\u0001(\d+)\u0002$/.exec(raw);
 if(q){
  const text=quotes[Number(q[1])];
  return typeof text==='string'&&text.trim()&&text===text.trim()&&!/[\p{Cc}\p{Cf}]/u.test(text)?{value:text,exact:true}:null;
 }
 if(/[\u0001\u0002]/.test(raw))return null;
 // "The story" or "a friend" refers to something. It is not a value.
 if(/^(?:the|this|that|these|those|a|an|my|our|your|his|her|their|its)\b/i.test(raw.trim()))return null;
 // "A fee of 12 again" repeats an earlier request; "again" is not the value.
 if(/\bagain$/i.test(raw.trim()))return null;
 const v=statedValue(raw);
 if(!v||v.exact)return null;
 return {value:v.text,...(/^(?:0|-?[1-9]\d{0,15})$/.test(v.text)&&Number.isSafeInteger(Number(v.text))?{number:Number(v.text)}:{})};
}
function specUnit(core,quotes){
 let m;
 if((m=/^(?:(?:the )?(?:line|text|words|sentence|phrase) )?\u0001(\d+)\u0002$/i.exec(core))){
  const text=quotes[Number(m[1])];
  if(typeof text!=='string'||!text.trim()||text!==text.trim()||/[\p{Cc}\p{Cf}]/u.test(text))return null;
  return {t:'text',text};
 }
 if(/[\u0001\u0002]/.test(core)&&!/ (?:of|named|called) \u0001\d+\u0002$/.test(core))return null;
 if((m=new RegExp('^('+specCount+') '+specAdj+'('+specPlain+')$','i').exec(core))){
  const n=unitCount(m[1]),edge=specEdge(core);
  return n==null?null:{t:'plain',n,...(/^bullet/i.test(m[2])?{bullets:true}:{}),...(edge?{edge}:{}),...(specShort(core)?{short:true}:{})};
 }
 if((m=new RegExp('^('+specCount+') '+specAdj+'(dates?|times?)$','i').exec(core))){
  const n=unitCount(m[1]);
  // Round 79 r7 (decided Dec 16): "a date" is one counted date. It saves when
  // exactly one real calendar date is added. "A time" names no checkable
  // value on its own and stays held, like "an end time" below.
  if(/^(?:a|an|another)$/i.test(m[1].replace(/^(?:exactly|just|only|precisely) /i,''))&&!/^date/i.test(m[2]))return null;
  // "One time" or "a single time" is the same free slot as "a time".
  if(/^time/i.test(m[2])&&unitCount(m[1])===1)return null;
  // Round 79 r15: "new", "more", "another" or "extra" dates are dates the
  // file does not have yet.
  const fresh=/\b(?:new|more|another|extra|additional|further|separate|different|distinct)\b/i.test(core.slice(0,core.length-m[2].length));
  return n==null?null:{t:'kind',kind:/^date/i.test(m[2])?'date':'time',n,...(fresh?{fresh:true}:{})};
 }
 if((m=/^(?:a|an|the) ((?:[a-z][a-z-]* ){1,2}?(time|date))$/i.exec(core))){
  const kind=m[2].toLowerCase(),label=m[1].toLowerCase();
  if(label.split(' ').slice(0,-1).some(w=>specLabelStop.test(w)||numberValue(w)!=null||/^(?:new|another|other|different|second|third|next|last|first|same|later|earlier|exact|correct|right|wrong)$/.test(w)))return null;
  // Round 79 r7: "an end time" names a slot and leaves its value to the
  // team. A free value is held.
  return null;
 }
 const about='(?:(?:a|an|one) '+specAdj+'(?:line|sentence|entry|row|item) (?:about|for|with|stating|giving) )?';
 if((m=new RegExp('^'+about+'(?:a|an|the|one) ([a-z][a-z-]*(?: [a-z][a-z-]*){0,2}?)(?: line)? (of|named|called) (.+)$','i').exec(core))){
  // "A new sponsor named Corin" adds a sponsor line.
  const label=m[1].toLowerCase().replace(/^(?:new|another|extra|additional|other|second) /,''),words=label.split(' ');
  if(words.some(w=>/^(?:short|brief|long|quick|nice|good|great|little|small|big|subheading|heading|description|map|summary|list)$/.test(w)))return null;
  if(specLabelStop.test(words[words.length-1])||words.some(w=>numberValue(w)!=null))return null;
  const value=specValue(m[3],quotes);
  if(!value)return null;
  const labels=newLabelForms(label,value.exact?null:wholeKind('time',value.value)?'time':wholeKind('date',value.value)?'date':null);
  // The ways the label may be split into words when it is written.
  const split=[words,...(labels.length>1?[words.slice(0,-1)]:[])].flatMap(w=>[w,w.flatMap(x=>x.split('-'))]);
  return {t:'pair',label,rel:m[2].toLowerCase()==='of'?'of':'named',labels,words:split,...value};
 }
 // "Two stalls": checkable only where the record has a list of that name.
 if((m=new RegExp('^('+specCount+') '+specAdj+'([a-z][a-z-]*)$','i').exec(core))){
  const n=unitCount(m[1]);
  return n==null?null:{t:'counted',n,noun:m[2].toLowerCase()};
 }
 return null;
}
// Words that may tell Flux where or how to write the sentence instead of
// being part of it ("... after the host line", "... in bold", "... twice").
const sayInstruction=/\b(?:lines?|title|heading|top|bottom|end|beginning|file|note|document|page|list|section|paragraph|row|bold|italics?|capitals?|caps|uppercase|lowercase|underlined?|bullets?|dash|quotes?|quoted|twice|thrice|again|times|plus|font|indent(?:ed)?|centered|translated|language|spanish|french|german|italian|english|latin|portuguese|dutch|chinese|japanese)\b/i;
function peelPlace(unit,kind='text'){
 let m;
 const re=specPlaces[kind]??specPlaces.text;
 const bare=!/ of (?:this|the|my|our) \S+$/i.test(unit);
 if((m=re.end.exec(unit)))return {core:m[1],place:'end',bare};
 if((m=re.top.exec(unit)))return {core:m[1],place:'start',bare};
 if((m=re.inDoc.exec(unit))){
  // "to the stalls in this record": the document after a named list.
  return {core:m[1],place:'any',doc:true};
 }
 return {core:unit};
}
export function additionSpec(path,title,source){
 if(typeof path!=='string'||typeof title!=='string'||typeof source!=='string'||/\0/.test(source))return null;
 const o=order(title);
 if(!o||/[\r\n\u0001\u0002]/.test(o))return null;
 const quotes=[];
 const s=o.replace(/"([^"\r\n]*)"|“([^”\r\n]*)”/gu,(_m,a,b)=>{quotes.push(a??b);return '\u0001'+(quotes.length-1)+'\u0002'});
 if(/["“”;?]/u.test(s))return null;
 // The request's own "!" may belong to an unquoted value ("... Welcome home!").
 if(/!\s*$/.test(title)&&!/["”]\s*[.!]?\s*$/.test(title))return null;
 let m,verb,body;
 if((m=/^(?:also |then |now )?(add|append|insert|include|put|write|prepend) (.+)$/i.exec(s))){verb=m[1].toLowerCase();body=m[2]}
 else if((m=/^(?:update|change|edit|revise|expand|amend|modify) (?:this|the|my|our) (?:file|note|document|record|page|text|list) to (?:also )?(?:include|add|contain|have|list) (.+)$/i.exec(s))){verb='add';body=m[1]}
 else if((m=/^(?:make sure|ensure) (?:that )?(?:this|the|my|our) (?:file|note|document|record|page|list) (?:also )?(?:includes|contains|has|lists) (.+)$/i.exec(s))){verb='add';body=m[1]}
 else return null;
 const json=/\.json$/i.test(path);
 const crlf=/\r\n/.test(source);
 if(!json&&crlf&&/(?<!\r)\n/.test(source))return null; // mixed line endings
 let data=null;
 if(json){
  if(!source.trim())return null;
  try{data=JSON.parse(source)}catch{return null}
  if(!data||typeof data!=='object'||Array.isArray(data)||!distinctMembers(source,data))return null;
  if(numberTokens(source).some(t=>String(Number(t))!==t&&!/^-?\d+$/.test(t)))return null;
  // "To the event" means the record, unless the record has such a member.
  if(/\bevent$/i.test(s)&&Object.keys(data).some(k=>/^events?$/i.test(squash(k))))return null;
  // "To the list" in a record that has lists could mean one of them.
  if(/\bthe list\b/i.test(s)&&Object.values(data).filter(Array.isArray).length>1&&!/\bto the [a-z]+ list\b/i.test(s)&&
     !Object.keys(data).some(k=>Array.isArray(data[k])&&new RegExp('\\b'+k.replace(/[^A-Za-z0-9]/g,'')+'\\b','i').test(s)))return null;
 }else if(textFile.test(path)&&!plainNote(source))return null;
 const verbPlace=verb==='append'?'end':verb==='prepend'?'start':null;
 const docKind=json?'json':/\.(?:csv|tsv)$/i.test(path)?'table':'text';
 const units=[];
 // "A line saying X" is the whole request. Its place comes before it.
 const say=/^(.+?) (?:saying|that says|which says|reading|that reads) (.+)$/i.exec(body);
 if(say){
  if(json)return null;
  const head=peelPlace(say[1],docKind);
  if(!new RegExp('^(?:a|an|one|the) '+specAdj+'(?:line|sentence)$','i').test(head.core))return null;
  let place=head.place??'any';
  if(verbPlace&&place!=='any'&&place!==verbPlace)return null;
  const edge=specEdge(head.core+' ');
  if(edge){if(place!=='any'&&place!==edge||verbPlace&&verbPlace!==edge)return null;place=edge}
  const q=/^\u0001(\d+)\u0002$/.exec(say[2]);
  if(q){
   const text=quotes[Number(q[1])];
   if(typeof text!=='string'||!text.trim()||text!==text.trim()||/[\p{Cc}\p{Cf}]/u.test(text))return null;
   units.push({t:'text',text,place:verbPlace??place});
  }else{
   // Round 79 r7: an unquoted sentence is taken as the line only when it
   // is a short plain statement. A question or placeholder ("who is
   // hosting", "today's date", "something nice"), a second request or a
   // condition ("and make Ana the host", "but wait for my go-ahead", "when
   // Pia approves"), or a word about how or where to write it ("in Swedish",
   // "to the newsletter", "backwards") is held. Quoting the sentence works.
   if(!plainSentence(say[2]))return null;
   const text=say[2];
   // A trailing place could belong to the sentence or to the request.
   if(/[\u0001\u0002]/.test(text)||text.length<2||text.length>200||text!==text.trim()||sayInstruction.test(text)||/[,]|\S\.\S/.test(text)||
      new RegExp(' (?:to|in|into|at|on) '+specOwner+' (?:very )?(?:'+specDoc+'|end|bottom|top|beginning|start)\\b','i').test(' '+text)||
      /[\p{Cc}\p{Cf}]/u.test(text))return null;
   units.push({t:'say',text,place:verbPlace??place});
  }
 }else{
  const parts=body.split(new RegExp(',? and (?='+specUnitStart+'\\b)|, (?='+specUnitStart+'\\b)','i')).map(x=>x.trim());
  if(!parts.length||parts.some(p=>!p))return null;
  const peeled=[];
  for(const part of parts){
   let p=peelPlace(part,docKind),rel=null,list=null,r;
   // After the document, a named list or a named line may still follow.
   if((r=specRel.exec(p.core))){rel={side:/^(?:before|above)$/i.test(r[2])?'before':'after',name:r[3]};p={...p,core:r[1]}}
   else if(json&&(r=specList.exec(p.core))&&!new RegExp('^'+specDoc+'$','i').test(r[2].replace(/ (?:list|array|group)$/i,''))){list=r[2].replace(/ (?:list|array|group)$/i,'');p={...p,core:r[1]}}
   if(rel&&p.place&&p.place!=='any')return null;
   peeled.push({...p,rel,list});
  }
  // A place after the last unit applies to the earlier ones without one.
  const last=peeled[peeled.length-1];
  for(const p of peeled){
   if(p.place===undefined&&!p.rel&&!p.list){p.place=last.place;p.rel=last.rel;p.list=last.list}
   if(p.place===undefined)p.place='any';
  }
  for(const p of peeled){
   const unit=specUnit(p.core,quotes);
   if(!unit)return null;
   // "A motto of climb to the top": the place could be part of the value.
   if(unit.t==='pair'&&!unit.exact&&p.bare)return null;
   let place=p.place;
   if(verbPlace){
    if(place!=='any'&&place!==verbPlace||p.rel)return null;
    place=verbPlace;
   }
   if(unit.edge){
    if(p.rel||place!=='any'&&place!==unit.edge)return null;
    place=unit.edge;
   }
   if(p.rel){
    if(json){
     const key=findKey(data,p.rel.name);
     if(!key)return null;
     place={rel:p.rel.side,key};
    }else if(p.rel.side==='before'&&/^(?:heading|title|first heading|h1)$/i.test(p.rel.name)&&/^# /.test(source.split('\n').find(l=>l.trim())??'')){
     // Round 79 r8, rule 4: "above the heading" names the top of a titled note.
     place='start';
    }else{
     const forms=partForms(p.rel.name);
     const hits=labeledLines(source).filter(l=>forms.includes(l.label));
     if(hits.length!==1)return null;
     place={rel:p.rel.side,line:hits[0].line};
    }
   }
   units.push({...unit,place,...(p.list?{list:p.list}:{})});
  }
 }
 if(!units.length)return null;
 const placeKey=u=>typeof u.place==='string'?u.place:JSON.stringify(u.place);
 const places=new Set(units.map(placeKey));
 // One place for everything, or the top and the bottom only.
 if(places.size>1&&![...places].every(p=>p==='start'||p==='end'))return null;
 if(json){
  const out=[];
  const arrays=name=>Object.keys(data).filter(k=>Array.isArray(data[k])&&(squash(k)===squash(name)||singular(squash(k))===singular(squash(name))));
  for(const u of units){
   const side=u.place==='start'?'start':'end';
   if(u.list!==undefined){
    const keys=arrays(u.list);
    if(keys.length!==1||typeof u.place!=='string')return null;
    if(u.t==='text')out.push({t:'elem',within:keys[0],value:u.text,exact:true,side});
    else if(u.t==='plain'&&!u.bullets)out.push({t:'elems',within:keys[0],n:u.n,side});
    else return null;
    continue;
   }
   if(u.t==='pair'||u.t==='pairKind'){
    // "An actor named Zoe" joins an existing list of actors.
    const lists=u.t==='pair'&&u.rel==='named'?Object.keys(data).filter(k=>Array.isArray(data[k])&&singular(squash(k))===singular(squash(u.label))&&squash(k)!==squash(u.label)):[];
    const similar=Object.keys(data).filter(k=>singular(squash(k))===singular(squash(u.label)));
    if(lists.length===1&&similar.length===1){
     if(typeof u.place!=='string'||!data[lists[0]].every(x=>typeof x==='string'))return null;
     out.push({t:'elem',within:lists[0],value:u.value,...(u.exact?{exact:true}:{}),side});
     continue;
    }
    const broad=[...partForms(u.label),...u.labels];
    if(similar.length||Object.keys(data).some(k=>broad.some(f=>f===squash(k)||singular(f)===singular(squash(k)))))return null;
    // Nor a slot the record has in another form ("start" next to "startTime").
    if([u.label,...u.labels].some(l=>l&&takenSlot(slotForms(source,data),l)))return null;
    // Round 79 r8, rule 2: "a fee" where the record has plan.fee could mean
    // that one. Held instead of adding a second fee.
    const inner=new Set(nestedKeys(data).flatMap(k=>reduced(squash(k))));
    if([u.label,...u.labels].some(l=>l&&reduced(squash(l)).some(f=>inner.has(f))))return null;
    const keys=newKeys(u.label,u.t==='pairKind'?u.kind:wholeKind('time',u.value)?'time':null,Object.keys(data));
    if(!keys)return null;
    const {label,rel,...rest}=u;
    out.push({...rest,keys});
    continue;
   }
   if(u.t==='counted'){
    const keys=arrays(u.noun);
    if(keys.length!==1||typeof u.place!=='string')return null;
    out.push({t:'elems',within:keys[0],n:u.n,side});
    continue;
   }
   if(u.t==='kind'&&u.n===1){
    if(Object.keys(data).some(k=>squash(k)===u.kind))return null;
    // Rule 2: a date deeper in the record ("event.date") could be the one meant.
    if(nestedKeys(data).some(k=>reduced(squash(k)).includes(u.kind)))return null;
    out.push({t:'pairKind',labels:[u.kind],kind:u.kind,place:u.place,keys:[u.kind]});
    continue;
   }
   return null; // a line, a sentence or a bare count has no slot in a record
  }
  const within=new Set(out.filter(u=>u.within).map(u=>u.within+'|'+u.side));
  if(new Set(out.filter(u=>u.within).map(u=>u.within)).size!==within.size)return null;
  const labels=out.flatMap(u=>u.labels??[]);
  if(new Set(labels).size!==labels.length)return null;
  const taken=slotForms(source,data);
  if(units.some(u=>u.t==='kind'&&u.n===1&&takenSlot(taken,u.kind)))return null;
  return {v:1,json:true,units:out};
 }
 const table=/\.(?:csv|tsv)$/i.test(path),yaml=/\.(?:ya?ml)$/i.test(path);
 const lines=source.split('\n').map(l=>l.replace(/\r$/,''));
 // Labels the file already has, also when written in quotes.
 const existing=[...labeledLines(source).map(l=>l.label),...lines.map(l=>/^\s*["']([^"']{1,40})["']\s*:/.exec(l)?.[1]).filter(Boolean).map(squash)];
 // A new label may not restate a slot the file already has in another form.
 const taken=slotForms(source,null);
 if(units.some(u=>(u.t==='pair'||u.t==='pairKind')&&[u.label,...(u.labels??[])].some(l=>takenSlot(taken,l))||u.t==='kind'&&u.n===1&&takenSlot(taken,u.kind)))return null;
 if(/\.(?:csv|tsv)$/i.test(path)&&/;/.test(lines[0]??''))return {hold:'format'};
 const out=[];
 for(const u of units){
  if(u.list!==undefined||u.t==='counted')return null;
  const place=u.place;
  if(u.t==='pair'||u.t==='pairKind'){
   if(table)return null;
   const broad=[...partForms(u.label),...u.labels,squash(u.label)];
   if(existing.some(l=>broad.some(f=>f===l||singular(f)===singular(l))))return null;
   const {label,rel,number,...rest}=u;
   if(yaml){
    // Rule 1 for YAML keys too: as spelled, or in the file's own key style.
    const keys=newKeys(label,u.t==='pairKind'?u.kind:wholeKind('time',u.value)?'time':null,lines.map(l=>/^([A-Za-z_][A-Za-z0-9_ -]*):/.exec(l)?.[1]).filter(Boolean));
    out.push({...rest,place,keys});
    continue;
   }
   out.push({...rest,place});
   continue;
  }
  if(u.t==='kind'){
   if(table||u.n===1&&existing.includes(u.kind))return null;
   out.push({...u,place});
   continue;
  }
  if(u.t==='plain'&&table){
   if(u.bullets)return null;
   out.push({...u,place});
   continue;
  }
  out.push({...u,place});
 }
 const labels=out.flatMap(u=>u.labels??[]);
 if(new Set(labels).size!==labels.length)return null;
 // Round 79 r7, rule 4: the new lines must fit the file's format. Flux does
 // not rely on the save gate for this.
 const filled=lines.filter(l=>l.trim());
 if(yaml){
  // A flat list of "key: value" lines takes one more such line, nothing else.
  const flat=lines.every(l=>!l.trim()||/^[A-Za-z_][A-Za-z0-9_ -]*: +[^\s#"'&*!|>%@`\[{][^#"']*$/.test(l));
  const plainScalar=v=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9 ._'\/-]*$/.test(v)&&!/'/.test(v)&&!/^(?:true|false|null|yes|no|on|off|~|\d[\d._]*)$/i.test(v)||typeof v==='string'&&/^(?:0|[1-9]\d*)$/.test(v);
  if(!flat||out.some(u=>u.t!=='pair'||u.exact||!plainScalar(u.value)||/^(?:y|n)$/i.test(u.value)||u.place!=='end'&&u.place!=='any'))return {hold:'format'};
  return {v:1,units:out.map(u=>({...u,place:'end'})),yaml:true,...(crlf?{crlf:true}:{})};
 }
 if(table){
  // Rows go after the last row. Quoted cells cannot be counted here.
  const sep=/\.tsv$/i.test(path)?'\t':',',cells=(lines[0]??'').split(sep).length;
  // Round 79 r8, rule 3: a row added after a trailing blank line would sit
  // after an empty record. Held.
  const trailingBlank=lines.length>1&&lines[lines.length-1]===''&&!(lines[lines.length-2]??'').trim()||lines.slice(0,-1).some((l,i)=>i>0&&!l.trim());
  if(trailingBlank)return {hold:'format'};
  if(cells<2||/"/.test(source)||!lines[0].trim()||out.some(u=>u.place!=='end'&&u.place!=='any'||(u.t==='text'?/"/.test(u.text)||u.text.split(sep).length!==cells:u.t!=='plain')))return {hold:'format'};
  // Round 79 r12: a column whose cells are all numbers takes a number.
  const rows=lines.slice(1).filter(l=>l.trim());
  const numeric=Array.from({length:cells},(_,i)=>rows.length>0&&rows.every(l=>/^-?\d+(?:\.\d+)?$/.test((l.split(sep)[i]??'').trim())));
  return {v:1,units:out.map(u=>({...(u.t==='plain'?{...u,cells,sep,header:lines[0],numeric}:u),place:'end'})),...(crlf?{crlf:true}:{})};
 }
 if(!textFile.test(path))return {hold:'format'};
 if(/\.(?:md|markdown)$/i.test(path)){
  // A line added after a list item, a table row, a quote or inside a fenced
  // block or front matter would become part of it.
  const fences=lines.filter(l=>/^\s*(?:```|~~~)/.test(l)).length;
  const lastLine=filled[filled.length-1]??'',firstLine=lines[0]??'';
  const inBlock=l=>/^\s*(?:[-*+] |\d{1,3}[.)] |\||>)|^(?: {4}|\t)/.test(l);
  const bulletsOnly=out.every(u=>u.t==='plain'&&u.bullets&&u.place==='end');
  if(fences%2||out.some(u=>typeof u.place==='object')&&(fences||/^---\s*$/.test(firstLine)))return {hold:'format'};
  if(out.some(u=>u.place==='end')&&(/^\s*(?:```|~~~)/.test(lastLine)?false:inBlock(lastLine))&&!(bulletsOnly&&/^\s*[-*+] /.test(lastLine)))return {hold:'format'};
  if(out.some(u=>u.place==='start')&&/^---\s*$/.test(firstLine))return {hold:'format'};
  // Round 79 r8, rule 4: nothing goes above a leading title heading unless
  // the request puts it there ("at the very top", "above the heading").
  if(out.some(u=>u.place==='start')&&/^# /.test(filled[0]??'')&&!/\bvery (?:top|beginning|start)\b|\b(?:above|before) the (?:heading|title|h1|first heading)\b/i.test(s))return {hold:'format'};
 }
 // A final period on a labeled line only where the file's lines end in one.
 const periods=filled.some(l=>/\.$/.test(l));
 const md=/\.(?:md|markdown)$/i.test(path);
 if(md&&out.some(u=>u.t==='text'&&markup.test(u.text)))return {hold:'format'};
 // "To the start" where the file has a Start line could mean either.
 // "To the start", "to the note" or "to the settings" where the file has a
 // line or a section of that name could mean either.
 for(const w of s.matchAll(/\bthe (?:very )?(start|end|top|bottom|beginning|note|notes|event|list|settings|file|record|document|page|text|table)\b/gi))
  if(reduced(squash(w[1])).some(f=>taken.has(f)))return null;
 // Round 79 r9: a counted bullet is a list line in the
 // file's own list style. Where the file has a bullet list, its marker and
 // indentation; otherwise "- ", "* " or "+ " at the start of the line. Where
 // the file's lists disagree, which style to use is unclear: held.
 let bullet=null;
 if(out.some(u=>u.t==='plain'&&u.bullets)){
  const styles=new Set(lines.map(l=>/^([ \t]*[-*+]) \S/.exec(l)?.[1]).filter(Boolean));
  if(styles.size>1)return null;
  bullet=styles.size?[...styles][0]:null;
 }
 // Round 79 r10: a new "Label: value" line is written the way the file's
 // labeled lines are ("Venue:North Hall" next to "Host: Pia" is not).
 const seps=new Set(filled.map(l=>/^[A-Za-z][A-Za-z0-9 _-]{0,40}?([ \t]*:[ \t]*)\S/.exec(l)?.[1]).filter(Boolean));
 const sep=seps.size===1?[...seps][0]:': ';
 return {v:1,units:out,labels:existing,taken:[...taken],sep,note:true,...(bullet?{bullet}:{}),...(md?{md:true}:{}),...(periods?{periods:true}:{}),...(crlf?{crlf:true}:{})};
}
const sameJson=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function mentionsSlot(line,spec){
 if(!Array.isArray(spec.taken)||!spec.taken.length)return false;
 const set=new Set(spec.taken);
 return (String(line).match(/[\p{L}][\p{L}\p{N}_-]*/gu)??[]).some(w=>reduced(squash(w)).some(f=>f.length>1&&set.has(f)));
}
// Between which old lines a new line may go in a Markdown note.
function plainGap(lines,at,units){
 const block=l=>typeof l==='string'&&/^\s*(?:[-*+] |\d{1,3}[.)] |\||>)|^(?: {4}|\t)\S/.test(l);
 const fence=l=>/^\s*(?:```|~~~)/.test(l);
 if(lines.slice(0,at).filter(fence).length%2)return false;
 const fm=lines[0]==='---'?lines.indexOf('---',1):-1;
 if(lines[0]==='---'&&(fm<0||at<=fm))return false;
 const bullets=units.every(u=>u.t==='plain'&&u.bullets);
 if(bullets)return true;
 return !block(lines[at-1])&&!block(lines[at])&&!(at<lines.length&&/^\s*(?:=+|-+)\s*$/.test(lines[at]));
}
const sentenceStop=/\b(?:and|or|but|if|unless|until|when|whenever|once|while|after|before|then|so|also|plus|too|instead|rather|except|nothing|something|anything|everything|someone|somebody|anyone|whatever|whoever|whichever|today|tomorrow|tonight|yesterday|now|later|soon|first|again|twice|backwards|repeat|translate|translated|swedish|spanish|french|german|english|bold|italics?|red|blue|green|caps|capitals|uppercase|lowercase|quotes?|brackets?|exclamation|dash|bullet|line|lines|file|note|notes|newsletter|poster|list|page|document|save|saved|approve|approves|approval|approved|confirm|confirms|go-ahead|ok|okay|ask|tell|make|please|thanks|name|date|time)\b/i;
const sentenceStop2=/\b(?:parentheses|parenthesis|brackets|subheading|opposite|reverse|pending|etc|naturally|naturally|sign-off|approval|approves|agrees|agree|okay|ok|provided|providing|current|currently|year|month|week|reads?|sounds?|well|better|nicer|formatted|translated|aloud|loudly|quietly|softly|italic|underlined|heading|title|quotes?|here|there|above|below|under|over|beneath|next|previous|same|copy|paste|insert|append|add|remove|delete|replace|change|set|update|show|display|write|say|says|saying|print|put|place|move|keep|leave|skip|ignore|use|via|per|unless)\b/i;
const language=/\b[A-Z][a-z]+(?:ish|ese|ian|ic|ch|an)\b/;
function plainSentence(text){
 const t=String(text);
 const words=t.split(' ');
 // After its last preposition, only a time, a date, an amount or a name.
 const prep=/^(.*) (?:to|in|into|on|at|for|from|by|with|without|near|toward|towards|through|across|around|about|of|as)( .+)$/i.exec(t);
 // Round 79 r13: one plain word is the whole line
 // ("saying goodbye" is "Goodbye."), unless it is an instruction or a
 // placeholder word.
 if(words.length===1)return /^[A-Za-z]{2,20}$/.test(t)&&!sentenceStop.test(t)&&!sentenceStop2.test(t)&&!standIn.test(t)&&!instructionWord.test(t.toLowerCase())&&!slotStop.has(t.toLowerCase());
 if(prep&&!valueKind(prep[2].trim())&&!/^ [A-Z][a-z]+(?: [A-Z][a-z]+)?$/.test(prep[2])&&!/^ (?:the )?[a-z]+$/.test(prep[2]))return false;
 if(prep&&/^ (?:the )?(?:top|bottom|end|start|beginning|file|note|notes|list|page|line|document|record|table|title|heading|header|footer|margin|side|left|right|center|middle)$/i.test(prep[2]))return false;
 return /^[A-Za-z][A-Za-z0-9 ':-]*[A-Za-z0-9]$/.test(t)&&words.length<=10&&!sentenceStop.test(t)&&!sentenceStop2.test(t)&&!language.test(t.replace(/^\S+ ?/,''))&&
  !/^(?:who|what|when|where|why|how|which|whose|whom|that|this|these|those|it|its)\b/i.test(t)&&
  !/'s\b/i.test(t)&&!/:(?!\d\d\b)/.test(t)&&
  !/ (?:to|in|into|on|at|for) (?:the|this|that|my|our|a|an) [a-z]+$/i.test(t);
}
// The greeting word in any case; a name after it only with capitals.
// Round 79 r11: a greeting word, optionally
// followed by an audience word (everyone, all, friends, team, folks) or by a
// name that already appears in the file, and nothing else. A name the file
// does not have ("Hello, Oak." on a note without Oak) adds a fact: refused.
const greetingLine={test:(line,names=[])=>{
 const m=/^(?:hello|hi|hey|hiya|welcome|greetings|good (?:morning|afternoon|evening|day))(?:,? (.+?))?[.!]?$/i.exec(String(line));
 if(!m)return false;
 if(m[1]===undefined)return true;
 if(/^(?:everyone|all|friends|team|folks)$/i.test(m[1]))return true;
 return /^[A-Z][a-z]{1,20}$/.test(m[1])&&Array.isArray(names)&&names.includes(m[1]);
}};
// Lines that change how a Markdown file reads instead of adding a line.
const markup=/^\s*(?:<!--|-->|<\/?[A-Za-z]|```|~~~|[-*_=]+\s*$|(?:[-*_] ?){3,}\s*$|#{1,6}(?:\s|$)|\||>|\[[^\]]*\]:|\+\+\+)|\\$|  $/;
function specLine(u,line,spec={}){
 if(typeof line!=='string'||!line.trim()||/[\r\n]/.test(line)||oddCharacter.test(line))return false;
 switch(u.t){
  case 'text':return line===u.text;
  case 'say':{
   const cut=s=>s.replace(/\.$/,'');
   const a=cut(line),b=cut(u.text);
   // Round 79 r13: a stated line is saved
   // exactly as stated, case included; only the final period stays free,
   // and a stated sentence that starts in lowercase may start the line with
   // a capital ("saying the gate opens at 5 pm" is "The gate opens at 5
   // pm."). A stated capital never becomes lowercase ("saying Goodbye" is
   // never "goodbye"), and nothing else changes case.
   return a.length>0&&(a===b||/^[a-z]/.test(b)&&a===b[0].toUpperCase()+b.slice(1));
  }
  case 'pair':
  case 'pairKind':{
   // In YAML the key is followed by a colon and a space, and a period is part of the value.
   const m=(spec.yaml?/^([A-Za-z][A-Za-z0-9 _-]{0,40}?): +(\S.*)$/:/^([A-Za-z][A-Za-z0-9 _-]{0,40}?)([ \t]*:[ \t]*)(\S.*)$/).exec(line);
   if(m&&!spec.yaml){if(typeof spec.sep==='string'&&m[2]!==spec.sep)return false;m.splice(2,1)}
   if(!m||(spec.yaml&&Array.isArray(u.keys)?!u.keys.includes(m[1]):!isLabel(m[1],u.labels,u.words)))return false;
   const got=!spec.periods||spec.yaml||u.t==='pair'&&typeof u.value==='string'&&u.value.endsWith('.')?m[2]:m[2].replace(/\.$/,'');
   return u.t==='pair'?sameValue(u.value,got,u.exact===true):wholeKind(u.kind,got);
  }
  case 'plain':
   if(Array.isArray(spec.labels)){
    const l=/^[ \t]*(?:[-*+] )?([A-Za-z][A-Za-z0-9 _-]{0,40}?)[ \t]*:/.exec(line);
    if(l&&spec.labels.includes(squash(l[1])))return false;
   }
   // Round 79 r7: a counted line is new content. It may not name a slot the
   // file already has ("Hosts: Ana.", "Host is Ana.", "**Host**: Ana.").
   if(mentionsSlot(line,spec))return false;
   if(spec.md&&markup.test(line))return false;
   // Round 79 r10: an HTML tag ("Pear<br>Plum") is not plain text in a note.
   if(spec.md&&/<\/?[A-Za-z!][^>]*>/.test(line))return false;
   // Round 79 r10: in a note, a counted plain line is not a list item.
   if(spec.md&&!u.bullets&&/^\s*(?:[-*+]|\d{1,3}[.)])(?:\s|$)/.test(line))return false;
   if(u.short&&(line.trim().length>60||/[.!?;]\s+\S/.test(line)))return false;
   // A counted line has something on it that can be seen.
   // An HTML entity ("&nbsp;") is not visible text.
   if(!/[\p{L}\p{N}]/u.test(line.replace(/&[#a-z0-9]+;/gi,'')))return false;
   // Rule of r9: one list item per line, in the file's own marker and
   // indentation, or "- ", "* ", "+ " at the start of the line when the file
   // has no list yet. An indented marker (a code block), a numbered item,
   // prose or a bare number is not a bullet.
   // Round 79 r10: a list item has real content: a letter, and no mark that
   // makes it a heading, a quote, a rule, a nested item, a checkbox or code.
   if(u.bullets){
    const item=line.replace(/^[ \t]*[-*+] /,'');
    // An HTML entity ("&nbsp;") is not text; a task box needs text after it.
    if(!/\p{L}/u.test(item.replace(/&[#a-z0-9]+;/gi,''))||/&[#a-z0-9]+;/i.test(item)||/^(?:[#>|<`~]|[-*+](?:\s|$)|\d{1,9}[.)](?:\s|$)|\[[ xX]?\](?! \S)|\[[^\]]*\]:|[-*_=]{2,})/.test(item)||/\s{2,}|\t|<!--|-->/.test(item))return false;
   }
   // A greeting opens with a greeting word and is one short line.
   // Round 79 r10: and is only a greeting: a few words, one sentence, no
   // number, colon or second statement ("Welcome! Fee: 50." is not).
   // Round 79 r10: nothing but a greeting and whom it greets ("Hello,
   // everyone.", "Welcome back!", "Welcome to the fair!", "Good morning, Mia").
   if(u.greeting&&!greetingLine.test(line,u.names))return false;
   if(u.bullets&&!(spec.bullet?line.startsWith(spec.bullet+' ')&&/^\S/.test(line.slice(spec.bullet.length+1)):/^[-*+] \S/.test(line)))return false;
   if(u.cells!==undefined&&(/"/.test(line)||line.split(u.sep).length!==u.cells||line.split(u.sep).some(c=>!c.trim())))return false;
   // Round 79 r12: each cell is one short plain value, a number where the
   // column holds numbers, and never a status, claim or stand-in word.
   if(u.cells!==undefined&&line.split(u.sep).some((c,i)=>{const v=c.trim();
    if(Array.isArray(u.numeric)&&u.numeric[i])return !/^\d{1,6}(?:\.\d{1,2})?$/.test(v);
    return !/^[\p{L}\p{N}][\p{L}\p{N}'’ .-]{0,39}$/u.test(v)||v.split(' ').length>4||v.split(' ').some(w=>slotStop.has(w.toLowerCase().replace(/[.'’]+$/,''))||standIn.test(w));}))return false;
   // Rule 3: a new row is a record, not a copy of the header.
   if(typeof u.header==='string'&&line.split(u.sep).map(c=>c.trim().toLowerCase()).join('\u0000')===u.header.replace(/\r$/,'').split(u.sep).map(c=>c.trim().toLowerCase()).join('\u0000'))return false;
   return true;
  case 'kind':{
   const m=new RegExp('^'+u.kind+'[ \\t]*:[ \\t]*(\\S.*)$','i').exec(line);
   // "Date: June 3." where the file already has a Date line restates it.
   if(m&&Array.isArray(spec.taken)&&spec.taken.includes(u.kind))return false;
   return wholeKind(u.kind,spec.periods?(m?m[1]:line).replace(/\.$/,''):(m?m[1]:line));
  }
 }
 return false;
}
// The lines of one place are exactly the units of that place, in order.
function specLines(units,lines,spec){
 let i=0;
 const added={date:[],time:[]};
 for(const u of units){
  const n=u.t==='plain'||u.t==='kind'?u.n:1;
  if(!Number.isSafeInteger(n)||n<1||i+n>lines.length)return false;
  for(let k=0;k<n;k++){
   if(!specLine(u,lines[i+k],spec))return false;
   if(u.t==='kind')added[u.kind].push({value:kindValue(u.kind,lines[i+k],spec),fresh:!!u.fresh});
  }
  i+=n;
 }
 if(i!==lines.length)return false;
 // Round 79 r15: counted dates are different calendar days
 // and counted times different clock times, compared by the parsed value,
 // not the text: "3 June", "June 3", "6/3", "2026-06-03" and "Wednesday,
 // June 3, 2026" are one day, and "7 pm", "7:00 PM" and "19:00" one time.
 // A slash date that also reads as another day ("3/6" next to "June 3")
 // cannot be shown to be a different day, so it is refused.
 const days=added.date.map(x=>dayOf(x.value)),clocks=added.time.map(x=>{const r=readTimes(x.value);return r.unresolved||r.times.length!==1?null:r.times[0]});
 if(days.some(d=>!d)||clocks.some(t=>!Number.isSafeInteger(t)))return false;
 for(let a=0;a<days.length;a++)for(let b=a+1;b<days.length;b++)if(!distinctDays(days[a],days[b]))return false;
 if(new Set(clocks).size!==clocks.length)return false;
 // A new date or time ("two new dates", "another date", "one more time")
 // is also not one the file already has. Without such a word, a date the
 // file names elsewhere may be added again ("Add a date" next to "Opens
 // June 3" may say June 3).
 const fileDays=Array.isArray(spec.fileDays)?spec.fileDays:[],fileClocks=Array.isArray(spec.fileClocks)?spec.fileClocks:[];
 if(added.date.some((x,j)=>x.fresh&&fileDays.some(f=>!distinctDays(days[j],f))))return false;
 if(added.time.some((x,j)=>x.fresh&&fileClocks.includes(clocks[j])))return false;
 return true;
}
// The value a date or time line states, as specLine reads it.
function kindValue(kind,line,spec){
 const m=new RegExp('^'+kind+'[ \\t]*:[ \\t]*(\\S.*)$','i').exec(line);
 const v=m?m[1]:String(line);
 return spec.periods?v.replace(/\.$/,''):v;
}
// Round 79 r16: one date reader for
// the added lines and for the file. It reads a date in any of the forms
// people write: "June 3, 2030", "June third, 2030", "Jun-03-2030", "June
// 3,2030", "3 June 2030", "the 3rd of June 2030", "3-Jun-2030", "Mon 3 Jun
// 2030", "2030-06-03", "2030/06/03", "2030-06-03T09:00", "6/13/30",
// "13/06/2030", "13.06.2030", "20300603", and ranges ("June 3-5, 2030",
// "3 to 5 June"), where every day of the range counts. A numeric date whose
// two numbers could each be the month counts as both days; a number over 12
// is the day; a two-digit year may be any century, so it is read as no
// year. Anything date-like it cannot resolve to definite days is reported
// as unresolved, never skipped.
const rdMonth='(?:january|february|march|april|may|june|july|august|september|october|november|december|sept|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)';
const rdWeekday='(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tues|thurs|thur|mon|tue|wed|thu|fri|sat|sun)';
const rdSpelled=(()=>{
 const card='one two three four five six seven eight nine'.split(' '),ord='first second third fourth fifth sixth seventh eighth ninth'.split(' ');
 const teenC='ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' '),teenO='tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth'.split(' ');
 const map=new Map();
 card.forEach((w,i)=>map.set(w,i+1));ord.forEach((w,i)=>map.set(w,i+1));
 teenC.forEach((w,i)=>map.set(w,i+10));teenO.forEach((w,i)=>map.set(w,i+10));
 map.set('twenty',20);map.set('twentieth',20);map.set('thirty',30);map.set('thirtieth',30);
 for(let i=0;i<9;i++)for(const sep of ['-',' ']){map.set('twenty'+sep+card[i],21+i);map.set('twenty'+sep+ord[i],21+i)}
 for(const sep of ['-',' ']){map.set('thirty'+sep+'one',31);map.set('thirty'+sep+'first',31)}
 return map;
})();
const rdSpelledAlt=[...rdSpelled.keys()].sort((a,b)=>b.length-a.length).map(w=>w.replace(/ /g,'\\s+')).join('|');
const rdDay='(?:\\d{1,2}(?:st|nd|rd|th)?|'+rdSpelledAlt+')(?![a-z0-9])';
const rdTo='\\s*(?:-|to|through|thru|until|till)\\s*';
const rdDayValue=tok=>{const w=String(tok).toLowerCase().replace(/\s+/g,' ');return /^\d/.test(w)?parseInt(w,10):rdSpelled.get(w)??rdSpelled.get(w.replace(' ','-'))};
const rdLength=(m,y)=>[31,y==null||y%4===0&&(y%100!==0||y%400===0)?29:28,31,30,31,30,31,31,30,31,30,31][m-1];
const rdValid=(m,d,y)=>Number.isSafeInteger(m)&&Number.isSafeInteger(d)&&m>=1&&m<=12&&d>=1&&d<=rdLength(m,y)&&(y==null||y>=1000&&y<=9999);
// The days of one match: a range from d1 to d2 in month m, or one day.
const rdRange=(m,d1,d2,y)=>{
 if(!rdValid(m,d1,y))return null;
 if(d2==null)return [{m,d:d1,y}];
 if(!rdValid(m,d2,y)||d2<=d1||d2-d1>30)return null;
 const out=[];for(let d=d1;d<=d2;d++)out.push({m,d,y});return out;
};
const rdNumeric=(a,b,y)=>{
 const r=[];
 if(rdValid(a,b,y))r.push({m:a,d:b,y});
 if(a!==b&&rdValid(b,a,y))r.push({m:b,d:a,y});
 return r.length?r:null;
};
const rdYear=raw=>raw==null?null:raw.length===4?Number(raw):null;
const rdForms=[
 // ISO and year-first: 2030-06-03, 2030/06/03, 2030.06.03, with a time.
 {re:new RegExp('(?<![\\d/.\\-])(\\d{4})([-/.])(\\d{1,2})\\2(\\d{1,2})(?:t\\d{1,2}:\\d{2}(?::\\d{2})?)?(?![\\d/\\-]|\\.\\d)','g'),days:m=>rdRange(Number(m[3]),Number(m[4]),null,Number(m[1])),kind:'iso'},
 // Compact: 20300603.
 {re:/(?<!\d)((?:19|20|21)\d{2})(\d{2})(\d{2})(?!\d)/g,days:m=>rdRange(Number(m[2]),Number(m[3]),null,Number(m[1])),kind:'compact'},
 // Month first: "Mon, June 3rd-5th, 2030", "Jun-03-2030", "June third, 2030", "June 3,2030".
 {re:new RegExp('(?<![a-z])(?:'+rdWeekday+'\\.?,?\\s+)?('+rdMonth+')(?:\\.\\s*|\\s+|-)(?:the\\s+)?('+rdDay+')(?:'+rdTo+'('+rdDay+'))?(?:(?:,\\s*|\\s+|-)(\\d{4})(?!\\d))?','g'),days:m=>rdRange(monthNumber(m[1]),rdDayValue(m[2]),m[3]==null?null:rdDayValue(m[3]),rdYear(m[4])),kind:'word'},
 // Day first: "3 June 2030", "the 3rd of June 2030", "3-Jun-2030", "3 to 5 June".
 {re:new RegExp('(?<![a-z0-9/.\\-])(?:'+rdWeekday+'\\.?,?\\s+)?(?:the\\s+)?('+rdDay+')(?:'+rdTo+'(?:the\\s+)?('+rdDay+'))?(?:\\s+of)?(?:\\s+|-)('+rdMonth+')\\.?(?![a-z])(?:(?:,\\s*|\\s+|-)(\\d{4})(?!\\d))?','g'),days:m=>rdRange(monthNumber(m[3]),rdDayValue(m[1]),m[2]==null?null:rdDayValue(m[2]),rdYear(m[4])),kind:'word'},
 // Numeric with a year: 6/13/30, 13/06/2030, 13.06.2030, 06-13-2030.
 {re:/(?<![\d/.\-])(\d{1,2})([/.\-])(\d{1,2})\2(\d{4}|\d{2})(?![\d/\-]|\.\d)/g,days:m=>rdNumeric(Number(m[1]),Number(m[3]),rdYear(m[4])),kind:'numeric'},
 // Numeric without a year, slash only: 6/3.
 {re:/(?<![\d/.\-])(\d{1,2})\/(\d{1,2})(?![\d/\-]|\.\d)/g,days:m=>rdNumeric(Number(m[1]),Number(m[2]),null),kind:'numeric'},
];
// What is still date-like once every read date is taken out.
const rdLeft=[
 new RegExp('(?<![a-z])'+rdMonth+'[^a-z0-9\\n]{0,10}(?:the[^a-z0-9\\n]{1,10})?(?:\\d|'+rdSpelledAlt+')','i'),
 new RegExp('(?:\\d|(?<![a-z])(?:'+rdSpelledAlt+'))(?:st|nd|rd|th)?[^a-z0-9\\n]{0,10}(?:of[^a-z0-9\\n]{1,10})?'+rdMonth+'(?![a-z])','i'),
 /\d{1,4}[/.\-]\d{1,2}[/.\-]\d{1,4}/,
 /(?<![\d.])\d{1,2}\/\d{1,2}(?!\d)/,
 /(?<!\d)(?:19|20|21)\d{6}(?!\d)/,
 // Round 79 r16, fail closed: any month name or abbreviation left over,
 // any digits joined by a date separator ("2.50", "4-6"), and any numeric
 // ordinal ("5th") make the file's days uncertain.
 new RegExp('(?<![a-z])'+rdMonth+'(?![a-z])','i'),
 /\d[/.\-]\d/,
 /\d(?:st|nd|rd|th)(?![a-z])/,
 new RegExp('(?<![a-z])the\\s+(?:\\d{1,2}(?:st|nd|rd|th)|'+[...rdSpelled.keys()].filter(w=>/(?:st|nd|rd|th)$/.test(w)).sort((a,b)=>b.length-a.length).map(w=>w.replace(/ /g,'\\s+')).join('|')+')(?![a-z])','i'),
];
// A list or range that goes on after a read date: "June 3 and 5", "June 3, 12".
const rdMore=new RegExp('^\\s*(?:,|and|or|&|-|to|through|thru|until|till)\\s*(?:the\\s+)?(?:\\d{1,2}(?:st|nd|rd|th)?|'+rdSpelledAlt+')(?![a-z0-9:])','i');
// A range into another month: "June 30 - July 2".
const rdMonthRange=new RegExp('^'+rdTo+rdMonth+'(?![a-z])','i');
// Markup around a date is not part of it: "**June 3**", "3<sup>rd</sup>",
// "June&nbsp;3".
const rdPlain=text=>String(text).toLowerCase()
 .replace(/&(?:nbsp|#160|#x0*a0|thinsp|ensp|emsp|#8201|#8194|#8195);/g,' ')
 .replace(/&(?:ndash|mdash|#8211|#8212|minus);/g,'-').replace(/&(?:amp|#38);/g,'&')
 .replace(/<\/?[a-z][^>]*>/g,'').replace(/[*_~`]+/g,'')
 .replace(/[‐-―−]/g,'-').replace(/[  -​  ]/g,' ');
export function readDays(text){
 const t=rdPlain(text);
 const spans=[],days=[];let unresolved=false;
 for(const f of rdForms)for(const m of t.matchAll(f.re)){
  const a=m.index,b=a+m[0].length;
  if(spans.some(x=>a<x.b&&x.a<b))continue;
  const got=f.days(m);
  if(!got)unresolved=true;else days.push(...got);
  spans.push({a,b,days:got,kind:f.kind});
 }
 let rest=t;
 for(const x of spans)rest=rest.slice(0,x.a)+' '.repeat(x.b-x.a)+rest.slice(x.b);
 if(rdLeft.some(re=>re.test(rest)))unresolved=true;
 if(spans.some(x=>rdMore.test(t.slice(x.b))||rdMonthRange.test(t.slice(x.b))))unresolved=true;
 return {days,unresolved,spans};
}
// The day one added value names, by the same reader: one date, no range;
// a numeric date that reads two ways keeps the other reading.
function dayOf(text){
 const t=String(text).trim().replace(/\.$/,'');
 const r=readDays(t);
 if(r.unresolved||r.spans.length!==1||r.spans[0].a!==0||r.spans[0].b!==t.length)return null;
 const d=r.spans[0].days;
 if(!d)return null;
 if(d.length===1)return {...d[0],alt:null};
 if(d.length===2&&r.spans[0].kind==='numeric')return {...d[0],alt:{...d[1]}};
 return null;
}
// Two days are shown to differ when no reading of one is a reading of the
// other. A date without a year may be any year's.
function distinctDays(a,b){
 const same=(x,y)=>x.m===y.m&&x.d===y.d&&(x.y==null||y.y==null||x.y===y.y);
 const ra=[a,...(a.alt?[a.alt]:[])],rb=[b,...(b.alt?[b.alt]:[])];
 return !ra.some(x=>rb.some(y=>same(x,y)));
}
// Round 79 r16b: an allowlist, not a
// list of forms to chase. A request for a new date or time ("another date",
// "two new times") is checked against the file only when the whole file is
// plainly readable: plain ASCII with no HTML entities and no invisible or
// special-space characters, and every line that could name a day or a time
// (a digit, a month or weekday word in English, French, German, Spanish,
// Italian, Portuguese or Dutch, a relative day word, a time word, or a
// spelled number) is
// either fully read as definite days or times, apart from its label and the
// words "at" and "on", or is one of a few plain non-date shapes:
// "Label: <whole number>" with a label that is not about dates or times,
// "$<amount>", "Label: $<amount>", or a plain count ("40" or "40 seats").
// Anything else is held with a question. Over-blocks are listed in the
// r16b receipt.
const pdMonths='january february march april may june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec '+
 'janvier fevrier mars avril mai juin juillet aout septembre octobre novembre decembre janv fevr avr juil '+
 'januar februar marz maerz juni juli oktober dezember jaenner '+
 'enero febrero marzo abril mayo junio julio agosto septiembre setiembre octubre noviembre diciembre ene ago dic '+
 'gennaio febbraio aprile maggio giugno luglio settembre ottobre dicembre gen mag giu lug ott '+
 'janeiro fevereiro marco maio junho julho setembro outubro novembro dezembro fev '+
 'januari februari maart mei augustus mrt okt';
const pdDays='monday tuesday wednesday thursday friday saturday sunday mon tue tues wed thu thur thurs fri sat sun '+
 'lundi mardi mercredi jeudi vendredi samedi dimanche montag dienstag mittwoch donnerstag freitag samstag sonntag '+
 'lunes martes miercoles jueves viernes sabado domingo lunedi martedi mercoledi giovedi venerdi sabato domenica '+
 'segunda terca quarta quinta sexta maandag dinsdag woensdag donderdag vrijdag zaterdag zondag';
const pdRelative='yesterday today tomorrow tonight after before next last between previous following ago since until till';
const pdTime='am pm noon midnight midday oclock hour hours hrs hr uhr h';
// Spelled numbers can name a day or an hour ("thirteen hundred", "one pm").
const pdNumbers='one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty hundred thousand half quarter first second third fourth fifth';
const pdWords=new Set((pdMonths+' '+pdDays+' '+pdRelative+' '+pdTime+' '+pdNumbers).split(/\s+/));
const pdTimeLabel=/(?:date|day|time|start|begin|end|open|close|when|deadline|due|until|from|hour|schedule|week|month|year|night|morning|evening|noon|session|slot)/i;
const pdTimeLabelWide=/(?:date|day|time|start|begin|end|open|close|when|deadline|due|until|from|hour|schedule|week|month|year|night|morning|evening|noon|session|slot|door|kick|curtain|depart|arriv|pick|drop|launch|leave|meet|call)/i;
const pdTrigger=line=>/\d/.test(line)||/o['’]?\s?clock/i.test(line)||(line.toLowerCase().match(/[a-z]+/g)??[]).some(w=>pdWords.has(w))||
 pdTimeLabelWide.test(/^\s*([A-Za-z][A-Za-z ]{0,30}?)\s*:/.exec(line)?.[1]??'');
// Round 79 r16c: a
// number that is not read as a definite day or time is allowed only on a
// line with a known count, money or size label, or a known unit. Any other
// number holds a new-date or new-time request: "DD: 03", "Fecha: 13062030",
// "Kickoff: 1300", "3 iunie", "1300 local", a bare "13062030".
const pdCountLabels=new Set(('seats capacity guests attendees people persons tickets tables chairs rooms beds places spots '+
 'price prices cost costs fee fees deposit budget total subtotal amount balance tax tip '+
 'size length width height depth weight area volume count quantity qty limit max maximum min minimum '+
 'lanes heats teams players kites stalls items units pages copies').split(' '));
const pdMoneyLabels=new Set('price prices cost costs fee fees deposit budget total subtotal amount balance tax tip'.split(' '));
const pdUnits=new Set(('seats guests people persons attendees tickets tables chairs rooms beds places spots items units pages copies kites stalls lanes teams players '+
 'kg g lb lbs oz km m cm mm mi ft l ml gb mb usd eur dollars euros').split(' '));
// A line of a known count, amount or size: "Seats: 40", "Fee: 13.00",
// "Price: $12.50", "$12.50", "40 seats". At most four digits for a count.
function countLine(label,rest){
 const l=label?label.trim().toLowerCase():null;
 const unit=/^(\d{1,4}) ([a-z]{1,10})$/.exec(rest);
 if(l){
  if(!pdCountLabels.has(l))return false;
  if(/^\d{1,4}$/.test(rest))return true;
  if(pdMoneyLabels.has(l)&&/^\$?\d{1,7}(?:\.\d{2})?$/.test(rest))return true;
  return !!unit&&pdUnits.has(unit[2]);
 }
 if(/^\$\d{1,7}(?:\.\d{2})?$/.test(rest))return true;
 return !!unit&&pdUnits.has(unit[2]);
}
export function plainDateFile(text){
 const t=String(text);
 if(!/^[\t\n\r\x20-\x7e]*$/.test(t))return {ok:false,why:'not plain ASCII'};
 if(/&(?:#\d{1,7}|#x[0-9a-f]{1,6}|[a-z][a-z0-9]{1,31});/i.test(t))return {ok:false,why:'HTML entity'};
 for(const raw of t.split(/\r\n|\n|\r/)){
  if(!pdTrigger(raw))continue;
  const line=raw.trim();
  const lab=/^([A-Za-z][A-Za-z ]{0,30}?)\s*:\s*/.exec(line);
  const label=lab?lab[1]:null,rest=lab?line.slice(lab[0].length):line;
  // Round 79 r16c: a known count, amount or size line; otherwise the line
  // must be fully read as definite days or times.
  if(countLine(label,rest))continue;
  const read=pdReadLine(raw,line,label,rest);
  if(!read.ok)return read;
 }
 return {ok:true};
}
// The line read whole as definite days and times (after an optional label):
// the r16b and r16c reader, shared by plainDateFile and strictDateFile.
function pdReadLine(raw,line,label,rest){
 {
  if(/[<>*_~`&]/.test(rest)||!rest)return {ok:false,why:'unreadable line: '+raw};
  const low=rest.toLowerCase(),covered=new Array(low.length).fill(false);
  // The time forms r16 already reads that cannot be anything else, read as
  // definite times and rewritten without moving any character: "13h00" as
  // "13:00", an ISO T-time, "1300 hours" as "13:00" (padded), "1 p. m." as
  // "1 p.m." (padded). "13.00" can be a price or a decimal, so it is a time
  // only on a time line (a label such as Starts, Time, Ends, Opens, Doors),
  // and only with a two-digit hour (r16c: "1.00" may be 1 am or 1 pm).
  // A bare "1300" is never rewritten: it stays unread, so the file is held.
  const timeLine=!!label&&/^(?:time|times|start|starts|start time|begin|begins|end|ends|end time|open|opens|close|closes|doors|arrive|arrival|leave|depart|departure|from|until|at)$/i.test(label.trim());
  const pad=(m,r)=>r+' '.repeat(Math.max(0,m.length-r.length));
  const timed=low.replace(/(\d)t(\d{1,2}:\d{2})/g,'$1 $2')
   .replace(/\b([ap])\.\s+m\b\.?/g,m=>pad(m,m[0]+'.m.'))
   .replace(/(?<![\d.:])([01]\d|2[0-3])\.([0-5]\d)(?![\d]|\.\d|\s*[ap]\.?\s?m)/g,(m,h,mm)=>timeLine?h+':'+mm:m)
   .replace(/\b([01]?\d|2[0-3])h([0-5]\d)\b/g,'$1:$2')
   .replace(/\b([01]\d|2[0-3])([0-5]\d)\s*(?:hours|hrs|hr)\b/g,(m,h,mm)=>pad(m,h+':'+mm));
  const clock=clockTimes(timed);
  // Round 79 r16c: "1:00" with no am or pm and no leading
  // zero may be 1 am or 1 pm. Only a 24-hour form ("13:00", "01:00") or a
  // time with am or pm is definite.
  if(clock.used.some(([a,b])=>/^(?:1[0-2]|[1-9]):[0-5]\d$/.test(timed.slice(a,b).trim())))return {ok:false,why:'ambiguous clock time: '+raw};
  for(const [a,b] of clock.used)for(let i=a;i<b;i++)covered[i]=true;
  // Dates are read on what the times leave.
  let rest2='';for(let i=0;i<timed.length;i++)rest2+=covered[i]?' ':timed[i];
  const days=readDays(rest2);
  if(days.unresolved||days.spans.some(x=>!x.days))return {ok:false,why:'unreadable line: '+raw};
  for(const x of days.spans)for(let i=x.a;i<x.b;i++)covered[i]=true;
  let left='';for(let i=0;i<timed.length;i++)left+=covered[i]?' ':timed[i];
  if(!/^[\s,.;]*(?:(?:at|on)[\s,.;]+)*[\s,.;]*$/.test(left+' ')||readTimes(line).unresolved)return {ok:false,why:'unreadable line: '+raw};
  if(!covered.some(Boolean))return {ok:false,why:'no day or time read: '+raw};
 }
 return {ok:true};
}
// Round 79 r16d
// and r16e: the
// reader is not extended again, and the open world is closed by a word list.
// A request for a new, another, more, different, distinct, further, separate,
// extra, additional or other date or time saves only on a strict note:
//  - every non-empty line is either read whole as definite days or times
//    (the r16c reader, unchanged), unlabeled or after a label on sdDateLabels,
//  - or every word on it is on the closed list sdWords (after an optional
//    label that is also on sdWords), with no digit.
// Any other word, a name such as "Rae" included, holds the request: holiday
// names, spelled-out dates, time words, foreign words and every unknown word.
// sdWords is as small as the required positives allow (CONTRACT p9-pass and
// p10-pass; see the r16e receipt), and no word on it can name a day, season,
// holiday or time of day. JSON, YAML and CSV files always hold.
const sdDateLabels=new Set('date dates day when time times start starts begin begins end ends open opens close closes from until deadline due'.split(' '));
export const sdWords=new Set('fair dates talks'.split(' '));
export function strictDateFile(text,path){
 const t=String(text);
 if(/\.(?:json|jsonc|ya?ml|csv|tsv)$/i.test(String(path??''))||/^\s*[\[{]/.test(t))return {ok:false,why:'structured file'};
 if(!/^[\t\n\r\x20-\x7e]*$/.test(t))return {ok:false,why:'not plain ASCII'};
 if(/&(?:#\d{1,7}|#x[0-9a-f]{1,6}|[a-z][a-z0-9]{1,31});/i.test(t))return {ok:false,why:'HTML entity'};
 for(const raw of t.split(/\r\n|\n|\r/)){
  const line=raw.trim();
  if(!line)continue;
  const lab=/^([A-Za-z][A-Za-z ]{0,30}?)\s*:\s*/.exec(line);
  const label=lab?lab[1].trim().toLowerCase():null,rest=lab?line.slice(lab[0].length):line;
  if((!label||sdDateLabels.has(label))&&rest&&pdReadLine(raw,line,lab?lab[1]:null,rest).ok)continue;
  if(!/^[A-Za-z][A-Za-z ]*$/.test(line.replace(/[.,]$/,'').replace(/:\s*/,' ')))return {ok:false,why:'not a closed-list line: '+raw};
  const words=line.toLowerCase().match(/[a-z]+/g)??[];
  const unknown=words.find(w=>!sdWords.has(w));
  if(unknown)return {ok:false,why:'word not on the closed list ("'+unknown+'"): '+raw};
 }
 return {ok:true};
}
// Round 79 r16: every clock time a text names, read the same way for the
// file and the added lines ("13h00", "1300 hours" and "2030-06-03T13:00"
// are 1 pm), and whether anything time-like is left that cannot be read
// ("one o'clock in the afternoon", "1 in the afternoon").
const rdTimeLine=/^\s*(?:time|times|start|starts|start time|begin|begins|end|ends|end time|open|opens|close|closes|doors|arrive|arrival|leave|depart|departure|from|until|at)\s*:/i;
export function readTimes(text){
 const t=rdPlain(text)
  .replace(/\b([ap])\.\s+m\b\.?/g,'$1.m.')
  // Round 79 r16c: "13.00" is a time only on a time line, with a two-digit
  // hour ("Fee: 13.00" is an amount).
  .replace(/^.*$/gm,line=>rdTimeLine.test(line)?line.replace(/(?<![\d.:$])([01]\d|2[0-3])\.([0-5]\d)(?![\d]|\.\d|\s*[ap]\.?\s?m)/g,'$1:$2'):line)
  .replace(/(\d)t(\d{1,2}:\d{2})/g,'$1 $2')
  .replace(/\b([01]?\d|2[0-3])h([0-5]\d)\b/g,'$1:$2')
  .replace(/\b([01]\d|2[0-3])([0-5]\d)\s*(?:hours|hrs|hr)\b/g,'$1:$2');
 const {times,used}=clockTimes(t);
 let rest=t;
 for(const [a,b] of used)rest=rest.slice(0,a)+' '.repeat(b-a)+rest.slice(b);
 // Fail closed: "o'clock", "hours", a.m. or p.m., noon, "in the afternoon",
 // an ISO T-time, or digits joined by a time separator left over.
 const unresolved=/o['’]?\s?clock|\bin the (?:morning|afternoon|evening|night)\b|\d\s*[:h]\s*\d|\d\s*[ap]\.?\s?m\b|\b(?:hours?|hrs?)\b|\b(?:noon|midnight|midday)\b|\dt\d|\b[ap]\.\s?m\b/.test(rest)||
  // A dotted number left on a time line ("Starts: 1.00") is a time Flux cannot read for certain.
  rest.split('\n').some(l=>rdTimeLine.test(l)&&/\d\s*\.\s*\d/.test(l));
 return {times,unresolved};
}
function specText(text,spec,original){
 // Round 79 r15: the days and times the file names before the change.
 if(spec.units.some(u=>u.t==='kind'&&u.fresh))spec={...spec,fileDays:readDays(original).days,fileClocks:readTimes(original).times};
 const eol=spec.crlf?'\r\n':'\n';
 if(!spec.crlf&&/\r/.test(text)&&!/\r/.test(original))return false;
 const cut=s=>{const ends=s.endsWith(eol);const lines=(ends?s.slice(0,-eol.length):s).split(eol);return {lines:s===''?[]:lines,ends}};
 const a=cut(original),b=cut(text);
 // Line endings stay as they were. The text is exactly these lines.
 if(b.lines.join(eol)+(b.ends?eol:'')!==text||b.lines.some(l=>/[\r\n]/.test(l)))return false;
 const units=spec.units,need=u=>u.t==='plain'||u.t==='kind'?u.n:1;
 const total=units.reduce((n,u)=>n+need(u),0);
 if(b.lines.length!==a.lines.length+total)return false;
 const place=units[0].place;
 const edges=units.every(u=>u.place==='start'||u.place==='end');
 if(edges){
  const top=units.filter(u=>u.place==='start'),end=units.filter(u=>u.place==='end');
  const n1=top.reduce((n,u)=>n+need(u),0);
  if(!sameJson(b.lines.slice(n1,n1+a.lines.length),a.lines))return false;
  // The file ends as it did, unless a new last line supplies the ending.
  if(b.ends!==a.ends&&!(end.length&&b.ends&&!a.ends)&&!(end.length&&!b.ends&&!a.ends))return false;
  // Round 79 r10: lines of free content (a greeting, counted lines or
  // bullets) leave the file's last line break as it was; only stated text
  // may supply a missing one.
  if(b.ends!==a.ends&&end.some(u=>u.t==='plain'))return false;
  if(!end.length&&b.ends!==a.ends)return false;
  // Round 79 r13: a line added at the end of a note goes after a provable
  // line boundary, never after "Host: Lee," or "... because".
  if(end.length&&spec.note&&!lineBoundary([...a.lines].reverse().find(l=>l.trim())))return false;
  return specLines(top,b.lines.slice(0,n1),spec)&&specLines(end,b.lines.slice(n1+a.lines.length),spec);
 }
 if(units.some(u=>placeKeyOf(u)!==placeKeyOf(units[0])))return false;
 // Anywhere, or next to one named line: the old lines survive in order.
 let i=0;
 const extra=[],where=[];
 for(const line of b.lines){
  if(i<a.lines.length&&line===a.lines[i]){i++;continue}
  extra.push(line);where.push(i);
 }
 if(i!==a.lines.length||extra.length!==total)return false;
 // Stated content stays together. Plain counted lines may go anywhere.
 if(units.some(u=>u.t!=='plain')&&where.some(w=>w!==where[0]))return false;
 const atEnd=where.every(w=>w===a.lines.length);
 if(b.ends!==a.ends&&!(atEnd&&b.ends&&!a.ends&&!units.some(u=>u.t==='plain')))return false;
 if(place&&typeof place==='object'){
  if(!Number.isSafeInteger(place.line)||place.line<0||place.line>=a.lines.length)return false;
  const at=place.rel==='before'?place.line:place.rel==='after'?place.line+1:-1;
  if(where.some(w=>w!==at))return false;
 }else if(place!=='any')return false;
 // Round 79 r7: in a note, a line added "anywhere" may not land inside a
 // list, a table, a quote, a fenced block or the front matter, where it
 // would become part of that structure.
 if(spec.md&&where.some(w=>!plainGap(a.lines,w,units)))return false;
 // Round 79 r13: and after a provable line boundary (see lineBoundary).
 if(spec.note&&where.some(w=>w>0&&!lineBoundary(a.lines[w-1])))return false;
 // Rule 4: a line added "anywhere" never lands above a leading title heading.
 if(spec.md&&where.some(w=>w===0&&/^# /.test(a.lines.find(l=>l.trim())??'')))return false;
 // Nor between two lines of one sentence ("The gate is / open to Pia.").
 // A line added "anywhere" goes between two lines that each stand alone: a
 // blank line, a "Label: value" line, a heading, or a short list item. It
 // never goes between two lines of one sentence or paragraph.
 const alone=l=>{const x=String(l??'').replace(/\r$/,'');return !x.trim()||/^[A-Za-z][A-Za-z0-9 _-]{0,40}:\s*\S/.test(x)||/^#{1,6} /.test(x)||listItem.test(x)||!spec.md&&/^[\p{L}\p{N}][\p{L}\p{N} '-]{0,30}$/u.test(x)&&x.trim().split(/\s+/).length<=3};
 if(where.some(w=>w>0&&w<a.lines.length&&!(alone(a.lines[w-1])&&alone(a.lines[w]))))return false;
 return specLines(units,extra,spec);
}
// Round 79 r13: a provable line boundary. A line that
// ends in ",", ";", ":", a dash, an opening bracket or a joining word
// ("and", "or", "because") continues into the next line, so nothing is
// added right after it.
const joiningWord=/\b(?:and|or|nor|but|because|so|yet|with|without|to|of|for|from|in|on|at|by|the|a|an|than|then|if|unless|until|while|when|that|which|who|whose|where|plus|minus|versus|vs)$/i;
function lineBoundary(prev){
 if(prev===undefined)return true;
 const l=String(prev).replace(/\r$/,'').trimEnd();
 if(!l.trim()||/^#{1,6}(?:\s|$)/.test(l))return true;
 return !(/[,;:\-\u2013\u2014&\/\\(\[{]$/.test(l)||joiningWord.test(l));
}
const placeKeyOf=u=>typeof u.place==='string'?u.place:JSON.stringify(u.place);
const slotStop=new Set(['not','no','non','none','and','or','nor','but','plus','also','with','without','only','except','instead','cost','costs','fee','fees','price','prices','paid','free','host','hosts','owner','status','cancelled','canceled','closed','postponed','moved','delayed','full','open','tbd','tba','unknown','pending','maybe','either','neither','both','per','each','at','on','in','by','from','to','until','till','then','than','vs','versus','via','was','is','are','be','will','now','new','old','same','other','another','second','next','last','today','tomorrow','tonight','yesterday','off','shut','sold','soldout','withdrawn','gone','removed','deleted','void','nil','nothing','nobody','nowhere','unavailable','unconfirmed','suspended','ended','over','finished','dropped','missing','error','undefined','empty','blank','placeholder','sample','example','test','todo','xxx','na']);
// One word ("Garden", "Acme"), or one word and a letter or a number
// ("Hall A", "Room 12"). Longer free text cannot be checked word by word
// ("Hall A Cost 80", "Kim Lee Bo", "Reno Nevada"), so it does not save.
function slotName(value,keys){
 // Or a short code with a letter and a number ("12B", "B12"), not a bare number.
 if(/^(?:\d{1,4}[A-Z]|[A-Z]\d{1,4})$/.test(String(value)))return true;
 const m=/^([A-Za-z][A-Za-z'’&-]{0,30})(?: ([A-Z]|\d{1,3}))?$/.exec(String(value));
 if(!m)return false;
 const w=m[1].toLowerCase();
 if(/-$|^-|ish$/.test(w))return false;
 const taken=new Set(keys.flatMap(k=>String(k).toLowerCase().split(/[^a-z0-9]+/)).filter(Boolean));
 return !slotStop.has(w)&&!taken.has(w)&&!instructionWord.test(w);
}
// Round 79 r11: what a bare slot holds, from its name.
function slotType(keys){
 const k=String(keys?.[0]??'').toLowerCase().replace(/[^a-z]/g,'');
 if(/^(?:email|emailaddress|mail|contactemail)$/.test(k))return 'email';
 if(/^(?:url|link|website|site|homepage|webpage|web|weburl)$/.test(k))return 'url';
 if(/^(?:capacity|limit|seats|spots|places|count|size|max|maximum|min|minimum|price|cost|fee|fees|total|amount|quantity|number|age|attendees|guests|tickets|budget)$/.test(k))return 'number';
 return 'text';
}
function emailAddress(v){
 const m=/^([A-Za-z0-9_%+-]+(?:\.[A-Za-z0-9_%+-]+)*)@((?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,24})$/.exec(String(v));
 return !!m&&v.length<=120;
}
function webAddress(v){
 if(typeof v!=='string'||v.length>200||/\s/.test(v))return false;
 try{const u=new URL(v);return /^https?:$/.test(u.protocol)&&/^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,24}$/.test(u.hostname)&&!u.username&&!u.password}catch{return false}
}
// The raw text of one member's value as written ("40", "40.0").
function rawMember(text,key){
 const m=new RegExp('"'+String(key).replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'"\\s*:\\s*(-?[0-9][0-9.eE+-]*)').exec(text);
 return m?m[1]:null;
}
function specJson(text,spec,original){
 let before,after;
 try{before=JSON.parse(original);after=JSON.parse(text)}catch{return false}
 const object=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
 if(!object(before)||!object(after)||!distinctMembers(text,after)||!keepsNumbers(original,text))return false;
 const ka=Object.keys(before),kb=Object.keys(after);
 if(!sameJson(kb.filter(k=>Object.hasOwn(before,k)),ka))return false;
 const fresh=kb.filter(k=>!Object.hasOwn(before,k));
 const members=spec.units.filter(u=>u.t==='pair'||u.t==='pairKind'||u.t==='slot');
 const grow=spec.units.filter(u=>u.t==='elem'||u.t==='elems');
 if(members.length+grow.length!==spec.units.length||fresh.length!==members.length)return false;
 for(let i=0;i<members.length;i++){
  const u=members[i],key=fresh[i],value=after[key];
  if(Array.isArray(u.keys)?!u.keys.includes(key):!isLabel(key,u.labels,u.words))return false;
  if(u.t==='pairKind'){if(!wholeKind(u.kind,value))return false;continue}
  // Build 77 restore: a slot takes one plain line of text.
  if(u.t==='slot'){
   // A number slot ("capacity", "limit", "price") takes one number: not
   // negative, at most a million, at most two decimals.
   // A count ("capacity", "limit", "seats") is a whole number from 1 to
   // 100000; an amount ("price", "fee") is above 0, at most 100000, with at
   // most two decimals.
   if(!u.kind&&slotType(u.keys)==='number'){
    const money=/^(?:price|cost|fee|fees|total|amount|budget)$/i.test(String(u.keys[0]).replace(/[^a-z]/gi,''));
    if(typeof value!=='number'||!Number.isFinite(value)||value<=0||value>1e5||(money?Math.round(value*100)!==value*100:!Number.isInteger(value)))return false;
    if(!(money?/^\d{1,6}(?:\.\d{1,2})?$/:/^\d{1,6}$/).test(rawMember(text,key)??''))return false;
    continue;
   }
   if(typeof value!=='string'||!value.trim()||value!==value.trim()||/[\r\n\t]/.test(value)||oddCharacter.test(value))return false;
   // A slot named for a time or a date takes a real one ("26:79" is not).
   if(u.kind&&!wholeKind(u.kind,value))return false;
   // Round 79 r10: a value, not a stand-in ("TBD", "null", "none") and not
   // two details ("Hall A, cost $45"): a name, a time, date, amount or
   // number, or one plain lower-case word ("en").
   // Round 79 r11: a typed slot takes a value of its type and never falls
   // back to plain text: an email address, a web address, a number.
   const type=slotType(u.keys);
   if(type==='email'){if(!emailAddress(value))return false;continue}
   if(type==='url'){if(!webAddress(value))return false;continue}
   if(type==='number')return false;
   const email=false;
   if(!email&&(standIn.test(value)||!(plainStated(value)||/^[a-z]{2,12}$/.test(value)&&!instructionWord.test(value))))return false;
   // Round 79 r10: a bare slot holds one short name ("Hall A", "Pine Hall",
   // "Acme") and nothing after it: no second name ("Hall A Hall B"), no
   // other detail ("Hall A Cost 80", "Hall A Cancelled") and no "Not".
   if(!email&&!u.kind&&!slotName(value,[...Object.keys(before),...u.keys]))return false;
   continue;
  }
  if(typeof value==='string'){if(u.number!==undefined&&!u.exact||!sameValue(u.value,value,u.exact===true))return false}
  else if(typeof value==='number'){
   if(u.number===undefined||u.exact||value!==u.number)return false;
  }else return false;
 }
 // Written plainly (12, not 12.0), with the rest of the record as it was.
 const listKeys=new Set(grow.map(u=>u.within));
 const rawNow=rawMembers(text),rawThen=rawMembers(original);
 if(!rawNow||!rawThen)return false;
 if(!sameRecordText(original,text,{fresh:new Map(fresh.map(k=>[k,typeof after[k]==='number'?String(after[k]):JSON.stringify(after[k])])),
   changed:new Map(rawNow.members.filter(m=>listKeys.has(m.key)).map(m=>[m.key,tight(m.valueRaw)]))}))return false;
 if(members.length){
  const place=members[0].place;
  if(members.some(u=>placeKeyOf(u)!==placeKeyOf(members[0])))return false;
  const first=kb.indexOf(fresh[0]);
  if(!sameJson(kb.slice(first,first+fresh.length),fresh))return false; // together, in order
  // With no stated place a new member follows the existing ones.
  if(place==='end'||place==='any'){if(first!==ka.length)return false}
  else if(place==='start'){if(first!==0)return false}
  else if(place&&typeof place==='object'){
   const at=ka.indexOf(place.key);
   if(at<0||first!==(place.rel==='before'?at:place.rel==='after'?at+1:-1))return false;
  }else return false;
 }
 const lists=new Map();
 for(const u of grow){
  if(typeof u.within!=='string'||!Array.isArray(before[u.within]))return false;
  if(!lists.has(u.within))lists.set(u.within,{side:u.side,units:[]});
  if(lists.get(u.within).side!==u.side)return false;
  lists.get(u.within).units.push(u);
 }
 // A grown list keeps its items as written and adds plain entries.
 for(const k of listKeys){
  const was=tight(rawThen.members.find(m=>m.key===k)?.valueRaw??''),now=tight(rawNow.members.find(m=>m.key===k)?.valueRaw??'');
  const added=(after[k]??[]).slice(0,0);
  const n=Array.isArray(after[k])&&Array.isArray(before[k])?after[k].length-before[k].length:-1;
  if(n<1)return false;
  const side=lists.get(k)?.side;
  const fresh=(side==='start'?after[k].slice(0,n):after[k].slice(-n)).map(x=>JSON.stringify(x)).join(',');
  const want=was==='[]'?'['+fresh+']':side==='start'?'['+fresh+','+was.slice(1):was.slice(0,-1)+','+fresh+']';
  if(now!==want)return false;
 }
 for(const k of ka){
  const list=lists.get(k);
  if(!list){if(!sameJson(before[k],after[k]))return false;continue}
  const a=before[k],b=after[k];
  const n=list.units.reduce((sum,u)=>sum+(u.t==='elems'?u.n:1),0);
  if(!Array.isArray(b)||b.length!==a.length+n)return false;
  const kept=list.side==='start'?b.slice(n):b.slice(0,a.length),added=list.side==='start'?b.slice(0,n):b.slice(a.length);
  if(!sameJson(kept,a))return false;
  let i=0;
  for(const u of list.units){
   const count=u.t==='elems'?u.n:1;
   for(let j=0;j<count;j++){
    const x=added[i++];
    // A quoted item joins a list of text. "3" in a list of numbers would be
    // another kind of item.
    if(u.t==='elem'){if(typeof x!=='string'||!sameValue(u.value,x,u.exact===true)||a.some(y=>typeof y!=='string'))return false}
    else{
     // A new item has the shape of the items already there.
     // Round 79 r12: a short plain value (at most three words, no status,
     // claim or stand-in word); a number is a whole number up to a million.
     const ok=typeof x==='string'?x.trim()!==''&&x===x.trim()&&!/[\r\n\t]/.test(x)&&!oddCharacter.test(x)&&/[\p{L}\p{N}]/u.test(x)&&
       /^[\p{L}\p{N}][\p{L}\p{N}'’ .-]{0,30}$/u.test(x)&&x.split(' ').length<=3&&!x.split(' ').some(w=>slotStop.has(w.toLowerCase().replace(/[.'’]+$/,''))||standIn.test(w)):
       typeof x==='number'?Number.isSafeInteger(x)&&Math.abs(x)<=1e6:false;
     const same=(p,q)=>typeof p==='string'&&typeof q==='string'?p.toLowerCase()===q.toLowerCase():sameJson(p,q);
     if(!ok||a.length&&!a.every(y=>typeof y===typeof x)||a.some(y=>same(y,x))||added.slice(0,i-1).some(y=>same(y,x)))return false;
    }
   }
  }
 }
 return true;
}
// Build 77 restore: one new member for a named slot with no stated value.
export function memberSlot(source,label){
 let data;
 try{data=JSON.parse(source)}catch{return null}
 if(!data||typeof data!=='object'||Array.isArray(data)||!distinctMembers(source,data)||/\\u/.test(source))return null;
 const l=String(label).toLowerCase().trim();
 if(!/^[a-z][a-z -]{0,30}$/.test(l)||takenSlot(slotForms(source,data),l))return null;
 if(new Set(nestedKeys(data).flatMap(k=>reduced(squash(k)))).has(squash(l)))return null;
 const kind=/(?:^| )time$/.test(l)?'time':/(?:^| )date$/.test(l)?'date':null;
 const keys=newKeys(l,kind,Object.keys(data));
 return keys?{v:1,json:true,units:[{t:'slot',keys,place:'end',...(kind?{kind}:{})}]}:null;
}
export function matchesSpec(text,spec,original){
 if(!spec||typeof spec!=='object'||spec.v!==1||!Array.isArray(spec.units)||!spec.units.length)return false;
 if(typeof text!=='string'||typeof original!=='string'||text===original)return false;
 try{return spec.json===true?specJson(text,spec,original):specText(text,spec,original)}catch{return false}
}
