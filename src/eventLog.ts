// Event log panel — appends new simulation events as rows

import type { SimEvent } from './simulation';

const MAX_ROWS = 100;

/**
 * Events logged after `last`. The simulation drops old events from the front of
 * its list, so positions and lengths can't be used to tell what is new.
 */
export function eventsSince(events: SimEvent[], last: SimEvent | null): SimEvent[] {
  return last ? events.slice(events.lastIndexOf(last) + 1) : events;
}

export class EventLog {
  private last: SimEvent | null = null;

  constructor(private list: HTMLElement) {}

  update(events: SimEvent[]): void {
    const fresh = eventsSince(events, this.last);
    if (fresh.length === 0) return;
    this.last = fresh[fresh.length - 1];

    for (const ev of fresh) {
      const div = document.createElement('div');
      div.className = `event-entry ${ev.type}`;
      div.textContent = `[D${ev.day}] ${ev.text}`;
      this.list.appendChild(div);
    }
    while (this.list.children.length > MAX_ROWS) this.list.firstElementChild!.remove();
    // Auto-scroll to bottom for new events
    this.list.scrollTop = this.list.scrollHeight;
  }

  reset(): void {
    this.last = null;
    this.list.replaceChildren();
  }
}
