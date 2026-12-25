import { Kind, SRole, ZRole, type Sim, type ToolId } from '../sim/sim';
import { ARTICLE } from '../sim/sim';

export const TOOL: Record<ToolId, { name: string; about: string }> = {
  rifle: { name: 'Rifles', about: 'Five soldiers with a long reach. Their gunfire draws the infected.' },
  flame: { name: 'Flamers', about: 'Burns whole packs at close range, and sometimes the buildings behind them.' },
  medic: { name: 'Medics', about: 'Cures bitten people before they turn, even behind a broken door, and patches up soldiers.' },
  barricade: { name: 'Barricade', about: 'Blocks a street from wall to wall and boards up the doors beside it. People can still get past.' },
  siren: { name: 'Siren', about: 'Lures infected away for 22 seconds, unless they already have someone closer.' },
  strike: { name: 'Air strike', about: 'Destroys everything in the ring after 3 seconds. Anyone in it dies.' },
  evac: { name: 'Landing zone', about: 'Helicopters fly out 16 people at a time. The noise attracts trouble.' },
  infect: { name: 'Infect', about: 'Someone out in the open turns within seconds.' },
  howl: { name: 'Howl', about: 'Calls the horde to one spot for 22 seconds. Those close by speed up.' },
  runners: { name: 'Runners', about: 'Eight walkers nearby become fast and fragile.' },
  brute: { name: 'Brute', about: 'One walker grows huge. It tears through doors and barricades.' },
  screamer: { name: 'Screamer', about: 'Its shriek calls the horde, and soldiers nearby stop shooting for 2 seconds.' },
  blackout: { name: 'Blackout', about: 'Cuts the power to a district. Soldiers miss more in the dark.' },
};
export const COMMAND_TOOLS: ToolId[] = ['evac', 'rifle', 'flame', 'medic', 'barricade', 'siren', 'strike'];
export const PLAGUE_TOOLS: ToolId[] = ['infect', 'howl', 'runners', 'brute', 'screamer', 'blackout'];

const FIRST = ['Ada', 'Ben', 'Carla', 'Dev', 'Elif', 'Femi', 'Greta', 'Hugo', 'Ines', 'Jonah', 'Kai', 'Lena', 'Milo', 'Nadia', 'Omar', 'Priya', 'Quinn', 'Rosa', 'Sami', 'Tess', 'Uma', 'Viktor', 'Wren', 'Yusuf', 'Zoe', 'Aled', 'Bruna', 'Cato', 'Dina', 'Emil', 'Faye', 'Gus'];
const LAST = ['Abara', 'Bright', 'Costa', 'Dunn', 'Eriksen', 'Fox', 'Garcia', 'Hale', 'Ito', 'Jansen', 'Khan', 'Lowe', 'Moreau', 'Novak', 'Okafor', 'Park', 'Quist', 'Reyes', 'Singh', 'Tan', 'Ueda', 'Vance', 'Webb', 'Young', 'Zeller', 'Marsh', 'Pell', 'Rook'];
const JOB = ['baker', 'bus driver', 'nurse', 'student', 'plumber', 'violin teacher', 'night cleaner', 'accountant', 'florist', 'locksmith', 'retired sailor', 'chess coach', 'bike courier', 'vet', 'roofer', 'pharmacist', 'barista', 'librarian', 'tram driver', 'dog walker', 'electrician', 'wedding singer', 'landlord', 'crossing guard'];

export function who(sim: Sim, i: number): { name: string; line: string; tone: 'civ' | 'zom' | 'sol' } {
  const l = sim.look[i], name = `${FIRST[l % FIRST.length]} ${LAST[(l >> 5) % LAST.length]}`, job = JOB[(l >> 3) % JOB.length];
  if (sim.kind[i] === Kind.Zom) {
    const type = ['Walker', 'Runner', 'Brute', 'Screamer'][sim.role[i]];
    const hint = sim.role[i] === ZRole.Brute ? 'Shrugs off bullets.' : sim.role[i] === ZRole.Screamer ? 'Calls others.' : '';
    return { name: type, line: `Used to be ${name}, ${job}. ${sim.kills[i] ? `Has bitten ${sim.kills[i]}. ` : ''}${hint}`, tone: 'zom' };
  }
  if (sim.kind[i] === Kind.Sol) return { name: `${['Rifleman', 'Flamer', 'Medic', 'Officer'][sim.role[i]]} ${LAST[(l >> 5) % LAST.length]}`, line: sim.turning[i] > 0 ? `Bitten. Turns in ${Math.ceil(sim.turning[i])} s.` : `${sim.kills[i]} infected stopped. ${sim.role[i] === SRole.Medic ? 'Cures people within 12 m.' : ''}`, tone: 'sol' };
  const mood = sim.turning[i] > 0 ? `Bitten. Turns in ${Math.ceil(sim.turning[i])} s.` : sim.inside[i] ? `Hiding in ${ARTICLE[sim.city.buildings[sim.inside[i] - 1].kind]}.` : sim.fear[i] > 0 ? 'Running for their life.' : sim.evacs.length && !sim.lockdown ? 'Trying to get out.' : 'Has not noticed anything yet.';
  return { name, line: `${job[0].toUpperCase()}${job.slice(1)}. ${mood}`, tone: 'civ' };
}
