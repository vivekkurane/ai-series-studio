// Read-only hardware detection and a verdict on local image-generation options. It never installs or downloads anything.
//   node scripts/hardware.mjs          readable report
//   node scripts/hardware.mjs --json   the same as JSON
import os from "node:os";
import { execFileSync } from "node:child_process";
import { statfsSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const run = (cmd, args, ms = 8000) => {
  try { return execFileSync(cmd, args, { encoding: "utf8", timeout: ms, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }); } catch { return null; }
};
const GiB = 1024 ** 3;
const round1 = (n) => Math.round(n * 10) / 10;

export function detectHardware({ path = process.cwd(), probe = {} } = {}) {
  // Every probe can be replaced in tests, so suitability logic is testable without the real machine.
  const smi = probe.nvidiaSmi !== undefined ? probe.nvidiaSmi : run("nvidia-smi", ["--query-gpu=name,memory.total,memory.used,driver_version", "--format=csv,noheader,nounits"]);
  const smiFull = probe.nvidiaSmiFull !== undefined ? probe.nvidiaSmiFull : (smi ? run("nvidia-smi", []) : null);
  const nvcc = probe.nvcc !== undefined ? probe.nvcc : run("nvcc", ["--version"]);
  const wmi = probe.adapters !== undefined ? probe.adapters
    : process.platform === "win32" ? run("powershell", ["-NoProfile", "-Command", "Get-CimInstance Win32_VideoController | Select-Object Name,DriverVersion | ConvertTo-Json -Compress"]) : null;

  const nvidia = (smi || "").trim().split(/\r?\n/).filter(Boolean).map((line) => {
    const [name, total, used, driver] = line.split(",").map((x) => x.trim());
    return { name, vramMB: +total || 0, vramUsedMB: +used || 0, driver };
  });
  let adapters = [];
  try { const j = JSON.parse(wmi || "[]"); adapters = (Array.isArray(j) ? j : [j]).map((a) => ({ name: a.Name, driver: a.DriverVersion })); } catch { /* not Windows or no PowerShell */ }
  const cudaMatch = /CUDA Version:\s*([\d.]+)/.exec(smiFull || "") || /release\s+([\d.]+)/.exec(nvcc || "");

  let diskFreeGB = null;
  try { const s = statfsSync(path); diskFreeGB = round1((s.bavail * s.bsize) / GiB); } catch { /* unsupported */ }

  const first = nvidia[0];
  const other = adapters.find((a) => !/microsoft basic/i.test(a.name || "")) || adapters[0];
  return {
    detectedAt: new Date().toISOString(), platform: process.platform,
    cpu: os.cpus()[0]?.model?.trim() || "unknown", cores: os.cpus().length,
    ramTotalGB: round1(os.totalmem() / GiB), ramFreeGB: round1(os.freemem() / GiB), diskFreeGB,
    gpu: first
      ? { nvidia: true, name: first.name, vramMB: first.vramMB, vramUsedMB: first.vramUsedMB, driver: first.driver, cuda: cudaMatch?.[1] || null }
      : { nvidia: false, name: other?.name || "unknown", vramMB: null, driver: other?.driver || null, cuda: null, note: "no NVIDIA GPU detected (no nvidia-smi); an integrated GPU has no dedicated VRAM" },
    adapters,
  };
}

// Live GPU memory use, only where nvidia-smi exists. Null elsewhere.
export function gpuMemoryUsage(probe) {
  const out = probe !== undefined ? probe : run("nvidia-smi", ["--query-gpu=memory.used,memory.total", "--format=csv,noheader,nounits"], 4000);
  if (!out) return null;
  const [used, total] = out.trim().split(/\r?\n/)[0].split(",").map((x) => +x.trim());
  return Number.isFinite(used) && total ? { usedMB: used, totalMB: total, freeMB: total - used } : null;
}

// Approximate public figures for common model families, to judge suitability. They are estimates, not benchmarks.
export const LOCAL_OPTIONS = [
  { id: "sd-turbo", name: "SD-Turbo / SDXL-Turbo (1 to 4 steps)", minVramGB: 4, minRamGB: 8, diskGB: 4, nativeSize: "512x512 to 1024x1024", styles: ["realistic", "anime"], references: "IP-Adapter adds about 1 to 2 GB VRAM", cpuOnly: false },
  { id: "sd15", name: "Stable Diffusion 1.5 and anime fine-tunes", minVramGB: 4, minRamGB: 8, diskGB: 4, nativeSize: "512x768 (upscale to 1080x1920)", styles: ["realistic", "anime"], references: "IP-Adapter or ControlNet, about 1 to 2 GB extra", cpuOnly: false },
  { id: "sdxl", name: "SDXL, Animagine XL, Juggernaut XL", minVramGB: 8, minRamGB: 16, diskGB: 8, nativeSize: "832x1216", styles: ["realistic", "anime"], references: "IP-Adapter, about 2 GB extra", cpuOnly: false },
  { id: "flux-schnell", name: "FLUX.1-schnell (quantised)", minVramGB: 10, minRamGB: 16, diskGB: 14, nativeSize: "up to 1024x1536", styles: ["realistic"], references: "limited", cpuOnly: false },
  { id: "sdcpp", name: "stable-diffusion.cpp or OpenVINO on CPU (SD 1.5 class)", minVramGB: 0, minRamGB: 8, diskGB: 3, nativeSize: "512x512 to 512x768", styles: ["realistic", "anime"], references: "none (prompt only)", cpuOnly: true, speed: "slow: often a minute or more per image on a laptop CPU" },
];

export function assessLocalModels(hw) {
  const vramGB = hw.gpu.nvidia ? (hw.gpu.vramMB || 0) / 1024 : 0;
  return LOCAL_OPTIONS.map((o) => {
    const reasons = [];
    let verdict;
    if (hw.diskFreeGB !== null && hw.diskFreeGB < o.diskGB * 1.5) reasons.push(`needs about ${o.diskGB} GB of disk, ${hw.diskFreeGB} GB free`);
    if (o.cpuOnly) {
      if (hw.ramTotalGB < o.minRamGB) reasons.push(`needs ${o.minRamGB} GB RAM, ${hw.ramTotalGB} GB installed`);
      verdict = reasons.length ? "no" : "possible-slow";
      if (!reasons.length && hw.ramFreeGB < o.minRamGB / 2) reasons.push(`only ${hw.ramFreeGB} GB RAM is free right now: close other programs first`);
    } else if (!hw.gpu.nvidia) {
      verdict = "no"; reasons.push("no NVIDIA GPU detected, and an integrated GPU cannot run this model well");
    } else if (hw.ramTotalGB < o.minRamGB) {
      verdict = "no"; reasons.push(`needs ${o.minRamGB} GB RAM, ${hw.ramTotalGB} GB installed`);
    } else if (vramGB >= o.minVramGB && !reasons.length) {
      verdict = "suitable";
    } else if (vramGB >= o.minVramGB * 0.75 && !reasons.length) {
      verdict = "marginal"; reasons.push(`${round1(vramGB)} GB VRAM is below the ${o.minVramGB} GB recommended: needs offloading and will be slower`);
    } else {
      verdict = "no"; if (vramGB < o.minVramGB) reasons.push(`needs about ${o.minVramGB} GB VRAM, ${round1(vramGB)} GB found`);
      if (hw.ramTotalGB < o.minRamGB) reasons.push(`needs ${o.minRamGB} GB RAM, ${hw.ramTotalGB} GB installed`);
    }
    return { ...o, verdict, reasons };
  });
}

// Is a GPU-class local model realistic? CPU-only options are possible but never counted as "suitable".
export function localSuitability(hw) {
  const options = assessLocalModels(hw);
  const gpuOk = options.filter((o) => !o.cpuOnly && (o.verdict === "suitable" || o.verdict === "marginal"));
  const best = gpuOk.sort((a, b) => (a.verdict === "suitable" ? 0 : 1) - (b.verdict === "suitable" ? 0 : 1) || b.minVramGB - a.minVramGB)[0] || null;
  const cpu = options.find((o) => o.cpuOnly && o.verdict === "possible-slow") || null;
  return {
    suitable: !!best, best, cpuFallback: cpu,
    summary: best ? `GPU generation is realistic: ${best.name}` : cpu ? "No suitable GPU. CPU-only generation is possible but slow." : "Local image generation is not realistic on this machine.",
  };
}

export function formatReport(hw, options = assessLocalModels(hw)) {
  const L = [];
  L.push(`CPU: ${hw.cpu} (${hw.cores} cores)`);
  L.push(`GPU: ${hw.gpu.name}${hw.gpu.nvidia ? `, ${round1(hw.gpu.vramMB / 1024)} GB VRAM, driver ${hw.gpu.driver}, CUDA ${hw.gpu.cuda || "not found"}` : ` (${hw.gpu.note})`}`);
  L.push(`RAM: ${hw.ramTotalGB} GB total, ${hw.ramFreeGB} GB free now`);
  L.push(`Disk: ${hw.diskFreeGB ?? "unknown"} GB free`);
  L.push("", "Local model options (estimates; nothing is downloaded):");
  for (const o of options) L.push(`  [${o.verdict.padEnd(13)}] ${o.name}: ${o.minVramGB ? o.minVramGB + " GB VRAM, " : ""}${o.minRamGB} GB RAM, about ${o.diskGB} GB disk${o.reasons.length ? "\n                   " + o.reasons.join("; ") : ""}`);
  L.push("", localSuitability(hw).summary);
  return L.join("\n");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1].replace(/\//g, "\\") || process.argv[1]?.endsWith("hardware.mjs")) {
  const hw = detectHardware({ path: dirname(fileURLToPath(import.meta.url)) });
  console.log(process.argv.includes("--json") ? JSON.stringify({ hardware: hw, options: assessLocalModels(hw), suitability: localSuitability(hw) }, null, 2) : formatReport(hw));
}
