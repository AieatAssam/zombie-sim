# Zombie Sim: notes for agents

- Merging to `master` publishes https://aieatassam.github.io/zombie-sim/ once the rules and browser jobs pass. Pull requests run the same jobs without publishing.
- `src/sim/` must stay free of the DOM and Three.js, take all randomness from `Rng`, and change only through `Sim.send(command)` and `Sim.step()`. That keeps cities replayable and lets the tests and the balance script run without a browser.
- After changing a number in `src/sim/`, run `npm run balance -- 12 hard`, and `npm run balance -- 12 hard plague` for the outbreak side. Doing nothing should lose every time and "every tool" should win some and lose some. Results swing a lot between cities: compare tools over at least 24 cities (`npm run balance -- 24 hard every,siren`) and treat a gap of a win or two as chance. In December 2026 only rifles, flamers, landing zones and Infect clearly mattered to the computer players, which are a weak stand-in for a person.
- Keep the picture dark and saturated with people as the brightest thing. No fog, and only a small glow.
- The crowd, the particles and the lights are each one draw. Add to those batches instead of adding meshes per object. The browser test fails above 120 draws.
- Panels are road signs: flat colour, rounded corners, an inner line, Overpass, sentence case, no emoji. Pictograms live in `src/ui/icons.ts`.
- When rules, commands, controls or looks change, update README.md, the descriptions in `src/ui/text.ts` and the help list in `menu()` in `src/main.ts`. Replace `screenshot-v<N>.png` with the next number after a big visual change and delete the old one.
- Check desktop, phone upright and phone on its side. Touch places a command in two steps on purpose.
