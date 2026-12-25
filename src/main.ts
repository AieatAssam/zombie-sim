import '@fontsource/overpass/latin-600.css';
import '@fontsource/overpass/latin-800.css';
import '@fontsource/overpass/latin-900.css';
import './style.css';
import { TIERS, View, type Hover, type Tier } from './render/view';
import { COST, DT, GAME_LENGTH, HOURS, Kind, Sim, type Level, type Side, type ToolId } from './sim/sim';
import { Commander } from './sim/commander';
import { Audio } from './audio';
import { ICON } from './ui/icons';
import { COMMAND_TOOLS, PLAGUE_TOOLS, TOOL, who } from './ui/text';

const $ = <T extends HTMLElement = HTMLElement>(s: string): T => document.querySelector<T>(s)!;
const query = new URLSearchParams(location.search);
const canvas = $<HTMLCanvasElement>('#view');
let touch = matchMedia('(pointer: coarse)').matches;
document.body.classList.toggle('touch', touch);

function chooseTier(): Tier {
  const asked = query.get('q') ?? localStorage.getItem('zs-tier');
  if (asked === 'low' || asked === 'mid' || asked === 'high') return TIERS[asked];
  const cores = navigator.hardwareConcurrency || 4;
  return touch ? (cores >= 6 ? TIERS.mid : TIERS.low) : cores >= 8 ? TIERS.high : TIERS.mid;
}
const view = new View(canvas, chooseTier());
const audio = new Audio();
view.calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

let sim: Sim;
let boss: Commander | null = null;
let playing = false;
let paused = false;
let speed = 1;
const anyCity = (): number => 1 + Math.floor(Math.random() * 99999);
/** a city number someone typed or linked to, or null when it is not one */
const cityNumber = (t: string | null): number | null => { const n = parseInt((t ?? '').replace(/\D/g, '').slice(0, 6), 10); return n > 0 ? n : null; };
let seed = cityNumber(query.get('city')) ?? anyCity();
let tool: ToolId | null = null;
let squad: number | null = null;
let person: number | null = null;
let driving: number | null = null;
let drivenKind = -1;
const pointer = { x: innerWidth / 2, y: innerHeight / 2, down: false };
let tapped = false;
let planted: { x: number; z: number } | null = null; // touch: where the tool will go once confirmed
let newsSeen = 0;
let finished = false; // the end screen is due or showing

// ---------- starting and stopping ----------

function level(): Level { return ($<HTMLInputElement>('#level input:checked')?.value ?? 'hard') as Level; }

/** forget every held key, finger and button, so nothing stays pressed when attention goes elsewhere */
function letGo(): void {
  keys.clear(); fingers.clear(); held = false; moved = 99; canvas.classList.remove('dragging');
  stick.x = stick.y = 0; stick.act = false; stick.id = -1; knob.style.transform = '';
}
/** a clean slate for the next city: nothing selected, held, followed or flagged */
function clear(): void {
  letGo(); clearTimeout(building);
  paused = finished = false; speed = 1; acc = 0;
  tool = squad = person = driving = zoneId = null; planted = null; tapped = false; newsSeen = 0; flashUntil = 0;
  view.rig.follow = null; view.rig.tilt = 0;
  document.body.classList.remove('driving'); canvas.classList.remove('placing'); $('#hands').hidden = true; $('#stage').hidden = true;
  for (const p of pins) p.el.remove(); pins.length = 0; $('#news').innerHTML = '';
}

function backdrop(): void {
  playing = false; clear();
  sim = new Sim({ seed, level: 'hard', side: 'watch' });
  boss = new Commander(sim);
  for (let k = 0; k < 1500; k++) { boss.update(); sim.step(); sim.fx.length = 0; }
  view.rig.jump(0, 0, 150); view.rig.dist = 96;
  view.load(sim);
  $('#where').textContent = `${sim.city.name}, population ${sim.count.start}`;
  if (document.activeElement !== $('#seed')) $<HTMLInputElement>('#seed').value = String(seed);
  $('#menu').hidden = false; $('#hud').hidden = true;
}
let building = 0;
/** a new city behind the menu, a moment later so that pressing a button straight after typing is not held up */
function rebuild(): void {
  $<HTMLInputElement>('#seed').value = String(seed); $('#where').textContent = `Building city ${seed}`;
  clearTimeout(building); building = window.setTimeout(backdrop, 200);
}

function start(side: Side): void {
  audio.wake(); clear();
  sim = new Sim({ seed, level: level(), side });
  boss = side === 'command' ? null : new Commander(sim);
  playing = true; tipLeft.clear(); tipRest = 1.5;
  history.replaceState(null, '', `${location.pathname}?city=${seed}${query.get('q') ? `&q=${query.get('q')}` : ''}`);
  view.load(sim);
  $('#menu').hidden = true; $('#hud').hidden = false;
  $('#buttons #b-lock').hidden = side !== 'command'; $('#tools').hidden = side === 'watch';
  $('#money-name').textContent = side === 'plague' ? 'biomass' : 'supplies';
  buildTools(side); buildRoad(); refreshButtons();
  const first = sim.news[0];
  view.rig.jump(first.x ?? 0, first.z ?? 0, 180); view.rig.dist = touch ? 92 : 78;
  sync(true);
}

function buildTools(side: Side): void {
  $('#signs').innerHTML = (side === 'plague' ? PLAGUE_TOOLS : COMMAND_TOOLS).map((t, i) => `<button class="tool ${t}" data-tool="${t}" aria-pressed="false" title="${TOOL[t].about}"><kbd>${i + 1}</kbd>${ICON[t]}<span class="name">${TOOL[t].name}</span><span class="cost">${COST[t]}</span></button>`).join('');
  document.querySelectorAll<HTMLButtonElement>('.tool').forEach((b) => b.addEventListener('click', () => { audio.wake(); setTool(tool === b.dataset.tool ? null : (b.dataset.tool as ToolId)); b.blur(); }));
}
function buildRoad(): void {
  document.querySelectorAll('#road .due').forEach((e) => e.remove());
  for (const s of sim.surges) { const e = document.createElement('i'); e.className = 'due'; e.style.left = `${(s.at / GAME_LENGTH) * 100}%`; $('#road').append(e); }
}

// ---------- choosing ----------

function setTool(t: ToolId | null): void {
  tool = t; planted = null; tapped = false;
  if (t) { squad = person = zoneId = null; audio.play('tap'); aimed.x = 1e9; if (touch) aimAhead(); }
  canvas.classList.toggle('placing', !!t);
  sync(true);
}
const aimed = { x: 1e9, z: 1e9 };
/** touch: until the player taps a spot, the marker waits at the nearest place that works in the middle of the screen */
function aimAhead(): void {
  if (!tool) return;
  if (tapped && planted) { const p = view.project(planted.x, 0, planted.z); if (p.ahead && p.x > 0 && p.x < innerWidth && p.y > free.top && p.y < free.bottom) return; tapped = false; }
  const g = view.ground(innerWidth / 2, (free.top + free.bottom) / 2);
  if (!g || Math.hypot(g.x - aimed.x, g.z - aimed.z) < 1) return;
  aimed.x = g.x; aimed.z = g.z; planted = g;
  const reach = view.rig.dist * 0.2;
  for (let d = 0; d <= reach; d += 2.5) for (let a = 0; a < (d ? 10 : 1); a++) { const x = g.x + Math.sin(a * 0.628) * d, z = g.z + Math.cos(a * 0.628) * d; if (!sim.problem(tool, x, z)) { planted = { x, z }; return; } }
}
function use(x: number, z: number, keep = false): void {
  if (!tool) return;
  const bad = sim.problem(tool, x, z);
  if (bad) { audio.play('no'); flash(bad); return; }
  if (tool === 'rifle' || tool === 'flame' || tool === 'medic') sim.send({ t: 'squad', type: tool, x, z }); else sim.send({ t: tool, x, z });
  audio.play('place');
  coachDid(tool);
  if (!keep) setTool(null);
  if (paused) obeyNow();
}
/** orders given while paused show up straight away */
function obeyNow(): void { sim.step(); }

let flashText = '', flashUntil = 0;
function flash(t: string): void { flashText = t; flashUntil = performance.now() + 1600; sync(true); }

function selectAt(px: number, py: number, order: boolean): void {
  const i = view.pick(sim, px, py, touch ? 34 : 24), g = view.ground(px, py);
  if (i >= 0 && !order) {
    if (sim.kind[i] === Kind.Sol && sim.squad[i] && sim.side === 'command') { squad = sim.squad[i]; person = sim.uid[i]; zoneId = null; audio.play('tap'); sync(true); return; }
    // with a squad in hand, a click in a crowd is still an order
    if (squad === null) { person = sim.uid[i]; zoneId = null; audio.play('tap'); sync(true); return; }
  }
  if (squad !== null && g) {
    sim.send({ t: 'move', squad, x: g.x, z: g.z }); audio.play('tap'); coachDid('move');
    if (paused) obeyNow();
    return;
  }
  if (g) {
    const s = sim.side === 'command' ? sim.squads.find((q) => Math.hypot(q.x - g.x, q.z - g.z) < 4) : undefined;
    if (s) { squad = s.id; person = zoneId = null; audio.play('tap'); sync(true); return; }
    const zone = sim.side === 'command' ? sim.evacs.find((e) => Math.hypot(e.x - g.x, e.z - g.z) < 6.5) : undefined;
    zoneId = zone?.id ?? null;
  }
  person = null; sync(true);
}
let zoneId: number | null = null;

function drive(uid: number | null): void {
  const i = uid === null ? -1 : sim.indexOf(uid);
  if (uid !== null && !(i >= 0)) { flash('They are gone.'); return; }
  letGo();
  driving = uid; tool = null; squad = null; zoneId = null; planted = null; tapped = false;
  document.body.classList.toggle('driving', uid !== null); $('#hands').hidden = $('#stage').hidden = uid === null; canvas.classList.remove('placing');
  if (uid === null) { view.rig.follow = null; view.rig.dist = 70; view.rig.tilt = 0; sim.send({ t: 'release' }); person = null; } else {
    person = uid; drivenKind = -1; view.rig.follow = { x: sim.x[i], z: sim.z[i] }; view.rig.dist = 24; view.rig.tilt = -0.02; audio.play('good');
  }
  sync(true);
}
/** step into whoever is selected: the person, or the first of the squad */
function driveChosen(): void {
  if (person !== null && sim.indexOf(person) >= 0) { drive(person); return; }
  const first = sim.squads.find((q) => q.id === squad)?.members[0];
  if (first !== undefined) drive(sim.uid[first]);
}

// ---------- pointer, touch and keys ----------

const fingers = new Map<number, { x: number; y: number }>();
let moved = 0, button = 0, held = false, over = false;
/** two fingers either pinch and twist, or slide up and down together to tilt; whichever shows first wins until they lift */
const duo = { mode: '' as '' | 'pinch' | 'tilt', span: 0, turn: 0, span0: 0, turn0: 0, ax: 0, ay: 0, bx: 0, by: 0 };
function rebase(): void {
  if (fingers.size !== 2) return;
  const [a, b] = [...fingers.values()];
  duo.mode = ''; duo.span = duo.span0 = Math.hypot(a.x - b.x, a.y - b.y); duo.turn = duo.turn0 = Math.atan2(b.y - a.y, b.x - a.x);
  duo.ax = a.x; duo.ay = a.y; duo.bx = b.x; duo.by = b.y;
}
const wrap = (t: number): number => (t > Math.PI ? t - Math.PI * 2 : t < -Math.PI ? t + Math.PI * 2 : t);
function twoFingers(dx: number, dy: number): void {
  const [a, b] = [...fingers.values()], d = Math.hypot(a.x - b.x, a.y - b.y), t = Math.atan2(b.y - a.y, b.x - a.x);
  if (!duo.mode) {
    const ya = a.y - duo.ay, yb = b.y - duo.by, side = Math.max(Math.abs(a.x - duo.ax), Math.abs(b.x - duo.bx));
    if (Math.min(Math.abs(ya), Math.abs(yb)) > 8 && ya * yb > 0 && side < 14 && Math.abs(d - duo.span0) < 24) duo.mode = 'tilt';
    else if (Math.abs(d - duo.span0) > 24 || Math.abs(wrap(t - duo.turn0)) > 0.16 || side > 18) duo.mode = 'pinch';
    else return;
  }
  if (duo.mode === 'tilt') { view.rig.tilt += dy * 0.003; return; }
  view.rig.zoom(duo.span / Math.max(20, d), view.ground((a.x + b.x) / 2, (a.y + b.y) / 2));
  view.rig.yaw += wrap(t - duo.turn); duo.span = Math.max(20, d); duo.turn = t;
  if (driving === null) view.rig.pan(dx / 2, dy / 2, innerHeight);
}
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('pointerdown', (e) => {
  audio.wake();
  if (e.pointerType === 'touch' !== touch) { touch = e.pointerType === 'touch'; document.body.classList.toggle('touch', touch); planted = null; tapped = false; drivenKind = driving === null ? -1 : -2; }
  try { canvas.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  pointer.x = e.clientX; pointer.y = e.clientY; button = e.button; held = !touch && button === 0; moved = fingers.size > 1 ? 99 : 0;
  rebase();
});
canvas.addEventListener('pointerleave', () => { over = false; });
canvas.addEventListener('pointermove', (e) => {
  over = true;
  const f = fingers.get(e.pointerId);
  pointer.x = e.clientX; pointer.y = e.clientY;
  if (!f) return;
  const mouse = e.pointerType !== 'touch';
  if (mouse) { if (!e.buttons) { letGo(); return; } held = !!(e.buttons & 1); } // a second mouse button arrives as a move
  const dx = e.clientX - f.x, dy = e.clientY - f.y;
  f.x = e.clientX; f.y = e.clientY; moved += Math.abs(dx) + Math.abs(dy);
  if (fingers.size === 2) { twoFingers(dx, dy); return; }
  if (moved < 7 || fingers.size > 2) return;
  const turning = mouse && (e.buttons & 6) !== 0;
  if (driving !== null) { if (turning || !mouse) { view.rig.yaw -= dx * 0.006; view.rig.tilt += dy * 0.003; } return; }
  canvas.classList.add('dragging');
  if (turning) { view.rig.yaw -= dx * 0.006; view.rig.tilt += dy * 0.004; } else view.rig.pan(dx, dy, innerHeight);
});
const lift = (e: PointerEvent): void => {
  if (!fingers.delete(e.pointerId)) return;
  held = false; canvas.classList.remove('dragging'); rebase();
  if (e.type !== 'pointerup' || moved >= 7 || !playing || fingers.size || driving !== null) return;
  if (button === 2) { if (tool) setTool(null); else selectAt(e.clientX, e.clientY, true); return; }
  if (button !== 0) return;
  if (tool) {
    const g = view.ground(e.clientX, e.clientY);
    if (!g) return;
    if (!touch) use(g.x, g.z, e.shiftKey);
    else if (planted && tapped && Math.hypot(planted.x - g.x, planted.z - g.z) < view.rig.dist * 0.04) use(planted.x, planted.z);
    else { planted = g; tapped = true; sync(true); }
    return;
  }
  selectAt(e.clientX, e.clientY, false);
};
canvas.addEventListener('pointerup', lift);
canvas.addEventListener('pointercancel', lift); canvas.addEventListener('lostpointercapture', lift);
canvas.addEventListener('wheel', (e) => { e.preventDefault(); if (!playing) return; const by = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1); if (e.shiftKey) view.rig.yaw += (e.deltaX || by) * 0.003; else view.rig.zoom(Math.exp(Math.max(-80, Math.min(80, by)) * (e.ctrlKey ? 0.012 : 0.0028)), view.ground(e.clientX, e.clientY)); }, { passive: false });

const keys = new Map<string, string>(); // where the key sits, and what it types
const typing = (...marks: string[]): boolean => { for (const k of keys.values()) if (marks.includes(k)) return true; return false; };
const SPEEDS = [1, 2, 4];
const dialogOpen = (): boolean => $<HTMLDialogElement>('#end').open || $<HTMLDialogElement>('#paused').open;
addEventListener('keydown', (e) => {
  if (!playing || dialogOpen()) return;
  if (e.metaKey || e.ctrlKey || e.altKey) { keys.clear(); return; } // key releases go missing while these are down
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if ([' ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab', 'Escape'].includes(k)) e.preventDefault();
  keys.set(e.code, k); audio.wake();
  if (e.repeat) return;
  if (k === ' ') { togglePause(); return; }
  if (k === '.' || k === '>') { setSpeed(1); return; }
  if (k === ',' || k === '<') { setSpeed(-1); return; }
  if (k === 'm') { hush(); return; }
  if (k === 'l' && sim.side === 'command') { lockdown(); return; }
  if (k === 'Escape') { if (driving !== null) drive(null); else if (tool) setTool(null); else if (squad !== null || person !== null || zoneId !== null) { squad = person = zoneId = null; sync(true); } else menu(); return; }
  if (driving !== null) { if (k === 'f') drive(null); return; }
  const digit = /^(?:Digit|Numpad)([1-9])$/.exec(e.code)?.[1] ?? (/^[1-9]$/.test(k) ? k : null); // by position, so it also works with Shift down
  if (digit && sim.side !== 'watch') { const t = (sim.side === 'plague' ? PLAGUE_TOOLS : COMMAND_TOOLS)[Number(digit) - 1]; if (t) setTool(tool === t ? null : t); }
  else if (k === 'f') driveChosen();
  else if (k === 'Tab' && sim.squads.length && sim.side === 'command') {
    const n = sim.squads.length, at = sim.squads.findIndex((s) => s.id === squad), s = sim.squads[e.shiftKey ? (at <= 0 ? n : at) - 1 : (at + 1) % n], m = s.members[0];
    setTool(null); squad = s.id; person = zoneId = null; view.rig.look(m === undefined ? s.x : sim.x[m], m === undefined ? s.z : sim.z[m]); audio.play('tap'); sync(true);
  }
});
addEventListener('keyup', (e) => { keys.delete(e.code); });
addEventListener('blur', letGo);
addEventListener('resize', () => { view.resize(innerWidth, innerHeight); aimed.x = 1e9; sync(true); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) return; letGo(); audio.mood(0, 0, false); if (playing && !paused) togglePause(); });

// on-screen stick
const stick = { x: 0, y: 0, act: false, run: true, id: -1 };
const pad = $('#stick'), knob = $('#stick i');
const aim = (e: PointerEvent): void => { const r = pad.getBoundingClientRect(); let x = (e.clientX - r.left) / r.width * 2 - 1, y = (e.clientY - r.top) / r.height * 2 - 1; const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; } stick.x = x; stick.y = y; knob.style.transform = `translate(${x * 42}px, ${y * 42}px)`; };
pad.addEventListener('pointerdown', (e) => { if (stick.id >= 0) return; stick.id = e.pointerId; try { pad.setPointerCapture(e.pointerId); } catch { /* finger already gone */ } aim(e); });
pad.addEventListener('pointermove', (e) => { if (e.pointerId === stick.id) aim(e); });
for (const t of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) pad.addEventListener(t, (e) => { if (e.pointerId !== stick.id) return; stick.id = -1; stick.x = stick.y = 0; knob.style.transform = ''; });
$('#act').addEventListener('pointerdown', () => { stick.act = true; }); for (const t of ['pointerup', 'pointercancel', 'pointerleave']) $('#act').addEventListener(t, () => { stick.act = false; });
$('#run').addEventListener('click', () => { stick.run = !stick.run; $('#run').setAttribute('aria-pressed', String(stick.run)); });
$('#letgo').addEventListener('click', () => drive(null));

let helpUntil = 0, helpText = '';
function steer(): void {
  if (driving === null) return;
  const i = sim.indexOf(driving);
  if (!(i >= 0)) { drive(null); flash('They are gone.'); return; }
  if (drivenKind !== sim.kind[i]) {
    helpUntil = performance.now() + 9000;
    if (drivenKind >= 0) { audio.play('shriek', 0.6); flash('You have turned.'); }
    drivenKind = sim.kind[i];
    const act = touch ? 'Press the red button' : 'Click';
    helpText = drivenKind === Kind.Zom ? `Get close to bite. ${act} to batter doors.` : drivenKind === Kind.Sol ? touch ? 'Hold the red button to fire at the nearest infected.' : 'Aim with the mouse and hold the button to fire.' : `Stay alive. ${act} at a door to hide or leave.`;
    $('#act').textContent = drivenKind === Kind.Zom ? 'Claw' : drivenKind === Kind.Sol ? 'Fire' : 'Door';
  }
  let x = stick.x, y = stick.y;
  if (keys.has('KeyW') || keys.has('ArrowUp')) y -= 1; if (keys.has('KeyS') || keys.has('ArrowDown')) y += 1;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) x -= 1; if (keys.has('KeyD') || keys.has('ArrowRight')) x += 1;
  const s = Math.sin(view.rig.heading), c = Math.cos(view.rig.heading);
  const mx = x * c + y * s, mz = -x * s + y * c;
  let ax = sim.x[i] + Math.sin(sim.face[i]) * 10, az = sim.z[i] + Math.cos(sim.face[i]) * 10;
  if (touch) {
    if (Math.hypot(mx, mz) > 0.1) { ax = sim.x[i] + mx * 10; az = sim.z[i] + mz * 10; }
    let bd = 24 * 24; // thumbs get help: aim at the nearest infected
    sim.near(sim.x[i], sim.z[i], 24, (k, d2) => { if (d2 < bd && sim.clear(sim.x[i], sim.z[i], sim.x[k], sim.z[k])) { bd = d2; ax = sim.x[k]; az = sim.z[k]; } }, 2);
  } else { const g = view.ground(pointer.x, pointer.y); if (g) { ax = g.x; az = g.z; } }
  sim.send({ t: 'control', uid: driving, mx, mz, run: touch ? stick.run : !keys.has('ShiftLeft') && !keys.has('ShiftRight'), act: stick.act || (!touch && held), ax, az });
}

// ---------- buttons ----------

function togglePause(): void { if (finished) return; paused = !paused; refreshButtons(); sync(true); }
function hush(): void { audio.mute(!audio.muted); refreshButtons(); }
function setSpeed(d: number): void { speed = SPEEDS[Math.min(2, Math.max(0, SPEEDS.indexOf(speed) + d))]; refreshButtons(); }
function lockdown(): void { sim.send({ t: 'lockdown', on: !sim.lockdown }); if (paused) obeyNow(); audio.play('alarm'); coachDid('lock'); setTimeout(refreshButtons, 60); }
function refreshButtons(): void {
  $('#b-pause').innerHTML = paused ? ICON.play : ICON.pause; $('#b-pause').setAttribute('aria-label', paused ? 'Play' : 'Pause'); $('#b-pause').setAttribute('aria-pressed', String(paused));
  $('#b-speed').textContent = `${speed}×`; $('#b-speed').setAttribute('aria-label', `Speed ${speed} times`);
  $('#b-mute').innerHTML = audio.muted ? ICON.mute : ICON.sound; $('#b-mute').setAttribute('aria-label', audio.muted ? 'Turn sound on' : 'Turn sound off');
  $('#b-menu').innerHTML = ICON.menu; $('#b-menu').setAttribute('aria-label', 'Menu'); $('#b-lock').innerHTML = ICON.lock; $('#b-lock').setAttribute('aria-label', 'Lockdown'); $('#b-lock').setAttribute('aria-pressed', String(sim?.lockdown ?? false));
}
let wasPaused = false;
/** the pause sign, which doubles as the instructions; before a game it only explains */
function menu(): void {
  if (finished || dialogOpen()) return;
  letGo(); wasPaused = paused; if (playing) { paused = true; refreshButtons(); sync(true); }
  const side = playing ? sim.side : null, n = side === 'plague' ? PLAGUE_TOOLS.length : COMMAND_TOOLS.length;
  $('#paused h2').textContent = playing ? 'Paused' : 'How to play';
  $('#paused .goal').textContent = side === 'command' ? 'Half the city has to be alive at sunrise, in the streets or flown out.' : side === 'plague' ? 'Leave less than half the city alive by sunrise.' : side === 'watch' ? 'The city defends itself. Step into anyone you like.' : 'Save the city: keep half the people alive until sunrise. Be the outbreak: stop that from happening.';
  const orders = side !== 'watch', army = side !== 'watch' && side !== 'plague';
  const rows: [string, string][] = touch ? [
    ...(orders ? [['Tap a sign', 'Then tap the city and press Place here'] as [string, string]] : []),
    ...(army ? [['Tap a soldier', 'Then tap where the squad should go'], ['Padlock', 'Lockdown: people stay in and brace their doors. No one goes to the landing zones.']] as [string, string][] : []),
    ['Tap a person', 'See who they are, or take control of them'], ['Drag, pinch', 'Move and zoom the map'], ['Two fingers', 'Twist to turn, slide up or down to tilt'], ['Pause', orders ? 'You can still give orders' : 'Stop the clock and look around'],
  ] : [
    ...(orders ? [[side ? `1 to ${n}` : '1 to 7', 'Pick a sign, then click the city. Hold Shift to place several.'] as [string, string]] : []),
    ...(army ? [['Click a soldier', 'Then click where the squad should go. Tab picks the next squad.'], ['L', 'Lockdown: people stay in and brace their doors. No one goes to the landing zones.']] as [string, string][] : []),
    ['Click, then F', 'Take control of a person. Esc lets go.'], ['Drag or WASD', 'Move the map. Wheel or + and - to zoom.'], ['Right drag, Q, E', 'Turn and tilt'], ['Space', orders ? 'Pause. You can still give orders.' : 'Pause'], [', and .', 'Slower and faster'], ['M', 'Sound on or off'],
  ];
  $('.keys').innerHTML = rows.map(([a, b]) => `<b>${a}</b><span>${b}</span>`).join('');
  $('#resume').textContent = playing ? 'Carry on' : 'Got it'; $('#restart').hidden = $('#quit').hidden = !playing;
  menuOpen = true; $<HTMLDialogElement>('#paused').showModal();
}
let menuOpen = false, endOpen = false;
function closeMenu(): void { menuOpen = false; $<HTMLDialogElement>('#paused').close(); }
function closeEnd(): void { endOpen = false; $<HTMLDialogElement>('#end').close(); }
const on = (s: string, f: () => void): void => $(s).addEventListener('click', () => { audio.wake(); audio.play('tap'); f(); ($(s) as HTMLButtonElement).blur(); });
on('#b-pause', togglePause); on('#b-speed', () => { speed = SPEEDS[(SPEEDS.indexOf(speed) + 1) % 3]; refreshButtons(); }); on('#b-mute', hush); on('#halt', togglePause); on('#b-menu', menu); on('#b-lock', lockdown);
on('#p-yes', () => { if (planted) use(planted.x, planted.z); }); on('#p-no', () => setTool(null)); on('#how', menu);
on('#resume', () => { closeMenu(); paused = false; refreshButtons(); sync(true); });
// closed with Escape or the back gesture: as it was before
$('#paused').addEventListener('close', () => { if (!menuOpen) return; menuOpen = false; if (playing) { paused = wasPaused; refreshButtons(); sync(true); } });
on('#restart', () => { closeMenu(); start(sim.side); }); on('#quit', () => { closeMenu(); backdrop(); });
on('#again', () => { closeEnd(); start(sim.side); }); on('#fresh', () => { seed = anyCity(); closeEnd(); start(sim.side); }); on('#home', () => { closeEnd(); backdrop(); });
$('#share').addEventListener('click', () => {
  const url = `${location.origin}${location.pathname}?city=${seed}`, said = (t: string): void => { $('#share').textContent = t; };
  if (navigator.clipboard) navigator.clipboard.writeText(url).then(() => said('Copied'), () => said(url)); else said(url);
});
$('#end').addEventListener('cancel', (e) => e.preventDefault());
$('#end').addEventListener('close', () => { if (endOpen) { endOpen = false; backdrop(); } }); // browsers let a second Escape through
document.querySelectorAll<HTMLButtonElement>('.mode').forEach((b) => b.addEventListener('click', () => { readSeed(); start(b.dataset.side as Side); }));
const seedBox = $<HTMLInputElement>('#seed');
const readSeed = (): void => { seed = cityNumber(seedBox.value) ?? seed; };
on('#reroll', () => { seed = anyCity(); rebuild(); });
seedBox.addEventListener('input', () => { seedBox.value = seedBox.value.replace(/\D/g, ''); });
seedBox.addEventListener('change', () => { const was = seed; readSeed(); if (seed !== was) rebuild(); else seedBox.value = String(seed); });
seedBox.addEventListener('keydown', (e) => { if (e.key === 'Enter') seedBox.blur(); });

// ---------- first minutes ----------

const say = (t: string): string => (touch ? t : t.replace(/\bTap\b/g, 'Click').replace(/\btap\b/g, 'click'));

interface Tip { done: string; text: string; when: () => boolean }
const COACH: Record<'command' | 'plague', Tip[]> = {
  command: [
    { done: 'evac', text: 'Get people out. Pick Landing zone and place it on open ground, away from the infected.', when: () => !sim.evacs.length && sim.supplies >= sim.price('evac') },
    { done: 'rifle', text: 'The helicopters are loud. Drop Rifles next to the landing zone to guard it.', when: () => sim.evacs.length > 0 && !sim.squads.length && sim.supplies >= sim.price('rifle') },
    { done: 'move', text: 'Tap a soldier to select the squad, then tap where they should go.', when: () => sim.squads.some((s) => s.members.length > 0) },
    { done: 'siren', text: 'A Siren pulls the infected into one place. Try it somewhere empty.', when: () => sim.count.zom > 25 && sim.supplies >= sim.price('siren') + sim.price('strike') },
    { done: 'strike', text: 'Now hit that crowd with an Air strike.', when: () => sim.sirens.length > 0 && sim.supplies >= sim.price('strike') },
  ],
  plague: [
    { done: 'infect', text: 'Pick Infect and tap near people walking outside.', when: () => sim.count.zom < 30 && sim.biomass >= sim.price('infect') },
    { done: 'howl', text: 'Howl calls the horde together. Use it to gang up on a door.', when: () => sim.count.zom >= 15 && sim.biomass >= sim.price('howl') },
    { done: 'brute', text: 'A Brute breaks doors in seconds. Grow one next to a full building.', when: () => sim.count.zom >= 20 && sim.biomass >= sim.price('brute') },
  ],
};
/** each hint gets this many seconds of play, once a game, and never again after the player has done it */
const TIP_TIME = 14;
const tipsDone = new Set((localStorage.getItem('zs-tips') ?? '').split(','));
const tipLeft = new Map<string, number>();
let tipRest = 0, tip: Tip | null = null;
function coachDid(what: string): void {
  if (tip?.done === what) tipRest = 3;
  if (!tipsDone.has(what)) { tipsDone.add(what); localStorage.setItem('zs-tips', [...tipsDone].join(',')); }
}
function coach(dt: number): void {
  const busy = tool !== null || driving !== null || paused || performance.now() < flashUntil;
  if (!busy) {
    if (tipRest > 0) { tipRest -= dt; tip = null; } else {
      const left = (t: Tip): number => tipLeft.get(t.done) ?? TIP_TIME;
      const next = sim.side === 'watch' ? null : COACH[sim.side].find((t) => !tipsDone.has(t.done) && left(t) > 0 && t.when()) ?? null;
      if (tip && next !== tip) { tip = null; tipRest = 3; } else { tip = next; if (tip) tipLeft.set(tip.done, left(tip) - dt); }
    }
  }
  const shown = !busy && tip !== null;
  if ($('#coach').hidden === shown) $('#coach').hidden = !shown;
  if (shown && $('#coach').dataset.tip !== tip!.done + touch) { $('#coach').dataset.tip = tip!.done + touch; $('#coach').textContent = say(tip!.text); }
}
$('#coach').addEventListener('click', () => { if (tip) tipLeft.set(tip.done, 0); });

// ---------- keeping the panels true ----------

let lastSync = 0;
function sync(now = false): void {
  const t = performance.now();
  if (!playing || (!now && t - lastSync < 120)) return;
  lastSync = t;
  const n = sim.count, total = n.start;
  $('#n-safe').textContent = String(n.evacuated); $('#n-civ').textContent = String(n.civ); $('#n-zom').textContent = String(n.zom);
  const w = (s: string, v: number): void => { $(`#bar .${s}`).style.width = `${(Math.max(0, v) / total) * 100}%`; };
  const zom = Math.min(n.zom, total - n.evacuated - n.civ); w('safe', n.evacuated); w('civ', n.civ); w('zom', zom); w('lost', total - n.evacuated - n.civ - zom);
  $('#tally').classList.toggle('bad', n.zom > n.civ);
  const h = Math.floor(sim.hour), m = Math.floor((sim.hour % 1) * 6) * 10;
  $('#time').textContent = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  const left = HOURS * (1 - sim.time / GAME_LENGTH); $('#until').textContent = left > 1 ? `${Math.ceil(left)} h to sunrise` : 'almost sunrise';
  $('#car').style.left = `${Math.min(97, (sim.time / GAME_LENGTH) * 100)}%`;
  document.querySelectorAll('#road .due').forEach((e, i) => e.classList.toggle('done', !!sim.surges[i]?.done));
  $('#money').textContent = String(Math.floor(sim.side === 'plague' ? sim.biomass : sim.supplies));
  document.querySelectorAll<HTMLButtonElement>('.tool').forEach((b) => { const k = b.dataset.tool as ToolId; b.classList.toggle('poor', (sim.side === 'plague' ? sim.biomass : sim.supplies) < sim.price(k)); b.querySelector('.cost')!.textContent = String(sim.price(k)); b.setAttribute('aria-pressed', String(tool === k)); });
  $('#b-lock').setAttribute('aria-pressed', String(sim.lockdown));

  // what is being placed
  if (touch) aimAhead();
  const flashing = t < flashUntil, place = $('#place'), hv = hover(), purse = sim.side === 'plague' ? sim.biomass : sim.supplies;
  // no complaints about the ground while the mouse is still over the signs
  const bad = tool && (touch || over || purse < sim.price(tool)) ? sim.problem(tool, hv.x, hv.z) : null, msg = driving !== null ? '' : flashing ? flashText : tool ? bad ?? TOOL[tool].about : '';
  place.hidden = !msg; const p = place.querySelector('p')!; p.textContent = msg; p.className = bad || flashing ? 'no' : '';
  $('#p-yes').hidden = !(touch && tool && planted); $('#p-no').hidden = !(touch && tool); ($('#p-yes') as HTMLButtonElement).disabled = !!bad;
  $('#halt').hidden = !paused || finished; $('#halt span').textContent = sim.side === 'watch' || driving !== null ? 'Paused' : 'Paused. You can still give orders.';
  const help = $('#hands-help'); help.hidden = driving === null || !(flashing || t < helpUntil); help.className = `sign ${flashing ? 'red' : 'yellow'}`; if (driving !== null) help.textContent = flashing ? flashText : helpText;

  // who is selected
  const card = $('#card');
  let text = '', acts: [string, string, string][] = [], cls = '';
  const sq = sim.squads.find((s) => s.id === squad), zone = sim.evacs.find((e) => e.id === zoneId);
  if (squad !== null && !sq) squad = null;
  if (zoneId !== null && !zone) zoneId = null;
  if (person !== null && !(sim.indexOf(person) >= 0)) person = null;
  if (sq) {
    cls = 'sol'; text = `<b>${{ rifle: 'Rifle squad', flame: 'Flamer team', medic: 'Medic team' }[sq.type]}</b>${sq.arriving > 0 ? 'On its way.' : `${sq.members.length} of ${sq.size} standing, ${sq.kills} infected stopped. ${say('Tap the city to send them.')}`}`;
    acts = [...(sq.members.length ? [['drive', 'go', 'Take control'] as [string, string, string]] : []), ['done', 'plain', 'Done']];
  } else if (zone) { text = `<b>Landing zone</b>${zone.saved} people flown out from here.`; acts = [['close', 'go', 'Close it']]; }
  else if (person !== null) { const q = who(sim, sim.indexOf(person)); cls = q.tone; text = `<b>${q.name}</b>${q.line}`; acts = [['drive', 'go', 'Take control']]; }
  card.hidden = !text || !!tool || driving !== null;
  // the buttons are left alone while only the words change, or a press could land on one that has just been replaced
  const key = cls + acts.join();
  if (text && card.dataset.k !== key) { card.dataset.k = key; card.dataset.h = ''; card.className = `sign white ${cls}`; card.innerHTML = `<div class="t"></div>${acts.map(([a, c, l]) => `<button class="${c}" data-do="${a}">${l}</button>`).join('')}`; }
  if (text && card.dataset.h !== text) { card.dataset.h = text; card.querySelector('.t')!.innerHTML = text; }

  // the part of the screen the panels leave open
  const slot = $('#slot').getBoundingClientRect(), foot = $('#bottom').getBoundingClientRect();
  free.top = Math.max($('#top').getBoundingClientRect().bottom, slot.height ? slot.bottom : 0); free.bottom = driving !== null && touch ? pad.getBoundingClientRect().top : foot.height ? foot.top : innerHeight;
}
const free = { top: 100, bottom: innerHeight - 120 };
$('#card').addEventListener('click', (e) => {
  const what = (e.target as HTMLElement).dataset.do;
  if (what === 'close' && zoneId !== null) { sim.send({ t: 'removeEvac', id: zoneId }); zoneId = null; if (paused) obeyNow(); sync(true); }
  if (what === 'done') { squad = person = null; audio.play('tap'); sync(true); }
  if (what === 'drive') driveChosen();
});

interface Pin { el: HTMLElement; x: number; z: number; until: number; bad: boolean }
const pins: Pin[] = [];
/** a warning sign over a spot in the city, for some seconds of the city's own time */
function pin(x: number, z: number, secs: number, bad: boolean): void {
  const el = document.createElement('div'); el.innerHTML = '<i></i><b></b>'; $('#pins').append(el);
  const p: Pin = { el, x, z, until: sim.time + secs, bad };
  el.addEventListener('click', () => view.rig.look(p.x, p.z, Math.min(view.rig.dist, 70)));
  pins.push(p);
  const old = pins.filter((q) => q.bad);
  if (old.length > 5) old[0].until = 0; // only the newest few, so they still mean something
}
function news(): void {
  if (newsSeen > sim.news.length) newsSeen = sim.news.length;
  for (; newsSeen < sim.news.length; newsSeen++) {
    const n = sim.news[newsSeen], li = document.createElement('li');
    li.innerHTML = `<button class="${n.tone}"></button>`; const b = li.firstChild as HTMLButtonElement; b.textContent = n.text;
    if (n.x !== undefined) b.addEventListener('click', () => { view.rig.look(n.x!, n.z!, Math.min(view.rig.dist, 70)); b.blur(); });
    $('#news').prepend(li); setTimeout(() => li.remove(), n.tone === 'bad' ? 8000 : 5500);
    while ($('#news').children.length > (innerWidth < 760 ? 2 : 4)) $('#news').lastChild!.remove();
    if (n.tone === 'good') audio.play('good'); else if (n.text.startsWith('Movement') || n.text.startsWith('First')) audio.play('alarm');
    if (n.x !== undefined && n.tone === 'bad') pin(n.x, n.z!, n.text.startsWith('Movement') ? 17 : 6 * speed, !n.text.startsWith('Movement'));
  }
  if (sim.news.length >= 80) { sim.news.splice(0, 40); newsSeen = sim.news.length; }
}
function placePins(): void {
  const shown: { p: Pin; x: number; y: number; n: number; bad: boolean; angle: number | null }[] = [];
  const left = 40, right = innerWidth - 40, top = Math.min(free.top + 42, innerHeight / 2), bottom = Math.max(free.bottom - 42, top + 1);
  for (let i = pins.length - 1; i >= 0; i--) {
    const p = pins[i];
    if (sim.time > p.until) { p.el.remove(); pins.splice(i, 1); continue; }
    const s = view.project(p.x, 5, p.z), mx = innerWidth / 2, my = (top + bottom) / 2;
    if (!s.ahead) { // behind the camera nothing projects sensibly, so go by the bearing on the map
      const dx = p.x - view.rig.x, dz = p.z - view.rig.z, sh = Math.sin(view.rig.heading), ch = Math.cos(view.rig.heading), far = (innerWidth + innerHeight) / Math.max(1, Math.hypot(dx, dz));
      s.x = mx + (dx * ch - dz * sh) * far; s.y = my + (dx * sh + dz * ch) * far;
    }
    const x = Math.min(right, Math.max(left, s.x)), y = Math.min(bottom, Math.max(top, s.y)), off = s.x < 0 || s.x > innerWidth || s.y < 0 || s.y > innerHeight;
    const same = shown.find((q) => Math.hypot(q.x - x, q.y - y) < 46); // warnings that would cover each other become one sign with a number
    if (same) { same.n++; same.bad ||= p.bad; if (!off) same.angle = null; p.el.hidden = true; } else shown.push({ p, x, y, n: 1, bad: p.bad, angle: off ? Math.atan2(s.y - my, s.x - mx) : null });
  }
  for (const { p, x, y, n, bad, angle } of shown) {
    p.el.hidden = false; p.el.className = `pin${bad ? ' bad' : ''}${angle === null ? '' : ' edge'}`; p.el.style.transform = `translate(${x}px, ${y}px)`;
    if (angle !== null) p.el.style.setProperty('--a', `${angle}rad`);
    const mark = n > 1 ? String(n) : '!', b = p.el.lastChild as HTMLElement; if (b.textContent !== mark) b.textContent = mark;
  }
}

function hover(): Hover {
  const g = planted ?? (touch || !over ? null : view.ground(pointer.x, pointer.y)) ?? { x: 999, z: 999 };
  return { tool, x: g.x, z: g.z, ok: tool ? !sim.problem(tool, g.x, g.z) : true, squad, uid: person, order: squad !== null && !touch && over && !tool };
}

function ended(): void {
  const r = sim.over!, n = sim.count, pct = Math.round(r.share * 100), plague = sim.side === 'plague';
  audio.play(r.won ? 'win' : 'lose'); if (driving !== null) drive(null);
  const key = `zs-best-${sim.side}-${sim.level}`, score = plague ? 100 - pct : pct, best = Number(localStorage.getItem(key) ?? -1); if (score > best && sim.side !== 'watch') localStorage.setItem(key, String(score));
  const box = $('#end .sign'); box.className = `sign ${r.won ? 'green' : 'red'}`;
  $('#end h2').textContent = plague ? (r.won ? 'The city is yours' : r.reason === 'contained' ? 'You were wiped out' : 'Sunrise came too soon') : r.reason === 'fallen' ? (r.won ? 'The city fell, but most got out' : 'The city has fallen') : r.reason === 'contained' ? 'Outbreak contained' : r.won ? 'The city made it to sunrise' : 'Sunrise, but at a terrible price';
  $('#end .sum').textContent = `${r.saved} of ${n.start} people survived, ${pct}%.${sim.side !== 'watch' && best >= 0 ? (score > best ? ' Your best yet.' : ` Your best is ${best}%${plague ? ' infected or lost' : ''}.`) : ''}`;
  $('#end dl').innerHTML = [[n.evacuated, 'flown out'], [n.killed, 'infected stopped'], [n.cured, 'cured'], [n.peak, 'largest horde']].map(([a, b]) => `<div><dt>${b}</dt><dd>${a}</dd></div>`).join('');
  const W = 640, H = $<HTMLCanvasElement>('#graph').height = innerHeight <= 480 ? 80 : 150, c = $<HTMLCanvasElement>('#graph').getContext('2d')!, l = sim.history, top = n.start; c.clearRect(0, 0, W, H);
  const area = (f: (h: { civ: number; zom: number }) => number, color: string): void => { c.fillStyle = color; c.beginPath(); c.moveTo(0, H); l.forEach((h, i) => c.lineTo((i / Math.max(1, l.length - 1)) * W, H - (f(h) / top) * (H - 8))); c.lineTo(W, H); c.fill(); };
  area((h) => h.civ, '#f7a823'); area((h) => h.zom, '#83cc1e');
  c.font = '800 15px Overpass'; c.fillStyle = '#14161a'; if ((l[Math.floor(l.length * 0.1)]?.civ ?? 0) / top > 0.3) c.fillText('people', 12, H - 14);
  if ((l[l.length - 1]?.zom ?? 0) / top > 0.2) { c.textAlign = 'right'; c.fillText('infected', W - 12, H - 14); c.textAlign = 'left'; }
  $('#share').textContent = 'Copy link'; const s = sim; setTimeout(() => { if (sim !== s || !playing || endOpen) return; endOpen = true; $<HTMLDialogElement>('#end').showModal(); }, 900);
}

// ---------- sound follows the camera ----------

view.onFx = (f) => {
  if (!playing) return;
  const s = view.project(f.x, 1, f.z), d = Math.hypot(f.x - view.rig.x, f.z - view.rig.z), v = Math.max(0, 1 - d / (45 + view.rig.dist)) * Math.min(1, 65 / view.rig.dist + 0.25);
  const pan = Math.max(-0.9, Math.min(0.9, (s.x / innerWidth) * 2 - 1));
  if (f.k === 'end') return;
  audio.play(f.k, f.k === 'boom' || f.k === 'surge' || f.k === 'collapse' ? Math.max(0.3, v) : v * v, pan);
};
let groan = 0;
function ambience(): void {
  let near = 0, zed = 0;
  for (const e of sim.evacs) { const far = e.phase === 'loading' ? 0 : e.phase === 'coming' ? e.t / 4 : (9 - e.t) / 3; near = Math.max(near, (1 - Math.min(1, far)) * Math.max(0, 1 - Math.hypot(e.x - view.rig.x, e.z - view.rig.z) / 110)); }
  for (const e of sim.drops) near = Math.max(near, 0.7 * Math.max(0, 1 - Math.hypot(e.x - view.rig.x, e.z - view.rig.z) / 110));
  sim.near(view.rig.x, view.rig.z, 26, () => zed++, 2);
  audio.mood(playing ? Math.min(1, sim.count.zom / 220 + zed / 90) : 0, playing ? near : 0, playing && !paused);
  if (playing && !paused && zed && performance.now() > groan) { groan = performance.now() + 500 + 2600 / Math.sqrt(zed); audio.play('groan', Math.min(1, 0.35 + zed / 40) * Math.min(1, 50 / view.rig.dist), Math.random() - 0.5); }
}

// ---------- the loop ----------

let last = performance.now(), acc = 0, slow = 0, frames = 0, since = last;
function tune(ms: number): void {
  // slide the resolution to hold a steady rate; drop the glow if that is not enough
  slow += (ms - slow) * 0.04;
  if (query.has('q')) return;
  if (++frames < 90) return;
  const cool = performance.now() - since > 1600;
  if (!cool || document.hidden) return;
  if (slow > 21 && view.scale > 0.65) { view.scale = Math.max(0.65, view.scale - 0.12); view.resize(innerWidth, innerHeight); since = performance.now(); }
  else if (slow > 26 && view.tier.name !== 'low' && view.scale <= 0.65) { localStorage.setItem('zs-tier', view.tier.name === 'high' ? 'mid' : 'low'); since = Infinity; }
  else if (slow < 13 && view.scale < 1) { view.scale = Math.min(1, view.scale + 0.06); view.resize(innerWidth, innerHeight); since = performance.now() + 2500; }
}
function loop(now: number): void {
  requestAnimationFrame(loop);
  const real = now - last; last = now;
  const dt = Math.min(0.1, real / 1000);
  if (playing && !paused) tune(real);
  const rate = playing ? (paused || sim.over ? 0 : speed) : 0.7;
  if (playing) view.rig.yaw += (+keys.has('KeyQ') - +keys.has('KeyE')) * dt * 1.8;
  if (playing && driving === null) {
    const k = dt * 1.3 * innerHeight;
    const x = +(keys.has('KeyD') || keys.has('ArrowRight')) - +(keys.has('KeyA') || keys.has('ArrowLeft')), y = +(keys.has('KeyS') || keys.has('ArrowDown')) - +(keys.has('KeyW') || keys.has('ArrowUp'));
    if (x || y) view.rig.pan(-x * k, -y * k, innerHeight);
    if (typing('+', '=')) view.rig.zoom(1 - dt * 1.4); if (typing('-', '_')) view.rig.zoom(1 + dt * 1.4);
  } else if (!playing) { view.rig.yaw += dt * 0.035; if (sim.over) backdrop(); }
  acc += dt * rate;
  const t0 = performance.now();
  if (rate && playing) steer();
  while (acc >= DT) { acc -= DT; boss?.update(); sim.step(); if (performance.now() - t0 > 40) { acc = 0; break; } }
  if (playing) { news(); sync(); coach(dt); if (sim.over && !finished) { finished = paused = true; if (menuOpen) closeMenu(); ended(); sync(true); } }
  ambience();
  view.hurt += (((playing && sim.count.zom > sim.count.civ * 1.2 && sim.side !== 'plague') ? 0.6 : 0) - view.hurt) * dt;
  view.frame(sim, rate ? acc / DT : 1, dt, dt * rate, playing ? hover() : { tool: null, x: 0, z: 0, ok: true, squad: null, uid: null });
  if (playing) placePins();
}

if (typeof WebGL2RenderingContext === 'undefined') $('#where').textContent = 'This browser has no WebGL 2, which the city needs.';
view.resize(innerWidth, innerHeight); refreshButtons(); backdrop(); requestAnimationFrame(loop);
/** for tests and the curious */
(window as unknown as { zs: unknown }).zs = { get sim() { return sim; }, view, start, get frame() { return slow; }, speed: (s: number) => { speed = s; }, get playing() { return playing; } };
