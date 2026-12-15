// Step zero: read the machine with plain code, then check it against rules.json.
// No model is needed for any of this, so it works before anything is installed.
import si from 'systeminformation';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const rules = () => JSON.parse(fs.readFileSync(path.join(here, 'rules.json'), 'utf8'));

const GB = 2 ** 30;
const round = (n, d = 1) => Math.round(n * 10 ** d) / 10 ** d;
let specsCache = null;

// Do not count reserved or shared disk space as available to the user.
// systeminformation supplies size, used and available in bytes. The fit
// checks use binary units for capacity and reserve estimates.
export function driveCapacity(disk) {
  if(!disk)return null;
  const {size,used,available}=disk;
  if(!Number.isSafeInteger(size)||size<=0)return null;
  const valid=value=>Number.isSafeInteger(value)&&value>=0&&value<=size;
  const bytes=valid(used)&&valid(available)?Math.min(size-used,available):null;
  return bytes===null?null:{freeGB:Math.floor(10*bytes/GB)/10,sizeGB:round(size/GB,0)};
}

const systemDrive=disks=>disks.find(d=>/^c:/i.test(d.mount||d.fs))||disks.find(d=>d.mount==='/')||disks[0];
// Refresh just disk capacity while a download is running. Do not repeat
// the CPU, graphics and memory scan or expose volume names.
export async function systemFreeGB(){
  const drive=systemDrive(await si.fsSize());
  return driveCapacity(drive)?.freeGB??null;
}
export async function getSpecs(force = false) {
  if (specsCache && !force) return specsCache;
  const [cpu, mem, graphics, os, disks] = await Promise.all([
    si.cpu(), si.mem(), si.graphics(), si.osInfo(), si.fsSize(),
  ]);
  const ramGB = round(mem.total / GB);
  const isApple = /apple/i.test(cpu.manufacturer || '') || (os.platform === 'darwin' && os.arch === 'arm64');

  // Pick the main graphics card: the one with the most memory. Small built-in chips are skipped.
  const gpus = (graphics.controllers || []).map(g => ({
    vendor: g.vendor || '', model: g.model || 'Unknown graphics',
    vramGB: round((g.vram || 0) / 1024),
  }));
  const main = [...gpus].sort((a, b) => b.vramGB - a.vramGB)[0] || null;
  const r = rules().budget;

  let kind, budgetGB, gpuLabel, confidence;
  if (isApple) {
    kind = 'unified';
    budgetGB = round(ramGB * r.unifiedShare);
    gpuLabel = `${cpu.brand || 'Apple chip'} (shared memory)`;
    confidence = 'detected';
  } else if (main && main.vramGB >= r.minUsefulGpuGB) {
    kind = 'gpu';
    budgetGB = round(main.vramGB * r.gpuShare);
    gpuLabel = main.model;
    confidence = main.vramGB > 0 ? 'detected' : 'estimated';
  } else {
    kind = 'cpu';
    budgetGB = round(ramGB * r.cpuOnlyShare);
    gpuLabel = main ? `${main.model} (too little memory for AI)` : 'No graphics card found';
    confidence = main ? 'detected' : 'unavailable';
  }

  const sysDisk = systemDrive(disks);
  specsCache = {
    cpu: { name: `${cpu.manufacturer} ${cpu.brand}`.trim(), cores: cpu.physicalCores, threads: cpu.cores, ghz: cpu.speed },
    ramGB,
    gpu: main ? { ...main, label: gpuLabel } : { label: gpuLabel, vramGB: 0 },
    gpus,
    kind,
    budgetGB,
    confidence,
    os: { name: os.distro || os.platform, platform: os.platform, arch: os.arch },
    disk: driveCapacity(sysDisk),
  };
  return specsCache;
}

// On Windows many cards (AMD especially) don't report usage to systeminformation.
// One long-running PowerShell reads the Windows GPU counters every couple of seconds instead.
let winGpu = null;
function startWinGpuSampler() {
  if (process.platform !== 'win32' || winGpu) return;
  winGpu = { usedBytes: null, load: null };
  const script = "$ErrorActionPreference='SilentlyContinue'; while($true){ $m=(Get-Counter '\\GPU Adapter Memory(*)\\Dedicated Usage').CounterSamples | Measure-Object CookedValue -Maximum; $u=(Get-Counter '\\GPU Engine(*engtype_3D)\\Utilization Percentage').CounterSamples | Measure-Object CookedValue -Sum; [Console]::Out.WriteLine(('{0} {1}' -f [math]::Round($m.Maximum), [math]::Round($u.Sum))); Start-Sleep -Seconds 2 }";
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  let buf = '';
  child.stdout.on('data', d => {
    buf += d.toString();
    const lines = buf.split(/\r?\n/);
    buf = lines.pop();
    const last = lines.filter(Boolean).pop();
    if (!last) return;
    const [bytes, load] = last.trim().split(/\s+/).map(Number);
    if (Number.isFinite(bytes)) winGpu.usedBytes = bytes;
    if (Number.isFinite(load)) winGpu.load = Math.min(100, load);
  });
  child.on('exit', () => { winGpu = null; });
  const stop = () => { try { child.kill(); } catch { /* already gone */ } };
  process.on('exit', stop);
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(sig, () => { stop(); process.exit(0); });
}

export async function getLive() {
  startWinGpuSampler();
  const [load, mem, graphics, temp] = await Promise.all([
    si.currentLoad(), si.mem(), si.graphics(), si.cpuTemperature().catch(() => ({})),
  ]);
  const main = [...(graphics.controllers || [])].sort((a, b) => (b.vram || 0) - (a.vram || 0))[0] || {};
  return {
    cpu: round(load.currentLoad, 0),
    ramUsedGB: round((mem.total - mem.available) / GB),
    ramGB: round(mem.total / GB),
    gpu: main.utilizationGpu ?? winGpu?.load ?? null,
    vramUsedGB: main.memoryUsed != null ? round(main.memoryUsed / 1024) : winGpu?.usedBytes != null ? round(winGpu.usedBytes / GB) : null,
    vramGB: main.vram ? round(main.vram / 1024) : null,
    tempC: temp.main ?? null,
    at: Date.now(),
  };
}

// How a model of a given download size fits this machine.
export function fit(sizeGB, specs, {roundUp=false}={}) {
  const r = rules().budget;
  const need = sizeGB * (1 + r.contextShare) + r.overheadGB;
  // A displayed tenth must never round an ineligible model into the live budget.
  const needGB = roundUp ? Math.ceil(need * 10) / 10 : round(need);
  const spill = specs.kind === 'gpu' ? specs.ramGB * r.spillShare : 0;
  if (need <= specs.budgetGB) {
    return { level: 'great', label: specs.kind === 'cpu' ? 'Runs (on processor)' : 'Runs fully on your graphics', needGB };
  }
  if (need <= specs.budgetGB + spill) {
    return { level: 'ok', label: 'Runs, but part of it on the processor (slower)', needGB };
  }
  return { level: 'no', label: 'Too big for this machine', needGB };
}

export function tierFor(specs) {
  const tiers = rules().tiers;
  return [...tiers].reverse().find(t => specs.budgetGB >= t.minGB) || tiers[0];
}

// The recommendation: tier, a main model, a model per chosen use, and why.
export function recommend(specs, uses = []) {
  const R = rules();
  const tier = tierFor(specs);
  const sized = R.catalog.map(m => ({ ...m, fit: fit(m.sizeGB, specs) }));
  const runnable = sized.filter(m => m.fit.level === 'great');
  const biggest = list => [...list].sort((a, b) => b.sizeGB - a.sizeGB)[0];

  const allRounders = runnable.filter(m => m.good.includes('chat') && m.good.includes('projects'));
  const main = biggest(allRounders) || biggest(runnable) || sized.sort((a, b) => a.sizeGB - b.sizeGB)[0];

  const perUse = (uses.length ? uses : ['projects']).map(u => {
    const pick = biggest(runnable.filter(m => m.good.includes(u))) || main;
    const use = R.useCases.find(x => x.id === u);
    return { use: u, label: use ? use.label : u, model: pick };
  });

  const why = [];
  if (specs.kind === 'gpu') why.push(`Your ${specs.gpu.model} has ${specs.gpu.vramGB} GB of graphics memory. About ${specs.budgetGB} GB of that is safe to use for AI.`);
  if (specs.kind === 'unified') why.push(`Your Mac shares ${specs.ramGB} GB of memory between everything. About ${specs.budgetGB} GB is safe to give to AI.`);
  if (specs.kind === 'cpu') why.push(`No graphics card with enough memory was found, so AI runs on the processor using about ${specs.budgetGB} GB of your ${specs.ramGB} GB of memory. It works, just slower.`);
  why.push(`That puts you in the ${tier.name} tier: ${tier.summary}`);
  why.push(`${main.name} is the biggest all-rounder that fits fully, so it is your main brain.`);
  if (specs.disk && specs.disk.freeGB < main.sizeGB + 5) why.push(`Heads up: only ${specs.disk.freeGB} GB free on your main drive.`);

  return { tier, main, perUse, catalog: sized, embed: { ...R.embedModel, fit: fit(R.embedModel.sizeGB, specs) }, why };
}
