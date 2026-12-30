// Visual effects: pooled GPU particles, lightning bolts, shock rings, speed-line overlay and a radial-blur post pass.
import { THREE, clamp, lerp, makeCanvas } from './util.js';
import { A } from './assets.js';
import { G } from './materials.js';

/* ---------------------------------------------------------------- particles (fixed pool, swap-remove) */
export class ParticleSystem {
  constructor(cap, additive) {
    this.cap = cap; this.n = 0;
    this.pos = new Float32Array(cap * 3); this.col = new Float32Array(cap * 4); this.size = new Float32Array(cap);
    this.vel = new Float32Array(cap * 3); this.life = new Float32Array(cap); this.maxLife = new Float32Array(cap);
    this.s0 = new Float32Array(cap); this.s1 = new Float32Array(cap); this.a0 = new Float32Array(cap);
    this.grav = new Float32Array(cap); this.drag = new Float32Array(cap);
    const g = (this.geo = new THREE.BufferGeometry());
    this.aPos = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.aCol = new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage);
    this.aSize = new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.aPos); g.setAttribute('aColor', this.aCol); g.setAttribute('aSize', this.aSize);
    g.setDrawRange(0, 0);
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { uScale: { value: 800 } },
      vertexShader: 'attribute vec4 aColor; attribute float aSize; uniform float uScale; varying vec4 vC; void main(){ vC=aColor; vec4 mv=modelViewMatrix*vec4(position,1.); gl_PointSize=min(aSize*uScale/max(-mv.z,.5),180.); gl_Position=projectionMatrix*mv; }',
      fragmentShader: `varying vec4 vC; void main(){ float d=length(gl_PointCoord-.5)*2.; float a=smoothstep(1.,0.,d); a*=a; ${additive ? 'gl_FragColor=vec4(vC.rgb*vC.a*a*5.0,vC.a*a);' : 'gl_FragColor=vec4(vC.rgb,vC.a*a);'} }`,
    });
    this.points = new THREE.Points(g, this.mat); this.points.frustumCulled = false;
  }
  emit(x, y, z, vx, vy, vz, life, s0, s1, r, g, b, a, grav = 0, drag = 0) {
    if (this.n >= this.cap) return;
    const i = this.n++, i3 = i * 3, i4 = i * 4;
    this.pos[i3] = x; this.pos[i3 + 1] = y; this.pos[i3 + 2] = z; this.vel[i3] = vx; this.vel[i3 + 1] = vy; this.vel[i3 + 2] = vz;
    this.life[i] = this.maxLife[i] = life; this.s0[i] = s0; this.s1[i] = s1; this.a0[i] = a; this.grav[i] = grav; this.drag[i] = drag;
    this.col[i4] = r; this.col[i4 + 1] = g; this.col[i4 + 2] = b; this.col[i4 + 3] = 0; this.size[i] = s0;
  }
  update(dt, viewH, fov) {
    this.mat.uniforms.uScale.value = viewH / (2 * Math.tan((fov * Math.PI) / 360));
    const { pos, vel, life, maxLife, s0, s1, a0, grav, drag, col, size } = this;
    for (let i = 0; i < this.n; i++) {
      life[i] -= dt;
      if (life[i] <= 0) { // swap with last
        const l = --this.n; if (i === l) break;
        const i3 = i * 3, l3 = l * 3, i4 = i * 4, l4 = l * 4;
        pos[i3] = pos[l3]; pos[i3 + 1] = pos[l3 + 1]; pos[i3 + 2] = pos[l3 + 2]; vel[i3] = vel[l3]; vel[i3 + 1] = vel[l3 + 1]; vel[i3 + 2] = vel[l3 + 2];
        life[i] = life[l]; maxLife[i] = maxLife[l]; s0[i] = s0[l]; s1[i] = s1[l]; a0[i] = a0[l]; grav[i] = grav[l]; drag[i] = drag[l];
        col[i4] = col[l4]; col[i4 + 1] = col[l4 + 1]; col[i4 + 2] = col[l4 + 2]; i--; continue;
      }
      const i3 = i * 3, k = Math.max(0, 1 - drag[i] * dt);
      vel[i3] *= k; vel[i3 + 1] = vel[i3 + 1] * k + grav[i] * dt; vel[i3 + 2] *= k;
      pos[i3] += vel[i3] * dt; pos[i3 + 1] += vel[i3 + 1] * dt; pos[i3 + 2] += vel[i3 + 2] * dt;
      const t = 1 - life[i] / maxLife[i];
      size[i] = s0[i] + (s1[i] - s0[i]) * t;
      col[i * 4 + 3] = a0[i] * (1 - t) * Math.min(1, t * 12);
    }
    this.geo.setDrawRange(0, this.n);
    this.aPos.needsUpdate = this.aCol.needsUpdate = this.aSize.needsUpdate = true;
  }
  clear() { this.n = 0; this.geo.setDrawRange(0, 0); }
  dispose() { this.geo.dispose(); this.mat.dispose(); }
}

/* ---------------------------------------------------------------- textured, sun-lit smoke / dust / fire puffs */
export class SmokeSystem {
  constructor(cap) {
    this.cap = cap; this.n = 0; const F = (k) => new Float32Array(cap * k);
    this.pos = F(3); this.col = F(4); this.ext = F(4); /* size, rotation, cell, heat */ this.vel = F(3); this.dyn = F(8); /* life, max, s0, s1, a0, buoyancy, drag, spin */ this.heat0 = F(1);
    const g = (this.geo = new THREE.BufferGeometry()); this.attrs = [];
    for (const [n, a, k] of [['position', this.pos, 3], ['aCol', this.col, 4], ['aExt', this.ext, 4]]) { const b = new THREE.BufferAttribute(a, k).setUsage(THREE.DynamicDrawUsage); g.setAttribute(n, b); this.attrs.push(b); }
    g.setDrawRange(0, 0);
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, premultipliedAlpha: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendEquation: THREE.AddEquation,
      uniforms: { tMap: { value: A.tex.smoke }, uScale: { value: 800 }, uSunCol: G.uSunCol, uAmbTop: G.uAmbTop, uAmbBot: G.uAmbBot },
      vertexShader: 'attribute vec4 aCol,aExt; uniform float uScale; varying vec4 vC,vE; void main(){ vC=aCol; vE=aExt; vec4 mv=modelViewMatrix*vec4(position,1.); float d=max(-mv.z,.3); vC.a*=smoothstep(.8,3.5,d); gl_PointSize=min(aExt.x*uScale/d,620.); gl_Position=projectionMatrix*mv; }',
      fragmentShader: `uniform sampler2D tMap; uniform vec3 uSunCol,uAmbTop,uAmbBot; varying vec4 vC,vE;
        void main(){ vec2 p=gl_PointCoord-.5; float c=cos(vE.y),s=sin(vE.y); p=mat2(c,-s,s,c)*p*.98; if(max(abs(p.x),abs(p.y))>.5) discard; vec2 q=p+.5; q.y=1.-q.y; float cell=floor(vE.z+.5); vec4 t=texture2D(tMap,vec2((mod(cell,4.)+q.x)/4.,(1.-floor(cell/4.)+q.y)/2.));
          float a=t.a*vC.a; vec3 col=vC.rgb*(mix(uAmbBot,uAmbTop,.7)*1.1+uSunCol*(.10+.42*t.g*t.g)); float h=vE.w; float f=clamp(t.r*1.25*h-(1.-h)*.35,0.,1.);
          vec3 fire=mix(vec3(1.4,.14,.01),vec3(8.,3.1,.65),smoothstep(.15,.85,f))*f*1.7; col=mix(col,col*.12,smoothstep(0.,.25,h)); gl_FragColor=vec4(col*a+fire*t.a*min(vC.a*1.6,1.),a*(1.-f*.35)); }`,
    });
    this.points = new THREE.Points(g, this.mat); this.points.frustumCulled = false; this.points.renderOrder = 5;
  }
  emit(x, y, z, vx, vy, vz, life, s0, s1, r, g, b, a, buoy = 0, drag = 0, heat = 0) {
    if (this.n >= this.cap) return; const i = this.n++, j = i * 3, k = i * 4, d = i * 8;
    this.pos[j] = x; this.pos[j + 1] = y; this.pos[j + 2] = z; this.vel[j] = vx; this.vel[j + 1] = vy; this.vel[j + 2] = vz; this.col[k] = r; this.col[k + 1] = g; this.col[k + 2] = b; this.col[k + 3] = 0;
    this.ext[k] = s0; this.ext[k + 1] = Math.random() * 6.28; this.ext[k + 2] = (Math.random() * 8) | 0; this.ext[k + 3] = heat; this.heat0[i] = heat; this.dyn.set([life, life, s0, s1, a, buoy, drag, (Math.random() - 0.5) * 1.2], d);
  }
  update(dt, viewH, fov) {
    this.mat.uniforms.uScale.value = viewH / (2 * Math.tan((fov * Math.PI) / 360)); const { pos, vel, col, ext, dyn, heat0 } = this;
    for (let i = 0; i < this.n; i++) {
      const d = i * 8, j = i * 3, k = i * 4; dyn[d] -= dt;
      if (dyn[d] <= 0) { const l = --this.n; if (i === l) break; pos.copyWithin(j, l * 3, l * 3 + 3); vel.copyWithin(j, l * 3, l * 3 + 3); col.copyWithin(k, l * 4, l * 4 + 4); ext.copyWithin(k, l * 4, l * 4 + 4); dyn.copyWithin(d, l * 8, l * 8 + 8); heat0[i] = heat0[l]; i--; continue; }
      const q = Math.max(0, 1 - dyn[d + 6] * dt), t = 1 - dyn[d] / dyn[d + 1]; vel[j] *= q; vel[j + 1] = vel[j + 1] * q + dyn[d + 5] * dt; vel[j + 2] *= q; pos[j] += vel[j] * dt; pos[j + 1] += vel[j + 1] * dt; pos[j + 2] += vel[j + 2] * dt;
      ext[k] = dyn[d + 2] + (dyn[d + 3] - dyn[d + 2]) * (1 - (1 - t) * (1 - t)); ext[k + 1] += dyn[d + 7] * dt; ext[k + 3] = heat0[i] * Math.max(0, 1 - t * 1.9); col[k + 3] = dyn[d + 4] * Math.min(1, t * 9) * (1 - t) * (1 - t * 0.35);
    }
    this.geo.setDrawRange(0, this.n); for (const a of this.attrs) { a.updateRange.count = this.n * a.itemSize; a.needsUpdate = true; }
  }
  dispose() { this.geo.dispose(); this.mat.dispose(); }
}

/* ---------------------------------------------------------------- lightning */
export class Bolts {
  constructor(group, count = 10) {
    this.items = []; const SEG = 14;
    for (let i = 0; i < count; i++) {
      const lines = [];
      for (const [col, op] of [[0x9fd8ff, 1], [0xffffff, 1]]) {
        const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SEG * 3), 3));
        const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: op, blending: THREE.AdditiveBlending, depthWrite: false }));
        l.frustumCulled = false; l.visible = false; group.add(l); lines.push(l);
      }
      this.items.push({ lines, life: 0, max: 0, a: new THREE.Vector3(), b: new THREE.Vector3(), from: null, to: null, jit: 1, SEG });
    }
  }
  fire(from, to, life, jit = 1.2, ha = 0.9, hb = 0.9) {
    const it = this.items.find((i) => i.life <= 0); if (!it) return;
    it.life = it.max = life; it.from = from; it.to = to; it.jit = jit; it.ha = ha; it.hb = hb; it.lines.forEach((l) => (l.visible = true));
  }
  fireFree(ax, ay, az, bx, by, bz, life, jit = 0.5) {
    const it = this.items.find((i) => i.life <= 0); if (!it) return;
    it.life = it.max = life; it.from = null; it.to = null; it.a.set(ax, ay, az); it.b.set(bx, by, bz); it.jit = jit; it.lines.forEach((l) => (l.visible = true));
  }
  update(dt) {
    for (const it of this.items) {
      if (it.life <= 0) continue;
      it.life -= dt;
      if (it.life <= 0) { it.lines.forEach((l) => (l.visible = false)); continue; }
      if (it.from) it.a.set(it.from.x, it.from.y + it.ha, it.from.z);
      if (it.to) it.b.set(it.to.x, it.to.y + it.hb, it.to.z);
      const fade = clamp(it.life / it.max * 2.2, 0, 1);
      it.lines.forEach((l, k) => {
        l.material.opacity = fade; const p = l.geometry.attributes.position.array, n = it.SEG;
        const dx = it.b.x - it.a.x, dy = it.b.y - it.a.y, dz = it.b.z - it.a.z;
        for (let i = 0; i < n; i++) {
          const t = i / (n - 1), w = Math.sin(t * Math.PI) * it.jit * (k ? 0.6 : 1);
          p[i * 3] = it.a.x + dx * t + (Math.random() - 0.5) * w * 2; p[i * 3 + 1] = it.a.y + dy * t + (Math.random() - 0.5) * w * 2; p[i * 3 + 2] = it.a.z + dz * t + (Math.random() - 0.5) * w * 2;
        }
        l.geometry.attributes.position.needsUpdate = true;
      });
    }
  }
  clear() { for (const it of this.items) { it.life = 0; it.lines.forEach((l) => (l.visible = false)); } }
}

/* ---------------------------------------------------------------- expanding shock rings */
export class Rings {
  constructor(group, count = 3) {
    this.items = []; const geo = new THREE.RingGeometry(0.88, 1, 56).rotateX(-Math.PI / 2); geo.userData.shared = true; this.geo = geo;
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xff3d8b, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
      m.visible = false; m.frustumCulled = false; group.add(m); this.items.push({ m, t: 0, dur: 0.7, r: 30 });
    }
  }
  fire(x, y, z, r, color, dur = 0.7) {
    const it = this.items.find((i) => i.t <= 0) || this.items[0];
    it.t = it.dur = dur; it.r = r; it.m.material.color.setHex(color); it.m.position.set(x, y + 0.3, z); it.m.visible = true;
  }
  update(dt) {
    for (const it of this.items) {
      if (it.t <= 0) continue; it.t -= dt;
      if (it.t <= 0) { it.m.visible = false; continue; }
      const k = 1 - it.t / it.dur, e = 1 - Math.pow(1 - k, 3);
      it.m.scale.setScalar(Math.max(0.1, it.r * e)); it.m.material.opacity = (1 - k) * 0.95;
    }
  }
  clear() { for (const it of this.items) { it.t = 0; it.m.visible = false; } }
}

/* ---------------------------------------------------------------- pickup halos */
export class GlowPoints {
  constructor(positions, colors, sizes) {
    const g = new THREE.BufferGeometry();
    this.sizeAttr = new THREE.Float32BufferAttribute(sizes, 1);
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3)); g.setAttribute('aCol', new THREE.Float32BufferAttribute(colors, 3)); g.setAttribute('aSize', this.sizeAttr);
    this.base = sizes.slice();
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uScale: { value: 800 }, uTime: { value: 0 } },
      vertexShader: 'attribute vec3 aCol; attribute float aSize; uniform float uScale,uTime; varying vec3 vC; void main(){ vC=aCol; vec4 mv=modelViewMatrix*vec4(position,1.); float p=1.+.15*sin(uTime*4.+position.x*.3); gl_PointSize=min(aSize*p*uScale/max(-mv.z,1.),140.); gl_Position=projectionMatrix*mv; }',
      fragmentShader: 'varying vec3 vC; void main(){ float d=length(gl_PointCoord-.5)*2.; float a=pow(max(1.-d,0.),2.); gl_FragColor=vec4(vC*a*1.3,a); }',
    });
    this.points = new THREE.Points(g, this.mat); this.points.frustumCulled = false; this.geo = g;
  }
  setActive(i, on) { this.sizeAttr.array[i] = on ? this.base[i] : 0; this.sizeAttr.needsUpdate = true; }
  update(time, viewH, fov) { this.mat.uniforms.uTime.value = time; this.mat.uniforms.uScale.value = viewH / (2 * Math.tan((fov * Math.PI) / 360)); }
  dispose() { this.geo.dispose(); this.mat.dispose(); }
}

/* HDR scene -> bloom -> sun shafts -> motion blur -> filmic tone curve. Always the last step, so every quality level has the same colours. */
export class PostFX {
  constructor(renderer) {
    this.renderer = renderer; this.rt = null; this.w = 0; this.h = 0; this.samples = -1; this.bloom = true; this.rays = true; this.scale = 1; this.fxaa = true; this.mirror = null;
    const gl = renderer.getContext(); this.hdr = renderer.capabilities.isWebGL2 && !!(renderer.extensions.get('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float')); this.type = this.hdr ? THREE.HalfFloatType : THREE.UnsignedByteType;
    this.scene = new THREE.Scene(); this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const base = { depthTest: false, depthWrite: false, vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }' }, V2 = (a = 0, b = 0) => ({ value: new THREE.Vector2(a, b) }), T = () => ({ value: null });
    const M = (uniforms, fragmentShader) => new THREE.ShaderMaterial({ ...base, uniforms, fragmentShader });
    // uS: the part of the scene target in use. Changing it scales the 3D resolution without reallocating anything.
    this.mBright = M({ t: T(), uPx: V2(), uThr: { value: 1 }, uS: { value: 1 } }, `uniform sampler2D t; uniform vec2 uPx; uniform float uThr,uS; varying vec2 vUv; vec3 g(vec2 o){ return min(texture2D(t,min((vUv+uPx*o)*uS,vec2(uS-.002))).rgb,24.); } void main(){ vec3 c=(g(vec2(-1,-1))+g(vec2(1,-1))+g(vec2(-1,1))+g(vec2(1,1)))*.25; float l=max(c.r,max(c.g,c.b)); gl_FragColor=vec4(c*smoothstep(uThr,uThr*2.2,l),1.); }`);
    this.mBlur = M({ t: T(), uDir: V2() }, `uniform sampler2D t; uniform vec2 uDir; varying vec2 vUv; void main(){ vec3 c=texture2D(t,vUv).rgb*.2270270270; c+=(texture2D(t,vUv+uDir*1.3846153846).rgb+texture2D(t,vUv-uDir*1.3846153846).rgb)*.3162162162; c+=(texture2D(t,vUv+uDir*3.2307692308).rgb+texture2D(t,vUv-uDir*3.2307692308).rgb)*.0702702703; gl_FragColor=vec4(c,1.); }`);
    this.mRays = M({ t: T(), uSun: V2(), uK: { value: 0 } }, `uniform sampler2D t; uniform vec2 uSun; uniform float uK; varying vec2 vUv; void main(){ vec2 d=(uSun-vUv)/16.*.85; vec2 p=vUv+d*fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))); float w=1.; vec3 c=vec3(0.); for(int i=0;i<16;i++){ p+=d; vec3 k=min(texture2D(t,p).rgb,3.); c+=k*w*smoothstep(.25,1.2,min(k.r,min(k.g,k.b*1.6))); w*=.92; } gl_FragColor=vec4(c/16.*uK,1.); }`);
    this.mat = M({ t: T(), tB: T(), tC: T(), tR: T(), tM: T(), uS: { value: 1 }, uPx: V2(), uFx: { value: 1 }, uMir: { value: new THREE.Vector4() }, uStrength: { value: 0 }, uAb: { value: 0 }, uVig: { value: 0.3 }, uCenter: V2(0.5, 0.5), uBloom: { value: 0 }, uExp: { value: 1 }, uTime: { value: 0 }, uRay: { value: 0 }, uLines: { value: 0 }, uLineCol: { value: new THREE.Vector3(0.8, 0.88, 1) }, uFlash: { value: 0 }, uAsp: { value: 1.7 }, uMask: { value: 0 }, uRew: { value: 0 }, uSharp: { value: 0.3 } }, `
      uniform sampler2D t,tB,tC,tR,tM; uniform float uS,uFx,uStrength,uAb,uVig,uBloom,uExp,uTime,uRay,uLines,uFlash,uAsp,uMask,uRew,uSharp; uniform vec2 uCenter,uPx; uniform vec4 uMir; uniform vec3 uLineCol; varying vec2 vUv;
      vec3 aces(vec3 x){ mat3 a=mat3(.59719,.07600,.02840,.35458,.90834,.13383,.04823,.01566,.83777),b=mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602); x=a*x; x=(x*(x+.0245786)-.000090537)/(x*(.983729*x+.4329510)+.238081); return clamp(b*x,0.,1.); }
      vec3 S(vec2 u){ return texture2D(t,clamp(u,vec2(0.),vec2(.9985))*uS).rgb; }
      vec4 S4(vec2 u){ vec4 c=texture2D(t,clamp(u,vec2(0.),vec2(.9985))*uS); c.a=uMask>.5?clamp(c.a,0.,1.):1.; return c; }   // a = 0 on the cabin
      float L(vec3 c){ float l=dot(c,vec3(.3,.59,.11))*uExp*1.35; return l/(1.+l); }
      float h1(float n){ return fract(sin(n*127.1)*43758.5453); }
      // edge smoothing on the HDR image, also cleans up the upscale when the 3D resolution drops
      vec3 aa(vec2 u){ vec3 m=S(u); if(uFx<.5) return m; float nw=L(S(u+uPx*vec2(-1,-1))),ne=L(S(u+uPx*vec2(1,-1))),sw=L(S(u+uPx*vec2(-1,1))),se=L(S(u+uPx)),lm=L(m),mn=min(lm,min(min(nw,ne),min(sw,se))),mx=max(lm,max(max(nw,ne),max(sw,se)));
        if(mx-mn<max(.03,mx*.10)) return m; vec2 d=vec2(-((nw+ne)-(sw+se)),(nw+sw)-(ne+se)); float r=max((nw+ne+sw+se)*.03125,.0078),q=1./(min(abs(d.x),abs(d.y))+r); d=clamp(d*q,-6.,6.)*uPx; vec3 a=.5*(S(u-d/6.)+S(u+d/6.)),b=a*.5+.25*(S(u-d*.5)+S(u+d*.5)); float lb=L(b); return lb<mn||lb>mx?a:b; }
      void main(){ vec2 dir=vUv-uCenter; float d=length(dir),m=smoothstep(.24,.9,d); vec3 c;
        if(uRew>.01){ float ln=floor(vUv.y*46.),tk=floor(uTime*14.),tear=step(.86,h1(ln+tk*3.7))*(h1(ln*2.+tk)-.5)*.05*uRew; vec2 w=vUv+vec2(tear+sin(vUv.y*9.+uTime*6.)*.0016*uRew,0.); float ca=(.0025+.012*d)*uRew; c=vec3(S(w+dir*ca).r,S(w).g,S(w-dir*ca).b)+(texture2D(tB,vUv).rgb*.6+texture2D(tC,vUv).rgb*.8)*uBloom; c*=uExp*1.35; c*=1.-uVig*d*d*1.7; c=aces(c); float g=dot(c,vec3(.2126,.7152,.0722)); c=mix(c,vec3(g)*vec3(.62,.92,1.22)+vec3(.0,.012,.03),.78*uRew); c=pow(max(c,0.),vec3(1./2.2)); c*=1.-.10*uRew*step(.5,fract(gl_FragCoord.y/4.)); c+=vec3(.10,.55,.75)*uRew*smoothstep(.42,.95,d)*.45; c+=(fract(sin(dot(gl_FragCoord.xy+fract(uTime)*91.7,vec2(12.9898,78.233)))*43758.5453)-.5)*.06*uRew; gl_FragColor=vec4(c,1.); return; }
        float road=S4(vUv).a,bl=uStrength*m*step(.5,road); if(bl>.004){ c=vec3(0.); float k=0.; float j=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))); for(int i=0;i<7;i++){ float q=(float(i)+j)/7.,w=1.-q*.5; vec4 sm=S4(vUv-dir*uStrength*q*m); w*=sm.a+.001; c+=min(sm.rgb,12.)*w; k+=w; } c/=k; if(bl<.022) c=mix(aa(vUv),c,(bl-.004)/.018); } else c=aa(vUv);
        if(uSharp>.01){ vec3 nb=(S(vUv+vec2(uPx.x,0.))+S(vUv-vec2(uPx.x,0.))+S(vUv+vec2(0.,uPx.y))+S(vUv-vec2(0.,uPx.y)))*.25; vec3 dl=c-nb; c+=clamp(dl,-.3*c-.02,.3*c+.02)*uSharp; }   // light sharpening: keeps the picture crisp when the 3D resolution is lowered
        if(uAb>0.&&road>.5){ vec2 o=dir*uAb*m; c.r=mix(c.r,S(vUv-o).r,.7); c.b=mix(c.b,S(vUv+o).b,.7); }
        c+=(texture2D(tB,vUv).rgb*.55+texture2D(tC,vUv).rgb*.75)*uBloom*mix(.6,1.,road); if(uRay>.001){ vec2 rp=uPx*uS*9.; c+=(texture2D(tR,vUv+rp*vec2(-.9,-.35)).rgb+texture2D(tR,vUv+rp*vec2(.35,-.9)).rgb+texture2D(tR,vUv+rp*vec2(.9,.35)).rgb+texture2D(tR,vUv+rp*vec2(-.35,.9)).rgb)*.25*uRay*mix(.12,1.,road); }
        if(uLines>.01){ vec2 q=dir*vec2(uAsp,1.); float an=atan(q.y,q.x)*38.,id=floor(an),r=length(q),ph=h1(id),fl=fract(r*.55-uTime*(1.6+ph)+ph*7.); float s=step(.72,h1(id+3.))*smoothstep(.5,.0,abs(fract(an)-.5)*(1.2+r))*smoothstep(0.,.25,fl)*smoothstep(.55,.25,fl)*smoothstep(.34,.85,r); c+=uLineCol*s*uLines*road/uExp; }
        vec2 mv=(vUv-uMir.xy)/max(uMir.zw,vec2(.0001)); vec2 ae=abs(mv); float vg=uVig;
        if(uMir.z>0.&&ae.x<1.&&ae.y<1.){ float rx=1.-ae.x*ae.x*.0; vec3 mi=texture2D(tM,vec2(.5-mv.x*.5,.5+mv.y*.5)).rgb; float ed=max((ae.x-1.)*uMir.z*uAsp+.007,(ae.y-1.)*uMir.w+.007); c=ed>0.?vec3(.004):mi*1.05; vg=0.; }
        c*=uExp*1.35; c*=1.-vg*d*d*1.7; c=aces(c); float l=dot(c,vec3(.2126,.7152,.0722)); c=mix(vec3(l),c,1.0); c=pow(max(c,0.),vec3(1./2.2)); { float lm=dot(c,vec3(.299,.587,.114)); c=mix(c,c*c*(3.-2.*c),.26); c*=mix(vec3(1.),vec3(1.055,1.012,.93),smoothstep(.35,1.,lm)); c+=(1.-lm)*(1.-lm)*vec3(-.008,.003,.016); c=c*.978+.012; }   // cinematic grade: gentle S-curve, warm highlights, cool shadows, matte blacks c+=vec3(1.,.93,.6)*uFlash*smoothstep(.2,.9,d);
        c+=(fract(sin(dot(gl_FragCoord.xy+fract(uTime)*91.7,vec2(12.9898,78.233)))*43758.5453)-.5)*.014; gl_FragColor=vec4(c,1.); }`);
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat); this.quad.frustumCulled = false; this.scene.add(this.quad); this._v = new THREE.Vector3(); this._v2 = new THREE.Vector3();
  }
  setSize(w, h, samples) {
    if (this.rt && this.w === w && this.h === h && this.samples === samples) return;
    for (const k of ['rt', 'a', 'b', 'c', 'd', 'r', 'm']) if (this[k]) this[k].dispose();
    this.w = w; this.h = h; this.samples = samples; const o = { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, format: THREE.RGBAFormat, type: this.type, stencilBuffer: true };   // with stencil the depth buffer is 24-bit, without it only 16
    this.rt = samples > 0 && this.renderer.capabilities.isWebGL2 ? new THREE.WebGLMultisampleRenderTarget(w, h, o) : new THREE.WebGLRenderTarget(w, h, o); if (samples > 0 && this.rt.samples !== undefined) this.rt.samples = samples;
    const mk = (k) => new THREE.WebGLRenderTarget(Math.max(2, (w / k) | 0), Math.max(2, (h / k) | 0), { ...o, depthBuffer: false, stencilBuffer: false }); this.a = mk(4); this.b = mk(4); this.c = mk(12); this.d = mk(12); this.r = mk(6);
    this.m = new THREE.WebGLRenderTarget(384, 104, o); this.setScale(this.scale);
  }
  setScale(s) { this.scale = s; const W = Math.max(2, Math.round(this.w * s)), H = Math.max(2, Math.round(this.h * s)); this.rt.viewport.set(0, 0, W, H); this.rt.scissor.set(0, 0, W, H); this.rt.scissorTest = true; this.us = W / this.w; }
  _pass(mat, target) { this.quad.material = mat; this.renderer.setRenderTarget(target); this.renderer.render(this.scene, this.cam); }
  _blur(src, dst, tmp, k) { const u = this.mBlur.uniforms; u.t.value = src.texture; u.uDir.value.set(k / tmp.width, 0); this._pass(this.mBlur, tmp); u.t.value = tmp.texture; u.uDir.value.set(0, k / tmp.height); this._pass(this.mBlur, dst); }
  /** Draw the rear-view image. Uses the shadow map of the last full frame. */
  renderMirror(scene, camera, hide) { const r = this.renderer, a = r.shadowMap.autoUpdate, vis = hide && hide.visible; if (hide) hide.visible = false; r.shadowMap.autoUpdate = false; r.setRenderTarget(this.m); r.clear(); r.render(scene, camera); r.shadowMap.autoUpdate = a; if (hide) hide.visible = vis; }
  render(scene, camera, o) {
    const r = this.renderer, u = this.mat.uniforms, auto = r.shadowMap.autoUpdate; r.shadowMap.autoUpdate = !!o.shadows;
    if (o.split) { const W = this.rt.viewport.z, H = this.rt.viewport.w, h = H >> 1; [camera, o.split.cam].forEach((c, i) => { if (i) o.split.second(); this.rt.viewport.set(0, i ? 0 : H - h, W, h); this.rt.scissor.copy(this.rt.viewport); r.setRenderTarget(this.rt); r.clear(); r.render(scene, c); }); this.rt.viewport.set(0, 0, W, H); this.rt.scissor.set(0, 0, W, H); }
    else { r.setRenderTarget(this.rt); r.clear(); r.render(scene, camera); } r.shadowMap.autoUpdate = false;
    let ray = 0;
    if (this.bloom) {
      const B = this.mBright.uniforms; B.t.value = this.rt.texture; B.uS.value = this.us; B.uPx.value.set(1.2 / this.w, 1.2 / this.h); B.uThr.value = (o.thr || 1.1) / Math.max(o.exposure, 0.3); this._pass(this.mBright, this.b);
      if (this.rays && o.sun) { const v = this._v.copy(camera.position).addScaledVector(o.sun, 1000).project(camera); camera.getWorldDirection(this._v2); const f = this._v2.dot(o.sun); if (f > 0.25 && Math.abs(v.x) < 1.7 && Math.abs(v.y) < 1.7) { ray = Math.min(1, (f - 0.25) * 2.2); this.mRays.uniforms.t.value = this.b.texture; this.mRays.uniforms.uSun.value.set(v.x * 0.5 + 0.5, v.y * 0.5 + 0.5); this.mRays.uniforms.uK.value = 1; this._pass(this.mRays, this.r); } }
      this._blur(this.b, this.b, this.a, 1.4); this._blur(this.b, this.d, this.c, 1.2); this._blur(this.d, this.d, this.c, 2.0);
    }
    u.t.value = this.rt.texture; u.tB.value = this.b.texture; u.tC.value = this.d.texture; u.tR.value = this.r.texture; u.tM.value = this.m.texture; u.uS.value = this.us; u.uPx.value.set(1 / (this.w * this.us), 1 / (this.h * this.us)); u.uFx.value = this.fxaa ? 1 : 0; u.uAsp.value = this.w / this.h;
    if (o.mirror) u.uMir.value.set(...o.mirror); else u.uMir.value.set(0, 0, 0, 0);
    u.uBloom.value = this.bloom ? (o.bloom === undefined ? 0.32 : o.bloom) : 0; u.uRay.value = ray * (o.ray || 0.5); u.uLines.value = o.lines || 0; u.uFlash.value = o.flash || 0; u.uMask.value = o.mask ? 1 : 0; if (o.lineCol) u.uLineCol.value.set(...o.lineCol);
    u.uRew.value = o.rew || 0; u.uSharp.value = this.us < 0.98 ? 0.55 : 0.3; u.uStrength.value = o.blur || 0; u.uAb.value = o.ab || 0; u.uVig.value = o.vig === undefined ? 0.32 : o.vig; u.uCenter.value.set(o.cx || 0.5, o.cy || 0.5); u.uExp.value = o.exposure || 1; u.uTime.value = (performance.now() / 1000) % 100;
    this._pass(this.mat, null); r.shadowMap.autoUpdate = auto;
  }
}

/* Light streaks behind the tail lamps: camera-facing ribbons for all cars in one draw call. */
export class Trails {
  constructor(count, len = 14) {
    const V = count * 2 * len * 2, g = (this.geo = new THREE.BufferGeometry()); this.count = count; this.len = len; this.h = new Float32Array(count * 2 * len * 3); this.live = new Uint8Array(count);
    this.pos = new Float32Array(V * 3); this.dir = new Float32Array(V * 3); this.dat = new Float32Array(V * 2); this.col = new Float32Array(V * 3); this.acc = 0; const idx = [];
    for (let r = 0; r < count * 2; r++) for (let i = 0; i < len; i++) { const b = (r * len + i) * 2; this.dat[b * 2] = -1; this.dat[b * 2 + 2] = 1; if (i < len - 1) idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2); }
    const at = (n, a, k) => { const q = new THREE.BufferAttribute(a, k).setUsage(THREE.DynamicDrawUsage); g.setAttribute(n, q); return q; }; this.attrs = [at('position', this.pos, 3), at('aDir', this.dir, 3), at('aDat', this.dat, 2), at('aCol', this.col, 3)]; g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      vertexShader: 'attribute vec3 aDir,aCol; attribute vec2 aDat; varying vec3 vC; varying float vS; void main(){ vec3 v=cameraPosition-position; float d=length(v); vec3 s=cross(aDir,v); float l=length(s); s=l>1e-4?s/l:vec3(0.,1.,0.); vS=aDat.x; vC=aCol*aDat.y*smoothstep(2.,7.,d); gl_Position=projectionMatrix*viewMatrix*vec4(position+s*aDat.x*(.05+d*.0012),1.); }',
      fragmentShader: 'varying vec3 vC; varying float vS; void main(){ float a=1.-abs(vS); gl_FragColor=vec4(vC*a*a,1.); }' })); this.mesh.frustumCulled = false; this.mesh.renderOrder = 6;
  }
  update(dt, cars, night) {
    this.acc += dt; const step = this.acc > 1 / 60; if (step) this.acc = Math.min(this.acc - 1 / 60, 1 / 60); const n = this.len, H = this.h;
    for (let c = 0; c < this.count; c++) {
      const v = cars[c]; for (let sd = 0; sd < 2; sd++) {
        const r = c * 2 + sd, o = r * n * 3; if (!v) continue; const q = sd ? 0.72 : -0.72, hx = v.x - v.fx * 2.1 - v.fz * q, hy = v.y + 0.72 + (v.hop || 0), hz = v.z - v.fz * 2.1 + v.fx * q;
        if (!this.live[c] || Math.abs(H[o] - hx) + Math.abs(H[o + 2] - hz) > 14) { for (let i = 0; i < n; i++) { H[o + i * 3] = hx; H[o + i * 3 + 1] = hy; H[o + i * 3 + 2] = hz; } if (sd) this.live[c] = 1; }
        else if (step) H.copyWithin(o + 3, o, o + (n - 1) * 3); H[o] = hx; H[o + 1] = hy; H[o + 2] = hz;
        const boost = v.nitroOn ? 1 : 0, sp = clamp((v.kmh - 90) / 160, 0, 1), k = (boost ? 1.5 : 0.5 + night * 0.35) * sp * (v.isPlayer && !boost ? 0 : 1) * (v.wreckT > 0 ? 0 : 1), R = boost ? 0.15 : 1.0, Gc = boost ? 0.75 : 0.05, B = boost ? 2.2 : 0.03;
        for (let i = 0; i < n; i++) { const b = (r * n + i) * 2, j = o + i * 3, a = Math.max(i - 1, 0) * 3 + o, e = Math.min(i + 1, n - 1) * 3 + o, f = k * (1 - i / (n - 1)); for (let s = 0; s < 2; s++) { const p = (b + s) * 3; this.pos[p] = H[j]; this.pos[p + 1] = H[j + 1]; this.pos[p + 2] = H[j + 2]; this.dir[p] = H[a] - H[e]; this.dir[p + 1] = H[a + 1] - H[e + 1]; this.dir[p + 2] = H[a + 2] - H[e + 2]; this.dat[(b + s) * 2 + 1] = f; this.col[p] = R; this.col[p + 1] = Gc; this.col[p + 2] = B; } }
      }
    }
    for (const a of this.attrs) a.needsUpdate = true;
  }
  dispose() { this.geo.dispose(); this.mesh.material.dispose(); }
}
