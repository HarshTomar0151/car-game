// Physically based materials shared by the whole game. Everything here works in linear light; tone mapping happens in the post pass.
import { THREE } from './util.js';
import { A } from './assets.js';

export const lin = (hex) => new THREE.Color(hex).convertSRGBToLinear();
/** Uniforms shared by every material (one object, updated once per frame). */
export const G = {
  uFogSunDir: { value: new THREE.Vector3(0, 1, 0) }, uFogSunCol: { value: new THREE.Color(0, 0, 0) }, uTime: { value: 0 },
  uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Color(1, 1, 1) }, uAmbTop: { value: new THREE.Color() }, uAmbBot: { value: new THREE.Color() },
  uLampPos: { value: Array.from({ length: 10 }, () => new THREE.Vector4()) }, uLampCol: { value: Array.from({ length: 10 }, () => new THREE.Vector3()) },
  uNight: { value: 0 }, uWet: { value: 0 }, uDust: { value: 0 }, uHead: { value: 0 }, uAmbK: { value: 1 }, uSpecK: { value: 1 },
  uRefKind: { value: 0 },   // what stands beside the road, for reflections: 0 trees, 1 containers, 2 lit buildings, -1 studio
  uGreen: { value: 0 }, uHQ: { value: 2 }, uShadow: { value: 1 }, uLampN: { value: 0 },   // quality switches are uniforms, so changing them never recompiles a shader
};

/* Shadow lookup: one bilinear 2x2 tap on lower settings, two on high. Much cheaper than the stock filters and it can be switched off by a uniform. */
{
  const src = THREE.ShaderChunk.shadowmap_pars_fragment, a = src.indexOf('float getShadow('), head = src.slice(0, a);
  THREE.ShaderChunk.shadowmap_pars_fragment = head.replace('#ifdef USE_SHADOWMAP', '#ifdef USE_SHADOWMAP\nuniform float uShadow,uHQs;') + `
  float shTap( sampler2D m, vec2 uv, vec2 size, float z ) { vec2 p=uv*size-.5,f=fract(p),b=(floor(p)+.5)/size,e=1./size;
    return mix(mix(texture2DCompare(m,b,z),texture2DCompare(m,b+vec2(e.x,0.),z),f.x),mix(texture2DCompare(m,b+vec2(0.,e.y),z),texture2DCompare(m,b+e,z),f.x),f.y); }
  float getShadow( sampler2D shadowMap, vec2 shadowMapSize, float shadowBias, float shadowRadius, vec4 shadowCoord ) {
    if ( uShadow < .5 ) return 1.;
    vec3 c=shadowCoord.xyz/shadowCoord.w; c.z+=shadowBias; vec2 q=abs(c.xy-.5); if ( max(q.x,q.y)>.495||c.z>1. ) return 1.;
    float s; if ( uHQs>1.5 ) { vec2 o=.8/shadowMapSize; s=.5*(shTap(shadowMap,c.xy-o,shadowMapSize,c.z)+shTap(shadowMap,c.xy+o,shadowMapSize,c.z)); } else s=shTap(shadowMap,c.xy,shadowMapSize,c.z);
    return mix(s,1.,smoothstep(.40,.49,max(q.x,q.y)));
  }
#endif`;
}

/* Sun-tinted distance haze: replaces the stock fog chunks for every material. */
const C = THREE.ShaderChunk;
C.fog_pars_vertex = '#ifdef USE_FOG\nvarying float fogDepth; varying vec3 vFogW;\n#endif';
C.fog_vertex = '#ifdef USE_FOG\nfogDepth = length(mvPosition.xyz); vFogW = (vec4(mvPosition.xyz,0.)*viewMatrix).xyz;\n#endif';
C.fog_pars_fragment = `#ifdef USE_FOG
uniform vec3 fogColor; uniform float fogDensity; uniform vec3 uFogSunDir,uFogSunCol; varying float fogDepth; varying vec3 vFogW;
vec3 hazeColor(vec3 w){ float s=pow(max(dot(normalize(w),uFogSunDir)*.5+.5,0.),5.); return mix(fogColor,uFogSunCol,s); }
#endif`;
C.fog_fragment = `#ifdef USE_FOG
float fogFactor = 1.0-exp(-fogDensity*fogDepth-fogDensity*fogDensity*fogDepth*fogDepth*.6);
gl_FragColor.rgb = mix(gl_FragColor.rgb, hazeColor(vFogW), fogFactor);
#endif`;

// Sky light: diffuse fill comes from spherical harmonics (computed once per track), sharp reflections from the environment map, and rough ones blend between the two.
G.uSH = { value: Array.from({ length: 9 }, () => new THREE.Vector3()) };
C.envmap_physical_pars_fragment = `#if defined( USE_ENVMAP )
uniform float uAmbK,uSpecK; uniform vec3 uSH[9];
vec3 shSky(vec3 n){ return max(uSH[0]+uSH[1]*n.y+uSH[2]*n.z+uSH[3]*n.x+uSH[4]*n.x*n.y+uSH[5]*n.y*n.z+uSH[6]*(3.*n.z*n.z-1.)+uSH[7]*n.x*n.z+uSH[8]*(n.x*n.x-n.y*n.y),vec3(0.)); }
vec3 getLightProbeIndirectIrradiance( const in GeometricContext geometry, const in int maxMIPLevel ) { return PI*shSky(inverseTransformDirection(geometry.normal,viewMatrix))*envMapIntensity*uAmbK; }
vec3 getLightProbeIndirectRadiance( const in vec3 viewDir, const in vec3 normal, const in float roughness, const in int maxMIPLevel ) {
  vec3 r=normalize(mix(reflect(-viewDir,normal),normal,roughness*roughness)); r=inverseTransformDirection(r,viewMatrix);
  vec3 s=roughness<.44?textureCubeUV(envMap,r,0.).rgb:vec3(0.);
#ifdef CARREF
  s=roadside(r,s);
#endif
  return mix(s,shSky(r),smoothstep(.07,.42,roughness))*envMapIntensity*uSpecK; }
#endif`;
/** Project radiance(dir) onto the nine cosine-convolved SH terms used by shSky. Returns an array for G.uSH. */
export function projectSky(radiance) {
  const N = 2400, out = Array.from({ length: 9 }, () => new THREE.Vector3()), d = new THREE.Vector3(), k0 = 0.282095, k1 = 0.488603, k2 = 1.092548, k3 = 0.315392, k4 = 0.546274, w = (4 * Math.PI) / N, A1 = 2 / 3, A2 = 1 / 4;
  for (let i = 0; i < N; i++) {
    const y = 1 - (2 * (i + 0.5)) / N, r = Math.sqrt(1 - y * y), a = i * 2.399963; d.set(Math.cos(a) * r, y, Math.sin(a) * r); const c = radiance(d), n = d;
    const b = [k0 * k0, k1 * k1 * A1 * n.y, k1 * k1 * A1 * n.z, k1 * k1 * A1 * n.x, k2 * k2 * A2 * n.x * n.y, k2 * k2 * A2 * n.y * n.z, k3 * k3 * A2 * (3 * n.z * n.z - 1), k2 * k2 * A2 * n.x * n.z, k4 * k4 * A2 * (n.x * n.x - n.y * n.y)];
    for (let j = 0; j < 9; j++) { out[j].x += c[0] * b[j] * w; out[j].y += c[1] * b[j] * w; out[j].z += c[2] * b[j] * w; }
  }
  return out;
}

/** Attach the shared uniforms (and an optional shader edit) to a built-in material. */
export function fx(mat, key = 'std', hook = null) {
  mat.onBeforeCompile = (s) => { for (const k in G) s.uniforms[k] = G[k]; s.uniforms.uHQs = G.uHQ; if (hook) hook(s); };
  mat.customProgramCacheKey = () => key;
  return mat;
}
const own = (extra = {}) => Object.assign(THREE.UniformsUtils.clone(THREE.UniformsLib.fog), G, extra);
const std = (o) => new THREE.MeshStandardMaterial(o);
const HASH = 'float h21(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }\nfloat vn(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y); }\n';

/* ---------------------------------------------------------------- car paint, glass and trim */
/* Reflections of the roadside. The sky comes from the environment map; trees, container stacks or lit buildings are worked out from where the reflected ray would meet them, so they stream over the bodywork as the car moves. */
const ROADSIDE = `
uniform float uRefKind,uHQs2; uniform vec3 uSunDirR,uSunColR; varying vec3 vWp;
vec3 roadside(vec3 r,vec3 s){ if(uRefKind<-.5||uHQs2<.5) return s; float hl=length(r.xz)+1e-4,el=r.y/hl; if(el<-.12) return s; vec2 d=r.xz/hl; float D=uRefKind<.5?21.:17.; vec2 q=vWp.xz+d*D; float foot=smoothstep(-.12,-.03,el); vec3 sky=shSky(vec3(d.x,.12,d.y)); float sunl=max(dot(-d,uSunDirR.xz),0.);
  if(uRefKind<.5){ float n=vn(q*.13)*.62+vn(q*.47)*.38,H=.10+.62*n*n+.10*vn(q*1.9); float k=smoothstep(H+.05,H-.05,el)*foot; vec3 c=(sky*vec3(.13,.13,.075)+uSunColR*sunl*vec3(.050,.040,.016))*(.55+.9*vn(vec2(q.x+q.y,el*14.)*1.3)); return mix(s,c,k*.94); }
  if(uRefKind<1.5){ vec2 c0=floor(q*.15); float h=h21(c0),H=.06+.42*h; float k=smoothstep(H+.02,H-.02,el)*foot; float g=h21(c0+3.7),row=floor(el*D/2.6); float g2=h21(c0+row*1.7+9.); vec3 c=g2<.25?vec3(.34,.05,.03):g2<.5?vec3(.04,.09,.22):g2<.72?vec3(.05,.20,.11):vec3(.36,.36,.34); c*=sky*.9+uSunColR*sunl*.30; return mix(s,c*(.8+.4*g),k*.94); }
  vec2 c0=floor(q*.075); float H=.75+1.5*h21(c0),k=smoothstep(H+.02,H-.02,el)*foot; vec2 w=vec2(dot(q,vec2(-d.y,d.x))*.24,el*D*.20),wi=floor(w),wf=fract(w),aw=fwidth(w); float lit=step(.70,h21(wi+c0*7.))*smoothstep(.05,.30,wf.x)*smoothstep(.95,.70,wf.x)*smoothstep(.10,.35,wf.y)*smoothstep(.90,.65,wf.y); lit=mix(lit,.14,smoothstep(.25,.7,max(aw.x,aw.y))); vec3 c=vec3(.010,.009,.010)+mix(vec3(.62,.40,.19),vec3(.40,.46,.52),step(.7,h21(wi+2.3)))*lit*.42; if(el<.22) c+=vec3(.50,.36,.22)*.5*step(.35,h21(floor(q*.21)))*foot; return mix(s,c,k); }
`;
const carShared = (s) => { s.uniforms.uHQs2 = G.uHQ; s.uniforms.uSunDirR = G.uSunDir; s.uniforms.uSunColR = G.uSunCol; s.fragmentShader = '#define CARREF\n' + s.fragmentShader; };
/* Street and tunnel lamps on bodywork: soft light plus the bright dot sliding over the clear coat. */
const LAMPS = `for(int i=0;i<10;i++){ if(i>=uLampN||i>5) break; vec3 L=uLampPos[i].xyz-vWp; float d2=dot(L,L); if(d2>1600.) continue; L/=sqrt(d2+.01); float at=uLampPos[i].w/(d2+16.); reflectedLight.directDiffuse+=diffuseColor.rgb*uLampCol[i]*max(dot(nW,L)*.75+.25,0.)*at*.34*(.4+.6*gAO); float sp=max(dot(rW,L),0.); reflectedLight.directSpecular+=uLampCol[i]*(pow(sp,900.)*5.+pow(sp,60.)*.10)*at*LAMPGLOSS; }`;
const FINISH = { 0x1546c8: 0.8, 0xc4161c: 0.55, 0x3c4148: 0.9, 0xe0560f: 0.45, 0xe9ebee: 0.12, 0xe9b10c: 0.25, 0x0f4a2e: 0.85, 0xa9afb6: 1 };
/** How metallic a paint is, 0 solid to 1 full metallic. */
export const finish = (hex) => FINISH[hex] ?? 0.5;

export function carMaterial(paint, accent, instanced = false) {
  const m = new THREE.MeshPhysicalMaterial({ color: paint === null ? 0xffffff : lin(paint), roughness: 0.4, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1 });
  const u = (m.userData.u = { uAccent: { value: lin(accent) }, uTail: { value: 0.6 }, uDirtAmt: { value: 0.35 }, uFlake: { value: paint === null ? 0.5 : finish(paint) }, uHurt: { value: 0 } });
  return fx(m, 'car' + (instanced ? 'I' : ''), (s) => {
    Object.assign(s.uniforms, u); carShared(s);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aC,aM; varying vec4 vCx,vMx; varying vec3 vObj,vWp;').replace('#include <begin_vertex>', `#include <begin_vertex>
        vCx=aC; vMx=aM; vObj=position; vec4 wp4=vec4(position,1.);
        #ifdef USE_INSTANCING
        wp4=instanceMatrix*wp4;
        #endif
        vWp=(modelMatrix*wp4).xyz;`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec4 vCx,vMx; varying vec3 vObj; uniform vec3 uAccent; uniform float uTail,uDust,uHead,uDirtAmt,uFlake,uHurt; uniform vec4 uLampPos[10]; uniform vec3 uLampCol[10]; uniform int uLampN; float gAO,gPaint,gDust,gBase; vec3 shSky(vec3 n);\n' + HASH + ROADSIDE)
      .replace('#include <color_fragment>', `
        float pm=vMx.x*255.; gAO=vCx.a; gPaint=step(60.,pm); gBase=gPaint*step(pm,200.);
        vec3 base=vCx.rgb*vCx.rgb;
        if(pm>200.) base=uAccent;
        #ifdef USE_INSTANCING_COLOR
        else if(pm>60.) base=vColor;
        #else
        else if(pm>60.) base=diffuse;
        #endif
        // road dust gathers low on the body and thins out upwards
        float dn=vn(vObj.zx*5.+vObj.y*7.);
        gDust=uDust*uDirtAmt*smoothstep(.78,.10,vObj.y+(dn-.5)*.45)*(.30+.70*vn(vObj.zy*vec2(3.,11.)+vObj.x*2.));
        gDust=clamp(gDust,0.,.7)*step(vMx.w,.2);
        base=mix(base,vec3(.27,.19,.12),gDust*.7);
        // scorch marks as the car takes damage
        float so=uHurt>.02?smoothstep(1.02-uHurt*.62,1.25-uHurt*.5,vn(vObj.xz*1.9+vObj.y*2.1)*.7+vn(vObj.zy*5.3)*.45)*step(vMx.w,.2):0.; base=mix(base,vec3(.012,.011,.010),so*.9);
        diffuseColor.rgb=base;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=mix(mix(vMx.y,mix(.50,.33,uFlake),gBase),.92,max(gDust,so*.8));').replace('#include <metalnessmap_fragment>', 'float metalnessFactor=mix(vMx.z,uFlake*.62,gBase)*(1.-gDust)*(1.-so);')
      .replace('#include <emissivemap_fragment>', 'if(vMx.w>.45) totalEmissiveRadiance+=vec3(1.,.93,.80)*(1.2+uHead*9.); else if(vMx.w>.2) totalEmissiveRadiance+=vec3(1.,.035,.02)*uTail;')
      .replace('#include <lights_physical_fragment>', `
        { vec3 Vv=normalize(vViewPosition); float nv=clamp(abs(dot(normal,Vv)),0.,1.);
          // metallic base coat: bright face-on, deep at the edges, with fine flakes up close
          diffuseColor.rgb*=mix(1.,.46+.86*nv*nv,uFlake*gBase); float dist=length(vViewPosition);
          if(gBase>.5&&uHQs2>1.5&&dist<9.){ vec3 fw=fwidth(vObj)*520.; vec3 fc=floor(vObj*520.); float fh=h21(fc.xy+fc.z*1.37); diffuseColor.rgb*=1.+uFlake*(step(.90,fh)*.9-.09)*smoothstep(1.6,.5,max(fw.x,max(fw.y,fw.z))); } }
        #include <lights_physical_fragment>
        material.clearcoat*=gPaint*(1.-gDust)*(1.-so);`)
      .replace('#include <aomap_fragment>', `float ao2=mix(1.,gAO,.94); reflectedLight.indirectDiffuse*=ao2; reflectedLight.indirectSpecular*=mix(ao2*ao2,1.,.12); reflectedLight.directDiffuse*=mix(ao2,1.,.5); reflectedLight.directSpecular*=smoothstep(.1,.6,ao2);
        if(uLampN>0){ vec3 nW=inverseTransformDirection(normal,viewMatrix),rW=inverseTransformDirection(reflect(-normalize(vViewPosition),normal),viewMatrix); ` + LAMPS.replace('LAMPGLOSS', '(gPaint*(1.-gDust)*.9+.1)') + ' }');
  });
}
/** Tinted see-through window: the reflection is added on top, the cabin shows through behind it. */
export function glassMaterial() {
  const m = new THREE.MeshStandardMaterial({ color: 0x000000, roughness: 0.03, metalness: 0, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor });
  return fx(m, 'carglass', (s) => {
    carShared(s); s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvWp=(modelMatrix*vec4(position,1.)).xyz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec4 uLampPos[10]; uniform vec3 uLampCol[10]; uniform int uLampN; const float gAO=1.; vec3 shSky(vec3 n);\n' + HASH + ROADSIDE)
      .replace('#include <aomap_fragment>', 'reflectedLight.indirectSpecular*=1.25; if(uLampN>0){ vec3 nW=inverseTransformDirection(normal,viewMatrix),rW=inverseTransformDirection(reflect(-normalize(vViewPosition),normal),viewMatrix); ' + LAMPS.replace('LAMPGLOSS', '1.') + ' }')
      .replace('#include <premultiplied_alpha_fragment>', 'float gnv=clamp(abs(dot(normal,normalize(vViewPosition))),0.,1.); gl_FragColor.a=mix(.40,.95,pow(1.-gnv,3.));');
  });
}

/* ---------------------------------------------------------------- cabin (inside view) */
/* Sun patches are worked out from where the roof, doors, scuttle and roll cage are, so light and shade slide over the cabin as the car turns. Alpha 0 keeps the cabin out of the motion blur. */
/* The cabin takes the front slice of the depth range, so a rival rubbing against the car can never poke through the doors. */
const FRONT = 'gl_Position.z=(gl_Position.z+gl_Position.w)*.45-gl_Position.w;';
export function cockpitMaterial(accent, eye, screen) {
  const m = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.6, metalness: 0, envMapIntensity: 1 });
  const u = (m.userData.u = { uAccent: { value: lin(accent) }, uEye: { value: eye.clone() }, uScr: { value: screen.clone() }, uSunL: { value: new THREE.Vector3(0, 1, 0) }, uInv: { value: new THREE.Matrix4() } });
  return fx(m, 'cockpit', (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aC,aM; uniform mat4 uInv; varying vec4 vCx,vMx; varying vec3 vP,vW,vOb;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvCx=aC; vMx=aM; vOb=position; vW=(modelMatrix*vec4(position,1.)).xyz; vP=(uInv*vec4(vW,1.)).xyz;').replace('#include <project_vertex>', '#include <project_vertex>\n' + FRONT);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
        varying vec4 vCx,vMx; varying vec3 vP,vW,vOb; uniform vec3 uAccent,uEye,uScr,uSunL; uniform float uNight; uniform vec4 uLampPos[10]; uniform vec3 uLampCol[10]; uniform int uLampN; float gAO;
        float bar3(vec3 p,vec3 l,vec3 a,vec3 b,float r){ vec3 d=b-a,n=cross(l,d); float k=length(n); return smoothstep(r-.008,r+.010,abs(dot(n,p-a))/max(k,1e-4)); }
        float open3(vec3 P,vec3 l){ vec3 p=P-uEye; float s=1.;
          if(l.y>.02){ vec3 q=p+l*((.262-p.y)/l.y); if(p.y<.25) s*=1.-(1.-smoothstep(.50,.55,abs(q.x)))*(1.-smoothstep(.50,.56,q.z)); }
          float t=(sign(l.x)*.80-p.x)/(abs(l.x)<.02?.02:l.x); vec3 q=p+l*t; if(q.z<1.05&&abs(p.x)<.79) s*=smoothstep(-.17,-.13,q.y);
          if(l.z>.02&&p.z<1.25){ q=p+l*((1.30-p.z)/l.z); if(abs(q.x)<.8) s*=smoothstep(-.21,-.17,q.y); } if(l.z<-.02){ q=p+l*((-.55-p.z)/l.z); if(abs(q.x)<.8) s*=smoothstep(.0,.06,q.y); }
          if(p.y<-.06){ s*=bar3(p,l,vec3(.70,-.17,.98),vec3(.50,.262,.34),.021)*bar3(p,l,vec3(-.70,-.17,.98),vec3(-.50,.262,.34),.021); } return s; }\n` + HASH)
      .replace('#include <color_fragment>', `
        float pm=vMx.x*255.; gAO=vCx.a; vec3 base=vCx.rgb*vCx.rgb; if(pm>60.) base=uAccent*.62+.012; float gr=vMx.y>.5?1.:0.; if(pm<60.&&vMx.z<.5) base=base*1.6+.005; base*=1.+(vn(vOb.xz*150.+vOb.y*130.)-.5)*.16*gr; diffuseColor=vec4(base,1.);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=vMx.y;').replace('#include <metalnessmap_fragment>', 'float metalnessFactor=vMx.z;')
      .replace('#include <emissivemap_fragment>', '')
      .replace('#include <aomap_fragment>', `
        float ao2=gAO*.94+.06; reflectedLight.indirectDiffuse*=ao2*1.4; reflectedLight.indirectSpecular*=ao2*ao2*.7; float ss=open3(vP,uSunL); reflectedLight.directDiffuse*=ss*mix(ao2,1.,.7); reflectedLight.directSpecular*=ss*ao2;
        vec3 nW=inverseTransformDirection(normal,viewMatrix);
        for(int i=0;i<10;i++){ if(i>=uLampN||i>3) break; vec3 L=uLampPos[i].xyz-vW; float d2=dot(L,L); L/=sqrt(d2+.01); vec3 ll=normalize((vec4(L,0.)*viewMatrix).xyz); reflectedLight.directDiffuse+=diffuseColor.rgb*uLampCol[i]*max(dot(nW,L)*.8+.2,0.)*uLampPos[i].w*.40/(d2+14.)*smoothstep(.0,.35,L.y); }
        vec3 dS=uScr-vP; float s2=dot(dS,dS); reflectedLight.directDiffuse+=diffuseColor.rgb*vec3(.35,.62,1.)*(uNight*.030+.002)/(s2+.03);`)
      .replace('#include <dithering_fragment>', 'gl_FragColor.a=0.;');
  });
}
/** Self-lit panel: dash display and mirror glass. */
export function screenMaterial(tex) {
  const m = new THREE.MeshBasicMaterial({ map: tex, fog: false });
  m.onBeforeCompile = (s) => { s.vertexShader = s.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n' + FRONT); s.fragmentShader = s.fragmentShader.replace('#include <premultiplied_alpha_fragment>', 'gl_FragColor.a=0.;'); }; m.customProgramCacheKey = () => 'panel'; return m;
}
export function windscreenMaterial() {
  return new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    uniforms: { uSunL: { value: new THREE.Vector3(0, 1, 0) }, uEye: { value: new THREE.Vector3() }, uFlow: { value: 0 }, uWet: G.uWet, uSunCol: G.uSunCol, uTime: G.uTime, uNight: G.uNight },
    vertexShader: 'varying vec3 vP; varying vec2 vUv; void main(){ vP=position; vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: 'uniform vec3 uSunL,uEye,uSunCol; uniform float uFlow,uWet,uTime,uNight; varying vec3 vP; varying vec2 vUv;\n' + HASH + `
      vec2 drop(vec2 u,float th){ vec2 c=floor(u),f=fract(u)-.5; float h=h21(c); if(h<th) return vec2(0.); vec2 o=(vec2(h21(c+7.1),h21(c+3.7))-.5)*.55; float r=.10+.20*h21(c+1.9); vec2 d=(f-o)/r; float l=dot(d,d); return l<1.?vec2(smoothstep(1.,.75,l)*smoothstep(.15,-.9,d.y+l*.35),smoothstep(1.,.8,l)*.30):vec2(0.); }
      void main(){ vec3 d=normalize(vP-uEye); float g=pow(max(dot(d,uSunL),0.),7.); vec2 u=vP.xy*vec2(1.,1.25);
        float dust=.25+vn(u*7.)*.45+vn(u*vec2(38.,30.))*.30; vec3 c=uSunCol*g*dust*.045*(1.-uNight); float a=dust*.010;
        if(uWet>.5){ vec2 q=u*vec2(46.,40.); vec2 k=drop(q+floor(uTime*.7)*17.3,.72)*(1.-fract(uTime*.7)*.6)+drop(q*1.9+vec2(9.,0.),.80); vec2 s=u*vec2(34.,9.); s.y-=uFlow; vec2 t=drop(s,.80); k+=t*.9; c+=vec3(1.,.86,.68)*k.x*.10; a+=k.y*.6; }
        gl_FragColor=vec4(c,a); }` });
}

/* ---------------------------------------------------------------- road: worn asphalt, paint, dust, optional rain film */
export function roadMaterial(th) {
  const u = { tRoad: { value: A.tex.road }, tDirt: { value: A.tex.dirtC }, uDirtTint: { value: lin(th.dirt) }, uDirtK: { value: th.roadDirt }, uAsph: { value: th.asphalt } };
  return fx(std({ map: A.tex.asphaltC, normalMap: A.tex.asphaltN, normalScale: new THREE.Vector2(0.9, 0.9), roughness: 0.9, metalness: 0 }), 'road', (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aTun; varying float vTun; varying vec3 vWP;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvTun=aTun; vWP=(modelMatrix*vec4(position,1.)).xyz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
        uniform sampler2D tRoad,tDirt; uniform vec3 uDirtTint; uniform float uDirtK,uAsph,uWet; uniform vec4 uLampPos[10]; uniform vec3 uLampCol[10]; uniform int uLampN; uniform float uHQ; varying float vTun; varying vec3 vWP; float gRough,gWet;\n` + HASH)
      .replace('#include <map_fragment>', `
        vec3 rm=texture2D(tRoad,vec2(vUv.x/24.+.5,vUv.y/48.)).rgb;
        vec3 a1=texture2D(map,vUv/3.).rgb,a2=uHQ>.5?texture2D(map,mat2(.8,-.6,.6,.8)*vUv/5.3).rgb:a1; vec3 asp=mix(vec3(.17),pow(a1*.74+a2*.26,vec3(2.2)),.52);
        float big=vn(vUv*vec2(.11,.023)),tone=rm.r/.56*(.86+.28*big); vec3 col=asp*uAsph*tone*tone;
        vec3 dc=pow(texture2D(tDirt,vUv/4.6).rgb,vec3(2.2)); float dl=dot(dc,vec3(.33)); vec3 dirt=uDirtTint*(dl*3.4+.10);
        float dm=smoothstep(.22,.78,rm.b*(.75+big*.5)+(dl-.18)*1.3*step(.04,rm.b))*uDirtK*(1.-vTun*.7); col=mix(col,dirt,dm);
        float pm=rm.g*(1.-dm*.85); col=mix(col,vec3(.60,.585,.53),pm);
        gWet=uWet<.01?0.:uWet*(1.-vTun)*smoothstep(.30,.62,vn(vUv*vec2(.22,.09))*.62+vn(vUv*vec2(.9,.35)+7.)*.22+(1.-rm.r)*.35);
        float film=uWet*(1.-vTun)*.75; col*=1.-max(film*.55,gWet*.62);
        gRough=mix(mix(.86-.22*smoothstep(.56,.42,rm.r),.97,dm),.55,pm); gRough=mix(gRough,.34,film); gRough=mix(gRough,.24,gWet);
        diffuseColor.rgb=col;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=gRough;')
      .replace('#include <normal_fragment_maps>', 'vec3 mapN=texture2D(normalMap,vUv/3.).xyz*2.-1.; mapN.xy*=normalScale*(1.-gWet*.94)*(1.-uWet*.82); normal=perturbNormal2Arb(-vViewPosition,normal,mapN,faceDirection);')
      .replace('#include <aomap_fragment>', `reflectedLight.indirectDiffuse*=1.-vTun*.62; reflectedLight.indirectSpecular*=1.-vTun*.8;
        // street lamps and signs: diffuse pools plus long wet streaks
        vec3 Vv=normalize(vWP-cameraPosition); vec3 rf=vec3(Vv.x,abs(Vv.y),Vv.z);
        for(int i=0;i<10;i++){ if(i>=uLampN) break; vec3 L=uLampPos[i].xyz-vWP; float d2=dot(L,L); vec3 lc=uLampCol[i]; float nl=max(L.y,0.)/sqrt(d2+.01);
          reflectedLight.directDiffuse+=diffuseColor.rgb*lc*nl*uLampPos[i].w*.55/(d2+14.);
          float t=max(dot(L,rf),0.); vec3 q=rf*t-L; float w=.35+t*(.012+gRough*.07); float hz=dot(q.xz,q.xz)/(w*w),vt=q.y*q.y/(w*w*26.+4.);
          reflectedLight.directSpecular+=lc*exp(-hz-vt)*mix(.012,.9,max(gWet,uWet*.42))*uLampPos[i].w*.035/(.6+w*.5); }`);
  });
}

/* ---------------------------------------------------------------- terrain: grass / soil / strata rock, blended by slope and noise */
export function terrainMaterial(th) {
  const u = { tG: { value: A.tex.grassC }, tD: { value: A.tex.dirtC }, tR: { value: A.tex.rockC }, tRN: { value: A.tex.rockN }, uDirtTint: { value: lin(th.dirt) }, uGrassTint: { value: lin(th.grass) }, uRockTint: { value: lin(th.rock) } };
  return fx(std({ roughness: 0.96, metalness: 0 }), 'terrain', (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aEdge; varying float vEdge; varying vec3 vWP,vWN;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvEdge=aEdge; vWP=(modelMatrix*vec4(position,1.)).xyz; vWN=normalize(mat3(modelMatrix)*normal);');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D tG,tD,tR,tRN; uniform vec3 uDirtTint,uGrassTint,uRockTint; uniform float uHQ; varying float vEdge; varying vec3 vWP,vWN; float gRock; vec3 gRN;\n' + HASH)
      .replace('#include <map_fragment>', `
        vec3 wn=normalize(vWN); vec2 p=vWP.xz; float n1=vn(p*.055),n2=vn(p*.23+3.);
        vec3 gc=pow(texture2D(tG,p/3.7).rgb,vec3(2.2)); float gl=dot(gc,vec3(.33)); if(uHQ>.5) gl=gl*.6+dot(pow(texture2D(tG,p.yx/13.).rgb,vec3(2.2)),vec3(.33))*.4;
        float dl=dot(pow(texture2D(tD,p/4.3).rgb,vec3(2.2)),vec3(.33));
        vec3 grass=mix(uGrassTint,uGrassTint*vec3(1.35,1.12,.72),n1)*(gl*7.+.16),soil=uDirtTint*(dl*3.6+.10)*(.82+.36*n1);
        float gm=smoothstep(.30,.62,n1*.6+n2*.42+(gl-.09)*2.)*(1.-smoothstep(.25,.95,vEdge)); vec3 col=mix(soil,grass,gm);
        vec3 aw=abs(wn); vec2 rs=vec2(1./17.,1./21.),ruv=aw.x>aw.z?vWP.zy*rs:vWP.xy*rs; vec2 rdx=dFdx(ruv),rdy=dFdy(ruv); gRN=vec3(0.);
        gRock=smoothstep(.86,.70,wn.y+(n2-.5)*.14+(dl-.2)*.25);
        if(gRock>.01){ rdx=clamp(rdx,-.2,.2); rdy=clamp(rdy,-.2,.2); vec3 rc=pow(texture2DGradEXT(tR,ruv,rdx,rdy).rgb,vec3(2.2)); if(uHQ>.5) gRN=texture2DGradEXT(tRN,ruv,rdx,rdy).xyz*2.-1.; col=mix(col,rc*uRockTint*2.1*(.75+.5*n1),gRock); }
        diffuseColor.rgb=col;`)
      .replace('#include <normal_fragment_maps>', 'normal=normalize(normal+(viewMatrix*vec4(gRN.x*wn.z,gRN.y,-gRN.x*wn.x,0.)).xyz*.75*gRock);');
  });
}

/* ---------------------------------------------------------------- tree / bush billboards (instanced, lit, sun-translucent) */
const TREE_V = `attribute vec4 aT; varying vec2 vUv; varying vec3 vR; varying vec3 vW; varying float vTint;
  uniform float uTime; uniform vec3 uSunDir;`;
const TREE_P = `vec4 c4=modelMatrix*instanceMatrix*vec4(0.,0.,0.,1.); float sc=length(instanceMatrix[1].xyz);
    #ifdef SHADOW
      vec2 f=normalize(uSunDir.xz);
    #else
      vec2 f=normalize(cameraPosition.xz-c4.xz);
    #endif
    vec3 rt=vec3(f.y,0.,-f.x); float hgt=position.y; float sway=sin(uTime*1.3+c4.x*.3+c4.z*.17)*.010*hgt*hgt;
    vec3 wp=c4.xyz+rt*(position.x+sway)*sc+vec3(0.,1.,0.)*position.y*sc; float cell=aT.x; vec2 q=vec2(aT.y>.5?1.-uv.x:uv.x,uv.y); q=q*.984+.008;
    vUv=vec2((mod(cell,4.)+q.x)/4.,1.-(floor(cell/4.)+1.-q.y)/2.);`;
export function treeMaterials() {
  const m = new THREE.ShaderMaterial({
    fog: true, side: THREE.DoubleSide, uniforms: own({ tMap: { value: A.tex.trees } }), alphaToCoverage: true,
    vertexShader: `${TREE_V}\n#include <fog_pars_vertex>\nvoid main(){ ${TREE_P} vR=rt; vW=wp; vTint=aT.z; vec4 mvPosition=viewMatrix*vec4(wp,1.); gl_Position=projectionMatrix*mvPosition;\n#include <fog_vertex>\n}`,
    fragmentShader: `uniform sampler2D tMap; uniform float uHQ,uGreen; uniform vec3 uSunDir,uSunCol,uAmbTop,uAmbBot; varying vec2 vUv; varying vec3 vR,vW; varying float vTint;\n#include <common>\n#include <fog_pars_fragment>\n
      void main(){ vec4 t=texture2D(tMap,vUv); float a=1.; if(uHQ>2.5){ a=clamp((t.a-.42)/max(fwidth(t.a),.0001)+.5,0.,1.); if(a<.08) discard; } else if(t.a<.42) discard;
        vec2 c=fract(vUv*vec2(4.,2.)); vec3 V=normalize(cameraPosition-vW); vec3 F=normalize(vec3(V.x,0.,V.z)); vec3 al=pow(t.rgb,vec3(2.2))*(.72+.56*vTint)*mix(vec3(1.),vec3(1.28,1.02,.66),fract(vTint*7.3)*.55); al=mix(al,vec3(al.g*1.04,al.r*.92,al.b),smoothstep(1.08,1.5,al.r/max(al.g,.001))*uGreen);
        vec3 N=normalize(vR*(c.x-.5)*1.7+vec3(0.,1.,0.)*(c.y*1.1-.30)+F*.55); float nl=dot(N,uSunDir); float back=pow(max(dot(-V,uSunDir),0.),3.);
        float lum=dot(al,vec3(.33)); vec3 col=al*(mix(uAmbBot,uAmbTop,clamp(N.y*.5+.5,0.,1.))*(.45+.65*c.y)+uSunCol*(max(nl*.72+.18,0.)+back*(.55+lum*2.2)*smoothstep(.05,.5,c.y)));
        gl_FragColor=vec4(col,a);\n#include <fog_fragment>\n }`,
  });
  const d = new THREE.ShaderMaterial({
    defines: { SHADOW: 1 }, side: THREE.DoubleSide, uniforms: { tMap: { value: A.tex.trees }, uTime: G.uTime, uSunDir: G.uSunDir },
    vertexShader: `${TREE_V}\nvoid main(){ ${TREE_P} gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.); }`,
    fragmentShader: '#include <common>\n#include <packing>\nuniform sampler2D tMap; varying vec2 vUv; void main(){ if(texture2D(tMap,vUv).a<.4) discard; gl_FragColor=packDepthToRGBA(gl_FragCoord.z); }',
  });
  return [m, d];
}

/* ---------------------------------------------------------------- buildings: facade atlas with real window reflections and lit rooms */
export function buildingMaterial() {
  const u = { tFac: { value: A.tex.facade }, tCon: { value: A.tex.concrete } };
  return fx(std({ roughness: 0.85, metalness: 0 }), 'bld', (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aB; attribute vec3 aTint; varying vec4 vB; varying vec3 vLP,vLN,vTn,vSz;').replace('#include <begin_vertex>', `#include <begin_vertex>
      vB=aB; vTn=aTint; vSz=vec3(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz),length(instanceMatrix[2].xyz)); vLP=vec3(position.x,position.y+.5,position.z)*vSz; vLN=normal;`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
        uniform sampler2D tFac,tCon; uniform float uNight; varying vec4 vB; varying vec3 vLP,vLN,vTn,vSz; float gGlass,gAo; vec3 gEm;\n` + HASH)
      .replace('#include <map_fragment>', `
        vec3 an=abs(vLN); gGlass=0.; gEm=vec3(0.); gAo=1.; vec3 col;
        if(vB.x<0.||an.y>.5){ vec2 cu=an.y>.5?vLP.xz:(an.x>.5?vLP.zy:vLP.xy); vec3 cc=pow(texture2D(tCon,cu/6.).rgb,vec3(2.2)); col=cc*vTn*(an.y>.5?.55:.9); if(vB.x<-1.5){ float r=an.y>.5?0.:sin(cu.x*22.)*.5+.5; col=vTn*(.55+.45*r)*(.8+.4*vn(cu*.7)); } }
        else { float w=an.x>.5?vSz.z:vSz.x; float bays=max(1.,floor(w/3.5+.5)); vec2 q=vec2((an.x>.5?vLP.z*sign(vLN.x)*-1.:vLP.x*sign(vLN.z))/w+.5,0.)*bays; float hh=vLP.y; float gf=step(hh,3.5)*vB.w; q.y=hh/3.5; float tile=mix(vB.x,7.,gf); if(gf>.5) q.y+=floor(vB.y*4.);
          vec2 cell=floor(q); vec2 tq=q/4.; vec2 dx=dFdx(tq),dy=dFdy(tq); dx=clamp(dx,-.25,.25); dy=clamp(dy,-.25,.25); vec2 fq=fract(tq)*.988+.006; vec2 o=vec2(mod(tile,4.),1.-floor(tile/4.));
          vec4 t=texture2DGradEXT(tFac,(o+fq)*vec2(.25,.5),dx*vec2(.25,.5),dy*vec2(.25,.5)); gGlass=smoothstep(.35,.65,t.a); col=pow(t.rgb,vec3(2.2))*vTn; gAo=mix(.55,1.,smoothstep(0.,7.,hh));
          float r=h21(cell+floor(vB.y*97.)*vec2(1.7,3.1)),r2=h21(cell*1.3+vB.y*41.); vec2 lf=fract(q);
          vec3 room=mix(vec3(1.,.62,.28),vec3(.80,.90,1.),step(.62,r2)); float on=step(1.-vB.z,r)*(.35+.65*r2); if(gf>.5){ on=.9+.4*r2; room=mix(vec3(1.,.78,.5),vec3(.7,.86,1.),step(.6,r)); }
          float blind=step(lf.y,.80-.35*fract(r*13.)); gEm=room*on*gGlass*uNight*(.35+.65*blind)*(.45+.65*lf.y)*.62; col=mix(col,vec3(.012,.015,.018)+vec3(.16,.15,.13)*(1.-blind)*.5*(1.-uNight),gGlass); }
        diffuseColor.rgb=col*(.55+.45*gAo);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=mix(roughness,.05,gGlass);').replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance+=gEm;')
      .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse*=gAo; reflectedLight.indirectSpecular*=mix(.4,2.2,gGlass)*gAo;');
  });
}

/* ---------------------------------------------------------------- simple helpers */
export const vcolor = (o = {}, key = 'vc') => fx(std(Object.assign({ vertexColors: true, roughness: 0.6, metalness: 0.1 }, o)), key);
export function concreteMaterial(o = {}, scale = 5) {
  return fx(std(Object.assign({ map: A.tex.concrete, roughness: 0.9, metalness: 0, vertexColors: true }, o)), 'con' + scale, (s) => {
    s.fragmentShader = s.fragmentShader.replace('#include <map_fragment>', `diffuseColor.rgb*=pow(texture2D(map,vUv/${scale.toFixed(1)}).rgb,vec3(2.2))*2.6;`);
  });
}
export function skyMaterial(tex, scale, th) {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: true, fog: false,
    uniforms: { tSky: { value: tex }, uK: { value: scale }, uSun: G.uSunDir, uDisc: { value: lin(th.sun).multiplyScalar(th.disc) }, uHaze: { value: new THREE.Color(...th.fog) }, uHazeSun: { value: new THREE.Color(...th.fogSun) }, uHz: { value: th.hazeBand }, uOv: { value: th.overcast || 0 } },
    vertexShader: 'varying vec3 vD; void main(){ vD=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: `uniform sampler2D tSky; uniform float uK,uHz,uOv; uniform vec3 uSun,uDisc,uHaze,uHazeSun; varying vec3 vD;
      void main(){ vec3 d=normalize(vD); float el=asin(clamp(d.y,-1.,1.)); float x=max((el+.06)/1.6308,0.); float t=(-.65+sqrt(.4225+1.4*x))/.7; float az=atan(d.x,d.z);
        vec3 c=pow(texture2D(tSky,vec2(az/6.2831853+.5,clamp(t,.002,.998))).rgb,vec3(2.2))*uK; float mu=dot(d,uSun);
        vec3 hz=mix(uHaze,uHazeSun,pow(max(mu*.5+.5,0.),5.)); c=mix(c,hz,exp(-max(d.y,0.)*uHz)*.9+step(d.y,0.)*.1); { float lm=dot(c,vec3(.3,.5,.2)); c=mix(c,mix(uHaze,uHazeSun,.55)*(.85+.45*lm/(lm+.6)),uOv*(.9-.35*max(d.y,0.))); }
        c+=uDisc*(smoothstep(.99955,.9998,mu)*8.+pow(max(mu,0.),900.)*.9+pow(max(mu,0.),60.)*.10); gl_FragColor=vec4(c,1.);\n#include <encodings_fragment>\n }`,
  });
}
