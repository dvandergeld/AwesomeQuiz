// Server health figures for administrators (used by the load test tool, see tools/loadtest.mjs).
import { monitorEventLoopDelay } from 'node:perf_hooks';

const loop = monitorEventLoopDelay({ resolution: 2 });
loop.enable();
let lastCpu = process.cpuUsage();
let lastTime = process.hrtime.bigint();

const mb = (n) => Math.round((n / 1024 / 1024) * 10) / 10;
const ms = (ns) => Math.round((ns / 1e6) * 10) / 10;

/** CPU and event loop figures cover the period since the previous call. */
export function serverStats(extra = {}) {
  const now = process.hrtime.bigint();
  const cpu = process.cpuUsage(lastCpu);
  const elapsedUs = Number(now - lastTime) / 1000;
  lastCpu = process.cpuUsage();
  lastTime = now;
  const mem = process.memoryUsage();
  const stats = {
    uptimeS: Math.round(process.uptime()),
    cpuPercent: elapsedUs > 0 ? Math.round(((cpu.user + cpu.system) / elapsedUs) * 1000) / 10 : 0, // of one core
    memory: { rssMB: mb(mem.rss), heapUsedMB: mb(mem.heapUsed) },
    eventLoopDelayMs: { p50: ms(loop.percentile(50)), p99: ms(loop.percentile(99)), max: ms(loop.max) },
    ...extra,
  };
  loop.reset();
  return stats;
}
