// Select only native executables on Windows. Never pass a prompt to a shell,
// current-directory lookup, npm wrapper, network share or project-local install.
import {statSync} from 'node:fs';
import {homedir,userInfo,tmpdir} from 'node:os';
import path from 'node:path';

function regularFile(file){
  try{return statSync(file).isFile()}catch{return false}
}
const win=path.win32;
function localDir(value) {
  if(typeof value!=='string')return null;
  const dir=value.trim().replace(/^"([^"]+)"$/,'$1').replaceAll('/','\\');
  if(!/^[a-z]:\\[^\\]/i.test(dir)||/[\x00-\x1f"%;<>|?*:]/.test(dir.slice(2))||dir.split('\\').some(s=>s==='..'||s==='.'||/[ .]$/.test(s)))return null;
  return win.normalize(dir);
}
export function providerCommand(provider,{
  platform=process.platform,arch=process.arch,home=homedir(),username=userInfo().username,
  temp=tmpdir(),source=process.env,isFile=regularFile,cwd=process.cwd()
}={}){
  if(!['codex','claude'].includes(provider))throw new Error('Unknown provider.');
  const base={USER:username,HOME:home,LANG:'en_US.UTF-8',TMPDIR:temp};
  if(platform!=='win32'){
    // Preserve the existing Mac install order and provider-specific PATH.
    const userBin=path.posix.join(home,'.local/bin');
    const dirs=provider==='claude'?[userBin]:['/opt/homebrew/bin','/usr/local/bin',userBin];
    const binary=dirs.map(dir=>path.posix.join(dir,provider)).find(isFile);
    const PATH='/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin'+(provider==='claude'?':/usr/sbin:/sbin':'');
    return {binary,env:{...base,PATH}};
  }
  home=localDir(home);
  if(!home)throw new Error('A local Windows user profile is needed.');
  const osRoot=localDir(source.SystemRoot)||'C:\\Windows';
  const local=localDir(source.LOCALAPPDATA)||win.join(home,'AppData','Local');
  const roaming=localDir(source.APPDATA)||win.join(home,'AppData','Roaming');
  const tmp=localDir(temp)||win.join(local,'Temp');
  const program=localDir(source.ProgramW6432)||localDir(source.ProgramFiles)||'C:\\Program Files';
  const system32=win.join(osRoot,'System32');
  const git=[win.join(program,'Git'),win.join(local,'Programs','Git')].find(g=>isFile(win.join(g,'bin','bash.exe')));
  const env={...base,HOME:home,USERPROFILE:home,USERNAME:username,LOCALAPPDATA:local,APPDATA:roaming,SystemRoot:osRoot,
    WINDIR:osRoot,TMP:tmp,TEMP:tmp,TMPDIR:tmp,PATH:[system32,osRoot,...(git?[win.join(git,'cmd'),win.join(git,'bin')]:[])].join(';')};
  if(git&&provider==='claude')env.CLAUDE_CODE_GIT_BASH_PATH=win.join(git,'bin','bash.exe');
  const dirs=[win.join(home,'.local','bin'),win.join(local,'Microsoft','WinGet','Links'),win.join(roaming,'npm'),win.join(program,'nodejs')];
  const unsafe=[cwd,tmp,win.join(home,'Downloads'),win.join(home,'Desktop')].map(localDir).filter(Boolean);
  for(const entry of (source.PATH||source.Path||'').split(';')){
    const dir=localDir(entry);
    if(!dir||unsafe.some(root=>{const rel=win.relative(root,dir);return rel===''||(!win.isAbsolute(rel)&&!rel.startsWith('..\\')&&rel!=='..')}))continue;
    if(!/(?:^|\\)node_modules(?:\\|$)/i.test(dir))dirs.push(dir);
  }
  const target={x64:'x86_64-pc-windows-msvc',arm64:'aarch64-pc-windows-msvc'}[arch];
  for(const dir of new Set(dirs)){
    const candidates=[win.join(dir,provider+'.exe')];
    if(provider==='codex'&&target){
      const openai=win.join(dir,'node_modules','@openai');
      const codex=win.join(openai,'codex');
      const pack='codex-win32-'+arch;
      for(const root of [win.join(codex,'node_modules','@openai',pack),win.join(openai,pack),codex]){
        for(const child of ['bin','codex'])candidates.push(win.join(root,'vendor',target,child,'codex.exe'));
      }
    }
    const binary=candidates.find(isFile);
    if(binary)return {binary,env};
  }
  return {binary:undefined,env};
}
