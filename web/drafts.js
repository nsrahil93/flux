// One in-memory draft per destination in this tab. No browser storage or
// saved workspace settings. Attachments never follow a draft between views.
function record(projects,id){
 if(!Number.isSafeInteger(id)||id<=0)return null;
 const matches=projects.filter(p=>p.id===id);
 const [item]=matches;
 return matches.length===1&&Number.isSafeInteger(item.created)&&item.created>=0?item:null;
}

export function projectLabel(projects,item){
 if(!item)return 'No project';
 const name=String(item.name||'Untitled project').trim();
 const duplicate=projects.some(p=>p.id!==item.id&&String(p.name||'Untitled project').trim().toLowerCase()===name.toLowerCase());
 return duplicate?name+' (#'+item.id+')':name;
}

export function draftOwner(projects,id,{room=null,agent=null,tool=null,assignment=false}={}){
 const item=record(projects,id);
 if(id!==null&&!item)return null;
 const created=item?.created??null;
 const ordinary=!room&&!assignment&&!tool&&!agent;
 return {id,created,ordinary,label:projectLabel(projects,item),key:assignment?null:JSON.stringify([id,created,room,agent,tool])};
}

export function currentOwner(owner,projects){
 if(!owner)return false;
 return owner.id===null||record(projects,owner.id)?.created===owner.created;
}

export function tabDrafts(onPending=()=>{}){
 const notes=new Map();
 // Notify only on transitions between zero and one or more drafts.
 // A different project can still own text when the visible box is empty.
 function remove(key){
   if(!notes.delete(key))return false;
   if(!notes.size)onPending(false);
   return true;
 }
 let last=null;
 return {
   keep(owner,text){
     if(!owner?.key)return null;
     if(owner.ordinary)last=owner;
     if(!text){remove(owner.key);return null}
     // A route change can save the same text again while the workspace
     // responds. Keep the receipt stable, but replace it after any edit.
     const old=notes.get(owner.key);
     if(old?.text===text)return old;
     const ticket=Object.freeze({owner,text});
     const first=notes.size===0;
     notes.set(owner.key,ticket);
     if(first)onPending(true);
     return ticket;
   },
   read(owner){return owner?.key?notes.get(owner.key)?.text??'':''},
   complete(ticket){
     const key=ticket?.owner?.key;
     return !!key&&notes.get(key)===ticket&&remove(key);
   },
   unavailable(projects){
     return [...notes.values()].filter(item=>!currentOwner(item.owner,projects));
   },
   clear(owner){if(owner?.key)remove(owner.key)},
   previous(projects){
     if(!last?.id||!currentOwner(last,projects))return null;
     return record(projects,last.id).status==='active'?last.id:null;
   }
 };
}
