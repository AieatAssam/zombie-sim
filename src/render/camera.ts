import * as THREE from 'three';
import { HALF } from '../sim/world';

/** A map camera: slides over the city, turns, and tips lower as it comes in close. */
export class Rig {
  readonly cam = new THREE.PerspectiveCamera(38, 1, 1, 900);
  x = 0; z = 0; dist = 118; yaw = 0.62; tilt = 0;
  private cx = 0; private cz = 0; private cd = 190; private cy = 0.3; private ct = 0;
  private shake = 0;
  private ray = new THREE.Raycaster();
  private v2 = new THREE.Vector2();
  /** a person to stay with, in the first-hand view */
  follow: { x: number; z: number } | null = null;

  jump(x: number, z: number, dist = 190): void { this.x = this.cx = x; this.z = this.cz = z; this.cd = dist; }
  look(x: number, z: number, dist?: number): void { this.x = x; this.z = z; if (dist) this.dist = dist; }
  kick(x: number, z: number, power: number): void { this.shake = Math.min(1.6, this.shake + power * this.nearness(x, z)); }
  /** 1 where the camera looks, 0 from 140 m away */
  nearness(x: number, z: number): number { return Math.max(0, 1 - Math.hypot(x - this.cx, z - this.cz) / 140); }

  pan(dx: number, dy: number, height: number): void {
    const k = (this.dist * 2 * Math.tan((this.cam.fov * Math.PI) / 360)) / height;
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw), f = 1 / Math.sin(this.pitch());
    this.x -= (dx * c + dy * s * f) * k; this.z -= (-dx * s + dy * c * f) * k;
  }
  /** zoom, keeping the ground point under the pointer in place */
  zoom(f: number, at?: { x: number; z: number } | null): void {
    const old = this.dist;
    this.dist = Math.min(215, Math.max(16, this.dist * f));
    if (at && !this.follow) { const k = 1 - this.dist / old; this.x += (at.x - this.x) * k; this.z += (at.z - this.z) * k; }
  }
  private pitch(d = this.dist, t = this.tilt): number { return Math.min(1.45, Math.max(0.42, 0.7 + Math.min(1, (d - 16) / 110) * 0.38 + t)); }

  update(dt: number, calm: boolean): void {
    this.x = Math.min(HALF, Math.max(-HALF, this.x)); this.z = Math.min(HALF, Math.max(-HALF, this.z));
    this.tilt = Math.min(0.5, Math.max(-0.35, this.tilt));
    if (this.follow) { this.x = this.follow.x; this.z = this.follow.z; }
    const k = 1 - Math.exp(-dt * 11), s = 1 - Math.exp(-dt * 7);
    this.cx += (this.x - this.cx) * k; this.cz += (this.z - this.cz) * k; this.cd += (this.dist - this.cd) * s; this.cy += (this.yaw - this.cy) * k; this.ct += (this.tilt - this.ct) * k;
    this.shake *= Math.exp(-dt * 4.5);
    const p = this.pitch(this.cd, this.ct), j = calm ? 0 : this.shake * this.shake * 1.1, t = performance.now() / 1000;
    const h = Math.cos(p) * this.cd;
    const low = this.follow ? 1.8 : 0;
    this.cam.position.set(this.cx + Math.sin(this.cy) * h + Math.sin(t * 47) * j, Math.sin(p) * this.cd + low + Math.sin(t * 53) * j, this.cz + Math.cos(this.cy) * h + Math.cos(t * 41) * j);
    this.cam.lookAt(this.cx, low, this.cz);
    this.cam.updateMatrixWorld();
  }
  ground(nx: number, ny: number, y = 0): { x: number; z: number } | null {
    this.ray.setFromCamera(this.v2.set(nx, ny), this.cam);
    const { origin: o, direction: d } = this.ray.ray;
    if (d.y > -0.02) return null;
    const t = (y - o.y) / d.y;
    return { x: o.x + d.x * t, z: o.z + d.z * t };
  }
  /** ease of reading: heading of the view, for steering */
  get heading(): number { return this.cy; }
}
