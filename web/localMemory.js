// The capacity guard uses conservative binary units, including a reserve.
// Use the same decimal scale here as downloads and loaded-model sizes.
// Drop fractions below a tenth on both sides to keep comparisons consistent.
export function capacityLabel(value) {
  if(!Number.isFinite(value)||value<0)return 'Unknown';
  return Math.floor(value*(2**30)/1e8)/10+' GB';
}
// Presentation is numeric only. Missing readings can never be read as zero.
function reading(row) {
  const count=row?.count,n=row?.bytes;
  if(!Number.isInteger(count)||count<0||count>128||!Number.isSafeInteger(n)||
     (count===0?n!==0:n<=0))return null;
  const size=n===0?'0 B':n>=1e9?(n/1e9).toFixed(1)+' GB':
    n>=1e6?(n/1e6).toFixed(1)+' MB':n>=1000?Math.round(n/1000)+' KB':n+' B';
  return size+' · '+count+(count===1?' model':' models');
}
export function currentMemory(row) {
  const label=reading(row);
  if(!label)return 'Flux couldn’t read how much Ollama has loaded.';
  if(row.count===0)return 'Ollama reports no models loaded.';
  const [size,models]=label.split(' · ');
  return 'Ollama reports '+models+' in memory ('+size+').';
}
export function localMemoryDetails(pair){
  if(!pair||typeof pair!=='object')return '';
  const before=reading(pair.before),after=reading(pair.after);
  return '<details class="local-reading"><summary>Ollama memory'+
    (after?' · '+after.split(' · ')[0]:' · No final reading')+'</summary>'+
    '<dl><div><dt>Before</dt><dd>'+(before||'Unavailable')+'</dd></div>'+
    '<div><dt>After</dt><dd>'+(after||'Unavailable')+'</dd></div></dl>'+
    '<p>These totals include all models loaded in Ollama. Other apps can affect them. Peak use and this reply’s share are unknown. Here 1 GB means 1 billion bytes.</p></details>';
}
