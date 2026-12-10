// Server health for administrators: sampled every 2 s by the server itself and kept for 15 minutes,
// so the Server status page shows history and several viewers do not disturb each other's figures.
import fs from 'node:fs';
import os from 'node:os';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { liveStats } from './game/manager.js';

export const SAMPLE_INTERVAL_MS = 2000;
const HISTORY = (15 * 60 * 1000) / SAMPLE_INTERVAL_MS; // 15 minutes

const loop = monitorEventLoopDelay({ resolution: 2 });
loop.enable();
let lastCpu = process.cpuUsage();
let lastTime = process.hrtime.bigint();
const samples = [];

const mb = (n) => Math.round((n / 1024 / 1024) * 10) / 10;
const ms = (ns) => Math.round((ns / 1e6) * 10) / 10;

/** Memory limit of the container (cgroup v2 or v1), or null when unlimited / unknown. */
function readMemoryLimit() {
  for (const file of ['/sys/fs/cgroup/memory.max', '/sys/fs/cgroup/memory/memory.limit_in_bytes']) {
    try {
      const raw = fs.readFileSync(file, 'utf8').trim();
      const n = Number(raw);
      // "max" or absurdly large values mean: no limit
      if (raw !== 'max' && Number.isFinite(n) && n > 0 && n < os.totalmem() * 2) return mb(n);
    } catch { /* not available */ }
  }
  return null;
}
const memoryLimitMB = readMemoryLimit();

function takeSample() {
  const now = process.hrtime.bigint();
  const cpu = process.cpuUsage(lastCpu);
  const elapsedUs = Number(now - lastTime) / 1000;
  lastCpu = process.cpuUsage();
  lastTime = now;
  const mem = process.memoryUsage();
  const sample = {
    t: Date.now(),
    cpuPercent: elapsedUs > 0 ? Math.round(((cpu.user + cpu.system) / elapsedUs) * 1000) / 10 : 0, // of one core
    memory: { rssMB: mb(mem.rss), heapUsedMB: mb(mem.heapUsed) },
    eventLoopDelayMs: { p50: ms(loop.percentile(50)), p99: ms(loop.percentile(99)), max: ms(loop.max) },
    ...liveStats(),
  };
  loop.reset();
  samples.push(sample);
  if (samples.length > HISTORY) samples.shift();
  return sample;
}

setInterval(takeSample, SAMPLE_INTERVAL_MS).unref();

/** Latest figures (shape used by tools/loadtest.mjs). */
export function serverStats(extra = {}) {
  const latest = samples[samples.length - 1] || takeSample();
  return { ...latest, uptimeS: Math.round(process.uptime()), memoryLimitMB, ...extra };
}

/** Samples newer than `since` (ms timestamp), plus static facts about the server. */
export function statusSince(since = 0) {
  if (!samples.length) takeSample();
  return {
    samples: samples.filter((s) => s.t > since),
    intervalMs: SAMPLE_INTERVAL_MS,
    memoryLimitMB,
    uptimeS: Math.round(process.uptime()),
    node: process.version,
  };
}
