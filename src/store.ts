/** Settings kept in the browser. Some browsers block storage, and the game must still start there. */
export const store = {
  get(key: string): string | null { try { return localStorage.getItem(key); } catch { return null; } },
  set(key: string, value: string): void { try { localStorage.setItem(key, value); } catch { /* not kept, and that is fine */ } },
};
