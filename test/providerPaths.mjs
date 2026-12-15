import test from 'node:test';
import assert from 'node:assert/strict';
import {providerCommand} from '../server/providerPaths.js';

const home='C:\\Users\\Tester One';
const options={platform:'win32',home,temp:home+'\\AppData\\Local\\Temp',username:'Tester One',arch:'x64',cwd:'D:\\Flux\\Workspace'};
function lookup(name,files,env={},config={}){
  return providerCommand(name,{...options,...config,source:env,isFile:p=>files.includes(p)});
}
test('Native user install, spaces, Git Bash and a restricted Windows environment',()=>{
  const claude=home+'\\.local\\bin\\claude.exe';
  const bash='C:\\Program Files\\Git\\bin\\bash.exe';
  const {binary,env}=lookup('claude',[claude,bash,'D:\\bin\\claude.exe'],{PATH:'D:\\bin',OPENAI_API_KEY:'example',ANTHROPIC_API_KEY:'example',NODE_OPTIONS:'example',CLAUDE_CODE_GIT_BASH_PATH:'example',CLAUDE_CODE_OAUTH_TOKEN:'example',CODEX_HOME:'example',HTTP_PROXY:'example'});
  assert.equal(binary,claude);assert.equal(env.CLAUDE_CODE_GIT_BASH_PATH,bash);
  assert.equal(env.USERPROFILE,home);assert.equal(env.SystemRoot,'C:\\Windows');
  assert.equal(env.TEMP,options.temp);assert.equal(env.APPDATA,home+'\\AppData\\Roaming');
  assert.doesNotMatch(JSON.stringify(env),/example|D:\\\\bin/);
});
test('npm native vendor locations support nested, flat and legacy directories on Windows x64 and ARM64',()=>{
  for(const [arch,triple] of [['x64','x86_64'],['arm64','aarch64']]){
    const folder=home+'\\AppData\\Roaming\\npm\\node_modules\\@openai\\';
    for(const sub of ['codex\\node_modules\\@openai\\codex-win32-'+arch,'codex-win32-'+arch,'codex']){
      for(const child of ['bin','codex']){
        const file=folder+sub+'\\vendor\\'+triple+'-pc-windows-msvc\\'+child+'\\codex.exe';
        assert.equal(lookup('codex',[file],{},{arch}).binary,file);
      }
    }
  }
});
test('Only fully qualified native providers from suitable PATH directories can run',()=>{
  const valid='E:\\Utilities\\Command Line\\codex.exe';
  const unsafe=['.','..','bin','C:bin','\\\\share\\bin','D:\\Flux\\Workspace','D:\\Flux\\Workspace\\nested','D:\\project\\node_modules\\.bin',home+'\\Downloads',home+'\\Desktop',options.temp];
  const source={Path:unsafe.join(';')+';"E:\\Utilities\\Command Line"'};
  const files=[...unsafe.map(dir=>dir+'\\codex.exe'),'E:\\Utilities\\Command Line\\codex.cmd','E:\\Utilities\\Command Line\\codex.ps1'];
  assert.equal(lookup('codex',files,source).binary,undefined);
  assert.equal(lookup('codex',[...files,valid],source).binary,valid);
  assert.throws(()=>lookup('unlisted',[],source),/Unknown provider/);
});
test('POSIX fixtures still accept standard binary paths without requiring an installation',()=>{
  for(const [tool,file] of [['claude','/home/test/.local/bin/claude'],['codex','/opt/homebrew/bin/codex']]){
    const {binary,env}=lookup(tool,[file],{NODE_OPTIONS:'example'},{platform:'linux',home:'/home/test',temp:'/tmp'});
    assert.equal(binary,file);assert.equal(env.NODE_OPTIONS,undefined);
  }
});
