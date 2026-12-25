/** npm run balance -- [seeds] [level]   plays whole nights without graphics and compares what each tool is worth */
import { availableParallelism } from 'node:os';
import { fork } from 'node:child_process';
import { Sim, GAME_LENGTH, type Level, type ToolId } from '../src/sim/sim';
import { Commander } from '../src/sim/commander';

type Job = { name: string; without: string[]; play: boolean };
const seeds = Number(process.argv[2] ?? 12), level = (process.argv[3] ?? 'hard') as Level;
const only = process.argv[4];
const all: Job[] = [{ name: 'nobody in charge', without: [], play: false }, { name: 'every tool', without: [], play: true },
  ...['rifle', 'flame', 'medic', 'barricade', 'siren', 'strike', 'evac'].map((t) => ({ name: `without ${t}`, without: [t], play: true }))];
const jobs = only ? all.filter((j) => only.split(',').some((o) => j.name.includes(o))) : all;

function run(j: Job): string {
  let share = 0, won = 0, end = 0, ms = 0, peak = 0, cured = 0, evac = 0; const each: number[] = [];
  for (let s = 1; s <= seeds; s++) {
    const sim = new Sim({ seed: s * 101, level });
    const boss = new Commander(sim, new Set(j.without as ToolId[]));
    const t0 = process.cpuUsage();
    while (!sim.over && sim.time < GAME_LENGTH + 5) { if (j.play) boss.update(); sim.step(); sim.fx.length = 0; }
    const cpu = process.cpuUsage(t0); ms += (cpu.user + cpu.system) / 1000 / sim.tick;
    share += sim.over!.share; won += +sim.over!.won; end += sim.time; peak += sim.count.peak; cured += sim.count.cured; evac += sim.count.evacuated; each.push(Math.round(sim.over!.share * 100));
  }
  const f = (n: number): string => (n / seeds).toFixed(0).padStart(4);
  return `${j.name.padEnd(20)} saved ${((share / seeds) * 100).toFixed(0).padStart(3)}%  won ${won}/${seeds}  ends ${f(end)}s  peak ${f(peak)}  cured ${f(cured)}  flown ${f(evac)}  step ${(ms / seeds).toFixed(2)}ms  [${each.join(' ')}]`;
}
if (process.send) process.on('message', (j: Job) => { process.send!(run(j)); process.exit(0); });
else {
  const out: string[] = []; let at = 0;
  await Promise.all(Array.from({ length: Math.max(1, Math.min(4, 3)) }, async () => {
    while (at < jobs.length) { const k = at++; out[k] = await new Promise((res) => { const c = fork(process.argv[1], process.argv.slice(2), { execArgv: process.execArgv }); c.on('message', (m) => { console.log(String(m)); res(String(m)); }); c.send(jobs[k]); }); }
  }));

}
