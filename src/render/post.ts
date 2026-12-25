import * as THREE from 'three';

const VS = 'varying vec2 v; void main(){ v = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }';

/** Draws the scene off screen, adds a small glow to things that are truly bright, then grades for contrast. */
export class Post {
  bloom = true;
  private main: THREE.WebGLRenderTarget;
  private a: THREE.WebGLRenderTarget;
  private b: THREE.WebGLRenderTarget;
  private scene = new THREE.Scene();
  private cam = new THREE.Camera();
  private quad: THREE.Mesh;
  private down: THREE.ShaderMaterial;
  private blur: THREE.ShaderMaterial;
  readonly grade: THREE.ShaderMaterial;

  constructor(samples: number) {
    this.main = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples, stencilBuffer: true, resolveDepthBuffer: false, resolveStencilBuffer: false });
    this.a = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false });
    this.b = this.a.clone();
    const m = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial => new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader, uniforms, depthTest: false, depthWrite: false });
    this.down = m('varying vec2 v; uniform sampler2D t; uniform vec2 px; void main(){ vec3 c = vec3(0.0); for (int i = 0; i < 4; i++) { vec2 o = vec2(i < 2 ? -1.0 : 1.0, (i == 0 || i == 2) ? -1.0 : 1.0); c += min(texture2D(t, v + o * px).rgb, vec3(6.0)); } c *= 0.25; float l = max(c.r, max(c.g, c.b)); gl_FragColor = vec4(c * smoothstep(1.05, 2.4, l), 1.0); }', { t: { value: null }, px: { value: new THREE.Vector2() } });
    this.blur = m('varying vec2 v; uniform sampler2D t; uniform vec2 px; void main(){ vec3 c = texture2D(t, v).rgb * 0.227; c += (texture2D(t, v + px * 1.38).rgb + texture2D(t, v - px * 1.38).rgb) * 0.316; c += (texture2D(t, v + px * 3.23).rgb + texture2D(t, v - px * 3.23).rgb) * 0.0703; gl_FragColor = vec4(c, 1.0); }', { t: { value: null }, px: { value: new THREE.Vector2() } });
    this.grade = m(`varying vec2 v; uniform sampler2D t; uniform sampler2D g; uniform float glow, hurt, warm, flash, exposure;
      void main(){ vec3 c = texture2D(t, v).rgb + texture2D(g, v).rgb * glow;
        c = max(c, 0.0) * exposure * (1.0 + flash);
        float m = max(c.r, max(c.g, c.b)), k = m < 0.55 ? m : 0.55 + 0.45 * (1.0 - exp((0.55 - m) * 1.5));
        vec3 own = mix(c, 0.55 + 0.45 * (1.0 - exp((0.55 - c) * 1.5)), step(0.55, c));
        c *= k / max(m, 1e-4);                                     // highlights roll off together, so colour survives
        c = mix(c, own, 0.8 * smoothstep(1.3, 5.0, m));            // only fire and lamps run hotter: orange to yellow to white
        float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
        c = max(mix(vec3(l), c, 1.16), 0.0);                       // keep colour strong
        c *= mix(vec3(1.0), mix(vec3(0.86, 0.9, 1.14), vec3(1.1, 1.0, 0.86), smoothstep(0.02, 0.45, l)), warm); // low sun: gold light, blue shade
        c = pow(c, vec3(1.0 / 2.2));
        c = mix(c, c * c * (3.0 - 2.0 * c), 0.42);                 // and shadows properly dark
        vec2 q = v - 0.5; float vig = dot(q, q);
        c *= 1.0 - vig * 0.55; c *= mix(vec3(1.0), vec3(0.92, 0.22, 0.2), hurt * smoothstep(0.14, 0.5, vig)); // losing: the edges bleed, and stay dark
        gl_FragColor = vec4(c, 1.0); }`, { t: { value: null }, g: { value: null }, glow: { value: 0.55 }, hurt: { value: 0 }, warm: { value: 0 }, flash: { value: 0 }, exposure: { value: 1 } });
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.quad = new THREE.Mesh(geo, this.grade); this.quad.frustumCulled = false; this.scene.add(this.quad);
  }
  /** change the edge smoothing without rebuilding anything else */
  smooth(samples: number): void { if (this.main.samples !== samples) { this.main.dispose(); this.main.samples = samples; } }
  size(w: number, h: number): void { this.main.setSize(w, h); const a = Math.max(2, w >> 2), b = Math.max(2, h >> 2); this.a.setSize(a, b); this.b.setSize(a, b); }
  private pass(r: THREE.WebGLRenderer, m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null): void { this.quad.material = m; r.setRenderTarget(to); r.render(this.scene, this.cam); }
  render(r: THREE.WebGLRenderer, scene: THREE.Scene, cam: THREE.Camera): void {
    r.setRenderTarget(this.main); r.clear(); r.render(scene, cam);
    if (this.bloom) {
      this.down.uniforms.t.value = this.main.texture; this.down.uniforms.px.value.set(1 / this.main.width, 1 / this.main.height); this.pass(r, this.down, this.a);
      for (const s of [1, 2]) {
        this.blur.uniforms.t.value = this.a.texture; this.blur.uniforms.px.value.set(s / this.a.width, 0); this.pass(r, this.blur, this.b);
        this.blur.uniforms.t.value = this.b.texture; this.blur.uniforms.px.value.set(0, s / this.a.height); this.pass(r, this.blur, this.a);
      }
    }
    this.grade.uniforms.t.value = this.main.texture; this.grade.uniforms.g.value = this.a.texture; this.grade.uniforms.glow.value = this.bloom ? 0.55 : 0;
    this.pass(r, this.grade, null);
  }
}
