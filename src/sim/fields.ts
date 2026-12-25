import { N } from './world';

export const FAR = 1e6;
const DX = [1, -1, 0, 0, 1, 1, -1, -1];
const DZ = [0, 0, 1, -1, 1, -1, 1, -1];

const BUCKETS = 512;

/**
 * Walking distance from every cell to the nearest goal, spread outwards ring by ring.
 * Goals can start with a head start or a handicap, so one field can weigh "near" against "loud".
 */
export class Field {
  readonly dist = new Float32Array(N * N).fill(FAR);
  // one bucket per metre of distance, each a linked list of cells
  private static head = new Int32Array(BUCKETS).fill(-1);
  private static cell = new Int32Array(N * N * 9);
  private static link = new Int32Array(N * N * 9);
  private seeds: number[] = [];

  begin(): void { this.dist.fill(FAR); this.seeds.length = 0; }

  seed(cell: number, cost: number): void {
    if (cost < this.dist[cell]) { this.dist[cell] = cost; this.seeds.push(cell); }
  }

  /** cost[c] is the price of stepping onto cell c in metres; anything >= FAR is impassable */
  run(cost: Float32Array, limit = FAR): void {
    const { head, cell, link } = Field;
    const dist = this.dist;
    if (!this.seeds.length) return;
    let base = 1e9;
    for (const c of this.seeds) base = Math.min(base, Math.floor(dist[c]));
    let used = 0, waiting = 0;
    for (const c of this.seeds) {
      const b = (Math.floor(dist[c]) - base) & (BUCKETS - 1);
      cell[used] = c; link[used] = head[b]; head[b] = used++; waiting++;
    }
    const last = cell.length - 8;
    for (let ring = 0; waiting > 0 && ring + base <= limit; ring++) {
      const b = ring & (BUCKETS - 1), edge = ring + base;
      while (head[b] >= 0) {
        const e = head[b]; head[b] = link[e]; waiting--;
        const c = cell[e], d = dist[c];
        if (d < edge) { if (Math.floor(d) < edge) continue; }
        const x = c % N, z = (c / N) | 0;
        const open0 = x + 1 < N && cost[c + 1] < FAR, open1 = x > 0 && cost[c - 1] < FAR, open2 = z + 1 < N && cost[c + N] < FAR, open3 = z > 0 && cost[c - N] < FAR;
        for (let k = 0; k < 8; k++) {
          let n: number;
          switch (k) {
            case 0: if (!open0) continue; n = c + 1; break;
            case 1: if (!open1) continue; n = c - 1; break;
            case 2: if (!open2) continue; n = c + N; break;
            case 3: if (!open3) continue; n = c - N; break;
            case 4: if (!open0 || !open2) continue; n = c + 1 + N; break;
            case 5: if (!open0 || !open3) continue; n = c + 1 - N; break;
            case 6: if (!open1 || !open2) continue; n = c - 1 + N; break;
            default: if (!open1 || !open3) continue; n = c - 1 - N; break;
          }
          const step = cost[n];
          if (step >= FAR) continue;
          const nd = d + (k < 4 ? step : step * 1.414);
          if (nd < dist[n] - 1e-3) {
            dist[n] = nd;
            if (used < last) { const q = Math.min(Math.floor(nd) - base, ring + BUCKETS - 1) & (BUCKETS - 1); cell[used] = n; link[used] = head[q]; head[q] = used++; waiting++; }
          }
        }
      }
    }
    head.fill(-1);
  }

  /** neighbour cell that is closest to a goal, or the same cell when already there */
  next(cell: number, cost: Float32Array): number {
    const x = cell % N, z = (cell / N) | 0;
    let best = cell, bd = this.dist[cell];
    for (let k = 0; k < 8; k++) {
      const nx = x + DX[k], nz = z + DZ[k];
      if (nx < 0 || nz < 0 || nx >= N || nz >= N) continue;
      const c = nz * N + nx;
      if (this.dist[c] >= bd) continue;
      if (k >= 4 && (cost[z * N + nx] >= FAR || cost[nz * N + x] >= FAR)) continue;
      bd = this.dist[c]; best = c;
    }
    return best;
  }
}
