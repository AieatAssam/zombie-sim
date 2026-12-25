/**
 * npm run balance -- [seeds] [level] [rows] [plague]
 * Plays whole nights without graphics and compares what each tool is worth.
 * rows: names to play, such as siren,every. plague: play the infection's side against the computer commander.
 */
import { fork } from 'node:child_process';
import { Sim, GAME_LENGTH, type Command, type Level, type ToolId } from '../src/sim/sim';
import { Commander } from '../src/sim/commander';
import { PlagueBot } from './plague-bot';

type Job = { name: string; without: ToolId[]; play: boolean; seed: number };
type Night = { name: string; seed: number; won: boolean; share: number; end: number; peak: number; cured: number; flown: number; ms: number; used: Record<string, number> };
const args = process.argv.slice(2), plague = args.includes('plague');
const [count = '12', level = 'hard', only] = args.filter((a) => a !== 'plague') as [string?, Level?, string?];
const seeds = Number(count);
const tools: ToolId[] = plague ? ['infect', 'howl', 'runners', 'brute', 'screamer', 'blackout'] : ['rifle', 'flame', 'medic', 'barricade', 'siren', 'strike', 'evac'];
const rows = [{ name: plague ? 'doing nothing' : 'nobody in charge', without: [] as ToolId[], play: false }, { name: 'every tool', without: [] as ToolId[], play: true }, ...tools.map((t) => ({ name: `without ${t}`, without: [t], play: true }))]
  .filter((j) => !only || only.split(',').some((o) => j.name.includes(o)));

function play(j: Job): Night {
  const sim = new Sim({ seed: j.seed, level, side: plague ? 'plague' : 'command' });
  const used: Record<string, number> = {};
  const give = (c: Command): void => { if (!sim.problem((c.t === 'squad' ? c.type : c.t) as ToolId, 'x' in c ? c.x : 0, 'z' in c ? c.z : 0) && c.t !== 'move' && c.t !== 'removeEvac') { const k = c.t === 'squad' ? c.type : c.t; used[k] = (used[k] ?? 0) + 1; } sim.asCommander(c); };
  const boss = plague || j.play ? new Commander(sim, new Set(plague ? [] : j.without), give) : null;
  const bot = plague && j.play ? new PlagueBot(sim, new Set(j.without)) : null;
  if (bot) { const send = sim.send.bind(sim); sim.send = (c) => { used[c.t] = (used[c.t] ?? 0) + 1; send(c); }; }
  const t0 = process.cpuUsage();
  while (!sim.over && sim.time < GAME_LENGTH + 5) { boss?.update(); bot?.update(); sim.step(); sim.fx.length = 0; }
  const cpu = process.cpuUsage(t0), r = sim.over!, n = sim.count;
  return { name: j.name, seed: j.seed, won: r.won, share: r.share, end: sim.time, peak: n.peak, cured: n.cured, flown: n.evacuated, ms: (cpu.user + cpu.system) / 1000 / sim.tick, used };
}

function row(name: string, l: Night[]): string {
  const f = (k: (n: Night) => number, d = 0): string => (l.reduce((s, n) => s + k(n), 0) / l.length).toFixed(d).padStart(4);
  return `${name.padEnd(18)} saved ${f((n) => n.share * 100)}%  won ${l.filter((n) => n.won).length}/${l.length}  ends ${f((n) => n.end)}s  peak ${f((n) => n.peak)}  cured ${f((n) => n.cured)}  flown ${f((n) => n.flown)}  step ${f((n) => n.ms, 2)}ms  [${l.map((n) => Math.round(n.share * 100)).join(' ')}]`;
}

if (process.send) process.on('message', (j: Job) => { process.send!(play(j)); });
else {
  const jobs: Job[] = Array.from({ length: seeds }, (_, s) => rows.map((r) => ({ ...r, seed: (s + 1) * 101 }))).flat();
  const done: Night[] = []; let at = 0;
  await Promise.all(Array.from({ length: Math.min(3, jobs.length) }, async () => {
    const c = fork(process.argv[1], args, { execArgv: process.execArgv });
    while (at < jobs.length) {
      const j = jobs[at++], n = await new Promise<Night>((res, rej) => { c.once('message', (m) => res(m as Night)); c.once('exit', () => rej(new Error('a worker stopped'))); c.send(j); });
      c.removeAllListeners('exit'); done.push(n);
      console.log(`  ${n.name}, city ${n.seed}: ${n.won ? 'won' : 'lost'}, ${Math.round(n.share * 100)}% saved, ${n.end.toFixed(0)} s, ${Object.entries(n.used).map(([k, v]) => `${k} ${v}`).join(' ')}`);
    }
    c.disconnect();
  }));
  console.log(`\n${plague ? 'Outbreak side' : 'City side'}, ${level}, ${seeds} cities`);
  for (const r of rows) console.log(row(r.name, done.filter((n) => n.name === r.name).sort((a, b) => a.seed - b.seed)));
}
