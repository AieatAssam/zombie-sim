import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventLog, eventsSince } from '../eventLog';
import { Simulation, type SimEvent } from '../simulation';

const event = (n: number): SimEvent => ({ time: n, day: 1, text: `event ${n}`, type: 'info' });

/** Just enough of an element for the log: rows with text, and a scroll position. */
function fakeList() {
  const children: any[] = [];
  return {
    children,
    scrollTop: 0,
    get scrollHeight() { return children.length; },
    get firstElementChild() { return children[0] ?? null; },
    appendChild(el: any) { el.remove = () => children.splice(children.indexOf(el), 1); children.push(el); },
    replaceChildren() { children.length = 0; },
  };
}

describe('Event log', () => {
  beforeEach(() => vi.stubGlobal('document', { createElement: () => ({}) }));
  afterEach(() => vi.unstubAllGlobals());

  it('finds new events in a list that drops its oldest entries', () => {
    const events = [1, 2, 3, 4].map(event);
    expect(eventsSince(events, null)).toEqual(events);
    expect(eventsSince(events.slice(1), events[2])).toEqual([events[3]]);
    expect(eventsSince(events, events[3])).toEqual([]);
    // The last event seen has already been dropped
    expect(eventsSince(events, event(0))).toEqual(events);
  });

  it('keeps showing new events after the first 100', () => {
    const sim = new Simulation();
    const list = fakeList();
    const log = new EventLog(list as unknown as HTMLElement);
    for (let i = 1; i <= 400; i++) {
      sim['logEvent'](`event ${i}`, 'info');
      log.update(sim.getRecentEvents(100));
      expect(list.children[list.children.length - 1].textContent).toBe(`[D1] event ${i}`);
    }
    expect(list.children.length).toBe(100);
    expect(list.children[0].textContent).toBe('[D1] event 301');
  });

  it('starts empty after a reset', () => {
    const sim = new Simulation();
    const list = fakeList();
    const log = new EventLog(list as unknown as HTMLElement);
    sim['logEvent']('old city', 'info');
    log.update(sim.getRecentEvents(100));

    sim.reset();
    log.reset();
    expect(list.children.length).toBe(0);
    log.update(sim.getRecentEvents(100));
    expect(list.children.length).toBe(2);
    expect(list.children[0].textContent).toContain('New city generated');
  });
});
