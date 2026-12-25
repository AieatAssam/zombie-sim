# Zombie Sim

A living city, one night, and an infection. Save the people, become the outbreak, or just watch.

**[Play it in your browser](https://aieatassam.github.io/zombie-sim/)** on a computer or a phone. Nothing to install.

![North Lenox at night, with people crowding around a landing zone](screenshot-v10.png)

## Three ways to play

- **Save the city.** Get people out and keep the rest alive until sunrise, seven minutes away. Half the city has to survive.
- **Be the outbreak.** Infect, mutate and swarm while the army fights back on its own.
- **Just watch.** The city defends itself, and you can step into anyone's shoes.

Every city comes from a number. The same number always gives the same streets, people and trouble, so you can send a friend yours.

## Commands

| Save the city | Cost | What it does |
|---|---|---|
| Landing zone | 30 | Helicopters fly out 16 people at a time. The noise draws the infected. Two at once. |
| Rifles | 40 | Five soldiers with a 25 m reach. Gunfire is loud, and bullets hardly slow a brute. |
| Flamers | 55 | Three soldiers who burn whole packs within 8 m. Fire spreads to buildings. |
| Medics | 30 | Cure bitten people within 12 m before they turn, even behind a broken door, and patch up soldiers. |
| Barricade | 10 | Blocks a street from wall to wall and boards up doors within 20 m. People can pass; the infected have to break it. |
| Siren | 15 | Lures infected away for 22 seconds, unless they already have someone closer. |
| Air strike | 70 | Destroys everything within 11 m after 3 seconds, people included. |
| Lockdown | free | People stay in and brace their doors, but no one goes to the landing zones and supplies come in slower. |

Each squad already in the city makes the next one 8 dearer. Supplies arrive steadily, with a little extra for every person flown out.

| Be the outbreak | Cost | What it does |
|---|---|---|
| Infect | 25 | Someone out in the open turns within seconds. |
| Howl | 10 | Calls the horde to one spot, and those close by speed up. |
| Runners | 25 | Eight walkers become fast and fragile. |
| Brute | 30 | One walker grows huge and tears through doors. |
| Screamer | 20 | Its shriek calls the horde and stops nearby soldiers shooting for 2 seconds. |
| Blackout | 35 | Cuts a district's power, so soldiers miss more. |

## Controls

| | Mouse and keyboard | Touch |
|---|---|---|
| Move the map | Drag, `WASD` or arrows | Drag |
| Zoom | Wheel, `+` `-` | Pinch |
| Turn and tilt | Right drag, `Q` `E` | Twist to turn, slide two fingers up or down to tilt |
| Use a command | `1` to `7`, then click. Hold `Shift` to place several | Tap the sign, tap the city, then Place here |
| Send a squad | Click it, then click the city. `Tab` and `Shift+Tab` cycle, `Esc` lets go | Tap it, then tap the city |
| Take control of anyone | Click them, then `F` | Tap them, then Take control |
| While in control | `WASD`, mouse to aim, hold click to act, `Shift` to walk, `Q` `E` or right drag to turn the view, `Esc` to let go | Stick and buttons |
| Lockdown, pause, speed, sound | `L`, `Space`, `,` `.`, `M` | Buttons |

You can give orders while paused. A warning at the edge of the screen takes you there when pressed; a number on it means several in one place.

## Who is out there

| | Looks like | Behaves like |
|---|---|---|
| People | Bright clothes, arms up when running | Go about their evening, panic in groups, tire when sprinting, hide indoors, or head for a landing zone |
| Soldiers | Blue; flamers orange, medics white, police navy | Hold where you send them and step back when crowded. Three bites and they are infected |
| Walkers | Green skin, arms out | Follow people and noise, beat on doors and barricades |
| Runners | Red shirts | Twice as fast, easier to stop |
| Brutes | Huge, purple and green | Break doors and barricades ten times faster |
| Screamers | Pale | Call everyone nearby |

A bitten person turns in 7 to 13 seconds. Behind a broken door it goes faster, and windows flash red while it happens. Four times a night the sewers burst open; diamonds on the clock show when.

Shops, offices, towers, flats, houses, warehouses, a church, the hospital and the police station all hold people. Police station doors are the strongest and shop doors the weakest. Any building can burn or come down, which opens a new way through.

## Running it

```bash
npm install
npm run dev            # http://localhost:5173
npm test               # rules, without a browser
npm run build && npm run preview
npm run test:browser   # needs the preview running
npm run balance -- 12 hard  # plays whole nights and shows what each command is worth
```

Add `?q=low`, `?q=mid` or `?q=high` to the address to fix the graphics level. Otherwise the game picks one and lowers the resolution when frames run slow.

## How it works

- `src/sim/` holds the rules. No graphics and no browser, and the same number always plays out the same way.
  - `world.ts` lays out the city, `fields.ts` spreads walking distances, `sim.ts` moves everyone, `commander.ts` is the computer player.
- `src/render/` draws it with [Three.js](https://threejs.org/). The whole crowd is one draw call, with limbs moved on the graphics card. Street lamps, fires and muzzle flashes are painted into one small light map that every surface reads.
- `src/main.ts` handles controls and panels, `src/audio.ts` makes every sound from scratch.

## History

This game was rebuilt from nothing in December 2026. The original, a hands-off simulator made by OpenClaw on DeepSeek 4 Flash, is kept at the [`classic-v6`](https://github.com/AieatAssam/zombie-sim/tree/classic-v6) tag.

## License

MIT
