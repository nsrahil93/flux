// This helper is started only by the visible Flux window. It shares the exact
// workspace launcher, without asking it to open a browser or install anything.
import fs from 'node:fs';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {launch} from './start.mjs';

export function controlFolder(folder) {
  if (!folder || !path.isAbsolute(folder) || !/^Flux-ui-[A-Za-z0-9_.-]{5,80}$/.test(path.basename(folder)))
    throw new Error('Open Flux using its desktop launcher.');
  const current=fs.lstatSync(folder);
  const real=fs.realpathSync.native(folder);
  if (!current.isDirectory() || current.isSymbolicLink() ||
      path.dirname(real)!==fs.realpathSync.native(tmpdir()))
    throw new Error('Flux could not verify its temporary control folder.');
  return real;
}
export function address(url) {
  const match=/^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/$/.exec(url);
  if(!match || Number(match[1])>65535) throw new Error('Flux needs a private local address.');
  return match[1];
}
function signal(dir,file,value){
  const name=path.join(dir,file);
  fs.writeFileSync(name+'.pending',value,{encoding:'ascii',flag:'wx',mode:0o600});
  fs.renameSync(name+'.pending',name);
}
export async function desktop(folder,begin=launch){
  const dir=controlFolder(folder);
  let session,timer,closing=false;
  const stop=async()=>{
    if(closing)return;
    closing=true;
    clearInterval(timer);
    await session?.stop();
    if(fs.existsSync(dir))signal(dir,'closed','done');
  };
  try{
    session=await begin({open:null});
    const port=address(session.url);
    signal(dir,'ready',port);
    return {stop,listen(onExit){
      timer=setInterval(()=>{
        if(!fs.existsSync(dir)||fs.existsSync(path.join(dir,'quit')))onExit();
      },300);
    }};
  }catch(err){
    await stop().catch(()=>{});
    signal(dir,'error',err.message.includes('already running')?'busy':
      err.message.includes('workspace format')?'incompatible':'failed');
    throw err;
  }
}
if(process.argv[1] && fs.realpathSync.native(process.argv[1])===fs.realpathSync.native(fileURLToPath(import.meta.url))) {
  try {
    if(process.argv.length!==4 || process.argv[2]!=='--no-open') throw new Error('Use the desktop launcher.');
    const session=await desktop(process.argv[3]);
    let closing=false;
    const quit=async()=>{
      if(closing)return;
      closing=true;
      try{await session.stop();process.exit(0)}catch{process.exit(1)}
    };
    session.listen(quit);
    for(const sig of ['SIGINT','SIGTERM','SIGHUP',...(process.platform==='win32'?['SIGBREAK']:[])])
      process.once(sig,quit);
  }catch{process.exitCode=1}
}
