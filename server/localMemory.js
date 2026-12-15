// Keep other apps' model names and identifiers out of the conversation.
// Ollama's /ps reports sizes for loaded models. This is a point-in-time
// total across Ollama. It is not peak system RAM or a cost per request.
// https://docs.ollama.com/api/ps
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const maxLoaded=128;
const positive=n=>Number.isSafeInteger(n)&&n>0;
export function memoryReading(value){
  if(!object(value)||!Number.isInteger(value.count)||value.count<0||value.count>maxLoaded||
     (value.count===0?value.bytes!==0:!positive(value.bytes)))return null;
  return {count:value.count,bytes:value.bytes};
}
export function summarizeLoaded(value) {
  const rows=value?.models;
  if(!object(value)||Object.hasOwn(value,'error')||!Array.isArray(rows)||rows.length>maxLoaded)return null;
  let bytes=0;
  const names=new Set();
  for(const row of rows){
    if(!object(row)||!positive(row.size))return null;
    const name=row.name??row.model;
    if(typeof name!=='string'||!name.trim()||name.length>512||
       (row.model!==undefined&&row.model!==name)||names.has(name))return null;
    names.add(name);
    // size_vram describes GPU memory. Adding it to size would double count.
    bytes+=row.size;
    if(!Number.isSafeInteger(bytes))return null;
  }
  return {count:rows.length,bytes};
}
export function memoryRecord(pair) {
  if(!object(pair))return null;
  return {before:memoryReading(pair.before),after:memoryReading(pair.after)};
}
