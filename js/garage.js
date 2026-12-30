// Garage showroom: photo-studio lighting, softbox reflections and a polished floor that mirrors the car.
import { THREE } from './util.js';
import { CARS } from './config.js';
import { G, fx, projectSky } from './materials.js';
import { buildCarModel } from './carmodels.js';

export class Garage {
  constructor(renderer) {
    this.scene = new THREE.Scene(); this.scene.fog = new THREE.FogExp2(0x000000, 0.012); this.scene.fog.color.setRGB(0.012, 0.013, 0.016);
    this.camera = new THREE.PerspectiveCamera(30, 1, 0.1, 200);
    this.turn = new THREE.Group(); this.mirror = new THREE.Group(); this.mirror.scale.y = -1; this.scene.add(this.turn, this.mirror);
    // softboxes seen only in reflections
    const es = new THREE.Scene(), bar = (w, h, x, y, z, k, c = [1, 1, 1]) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(...c).multiplyScalar(k), side: THREE.DoubleSide })); m.position.set(x, y, z); m.lookAt(0, 0, 0); es.add(m); };
    es.add(new THREE.Mesh(new THREE.SphereGeometry(60, 16, 10), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.035, 0.038, 0.045), side: THREE.BackSide })));
    bar(16, 5, 0, 13, 0, 6.5); bar(3, 9, -13, 5, 5, 5, [1, 0.86, 0.7]); bar(3, 9, 13, 5, -4, 5, [0.72, 0.86, 1]); bar(18, 1.2, 0, 5, 15, 5); bar(18, 1.2, 0, 4, -15, 6, [1, 0.92, 0.84]); bar(6, 1.0, -11, 8, -11, 7); bar(6, 1.0, 11, 8, 11, 7);
    const pm = new THREE.PMREMGenerator(renderer); this.env = pm.fromScene(es, 0.015, 0.1, 100); pm.dispose(); es.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); }); this.scene.environment = this.env.texture;
    const key = new THREE.DirectionalLight(0xfff2e2, 1.5); key.position.set(4, 8, 5); this.scene.add(key);
    const floor = new THREE.Mesh(new THREE.CircleGeometry(40, 64).rotateX(-Math.PI / 2), fx(new THREE.MeshStandardMaterial({ color: new THREE.Color(0.018, 0.019, 0.022), roughness: 0.35, metalness: 0.2, transparent: true, opacity: 0.86, envMapIntensity: 0.55 }), 'std')); floor.renderOrder = 1; this.scene.add(floor);
    const wall = new THREE.Mesh(new THREE.CylinderGeometry(24, 24, 14, 48, 1, true).translate(0, 7, 0), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, vertexShader: 'varying vec3 p; void main(){ p=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }', fragmentShader: 'varying vec3 p; void main(){ float h=p.y/14.; float a=atan(p.x,p.z); float rib=smoothstep(.46,.5,abs(fract(a*9.)-.5)); vec3 c=vec3(.050,.054,.064)*(1.-h*.75)*(.72+.28*rib); c+=vec3(1.6,1.1,.6)*smoothstep(.006,.0,abs(h-.30))*.9; c+=vec3(.20,.12,.06)*exp(-abs(h-.30)*22.); gl_FragColor=vec4(c,1.); }' })); this.scene.add(wall);
    this.sh = projectSky((d) => { const t = Math.pow(Math.max(d.y, 0), 5) * 3.2, s = Math.pow(Math.max(Math.abs(d.x), 0), 8) * 0.8; return [0.05 + t + s, 0.052 + t + s * 0.92, 0.058 + t + s * 0.88]; });
    this.model = null; this.t = 0; this.yaw = 2.5; this.drag = false; this.pop = 1; this.active = false;
  }
  setCar(index, paint) {
    G.uSH.value = this.sh; G.uRefKind.value = -1;
    for (const k of ['model', 'refl']) if (this[k]) { (k === 'model' ? this.turn : this.mirror).remove(this[k].root); this[k].dispose(); }
    this.model = buildCarModel(CARS[index], paint); this.refl = buildCarModel(CARS[index], paint); this.refl.contact.visible = false; this.refl.setLod(1);
    for (const m of [this.model, this.refl]) { m.setShadow(false); m.uniforms.uDirtAmt.value = m.wheelUniforms.uDirtAmt.value = 0; m.uniforms.uTail.value = 3.2; for (const w of m.wheels) if (w.front) w.pivot.rotation.y = 0.32; }
    this.turn.add(this.model.root); this.mirror.add(this.refl.root); this.pop = 0;
  }
  setPaint(hex) { if (this.model) { this.model.setPaint(hex); this.refl.setPaint(hex); } }
  attach(canvas) {
    let lx = 0; canvas.addEventListener('pointerdown', (e) => { if (this.active) { this.drag = true; lx = e.clientX; } });
    window.addEventListener('pointerup', () => (this.drag = false)); window.addEventListener('pointermove', (e) => { if (this.drag) { this.yaw += (e.clientX - lx) * 0.01; lx = e.clientX; } });
  }
  update(dt) {
    this.t += dt; if (!this.drag) this.yaw += dt * 0.32; this.turn.rotation.y = this.mirror.rotation.y = this.yaw; G.uTime.value = this.t;
    this.pop = Math.min(1, this.pop + dt * 2.2); const e = 1 - Math.pow(1 - this.pop, 3), d = 11.2 + (1 - e) * 2.2, narrow = Math.max(1, 1.35 / this.camera.aspect);
    this.camera.position.set(0, 1.75 + Math.sin(this.t * 0.4) * 0.08, d * narrow); this.camera.lookAt(0, 0.62, 0);
  }
}
