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
let seed = Number(query.get('city')) || 1 + Math.floor(Math.random() * 99999);
let tool: ToolId | null = null;
let squad: number | null = null;
let person: number | null = null;
let driving: number | null = null;
let drivenKind = -1;
const pointer = { x: innerWidth / 2, y: innerHeight / 2, down: false };
let tapped = false;
let planted: { x: number; z: number } | null = null; // touch: where the tool will go once confirmed
let newsSeen = 0;
let step = 0; // coach

// ---------- starting and stopping ----------

function level(): Level { return ($<HTMLInputElement>('#level input:checked')?.value ?? 'hard') as Level; }

function backdrop(): void {
  playing = false; paused = false; speed = 1;
  sim = new Sim({ seed, level: 'hard', side: 'watch' });
  boss = new Commander(sim);
  for (let k = 0; k < 1500; k++) { boss.update(); sim.step(); sim.fx.length = 0; }
  view.rig.follow = null; view.rig.jump(0, 0, 150); view.rig.dist = 96;
  view.load(sim);
  $('#where').textContent = `${sim.city.name}, population ${sim.count.start}`;
  $<HTMLInputElement>('#seed').value = String(seed);
  $('#menu').hidden = false; $('#hud').hidden = true; $('#pins').innerHTML = '';
}

function start(side: Side): void {
  audio.wake();
  sim = new Sim({ seed, level: level(), side });
  boss = side === 'command' ? null : new Commander(sim);
  playing = true; paused = false; speed = 1; tool = squad = person = driving = null; planted = null; newsSeen = 0; step = side === 'watch' ? 99 : 0;
  history.replaceState(null, '', `${location.pathname}?city=${seed}${query.get('q') ? `&q=${query.get('q')}` : ''}`);
  view.load(sim);
  $('#menu').hidden = true; $('#hud').hidden = false; $('#news').innerHTML = ''; $('#pins').innerHTML = '';
  document.body.classList.remove('driving'); $('#hands').hidden = true;
  $('#buttons #b-lock').hidden = side !== 'command'; $('#tools').hidden = side === 'watch';
  $('#money-name').textContent = side === 'plague' ? 'biomass' : 'supplies';
  buildTools(side); buildRoad(); refreshButtons();
  const first = sim.news[0];
  view.rig.jump(first.x ?? 0, first.z ?? 0, 180); view.rig.dist = touch ? 92 : 78;
  sync(true);
}

function buildTools(side: Side): void {
  $('#signs').innerHTML = (side === 'plague' ? PLAGUE_TOOLS : COMMAND_TOOLS).map((t, i) => `<button class="tool ${t}" data-tool="${t}" aria-pressed="false" title="${TOOL[t].about}"><kbd>${i + 1}</kbd>${ICON[t]}${TOOL[t].name}<span class="cost">${COST[t]}</span></button>`).join('');
  document.querySelectorAll<HTMLButtonElement>('.tool').forEach((b) => b.addEventListener('click', () => { audio.wake(); setTool(tool === b.dataset.tool ? null : (b.dataset.tool as ToolId)); b.blur(); }));
}
function buildRoad(): void {
  document.querySelectorAll('#road .due').forEach((e) => e.remove());
  for (const s of sim.surges) { const e = document.createElement('i'); e.className = 'due'; e.style.left = `${(s.at / GAME_LENGTH) * 100}%`; $('#road').append(e); }
}

// ---------- choosing ----------

function setTool(t: ToolId | null): void {
  tool = t; planted = null; tapped = false;
  if (t) { squad = null; person = null; audio.play('tap'); if (touch) planted = view.ground(innerWidth / 2, innerHeight * 0.45); }
  canvas.classList.toggle('placing', !!t);
  sync(true);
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
    if (sim.kind[i] === Kind.Sol && sim.squad[i] && sim.side === 'command') { squad = sim.squad[i]; person = sim.uid[i]; audio.play('tap'); sync(true); return; }
    if (squad === null || sim.side !== 'command' || sim.kind[i] !== Kind.Zom) { person = sim.uid[i]; squad = null; audio.play('tap'); sync(true); return; }
  }
  if (squad !== null && g) {
    sim.send({ t: 'move', squad, x: g.x, z: g.z }); audio.play('tap'); coachDid('move');
    if (paused) obeyNow();
    return;
  }
  if (g) {
    const s = sim.side === 'command' ? sim.squads.find((q) => Math.hypot(q.x - g.x, q.z - g.z) < 4) : undefined;
    if (s) { squad = s.id; person = null; audio.play('tap'); sync(true); return; }
    const zone = sim.side === 'command' ? sim.evacs.find((e) => Math.hypot(e.x - g.x, e.z - g.z) < 6.5) : undefined;
    zoneId = zone?.id ?? null;
  }
  person = null; sync(true);
}
let zoneId: number | null = null;

function drive(uid: number | null): void {
  driving = uid; tool = null; squad = null; zoneId = null; planted = null;
  document.body.classList.toggle('driving', uid !== null); $('#hands').hidden = uid === null; canvas.classList.remove('placing');
  if (uid === null) { view.rig.follow = null; view.rig.dist = 70; sim.send({ t: 'release' }); person = null; } else {
    person = uid; const i = sim.indexOf(uid); drivenKind = -1; view.rig.follow = { x: sim.x[i], z: sim.z[i] }; view.rig.dist = 24; view.rig.tilt = -0.02; audio.play('good');
  }
  sync(true);
}

// ---------- pointer, touch and keys ----------

const fingers = new Map<number, { x: number; y: number }>();
let moved = 0, button = 0, pinch = 0, twist = 0, held = false;
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('pointerdown', (e) => {
  audio.wake();
  if (e.pointerType === 'touch' !== touch) { touch = e.pointerType === 'touch'; document.body.classList.toggle('touch', touch); }
  try { canvas.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  pointer.x = e.clientX; pointer.y = e.clientY; button = e.button; moved = 0; held = true;
  if (fingers.size === 2) { const [a, b] = [...fingers.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); twist = Math.atan2(b.y - a.y, b.x - a.x); moved = 99; }
});
canvas.addEventListener('pointermove', (e) => {
  const f = fingers.get(e.pointerId);
  pointer.x = e.clientX; pointer.y = e.clientY;
  if (!f) return;
  const dx = e.clientX - f.x, dy = e.clientY - f.y;
  f.x = e.clientX; f.y = e.clientY; moved += Math.abs(dx) + Math.abs(dy);
  if (fingers.size === 2) {
    const [a, b] = [...fingers.values()], d = Math.hypot(a.x - b.x, a.y - b.y), t = Math.atan2(b.y - a.y, b.x - a.x);
    view.rig.zoom(pinch / Math.max(20, d), view.ground((a.x + b.x) / 2, (a.y + b.y) / 2));
    let dt = t - twist; if (dt > Math.PI) dt -= Math.PI * 2; if (dt < -Math.PI) dt += Math.PI * 2;
    view.rig.yaw += dt; pinch = d; twist = t;
    if (driving === null) view.rig.pan(dx / 2, dy / 2, innerHeight);
    return;
  }
  if (moved < 7) return;
  if (driving !== null) { if (button !== 0 || touch) { view.rig.yaw -= dx * 0.006; view.rig.tilt += dy * 0.003; } return; }
  canvas.classList.add('dragging');
  if (button === 0) view.rig.pan(dx, dy, innerHeight); else { view.rig.yaw -= dx * 0.006; view.rig.tilt += dy * 0.004; }
});
const lift = (e: PointerEvent): void => {
  if (!fingers.delete(e.pointerId)) return;
  held = false; canvas.classList.remove('dragging');
  if (e.type === 'pointercancel' || moved >= 7 || !playing || fingers.size || driving !== null) return;
  const g = view.ground(e.clientX, e.clientY);
  if (e.button === 2) { if (tool) setTool(null); else selectAt(e.clientX, e.clientY, true); return; }
  if (tool && g) {
    if (!touch) use(g.x, g.z, e.shiftKey);
    else if (planted && tapped && Math.hypot(planted.x - g.x, planted.z - g.z) < view.rig.dist * 0.04) use(planted.x, planted.z);
    else { planted = g; tapped = true; sync(true); }
    return;
  }
  selectAt(e.clientX, e.clientY, false);
};
canvas.addEventListener('pointerup', lift);
canvas.addEventListener('pointercancel', lift);
canvas.addEventListener('wheel', (e) => { e.preventDefault(); if (!playing) return; if (e.shiftKey) view.rig.yaw += e.deltaX * 0.003 || e.deltaY * 0.003; else view.rig.zoom(Math.exp(Math.max(-80, Math.min(80, e.deltaY)) * (e.ctrlKey ? 0.012 : 0.0028)), view.ground(e.clientX, e.clientY)); }, { passive: false });

const keys = new Set<string>();
const SPEEDS = [1, 2, 4];
addEventListener('keydown', (e) => {
  if (!playing || (e.target as HTMLElement).tagName === 'INPUT' || $<HTMLDialogElement>('#end').open) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if ([' ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(k)) e.preventDefault();
  if ($<HTMLDialogElement>('#paused').open) return;
  keys.add(e.code); audio.wake();
  if (e.repeat) return;
  if (k === 'Escape') { if (driving !== null) drive(null); else if (tool) setTool(null); else if (squad !== null || person !== null) { squad = person = zoneId = null; sync(true); } else menu(); return; }
  if (driving !== null) { if (k === 'f') drive(null); return; }
  if (/^[1-9]$/.test(k) && sim.side !== 'watch') { const t = (sim.side === 'plague' ? PLAGUE_TOOLS : COMMAND_TOOLS)[Number(k) - 1]; if (t) setTool(tool === t ? null : t); }
  else if (k === ' ') togglePause();
  else if (k === '.') setSpeed(1); else if (k === ',') setSpeed(-1);
  else if (k === 'l' && sim.side === 'command') lockdown();
  else if (k === 'm') { audio.mute(!audio.muted); refreshButtons(); }
  else if (k === 'f' && person !== null) drive(person);
  else if (k === 'Tab' && sim.squads.length && sim.side === 'command') { const at = sim.squads.findIndex((s) => s.id === squad), s = sim.squads[(at + 1) % sim.squads.length]; setTool(null); squad = s.id; person = null; const m = s.members[0]; view.rig.look(m === undefined ? s.x : sim.x[m], m === undefined ? s.z : sim.z[m]); sync(true); }
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => keys.clear());
addEventListener('resize', () => view.resize(innerWidth, innerHeight));
document.addEventListener('visibilitychange', () => { if (document.hidden && playing && !sim.over && !paused) togglePause(); });

// on-screen stick
const stick = { x: 0, y: 0, act: false, run: true };
const pad = $('#stick'), knob = $('#stick i');
const aim = (e: PointerEvent): void => { const r = pad.getBoundingClientRect(); let x = (e.clientX - r.left) / r.width * 2 - 1, y = (e.clientY - r.top) / r.height * 2 - 1; const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; } stick.x = x; stick.y = y; knob.style.transform = `translate(${x * 42}px, ${y * 42}px)`; };
pad.addEventListener('pointerdown', (e) => { pad.setPointerCapture(e.pointerId); aim(e); });
pad.addEventListener('pointermove', (e) => { if (pad.hasPointerCapture(e.pointerId)) aim(e); });
for (const t of ['pointerup', 'pointercancel']) pad.addEventListener(t, () => { stick.x = stick.y = 0; knob.style.transform = ''; });
$('#act').addEventListener('pointerdown', () => { stick.act = true; }); for (const t of ['pointerup', 'pointercancel', 'pointerleave']) $('#act').addEventListener(t, () => { stick.act = false; });
$('#run').addEventListener('click', () => { stick.run = !stick.run; $('#run').setAttribute('aria-pressed', String(stick.run)); });
$('#letgo').addEventListener('click', () => drive(null));

function steer(): void {
  if (driving === null) return;
  const i = sim.indexOf(driving);
  if (i < 0) { drive(null); flash('They are gone.'); return; }
  if (drivenKind !== sim.kind[i]) {
    if (drivenKind >= 0) { audio.play('shriek', 0.6); flash('You have turned.'); }
    drivenKind = sim.kind[i];
    const act = touch ? 'the red button' : 'click';
    $('#hands-help').textContent = drivenKind === Kind.Zom ? `Get close to bite. Use ${act} to batter doors.` : drivenKind === Kind.Sol ? touch ? 'Hold the red button to fire at the nearest infected.' : 'Aim with the mouse and hold the button to fire.' : `Stay alive. Use ${act} at a door to hide or leave.`;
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
  sim.send({ t: 'control', uid: driving, mx, mz, run: touch ? stick.run : !keys.has('ShiftLeft'), act: stick.act || keys.has('KeyE') || (!touch && held && button === 0), ax, az });
}

// ---------- buttons ----------

function togglePause(): void { paused = !paused; refreshButtons(); }
function setSpeed(d: number): void { speed = SPEEDS[Math.min(2, Math.max(0, SPEEDS.indexOf(speed) + d))]; refreshButtons(); }
function lockdown(): void { sim.send({ t: 'lockdown', on: !sim.lockdown }); if (paused) obeyNow(); audio.play('alarm'); coachDid('lock'); setTimeout(refreshButtons, 60); }
function refreshButtons(): void {
  $('#b-pause').innerHTML = paused ? ICON.play : ICON.pause; $('#b-pause').setAttribute('aria-label', paused ? 'Play' : 'Pause'); $('#b-pause').setAttribute('aria-pressed', String(paused));
  $('#b-speed').textContent = `${speed}×`; $('#b-speed').setAttribute('aria-label', `Speed ${speed} times`);
  $('#b-mute').innerHTML = audio.muted ? ICON.mute : ICON.sound; $('#b-mute').setAttribute('aria-label', audio.muted ? 'Turn sound on' : 'Turn sound off');
  $('#b-menu').innerHTML = ICON.menu; $('#b-menu').setAttribute('aria-label', 'Menu'); $('#b-lock').innerHTML = ICON.lock; $('#b-lock').setAttribute('aria-label', 'Lockdown'); $('#b-lock').setAttribute('aria-pressed', String(sim?.lockdown ?? false));
}
function menu(): void {
  paused = true; refreshButtons();
  const rows = sim.side === 'watch' ? [] : [['1 to 7', 'Pick a sign, then click the city. Hold Shift to place more than one.'], ['Click', 'Select a squad or a person. With a squad selected, click to send it.'], ['L', 'Lockdown: people stay in and brace their doors. No one goes to the landing zones.']];
  $('.keys').innerHTML = [...rows, ['F', 'Step into the person you selected'], ['Drag', 'Move the map'], ['Right drag, two fingers', 'Turn and tilt'], ['Space', 'Pause. You can still give orders.'], [', and .', 'Slower and faster']].map(([a, b]) => `<b>${a}</b><span>${b}</span>`).join('');
  $<HTMLDialogElement>('#paused').showModal();
}
const on = (s: string, f: () => void): void => $(s).addEventListener('click', () => { audio.wake(); audio.play('tap'); f(); ($(s) as HTMLButtonElement).blur(); });
on('#b-pause', togglePause); on('#b-speed', () => { speed = SPEEDS[(SPEEDS.indexOf(speed) + 1) % 3]; refreshButtons(); }); on('#b-mute', () => { audio.mute(!audio.muted); refreshButtons(); }); on('#b-menu', menu); on('#b-lock', lockdown);
on('#p-yes', () => { if (planted) use(planted.x, planted.z); }); on('#p-no', () => setTool(null));
on('#resume', () => { $<HTMLDialogElement>('#paused').close(); }); $('#paused').addEventListener('close', () => { if (playing) { paused = false; refreshButtons(); } });
on('#restart', () => { const s = sim.side; $<HTMLDialogElement>('#paused').close(); start(s); }); on('#quit', () => { $<HTMLDialogElement>('#paused').close(); backdrop(); });
on('#again', () => { const s = sim.side; $<HTMLDialogElement>('#end').close(); start(s); }); on('#fresh', () => { const s = sim.side; seed = 1 + Math.floor(Math.random() * 99999); $<HTMLDialogElement>('#end').close(); start(s); }); on('#home', () => { $<HTMLDialogElement>('#end').close(); backdrop(); });
$('#share').addEventListener('click', () => { const url = `${location.origin}${location.pathname}?city=${seed}`; navigator.clipboard?.writeText(url).then(() => { $('#share').textContent = 'Copied'; }, () => { $('#share').textContent = url; }); });
$('#end').addEventListener('cancel', (e) => e.preventDefault());
document.querySelectorAll<HTMLButtonElement>('.mode').forEach((b) => b.addEventListener('click', () => { readSeed(); start(b.dataset.side as Side); }));
const readSeed = (): void => { const n = parseInt($<HTMLInputElement>('#seed').value, 10); if (n > 0) seed = n; };
on('#reroll', () => { seed = 1 + Math.floor(Math.random() * 99999); backdrop(); }); $('#seed').addEventListener('change', () => { readSeed(); backdrop(); });

// ---------- first minutes ----------

const say = (t: string): string => (touch ? t : t.replace(/\bTap\b/g, 'Click').replace(/\btap\b/g, 'click'));

const COACH: Record<'command' | 'plague', { done: string; text: string }[]> = {
  command: [
    { done: 'evac', text: 'Get people out. Pick Landing zone and place it on open ground, away from the infected.' },
    { done: 'rifle', text: 'The helicopters are loud. Drop Rifles next to the landing zone to guard it.' },
    { done: 'move', text: 'Tap a soldier to select the squad, then tap where they should go.' },
    { done: 'siren', text: 'A Siren pulls the infected into one place. Try it somewhere empty.' },
    { done: 'strike', text: 'Now hit that crowd with an Air strike.' },
  ],
  plague: [
    { done: 'infect', text: 'Pick Infect and tap near people walking outside.' },
    { done: 'howl', text: 'Howl calls the horde together. Use it to gang up on a door.' },
    { done: 'brute', text: 'A Brute breaks doors in seconds. Grow one next to a full building.' },
  ],
};
function coachDid(what: string): void { if (sim.side === 'watch') return; const l = COACH[sim.side]; const at = l.findIndex((s, i) => i >= step && s.done === what); if (at >= 0) { step = at + 1; if (step >= l.length) localStorage.setItem(`zs-coach-${sim.side}`, '1'); } }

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
  const place = $('#place'), hv = hover(), bad = tool ? sim.problem(tool, hv.x, hv.z) : null, msg = t < flashUntil ? flashText : tool ? bad ?? TOOL[tool].about : '';
  place.hidden = !msg; const p = place.querySelector('p')!; p.textContent = msg; p.className = bad || t < flashUntil ? 'no' : '';
  $('#p-yes').hidden = !(touch && tool && planted); $('#p-no').hidden = !(touch && tool); ($('#p-yes') as HTMLButtonElement).disabled = !!bad;

  // who is selected
  const card = $('#card');
  let html = '', cls = '';
  const sq = sim.squads.find((s) => s.id === squad), zone = sim.evacs.find((e) => e.id === zoneId);
  if (squad !== null && !sq) squad = null;
  if (sq) { cls = 'sol'; html = `<div class="t"><b>${{ rifle: 'Rifle squad', flame: 'Flamer team', medic: 'Medic team' }[sq.type]}</b>${sq.arriving > 0 ? 'On its way.' : `${sq.members.length} of ${sq.size} standing, ${sq.kills} infected stopped. ${say('Tap the city to send them.')}`}</div>${sq.members.length ? '<button class="go" data-do="drive">Take control</button>' : ''}`; }
  else if (zone) { html = `<div class="t"><b>Landing zone</b>${zone.saved} people flown out from here.</div><button class="go" data-do="close">Close it</button>`; }
  else if (person !== null) { const i = sim.indexOf(person); if (i < 0) { person = null; } else { const q = who(sim, i); cls = q.tone; html = `<div class="t"><b>${q.name}</b>${q.line}</div><button class="go" data-do="drive">Take control</button>`; } }
  card.hidden = !html || !!tool; if (card.dataset.h !== html) { card.dataset.h = html; card.innerHTML = html; card.className = `sign white ${cls}`; }

  if (sim.side !== 'watch') { const c = COACH[sim.side][step]; const seen = localStorage.getItem(`zs-coach-${sim.side}`); $('#coach').hidden = !c || !!seen || !!tool || t < flashUntil; if (c) $('#coach').textContent = say(c.text); } else $('#coach').hidden = true;
}
$('#card').addEventListener('click', (e) => {
  const what = (e.target as HTMLElement).dataset.do;
  if (what === 'close' && zoneId !== null) { sim.send({ t: 'removeEvac', id: zoneId }); zoneId = null; sync(true); }
  if (what === 'drive') { const s = sim.squads.find((q) => q.id === squad); drive(s ? sim.uid[s.members[0]] : person); }
});

const pins: { el: HTMLElement; x: number; z: number; until: number; surge?: number }[] = [];
function pin(x: number, z: number, secs: number, bad: boolean, surge?: number): void {
  const el = document.createElement('div'); el.className = `pin ${bad ? 'bad' : ''}`; el.innerHTML = '<span>!</span>'; $('#pins').append(el);
  pins.push({ el, x, z, until: performance.now() + secs * 1000, surge });
  const old = pins.filter((p) => p.surge === undefined);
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
    if (n.x !== undefined && n.tone === 'bad') pin(n.x, n.z!, n.text.startsWith('Movement') ? 17 / speed : 6, !n.text.startsWith('Movement'));
  }
  if (sim.news.length >= 80) { sim.news.splice(0, 40); newsSeen = sim.news.length; }
}
function placePins(): void {
  const t = performance.now();
  for (let i = pins.length - 1; i >= 0; i--) {
    const p = pins[i];
    if (t > p.until || !p.el.isConnected) { p.el.remove(); pins.splice(i, 1); continue; }
    const s = view.project(p.x, 5, p.z); let x = s.x, y = s.y;
    if (!s.ahead) { x = innerWidth - x; y = innerHeight; }
    x = Math.min(innerWidth - 30, Math.max(30, x)); y = Math.min(innerHeight - 150, Math.max(110, y));
    p.el.style.transform = `translate(${x}px, ${y}px) rotate(45deg)`;
  }
}

function hover(): Hover {
  const g = planted ?? (touch ? null : view.ground(pointer.x, pointer.y)) ?? { x: 999, z: 999 };
  return { tool, x: g.x, z: g.z, ok: tool ? !sim.problem(tool, g.x, g.z) : true, squad, uid: person, order: squad !== null && !touch && !tool };
}

function ended(): void {
  const r = sim.over!, n = sim.count, pct = Math.round(r.share * 100), plague = sim.side === 'plague';
  audio.play(r.won ? 'win' : 'lose'); if (driving !== null) drive(null);
  const key = `zs-best-${sim.side}-${sim.level}`, score = plague ? 100 - pct : pct, best = Number(localStorage.getItem(key) ?? -1); if (score > best && sim.side !== 'watch') localStorage.setItem(key, String(score));
  const box = $('#end .sign'); box.className = `sign ${r.won ? 'green' : 'red'}`;
  $('#end h2').textContent = plague ? (r.won ? 'The city is yours' : r.reason === 'contained' ? 'You were wiped out' : 'Sunrise came too soon') : r.reason === 'fallen' ? (r.won ? 'The city fell, but most got out' : 'The city has fallen') : r.reason === 'contained' ? 'Outbreak contained' : r.won ? 'The city made it to sunrise' : 'Sunrise, but at a terrible price';
  $('#end .sum').textContent = `${r.saved} of ${n.start} people survived, ${pct}%.${sim.side !== 'watch' && best >= 0 ? (score > best ? ' Your best yet.' : ` Your best is ${best}%${plague ? ' infected or lost' : ''}.`) : ''}`;
  $('#end dl').innerHTML = [[n.evacuated, 'flown out'], [n.killed, 'infected stopped'], [n.cured, 'cured'], [n.peak, 'largest horde']].map(([a, b]) => `<div><dt>${b}</dt><dd>${a}</dd></div>`).join('');
  const c = $<HTMLCanvasElement>('#graph').getContext('2d')!, W = 640, H = 150, l = sim.history, top = n.start; c.clearRect(0, 0, W, H);
  const area = (f: (h: { civ: number; zom: number }) => number, color: string): void => { c.fillStyle = color; c.beginPath(); c.moveTo(0, H); l.forEach((h, i) => c.lineTo((i / Math.max(1, l.length - 1)) * W, H - (f(h) / top) * (H - 8))); c.lineTo(W, H); c.fill(); };
  area((h) => h.civ, '#f7a823'); area((h) => h.zom, '#83cc1e');
  c.font = '800 15px Overpass'; c.fillStyle = '#14161a'; if ((l[Math.floor(l.length * 0.1)]?.civ ?? 0) / top > 0.3) c.fillText('people', 12, H - 14);
  $('#share').textContent = 'Copy link'; setTimeout(() => { if (sim.over) $<HTMLDialogElement>('#end').showModal(); }, 900);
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
  if (playing && driving === null) {
    const k = dt * 1.3 * innerHeight;
    const x = +(keys.has('KeyD') || keys.has('ArrowRight')) - +(keys.has('KeyA') || keys.has('ArrowLeft')), y = +(keys.has('KeyS') || keys.has('ArrowDown')) - +(keys.has('KeyW') || keys.has('ArrowUp'));
    if (x || y) view.rig.pan(-x * k, -y * k, innerHeight);
    view.rig.yaw += (+keys.has('KeyQ') - +keys.has('KeyE')) * dt * 1.8;
    if (keys.has('Equal') || keys.has('NumpadAdd')) view.rig.zoom(1 - dt * 1.4); if (keys.has('Minus') || keys.has('NumpadSubtract')) view.rig.zoom(1 + dt * 1.4);
  } else if (!playing) { view.rig.yaw += dt * 0.035; if (sim.over) backdrop(); }
  acc += dt * rate;
  const t0 = performance.now();
  if (rate) steer();
  while (acc >= DT) { acc -= DT; boss?.update(); sim.step(); if (performance.now() - t0 > 40) { acc = 0; break; } }
  if (playing) { news(); sync(); if (sim.over && !paused) { paused = true; ended(); } }
  ambience();
  view.hurt += (((playing && sim.count.zom > sim.count.civ * 1.2 && sim.side !== 'plague') ? 0.6 : 0) - view.hurt) * dt;
  view.frame(sim, rate ? acc / DT : 1, dt, dt * rate, playing ? hover() : { tool: null, x: 0, z: 0, ok: true, squad: null, uid: null });
  placePins();
}

if (typeof WebGL2RenderingContext === 'undefined') $('#where').textContent = 'This browser has no WebGL 2, which the city needs.';
view.resize(innerWidth, innerHeight); refreshButtons(); backdrop(); requestAnimationFrame(loop);
/** for tests and the curious */
(window as unknown as { zs: unknown }).zs = { get sim() { return sim; }, view, start, get frame() { return slow; }, speed: (s: number) => { speed = s; }, get playing() { return playing; } };
