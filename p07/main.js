import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { TilesRenderer } from '3d-tiles-renderer';
import { CesiumIonAuthPlugin, ImageOverlayPlugin, CesiumIonOverlay, ReorientationPlugin } from '3d-tiles-renderer/plugins';

// ---------- config ----------
// Public token, restricted in Cesium ion to https://nyxtaku.github.io and localhost:3000.
const ION_TOKEN = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJub25jZSI6IjlzdnZhd2dMaTNlb1pTOTAiLCJqdGkiOiIyYjRhOWU2ZS00NGQ5LTRjMDEtYTNmOC02MDMyZGU0MzNmMGMiLCJpZCI6NTU4MjkxLCJzdWIiOiJuWXhUYWt1IiwiaXNzIjoiaHR0cHM6Ly9hcGkuY2VzaXVtLmNvbSIsImF1ZCI6Im1lcmlkaWFuLXdlYiIsImlhdCI6MTc5NTgwNDY0N30.ZLaXM5_Men1LzUSh_RMqdTr04Thd6FHdj4VbynXeN4E';
const TERRAIN_ASSET = '1';   // Cesium World Terrain
const IMAGERY_ASSET = '2';   // Bing Maps Aerial
const START = { lat: 37.925, lon: 23.600, heading: 330 }; // off Piraeus, bow toward Psyttaleia and the Salamis strait
const DEG = Math.PI / 180;
const EARTH_R = 6371000;
const LAND_H = 0.8;          // terrain this far above sea level counts as land

// ---------- renderer / scene ----------
const canvas = document.getElementById('c');
let renderer;
try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, logarithmicDepthBuffer: true }); }
catch (e) { document.getElementById('err').style.display = 'flex'; throw e; }
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(55, 1, 0.5, 150000);

const SUN_DIR = new THREE.Vector3(0.35, 0.32, -0.88).normalize();
const C = { zenith: new THREE.Color('#4F86BA'), horizon: new THREE.Color('#C6D9E4'), deep: new THREE.Color('#0A3346'), crest: new THREE.Color('#2A8C8C') };
const FOG_DENSITY = 1 / 24000;
C.fog = C.horizon.clone(); C.sunCol = new THREE.Color('#fff1dc');
scene.fog = new THREE.FogExp2(C.horizon.getHex(), FOG_DENSITY); scene.fog.color = C.fog;
const hemi = new THREE.HemisphereLight(0xdfeaf2, 0x3d5560, 1.15); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff1dc, 2.2);
sun.position.copy(SUN_DIR).multiplyScalar(200);
scene.add(sun);

const statusEl = document.getElementById('status'), statusTxt = document.getElementById('statusTxt');
const setStatus = (txt) => { if (txt) { statusTxt.textContent = txt; statusEl.classList.remove('hide'); } else statusEl.classList.add('hide'); };

// ---------- ships ----------
const SHIPS = [
  { id: 'fishing',   name: 'Fishing boat',   file: 'fishing_boat.glb',   scale: 1.0, lift: 0.9, maxSpeed: 10.0, accel: 0.60, turn: 0.42,  resp: 3.2, heel: 0.12, zoom: 24,  pitch: 0.26,
    stats: { speed: 5, turning: 5, stability: 2 }, blurb: 'Small and quick. Turns sharply, rides every wave.',
    nav: { port: [0.95, 0.95, -0.55], stbd: [-0.95, 0.95, -0.55], mast: [0, 1.42, -1.3], stern: [0, 0.3, -3.35], size: 0.8 } },
  { id: 'freighter', name: 'Freighter',      file: 'freighter.glb',      scale: 3.0, lift: 0.5, maxSpeed: 7.5,  accel: 0.20, turn: 0.15,  resp: 1.5, heel: 0.05, zoom: 72,  pitch: 0.32,
    stats: { speed: 3, turning: 3, stability: 4 }, blurb: 'Mid-size cargo vessel. Steady, with a wider turn.',
    nav: { port: [1.17, 1.5, -3.35], stbd: [-1.17, 1.5, -3.35], mast: [0, 2.84, 4.04], stern: [0, 0.45, -6.55], size: 0.62 } },
  { id: 'container', name: 'Container ship', file: 'container_ship.glb', scale: 7.0, lift: 0.6, maxSpeed: 6.5,  accel: 0.13, turn: 0.075, resp: 0.9, heel: 0.02, zoom: 140, pitch: 0.38,
    stats: { speed: 2, turning: 1, stability: 5 }, blurb: 'Large and heavy. Slow to speed up and to turn.',
    nav: { port: [2.04, 1.62, -1.85], stbd: [-2.04, 1.62, -1.85], mast: [0, 1.34, 2.85], stern: [0, 0.6, -4.25], size: 0.54 } },
];

// ---------- waves (shared by GPU and CPU) ----------
const WAVE_DEF = [[0.30, 60, 0.18], [1.10, 31, 0.14], [-0.60, 18, 0.12], [2.20, 9, 0.10], [-1.80, 5, 0.08]];
const WAVES = WAVE_DEF.map(([ang, L, s]) => ({ dx: Math.cos(ang), dz: Math.sin(ang), L, s, k: 2 * Math.PI / L, c: Math.sqrt(9.8 / (2 * Math.PI / L)) }));
let seaScale = 0.75;
const waveOff = new THREE.Vector2(); // keeps the wave pattern continuous when the world recentres
const smoothstep = (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };
const _d = { x: 0, y: 0, z: 0 };
function dispAt(x, z, t, out) {
  let ox = 0, oy = 0, oz = 0;
  const dist = Math.hypot(camera.position.x - x, camera.position.z - z);
  const px = x + waveOff.x, pz = z + waveOff.y;
  for (const w of WAVES) {
    const st = w.s * seaScale * (1 - smoothstep(w.L * 4, w.L * 14, dist));
    const f = w.k * (w.dx * px + w.dz * pz - w.c * t);
    const a = st / w.k, cf = Math.cos(f);
    ox += w.dx * a * cf; oy += a * Math.sin(f); oz += w.dz * a * cf;
  }
  out.x = ox; out.y = oy; out.z = oz; return out;
}
function heightAt(x, z, t) {
  let px = x, pz = z;
  for (let i = 0; i < 3; i++) { dispAt(px, pz, t, _d); px = x - _d.x; pz = z - _d.z; }
  return dispAt(px, pz, t, _d).y;
}
const totalAmp = () => WAVES.reduce((s, w) => s + (w.s * seaScale) / w.k, 0);

// ---------- ocean: dense near the camera, out to ~40 km, curved with the Earth ----------
const SEG = 512, OA = 16.4, OB = 7.805; // f(u) = a(e^(b|u|) - 1) -> 0.5 m spacing at the centre, 40 km at the edge
const oceanGeo = new THREE.PlaneGeometry(2, 2, SEG, SEG);
oceanGeo.rotateX(-Math.PI / 2);
{ const p = oceanGeo.attributes.position; const f = u => Math.sign(u) * OA * (Math.exp(OB * Math.abs(u)) - 1);
  for (let i = 0; i < p.count; i++) { p.setX(i, f(p.getX(i))); p.setZ(i, f(p.getZ(i))); } }
oceanGeo.computeBoundingSphere();
const oceanMat = new THREE.ShaderMaterial({
  uniforms: {
    uTime: { value: 0 }, uScale: { value: seaScale }, uOff: { value: waveOff },
    uWaves: { value: WAVES.map(w => new THREE.Vector4(w.dx, w.dz, w.s, w.L)) },
    uSunDir: { value: SUN_DIR }, uDeep: { value: C.deep }, uCrest: { value: C.crest },
    uZenith: { value: C.zenith }, uHorizon: { value: C.horizon }, uFogColor: { value: C.fog },
    uFogDensity: { value: FOG_DENSITY }, uFoamH: { value: 1 },
    uSunCol: { value: C.sunCol }, uKey: { value: 1 }, uAmb: { value: 1 }, uNight: { value: 0 }, uOvercast: { value: 0 },
  },
  vertexShader: /* glsl */`
    #include <common>
    #include <logdepthbuf_pars_vertex>
    uniform float uTime; uniform float uScale; uniform vec2 uOff; uniform vec4 uWaves[5];
    varying vec3 vWorld; varying vec3 vNormal; varying float vCrest;
    void main() {
      vec3 p = (modelMatrix * vec4(position, 1.0)).xyz;
      float dist = length(cameraPosition.xz - p.xz);
      vec3 disp = vec3(0.0); vec3 t = vec3(1.0, 0.0, 0.0); vec3 b = vec3(0.0, 0.0, 1.0);
      vec2 q = p.xz + uOff;
      for (int i = 0; i < 5; i++) {
        vec4 w = uWaves[i];
        float L = w.w;
        float steep = w.z * uScale * (1.0 - smoothstep(L * 4.0, L * 14.0, dist));
        float k = 6.2831853 / L;
        float c = sqrt(9.8 / k);
        vec2 d = normalize(w.xy);
        float f = k * (dot(d, q) - c * uTime);
        float a = steep / k;
        float sf = sin(f); float cf = cos(f);
        disp += vec3(d.x * a * cf, a * sf, d.y * a * cf);
        t += vec3(-d.x * d.x * steep * sf, d.x * steep * cf, -d.x * d.y * steep * sf);
        b += vec3(-d.x * d.y * steep * sf, d.y * steep * cf, -d.y * d.y * steep * sf);
      }
      vec3 wp = p + disp;
      wp.y -= dot(p.xz, p.xz) / (2.0 * ${EARTH_R.toFixed(1)}); // Earth curvature, matches the terrain
      vNormal = normalize(cross(b, t));
      vWorld = wp; vCrest = disp.y;
      gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      #include <logdepthbuf_vertex>
    }`,
  fragmentShader: /* glsl */`
    #include <common>
    #include <logdepthbuf_pars_fragment>
    uniform vec3 uSunDir; uniform vec3 uDeep; uniform vec3 uCrest; uniform vec3 uZenith; uniform vec3 uHorizon;
    uniform vec3 uFogColor; uniform float uFogDensity; uniform float uFoamH;
    uniform vec3 uSunCol; uniform float uKey; uniform float uAmb; uniform float uNight; uniform float uOvercast;
    varying vec3 vWorld; varying vec3 vNormal; varying float vCrest;
    void main() {
      #include <logdepthbuf_fragment>
      vec3 n = normalize(vNormal);
      vec3 v = normalize(cameraPosition - vWorld);
      float ndv = max(dot(n, v), 0.0);
      float fres = 0.02 + 0.55 * pow(1.0 - ndv, 4.0);
      vec3 r = reflect(-v, n);
      float ry = clamp(r.y, 0.0, 1.0);
      vec3 sky = mix(uHorizon, uZenith, pow(ry, 0.5)) * 0.82 * (1.0 - 0.38 * uOvercast); // a dull sky reflects less
      float crestMix = clamp(vCrest / (uFoamH * 2.0) + 0.5, 0.0, 1.0);
      vec3 water = mix(uDeep, uCrest, crestMix * crestMix) * uAmb;
      float sss = pow(max(dot(v, -uSunDir), 0.0), 4.0) * crestMix * uKey;
      water += uCrest * sss * 0.5 * uAmb;
      vec3 col = mix(water, sky, fres);
      // sun glint by day; a broader moon path on the water at night
      float spec = pow(max(dot(r, uSunDir), 0.0), mix(600.0, 90.0, uNight));
      col += uSunCol * spec * mix(6.0, 2.5, uNight) * uKey;
      float foam = smoothstep(uFoamH * 0.75, uFoamH * 1.3, vCrest);
      col = mix(col, vec3(0.80, 0.86, 0.87) * uAmb, foam * 0.45);
      float d = length(cameraPosition - vWorld);
      float fog = 1.0 - exp(-pow(d * uFogDensity, 2.0));
      col = mix(col, uFogColor, fog);
      gl_FragColor = vec4(col, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
});
const ocean = new THREE.Mesh(oceanGeo, oceanMat);
ocean.frustumCulled = false;
scene.add(ocean);

// ---------- sky ----------
const MOON_DIR = new THREE.Vector3(0, 0.5, 0.8).normalize();
const skyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, depthTest: false,
  uniforms: { uZenith: { value: C.zenith }, uHorizon: { value: C.horizon }, uSunDir: { value: SUN_DIR }, uSunCol: { value: C.sunCol }, uMoonDir: { value: MOON_DIR }, uNight: { value: 0 }, uTime: { value: 0 }, uDim: { value: 0 } },
  vertexShader: /* glsl */`
    varying vec3 vDir;
    void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */`
    uniform vec3 uZenith; uniform vec3 uHorizon; uniform vec3 uSunDir; uniform vec3 uSunCol; uniform vec3 uMoonDir;
    uniform float uNight; uniform float uTime; uniform float uDim; varying vec3 vDir;
    float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
    void main() {
      vec3 d = normalize(vDir);
      float h = clamp(d.y, 0.0, 1.0);
      vec3 col = mix(uHorizon, uZenith, pow(h, 0.45));
      col = mix(col, uHorizon * 0.8, smoothstep(0.0, -0.1, d.y));
      float s = max(dot(d, uSunDir), 0.0);
      float sunUp = smoothstep(-0.06, 0.02, uSunDir.y);
      // warm band along the horizon on the sun's side at sunrise and sunset
      float band = pow(1.0 - h, 5.0);
      float clear = 1.0 - uDim; // overcast hides the sun, the moon and the stars
      col += uSunCol * (pow(s, 6.0) * 0.45 + pow(s, 2.0) * 0.12) * band * (1.0 - uNight) * clear;
      col += uSunCol * (pow(s, 900.0) * 18.0 + pow(s, 14.0) * 0.25) * sunUp * clear;
      // moon and stars at night
      float m = max(dot(d, uMoonDir), 0.0);
      col += vec3(0.86, 0.88, 0.92) * (smoothstep(0.99962, 0.99978, m) * 1.5 + pow(m, 80.0) * 0.06) * uNight * clear;
      vec3 p = d * 300.0; vec3 id = floor(p); float r = hash(id);
      if (r > 0.9962) {
        vec3 f = fract(p) - 0.5;
        float st = smoothstep(0.3, 0.0, length(f)) * (r - 0.9962) * 260.0;
        float tw = 0.75 + 0.25 * sin(uTime * 2.3 + r * 90.0);
        col += vec3(0.9, 0.93, 1.0) * st * tw * uNight * smoothstep(0.02, 0.25, d.y) * clear;
      }
      gl_FragColor = vec4(col, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
});
const sky = new THREE.Mesh(new THREE.SphereGeometry(100000, 32, 16), skyMat);
sky.renderOrder = -1; sky.frustumCulled = false;
scene.add(sky);

// ---------- real-world terrain ----------
let seaHeight = 36;            // ellipsoid height of the local sea surface, refined by calibrate()
let originLat = START.lat * DEG, originLon = START.lon * DEG;
const tiles = new TilesRenderer();
tiles.registerPlugin(new CesiumIonAuthPlugin({ apiToken: ION_TOKEN, assetId: TERRAIN_ASSET, autoRefreshToken: true }));
tiles.registerPlugin(new ImageOverlayPlugin({ renderer, overlays: [new CesiumIonOverlay({ apiToken: ION_TOKEN, assetId: IMAGERY_ASSET, autoRefreshToken: true })] }));
const reorient = new ReorientationPlugin({ lat: originLat, lon: originLon, height: seaHeight, recenter: true });
tiles.registerPlugin(reorient);
const TERRAIN_ERROR = 10;  // higher = coarser terrain, fewer tiles to load
tiles.errorTarget = TERRAIN_ERROR;
tiles.loadSiblings = false;
tiles.maxTilesProcessed = 120;
tiles.setCamera(camera);
scene.add(tiles.group);
let terrainLoaded = false, terrainError = false;
tiles.addEventListener('load-model', (e) => {
  terrainLoaded = true; styleDirty = true;
  // fix the water mask before the tile is ever drawn, so it never flashes its sea
  if (e.scene) e.scene.traverse(o => { if (o.isMesh && o.material) fixMask(o.material.roughnessMap); });
});
tiles.addEventListener('load-error', (e) => {
  console.warn('Terrain load error', e);
  if (!terrainLoaded && !terrainError) { terrainError = true; setStatus('TERRAIN COULD NOT LOAD — CHECK THE CESIUM TOKEN'); }
});

// Stylized look: satellite colours snapped to a small palette, flat-shaded facets,
// and Cesium's own sea surface cut out using its water mask. Done once, globally,
// through three.js shader chunks that only apply to terrain tiles (standard materials
// carrying Cesium's water mask), so nothing has to be re-applied per tile.
const PALETTE = [ // [typical imagery colour (sRGB), stylized output (sRGB)]
  ['#3B4630', '#4F6E3F'], // dark forest
  ['#6E7150', '#7C8A55'], // olive scrub
  ['#A39274', '#CDB98F'], // dry soil, fields
  ['#C8BEA6', '#D2C29C'], // limestone, sand
  ['#8A867E', '#938C7E'], // bare rock
  ['#D6D2CA', '#E0DACD'], // white town
  ['#A2654F', '#C47A5E'], // terracotta roofs
  ['#3A3936', '#5E5A52'], // shadow, asphalt
  ['#2A4656', '#3E7F8C'], // inland water
];
const srgbVec = h => { const c = new THREE.Color(h).convertLinearToSRGB(); return `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`; };
const linVec = h => { const c = new THREE.Color(h); return `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`; };
{
  const SC = THREE.ShaderChunk;
  // Terrain tiles are the only standard materials with a roughness map (Cesium's water mask),
  // so that is the switch. A define on the material would be wiped by the imagery plugin.
  SC.common += '\n#if defined( USE_ROUGHNESSMAP ) && defined( STANDARD )\n#define STY_TERRAIN\nvarying float vStyleY;\n#endif\n';
  const origProject = SC.project_vertex;
  SC.project_vertex = /* glsl */`
#ifdef STY_TERRAIN
  vec4 mvPosition = modelViewMatrix * vec4( transformed, 1.0 );
  vec3 styW = transpose( mat3( viewMatrix ) ) * mvPosition.xyz + cameraPosition;
  float styH = styW.y + dot( styW.xz, styW.xz ) / ( 2.0 * ${EARTH_R.toFixed(1)} );
  vStyleY = styH;
  gl_Position = projectionMatrix * mvPosition;
#else
${origProject}
#endif
`;
  const origAlphamap = SC.alphamap_fragment;
  SC.alphamap_fragment = /* glsl */`
#ifdef STY_TERRAIN
  // Cesium water mask (stored by the terrain loader as the roughness map: 0 = water)
  if ( texture2D( roughnessMap, vRoughnessMapUv ).g < 0.5 ) discard;
  {
    const vec3 SAND = ${linVec('#D2C29C')}; const vec3 GRASS = ${linVec('#5F7D4A')}; const vec3 ROCK = ${linVec('#938C7E')};
    #ifdef LAYER_COUNT
      #if LAYER_COUNT > 0
        #define STY_IMAGERY
      #endif
    #endif
    #ifdef STY_IMAGERY
      vec3 stySrc[9] = vec3[9]( ${PALETTE.map(p => srgbVec(p[0])).join(', ')} );
      vec3 styDst[9] = vec3[9]( ${PALETTE.map(p => linVec(p[1])).join(', ')} );
      vec3 sc = pow( max( diffuseColor.rgb, vec3( 0.0 ) ), vec3( 1.0 / 2.2 ) );
      float best = 1e9; vec3 outc = sc;
      for ( int i = 0; i < 9; i ++ ) { vec3 dd = sc - stySrc[ i ]; float e = dot( dd, dd ); if ( e < best ) { best = e; outc = styDst[ i ]; } }
      diffuseColor.rgb = outc;
    #else
      diffuseColor.rgb = vStyleY < 3.0 ? SAND : ( vStyleY < 320.0 ? GRASS : ROCK );
    #endif
    if ( vStyleY < 1.8 ) diffuseColor.rgb = mix( diffuseColor.rgb, SAND, 0.6 );
  }
#endif
${origAlphamap}
`;
}
function fixMask(tex) {
  // the terrain loader asks for mipmaps on the water mask but never generates them,
  // which leaves the texture unsampleable; plain linear filtering works
  if (tex && tex.minFilter !== THREE.LinearFilter) { tex.minFilter = THREE.LinearFilter; tex.generateMipmaps = false; tex.needsUpdate = true; }
}
function styleMaterial(mat) {
  fixMask(mat.roughnessMap);
  if (mat.flatShading && mat.roughness === 1) return;
  mat.flatShading = true;
  if ('roughness' in mat) { mat.roughness = 1; mat.metalness = 0; }
  mat.needsUpdate = true;
}
let styleTimer = 0, styleDirty = true;
function styleTerrain() {
  styleDirty = false;
  tiles.group.traverse(o => { if (o.isMesh && o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(styleMaterial); });
}

// terrain queries: { h: height above sea level, water: true/false/null } or null if not loaded
const ray = new THREE.Raycaster(); ray.firstHitOnly = true; ray.far = 20000;
const DOWN = new THREE.Vector3(0, -1, 0), _o = new THREE.Vector3();
function waterAtHit(hit) {
  const map = hit.object.material && hit.object.material.roughnessMap;
  if (!map || !map.image || !map.image.data || !hit.uv) return null;
  const { data, width, height } = map.image;
  const col = Math.min(width - 1, Math.max(0, Math.round(hit.uv.x * (width - 1))));
  const row = Math.min(height - 1, Math.max(0, Math.round((1 - hit.uv.y) * (height - 1)))); // texture is flipped on upload
  return data[2 * (row * width + col)] < 128;
}
function surfaceAt(x, z) {
  ray.set(_o.set(x, 8000, z), DOWN);
  const hit = ray.intersectObject(tiles.group, true)[0];
  if (!hit) return null;
  return { h: hit.point.y + (x * x + z * z) / (2 * EARTH_R), water: waterAtHit(hit) };
}
function terrainAt(x, z) { const s = surfaceAt(x, z); return s ? s.h : null; }
function isLand(x, z) { const s = surfaceAt(x, z); if (!s) return false; return s.water === null ? s.h > LAND_H : !s.water; }
const tilesIdle = () => { const st = tiles.stats; return st.downloading === 0 && st.parsing === 0 && st.queued === 0; };
const _inv = new THREE.Matrix4(), _ecef = new THREE.Vector3(), cart = {};
function latLonAt(x, z) {
  _ecef.set(x, 0, z).applyMatrix4(_inv.copy(tiles.group.matrixWorld).invert());
  tiles.ellipsoid.getPositionToCartographic(_ecef, cart);
  return { lat: cart.lat, lon: cart.lon };
}

// ---------- wake ----------
const WAKE_N = 520;
const foamTex = (() => {
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const g = cv.getContext('2d'); const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.45)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
})();
const wakeGeo = new THREE.PlaneGeometry(1, 1); wakeGeo.rotateX(-Math.PI / 2);
const wakeMesh = new THREE.InstancedMesh(wakeGeo, new THREE.MeshBasicMaterial({ map: foamTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }), WAKE_N);
wakeMesh.frustumCulled = false;
const wake = Array.from({ length: WAKE_N }, () => ({ x: 0, z: 0, vx: 0, vz: 0, age: 99, life: 1, s0: 1, grow: 1, power: 0 }));
let wakeIdx = 0, wakeDist = 0;
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _c = new THREE.Color();
for (let i = 0; i < WAKE_N; i++) { wakeMesh.setMatrixAt(i, _m.makeScale(0, 0, 0)); wakeMesh.setColorAt(i, _c.setRGB(0, 0, 0)); }
scene.add(wakeMesh);
function spawnWake(x, z, vx, vz, s0, grow, life, power) {
  const w = wake[wakeIdx]; wakeIdx = (wakeIdx + 1) % WAKE_N;
  Object.assign(w, { x, z, vx, vz, s0, grow, life, power, age: 0 });
}

// ---------- state ----------
const THROTTLE = [-0.25, 0, 0.35, 0.65, 1.0];
// world frame: +Z north, -X east, +Y up. Heading H -> yaw = -H.
const ship = { x: 0, z: 0, yaw: -START.heading * DEG, v: 0, level: 1, rudder: 0, y: 0, pitch: 0, roll: 0 };
let def = null, shipObj = null, L = 8, W = 4;
const input = { left: false, right: false };
let playing = false;
const shipRoot = new THREE.Group(); scene.add(shipRoot);

// ---------- ship models ----------
const loader = new GLTFLoader();
const MODEL_DIR = new URL('../assets/models/', import.meta.url).href;
const loadGLB = f => new Promise((res, rej) => loader.load(MODEL_DIR + f, g => res(g.scene), undefined, rej));
async function loadShips() {
  const shipScenes = await Promise.all(SHIPS.map(s => loadGLB(s.file)));
  SHIPS.forEach((s, i) => {
    const g = new THREE.Group(); const m = shipScenes[i]; m.scale.setScalar(s.scale);
    m.position.y = s.lift * s.scale;
    g.add(m);
    const box = new THREE.Box3().setFromObject(g); const size = box.getSize(new THREE.Vector3());
    s.obj = g; s.L = size.z; s.W = size.x; s.H = size.y;
  });
  makeCards();
}

// ---------- UI helpers ----------
const $ = id => document.getElementById(id);
const knots = ms => ms * 1.94384;
const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
const ticksHTML = n => '<span class="ticks">' + [1, 2, 3, 4, 5].map(i => `<i class="${i <= n ? 'on' : ''}"></i>`).join('') + '</span>';
const statsHTML = s => ['speed', 'turning', 'stability'].map(k => `<div class="stat"><span class="lbl soft">${k}</span>${ticksHTML(s.stats[k])}</div>`).join('');
const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const dm = (v, pos, neg, w) => { const a = Math.abs(v), d = Math.floor(a), m = (a - d) * 60; return `${String(d).padStart(w, '0')}°${m.toFixed(1).padStart(4, '0')}′${v >= 0 ? pos : neg}`; };

// ---------- ship select ----------
const cardsEl = $('cards');
function thumbnail(s) {
  const tr = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  tr.setSize(480, 300); tr.outputColorSpace = THREE.SRGBColorSpace;
  const ts = new THREE.Scene();
  ts.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 2.0));
  const dl = new THREE.DirectionalLight(0xffffff, 2.0); dl.position.set(4, 6, 5); ts.add(dl);
  const o = s.obj.clone(); ts.add(o);
  const box = new THREE.Box3().setFromObject(o); const c = box.getCenter(new THREE.Vector3()); const r = box.getSize(new THREE.Vector3()).length() / 2;
  const tc = new THREE.PerspectiveCamera(30, 480 / 300, 0.1, 5000);
  tc.position.set(c.x + r * 2.1, c.y + r * 1.0, c.z + r * 2.4); tc.lookAt(c);
  tr.render(ts, tc);
  const url = tr.domElement.toDataURL('image/png');
  tr.dispose(); tr.forceContextLoss();
  return url;
}
function makeCards() {
  cardsEl.innerHTML = '';
  SHIPS.forEach((s, i) => {
    s.thumb = thumbnail(s);
    const c = document.createElement('div');
    c.className = 'shipcard plate neat';
    c.innerHTML = `<div class="head"><span class="micro brass">Ship</span><span class="micro soft">0${i + 1} / 0${SHIPS.length}</span></div>
      <div class="figure"><img alt="${s.name}" src="${s.thumb}"></div>
      <div class="namerow"><h3>${s.name}</h3></div><div class="orn"><i></i></div>
      <div class="spec">${Math.round(s.L)} m long · top speed ${knots(s.maxSpeed).toFixed(0)} kn</div>
      <div class="blurb serif">${s.blurb}</div><div>${statsHTML(s)}</div>
      <button class="btn primary" style="width:100%">Sail this ship · ${i + 1}</button>`;
    c.querySelector('button').addEventListener('click', () => pickFromSelect(i));
    cardsEl.appendChild(c);
  });
  $('loading').style.display = 'none';
  previewShip(0);
}
// show a ship (title screen, select screen) without starting
let shipIdx = 0;
function previewShip(i) {
  shipIdx = (i + SHIPS.length) % SHIPS.length;
  const s = SHIPS[shipIdx]; if (!s.obj) return;
  def = s;
  if (shipObj) shipRoot.remove(shipObj);
  shipObj = def.obj; shipRoot.add(shipObj);
  L = def.L; W = def.W;
  ship.v = 0; ship.level = 1; ship.rudder = 0; updateTele();
  cam.zoom = def.zoom; cam.orbitYaw = 0; cam.orbitPitch = 0; placeNavLights();
  $('shipName').textContent = def.name; $('chShip').textContent = def.name;
  $('tNum').textContent = `0${shipIdx + 1} / 0${SHIPS.length}`;
  $('tThumb').src = def.thumb; $('tThumb').alt = def.name;
  $('tName').textContent = def.name;
  $('tSpec').textContent = `${Math.round(def.L)} m long · top speed ${knots(def.maxSpeed).toFixed(0)} kn`;
  $('tBlurb').textContent = def.blurb;
  $('tStats').innerHTML = statsHTML(def);
  $('maxSpd').textContent = `MAX ${knots(def.maxSpeed).toFixed(0)} KN`;
}
function startSailing() {
  if (!def) return;
  selectEl.classList.remove('show');
  document.body.classList.remove('choosing', 'title');
  setMenu(false); about.classList.remove('show');
  cam.orbitYaw = 0; cam.orbitPitch = 0;
  playing = true; if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); window.focus();
  showHint();
  if (map) map.resize();
}
function chooseShip(i) { previewShip(i); startSailing(); }

// ship select overlay: from the title screen it only picks; in game it picks and continues
let selectFor = 'title';
const selectEl = $('select');
function openSelect(mode) {
  selectFor = mode;
  if (mode === 'play') { document.body.classList.add('choosing'); playing = false; input.left = input.right = false; setMenu(false); }
  selectEl.classList.add('show');
}
function closeSelect() {
  selectEl.classList.remove('show');
  if (selectFor === 'play') startSailing();
}
function pickFromSelect(i) {
  if (selectFor === 'play') chooseShip(i);
  else { previewShip(i); selectEl.classList.remove('show'); }
}
$('selectBack').addEventListener('click', closeSelect);

// ---------- title screen ----------
// The world streams and the sea level is found behind the title; SET SAIL unlocks once it has settled.
const onTitle = () => document.body.classList.contains('title');
let ready = false, sailQueued = false, loadP = 0, titleTimer = 0;
const tSail = $('tSail'), tSailNote = $('tSailNote'), tLoad = $('tLoad'), tProg = $('tProg'), tBoat = $('tBoat');
function sail() {
  if (!def) return;
  if (ready) startSailing();
  else { sailQueued = true; tSailNote.textContent = 'STARTING WHEN READY…'; }
}
function goTitle() {
  if (mapFull) setMapFull(false);
  setMenu(false); about.classList.remove('show');
  playing = false; input.left = input.right = false; wheelDrag = null; ship.level = 1; updateTele(); lightsOverride = null;
  document.body.classList.add('title');
}
tSail.addEventListener('click', sail);
$('tShips').addEventListener('click', () => openSelect('title'));
$('tAbout').addEventListener('click', () => about.classList.add('show'));
$('tPrev').addEventListener('click', () => previewShip(shipIdx - 1));
$('tNext').addEventListener('click', () => previewShip(shipIdx + 1));
$('titleBtn').addEventListener('click', goTitle);
function updateTitle(dt) {
  // safety net: never keep the button locked for more than 45 s (slow connection, background tab)
  if (!ready && ((terrainLoaded && calibrated && spawnChecked && tilesIdle()) || terrainError || (def && performance.now() > 45000))) {
    ready = true; document.body.classList.add('ready'); tSail.classList.remove('wait'); tSailNote.textContent = '';
    if (sailQueued && onTitle()) startSailing();
  }
  titleTimer += dt; if (titleTimer < 0.2) return; titleTimer = 0;
  let target, txt;
  if (terrainError) { target = 1; txt = 'TERRAIN COULD NOT LOAD — OPEN SEA ONLY'; }
  else if (ready) { target = 1; txt = 'READY · PRESS ENTER TO SET SAIL'; }
  else if (!def) { target = 0.05; txt = 'LOADING SHIPS…'; }
  else if (!terrainLoaded) { target = 0.15; txt = 'LOADING TERRAIN…'; }
  else if (!calibrated) {
    const st = tiles.stats, busy = st.downloading + st.parsing + st.queued;
    target = 0.2 + 0.5 * (st.loaded / Math.max(1, st.loaded + busy)); txt = 'LOADING TERRAIN · FINDING SEA LEVEL';
  } else if (!ready) { target = 0.85; txt = 'LOADING COASTLINE'; }
  else { target = 1; txt = 'READY · PRESS ENTER TO SET SAIL'; }
  loadP = Math.max(loadP, target);
  const pct = (loadP * 100).toFixed(0) + '%';
  tProg.style.width = pct; tBoat.style.left = pct;
  tLoad.textContent = ready ? txt : `${txt} · ${Math.round(loadP * 100)} %`;
  if (!ready) { tSail.style.setProperty('--p', loadP.toFixed(2)); if (!sailQueued) tSailNote.textContent = Math.round(loadP * 100) + ' %'; }
}
$('changeShip').addEventListener('click', () => openSelect('play'));
const about = $('about');
$('aboutBtn').addEventListener('click', () => about.classList.add('show'));
$('aboutClose').addEventListener('click', () => about.classList.remove('show'));

// ---------- menu + first-time hint ----------
const menuEl = $('menu'), hintEl = $('hint');
function setMenu(on) { menuEl.classList.toggle('show', on); $('menuBtn').classList.toggle('on', on); }
$('menuBtn').addEventListener('click', () => setMenu(!menuEl.classList.contains('show')));
$('menuClose').addEventListener('click', () => setMenu(false));
let hintShown = false;
function showHint() {
  if (hintShown) return; hintShown = true;
  hintEl.classList.add('show'); setTimeout(() => hintEl.classList.remove('show'), 9000);
}

// ---------- clock and weather ----------
// Day/night clock plus the weather. Weather moves one stage at a time on Auto (10–15 min each),
// or holds a preset. Everything it drives (sea, sky, light, clouds, rain) eases over about a minute.
const TOD = [['dawn', 'DAWN', 5.75], ['noon', 'NOON', 12], ['dusk', 'DUSK', 18.75], ['night', 'NIGHT', 22], ['live', 'LIVE', null]];
// sea: wave height · chop: extra short steep waves · foam: foam threshold · cover: cloud cover
// dark: overcast (light, sky, sea colour) · fog: visibility multiplier · rain: 0–1 · wind: from, degrees
const WX = {
  auto: { name: 'Auto' },
  clear:  { name: 'Clear',  bft: 2, icon: 'sun',   sea: 0.55, chop: 0,    foam: 1.0, cover: 0.47, dark: 0,    fog: 1,   rain: 0,   wind: 315 },
  cloudy: { name: 'Cloudy', bft: 4, icon: 'cloud', sea: 0.8,  chop: 0.3,  foam: 1.2, cover: 0.68, dark: 0.32, fog: 1.4, rain: 0,   wind: 300 },
  rain:   { name: 'Rain',   bft: 5, icon: 'rain',  sea: 1.0,  chop: 0.55, foam: 1.5, cover: 0.9,  dark: 0.72, fog: 3.2, rain: 0.6, wind: 270 },
  storm:  { name: 'Storm',  bft: 8, icon: 'storm', sea: 1.35, chop: 1,    foam: 1.3, cover: 1.0,  dark: 0.92, fog: 5,   rain: 1,   wind: 230 },
};
const WX_KEYS = ['sea', 'chop', 'foam', 'cover', 'dark', 'fog', 'rain'];
const wxMix = { sea: 0.55, chop: 0, foam: 1, cover: 0.47, dark: 0, fog: 1, rain: 0, wind: 315, storm: 0 }; // what is on screen now
const auto = { left: 300, next: null, noticed: false }; // first Auto change after 5 min, then every 10–15
const NEXT = { clear: () => 'cloudy', cloudy: () => (Math.random() < 0.55 ? 'rain' : 'clear'), rain: () => (Math.random() < 0.45 ? 'storm' : 'cloudy'), storm: () => 'rain' };
const stageLength = k => (k === 'storm' ? 540 + Math.random() * 180 : 600 + Math.random() * 300);
const NOTICE = {
  'clear>cloudy': ['WEATHER', 'Clouds building · cloudy in about %'], 'cloudy>clear': ['WEATHER', 'Clearing · clear skies in about %'],
  'cloudy>rain': ['WEATHER', 'Rain on the way · in about %'], 'rain>cloudy': ['WEATHER', 'Rain easing · cloudy in about %'],
  'rain>storm': ['GALE WARNING', 'Storm coming · Bft 8 in about %', true], 'storm>rain': ['WEATHER', 'Storm passing · rain in about %'],
};
const NIGHT_UI = false; // night colours are switched by updateSky()
const world = { hour: 12, tod: 'noon', paused: false, wx: 'auto', current: 'clear' };
function liveAthensHour() {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Athens', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date());
  return (+p.find(x => x.type === 'hour').value % 24) + (+p.find(x => x.type === 'minute').value) / 60;
}
// 30-minute day: night (20:30–05:30) takes 8 min, dawn 2.5, daylight 17, dusk 2.5
const clockRate = h => (h >= 20.5 || h < 5.5) ? 9 / 480 : h < 7 ? 1.5 / 150 : h < 18.5 ? 11.5 / 1020 : 2 / 150; // game hours per real second
const partOfDay = h => (h >= 20.5 || h < 5.5) ? 'NIGHT' : h < 7 ? 'DAWN' : h < 11 ? 'MORNING' : h < 14 ? 'MIDDAY' : h < 18.5 ? 'AFTERNOON' : 'DUSK';
const isNightHour = h => h >= 20 || h < 6;
const segs = [...document.querySelectorAll('.seg[data-group]')];
for (const seg of segs) {
  const items = seg.dataset.group === 'tod' ? TOD.map(t => [t[0], t[1]]) : Object.keys(WX).map(k => [k, WX[k].name.toUpperCase()]);
  for (const [key, label] of items) {
    const b = document.createElement('button'); b.textContent = label; b.dataset.key = key;
    b.addEventListener('click', () => seg.dataset.group === 'tod' ? setTod(key) : setWx(key, !playing));
    seg.appendChild(b);
  }
}
function renderSegs() { for (const seg of segs) for (const b of seg.children) b.classList.toggle('on', b.dataset.key === (seg.dataset.group === 'tod' ? world.tod : world.wx)); }
const useIcon = (svg, id) => { const u = svg.firstElementChild; if (u.getAttribute('href') !== '#i-' + id) u.setAttribute('href', '#i-' + id); };
function renderClock() {
  const h = world.hour, hh = Math.floor(h), mm = Math.floor((h - hh) * 60);
  $('clockTime').textContent = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  $('clockPart').textContent = partOfDay(h);
  useIcon($('todIcon'), isNightHour(h) ? 'moon' : 'sun');
  if (NIGHT_UI) document.body.classList.toggle('night', isNightHour(h));
  renderWeather();
}
const wxIconFor = k => (WX[k].icon === 'sun' && isNightHour(world.hour) ? 'moon' : WX[k].icon);
function renderWeather() {
  const w = WX[world.current], wd = Math.round(wxMix.wind);
  useIcon($('wxIcon'), wxIconFor(world.current));
  if ($('wxName').textContent !== w.name) $('wxName').textContent = w.name;
  const wt = `${DIRS[Math.round(wd / 45) % 8]} · ${w.bft} BFT`; if ($('windTxt').textContent !== wt) $('windTxt').textContent = wt;
  $('windArrow').style.transform = `rotate(${(wd + 180) % 360}deg)`;
  $('banner').classList.toggle('gale', world.current === 'storm');
}
// short notice under the banner: a change is coming on Auto, or a gale
const noticeEl = $('notice'); let noticeTimer = 0;
function showNotice(label, msg, warn, stage) {
  if (!playing) return;
  noticeEl.querySelector('.lab').textContent = label; noticeEl.querySelector('.msg').textContent = msg;
  useIcon(noticeEl.querySelector('svg'), wxIconFor(stage));
  noticeEl.classList.toggle('warn', !!warn); noticeEl.classList.add('show');
  clearTimeout(noticeTimer); noticeTimer = setTimeout(() => noticeEl.classList.remove('show'), 7000);
}
function setTod(key) { world.tod = key; world.hour = TOD.find(t => t[0] === key)[2] ?? liveAthensHour(); renderSegs(); renderClock(); }
function setWx(key, instant) {
  world.wx = key;
  if (key !== 'auto') world.current = key;
  auto.left = world.current === 'clear' && !playing ? 300 : stageLength(world.current); auto.next = null; auto.noticed = false;
  if (instant) snapWeather();
  renderSegs(); renderWeather();
}
function snapWeather() { const w = WX[world.current]; for (const k of WX_KEYS) wxMix[k] = w[k]; wxMix.wind = w.wind; wxMix.storm = smoothstep(0.82, 0.91, wxMix.dark); applySea(); }
$('pauseClock').addEventListener('change', e => { world.paused = e.target.checked; });
let clockTimer = 0;
function updateClock(dt) {
  if (!world.paused) { world.hour += clockRate(world.hour) * dt; if (world.hour >= 24) world.hour -= 24; }
  // weather: Auto steps one stage at a time, with a notice about 3 min before each change
  if (world.wx === 'auto') {
    auto.left -= dt;
    if (!auto.next) auto.next = NEXT[world.current]();
    if (!auto.noticed && auto.left < 180) {
      auto.noticed = true; const n = NOTICE[world.current + '>' + auto.next];
      if (n) showNotice(n[0], n[1].replace('%', Math.max(1, Math.round(auto.left / 60)) + ' min'), n[2], auto.next);
    }
    if (auto.left <= 0) {
      world.current = auto.next; auto.next = null; auto.noticed = false; auto.left = stageLength(world.current); renderWeather();
      if (world.current === 'storm') showNotice('GALE', 'Bft 8 · heavy seas · keep her head to the waves', true, 'storm');
    }
  }
  // everything eases toward the current stage: about a minute to get 95% of the way
  const tw = WX[world.current], k = 1 - Math.exp(-dt / 20);
  for (const key of WX_KEYS) wxMix[key] += (tw[key] - wxMix[key]) * k;
  const dw = ((tw.wind - wxMix.wind + 540) % 360) - 180; wxMix.wind = (wxMix.wind + dw * k + 360) % 360;
  wxMix.storm = smoothstep(0.82, 0.91, wxMix.dark);
  applySea();
  clockTimer += dt; if (clockTimer > 0.5) { clockTimer = 0; renderClock(); }
}

// ---------- camera control ----------
const cam = { orbitYaw: 0, orbitPitch: 0, zoom: 40, dragging: false, lastX: 0, lastY: 0, idle: 0, spin: 0 };
canvas.addEventListener('pointerdown', e => { cam.dragging = true; cam.lastX = e.clientX; cam.lastY = e.clientY; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointermove', e => {
  if (!cam.dragging) return;
  cam.orbitYaw -= (e.clientX - cam.lastX) * 0.006;
  cam.orbitPitch = Math.min(Math.max(cam.orbitPitch + (e.clientY - cam.lastY) * 0.004, -0.22), 1.2);
  cam.lastX = e.clientX; cam.lastY = e.clientY; cam.idle = 0;
});
canvas.addEventListener('pointerup', () => { cam.dragging = false; });
canvas.addEventListener('wheel', e => {
  e.preventDefault();
  const base = def ? def.zoom : 40;
  cam.zoom = Math.min(Math.max(cam.zoom * (1 + e.deltaY * 0.001), base * 0.45), base * 12);
}, { passive: false });

// ---------- instruments: throttle lever, wheel, quick buttons, heading tape, compass ring ----------
const ORDERS = ['ASTERN', 'STOP', 'SLOW', 'HALF', 'FULL']; // index = ship.level
const leverEl = $('lever'), leverFill = leverEl.querySelector('.fill'), leverHandle = leverEl.querySelector('.handle');
const yOfLevel = lv => 40 + (4 - lv) * 50 + 0; // px inside the lever plate
const leverOpts = [];
for (let lv = 0; lv < 5; lv++) {
  const d = document.createElement('i'); d.className = 'det' + (lv === 1 ? ' stop' : ''); d.style.top = (yOfLevel(lv) + (lv === 1 ? -1 : 0)) + 'px'; leverEl.appendChild(d);
  const o = document.createElement('button'); o.className = 'opt lbl'; o.textContent = ORDERS[lv]; o.style.top = yOfLevel(lv) + 'px';
  o.addEventListener('click', () => setLevel(lv)); leverEl.appendChild(o); leverOpts[lv] = o;
}
function updateTele() {
  const y = yOfLevel(ship.level), ys = yOfLevel(1);
  leverHandle.style.top = y + 'px';
  leverFill.style.top = Math.min(y, ys) + 'px'; leverFill.style.height = Math.abs(y - ys) + 'px';
  leverFill.classList.toggle('astern', ship.level === 0);
  leverOpts.forEach((o, i) => o.classList.toggle('on', i === ship.level));
}
function setLevel(lv) { if (!playing) return; ship.level = clamp(lv, 0, 4); updateTele(); }
function throttle(d) { setLevel(ship.level + d); }
let leverDrag = false;
const leverFromY = (clientY) => { const r = leverEl.getBoundingClientRect(); const y = (clientY - r.top) / (r.height / 268); return clamp(Math.round(4 - (y - 40) / 50), 0, 4); };
for (const el of [leverHandle, leverEl.querySelector('.track')]) el.addEventListener('pointerdown', e => { leverDrag = true; leverEl.setPointerCapture(e.pointerId); setLevel(leverFromY(e.clientY)); e.preventDefault(); });
leverEl.addEventListener('pointermove', e => { if (leverDrag) setLevel(leverFromY(e.clientY)); });
leverEl.addEventListener('pointerup', () => { leverDrag = false; });
updateTele();

// ship wheel: turns with the rudder; drag it on touch screens
const f2 = n => n.toFixed(2);
const helm = $('helm');
{
  let s = `<svg class="scale" width="184" height="184" viewBox="0 0 184 184"><circle cx="92" cy="92" r="91.5" style="fill:var(--panel);stroke:var(--ink)"/><circle cx="92" cy="92" r="87" style="fill:none;stroke:var(--ink40)"/>`;
  for (let d = -35; d <= 35; d += 5) { const a = d * DEG, big = d % 15 === 0 || d === 0, r2 = big ? 79 : 82; s += `<line x1="${f2(92 + Math.sin(a) * 86)}" y1="${f2(92 - Math.cos(a) * 86)}" x2="${f2(92 + Math.sin(a) * r2)}" y2="${f2(92 - Math.cos(a) * r2)}" style="stroke:${d < 0 ? 'var(--red)' : d > 0 ? 'var(--mint)' : 'var(--ink)'};stroke-width:${big ? 1.6 : 1}"/>`; }
  s += `<path d="M86 3 L98 3 L92 11 Z" style="fill:var(--ink)"/><text x="16" y="44" style="fill:var(--red);font:500 13px 'Cormorant SC',serif">P</text><text x="160" y="44" style="fill:var(--ink);font:500 13px 'Cormorant SC',serif">S</text></svg>`;
  let w = `<svg id="wheel" width="150" height="150" viewBox="0 0 150 150">`;
  for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; w += `<line x1="${f2(75 + Math.sin(a) * 14)}" y1="${f2(75 - Math.cos(a) * 14)}" x2="${f2(75 + Math.sin(a) * 66)}" y2="${f2(75 - Math.cos(a) * 66)}" style="stroke:var(--brass);stroke-width:4.5;stroke-linecap:round"/>`; }
  w += `<circle cx="75" cy="75" r="50" style="fill:none;stroke:var(--brass);stroke-width:8"/><circle cx="75" cy="75" r="54.5" style="fill:none;stroke:#1D2A38"/><circle cx="75" cy="75" r="45.5" style="fill:none;stroke:#1D2A38"/>`;
  for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; w += `<circle cx="${f2(75 + Math.sin(a) * 67)}" cy="${f2(75 - Math.cos(a) * 67)}" r="${k === 0 ? 6.5 : 5.5}" style="fill:${k === 0 ? 'var(--mint)' : 'var(--brass)'};stroke:#1D2A38"/>`; }
  w += `<circle cx="75" cy="75" r="14" style="fill:var(--brass);stroke:#1D2A38"/><circle cx="75" cy="75" r="5" style="fill:#1D2A38"/></svg>`;
  helm.innerHTML = s + w;
}
const wheelEl = $('wheel');
let wheelDrag = null, wheelX0 = 0;
helm.addEventListener('pointerdown', e => { if (!playing) return; wheelX0 = e.clientX; wheelDrag = 0; helm.setPointerCapture(e.pointerId); e.preventDefault(); });
helm.addEventListener('pointermove', e => { if (wheelDrag !== null) wheelDrag = clamp(-(e.clientX - wheelX0) / 70, -1, 1); });
for (const t of ['pointerup', 'pointercancel']) helm.addEventListener(t, () => { wheelDrag = null; });

// quick actions around the compass
const QUICK = [['horn', 'Horn', 'H'], ['lights', 'Lights', 'L'], ['camera', 'Reset camera', 'C'], ['map', 'Chart', 'M'], ['auto', 'Autopilot (with ports & routes)', 'P']];
const quickBtn = {};
QUICK.forEach(([id, label, k], i) => {
  const th = (262 + i * 22) * DEG;
  const b = document.createElement('button'); b.className = 'quick plate'; b.title = `${label} (${k})`; b.setAttribute('aria-label', label);
  b.innerHTML = `<svg><use href="#i-${id}"/></svg><span class="k">${k}</span>`;
  b.style.right = (146 - Math.sin(th) * 170 - 24).toFixed(1) + 'px'; b.style.bottom = (182 + Math.cos(th) * 170 - 24).toFixed(1) + 'px';
  $('hud').appendChild(b); quickBtn[id] = b;
});
quickBtn.auto.disabled = true;
let lightsOverride = null, lightsOn = false;
function horn() { const b = quickBtn.horn; b.classList.remove('pulse'); void b.offsetWidth; b.classList.add('pulse'); }
function toggleLights() { lightsOverride = !lightsOn; }
function resetCam() { if (!def) return; cam.orbitYaw = 0; cam.orbitPitch = 0; cam.zoom = def.zoom; }
quickBtn.horn.addEventListener('click', horn);
quickBtn.lights.addEventListener('click', toggleLights);
quickBtn.camera.addEventListener('click', resetCam);
quickBtn.map.addEventListener('click', () => setMapFull(!mapFull));

// heading tape (strip covers two turns so it never runs out)
const PPD = 2.6, tapeStrip = $('tapeStrip');
{
  const CARD = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
  let h = '';
  for (let d = 0; d <= 800; d += 5) { const dd = d % 360, x = (d * PPD).toFixed(1); h += `<i class="${dd % 10 === 0 ? 'big' : ''}" style="left:${x}px"></i>`; if (CARD[dd] !== undefined) h += `<span class="${dd === 0 ? 'n' : ''}" style="left:${x}px">${CARD[dd]}</span>`; }
  tapeStrip.innerHTML = h;
}

// compass ring around the minimap
{
  const C0 = 122; let s = '';
  for (let k = 0; k < 16; k++) { const a = k * 22.5 * DEG; s += `<line x1="${C0}" y1="${C0}" x2="${f2(C0 + Math.sin(a) * 98)}" y2="${f2(C0 - Math.cos(a) * 98)}" style="stroke:#1D2A38;stroke-opacity:.14;stroke-width:.6"/>`; }
  s += `<path fill-rule="evenodd" d="M${C0} ${C0 - 120} A120 120 0 1 1 ${C0 - 0.01} ${C0 - 120} Z M${C0} ${C0 - 98} A98 98 0 1 0 ${C0 + 0.01} ${C0 - 98} Z" style="fill:var(--panel)"/>`;
  s += `<circle cx="${C0}" cy="${C0}" r="120" style="fill:none;stroke:var(--brass);stroke-width:2.5"/><circle cx="${C0}" cy="${C0}" r="98" style="fill:none;stroke:var(--ink)"/><circle cx="${C0}" cy="${C0}" r="116" style="fill:none;stroke:var(--ink40);stroke-width:.6"/>`;
  for (let d = 0; d < 360; d += 5) { const a = d * DEG, big = d % 30 === 0, len = big ? 8 : (d % 10 === 0 ? 5 : 3); s += `<line x1="${f2(C0 + Math.sin(a) * 98)}" y1="${f2(C0 - Math.cos(a) * 98)}" x2="${f2(C0 + Math.sin(a) * (98 + len))}" y2="${f2(C0 - Math.cos(a) * (98 + len))}" style="stroke:var(--ink);stroke-width:${big ? 1 : .6}"/>`; }
  for (const [l, d] of [['N', 0], ['E', 90], ['S', 180], ['W', 270]]) { const a = d * DEG; s += `<text x="${f2(C0 + Math.sin(a) * 110)}" y="${f2(C0 - Math.cos(a) * 110 + 5)}" text-anchor="middle" style="fill:${l === 'N' ? 'var(--red)' : 'var(--ink)'};font:600 15px 'Cormorant SC',serif">${l}</text>`; }
  $('ring').innerHTML = s;
}
// decorative compass rose on the chart
{
  const R = 100; let s = `<circle r="${R - 1}" style="fill:none;stroke:var(--ink)"/><circle r="${R * 0.88}" style="fill:none;stroke:var(--ink);stroke-width:.6"/>`;
  for (let i = 0; i < 72; i++) { const a = i * 5 * DEG, r1 = R * 0.88, r2 = i % 6 === 0 ? R - 1 : (i % 2 === 0 ? R * 0.95 : R * 0.92); s += `<line x1="${f2(Math.sin(a) * r1)}" y1="${f2(-Math.cos(a) * r1)}" x2="${f2(Math.sin(a) * r2)}" y2="${f2(-Math.cos(a) * r2)}" style="stroke:var(--ink);stroke-width:.6"/>`; }
  const point = k => { const a = k * 22.5 * DEG, len = k % 4 === 0 ? R * 0.84 : k % 2 === 0 ? R * 0.58 : R * 0.38, w = len * 0.17, tx = Math.sin(a) * len, ty = -Math.cos(a) * len, lx = Math.cos(a) * w, ly = Math.sin(a) * w;
    return `<path d="M0 0L${f2(tx)} ${f2(ty)}L${f2(-lx)} ${f2(-ly)}Z" style="fill:var(--ink);stroke:var(--ink);stroke-width:.6"/><path d="M0 0L${f2(tx)} ${f2(ty)}L${f2(lx)} ${f2(ly)}Z" style="fill:var(--bg);stroke:var(--ink);stroke-width:.6"/>`; };
  for (const k of [1, 3, 5, 7, 9, 11, 13, 15, 2, 6, 10, 14, 0, 4, 8, 12]) s += point(k);
  $('chartRose').innerHTML = s + `<circle r="3" style="fill:var(--brass);stroke:var(--ink);stroke-width:.6"/>`;
}

// ---------- keys ----------
const TIME_STEPS = [1, 5, 10];
let timeIdx = 1, timeScale = 5;
function setTime(i) { timeIdx = (i + TIME_STEPS.length) % TIME_STEPS.length; timeScale = TIME_STEPS[timeIdx]; $('timeBadge').textContent = `TIME ×${timeScale}`; }
$('timeBadge').addEventListener('click', () => setTime(timeIdx + 1));
function resetShip() { recenterTo(START.lat * DEG, START.lon * DEG); Object.assign(ship, { x: 0, z: 0, yaw: -START.heading * DEG, v: 0, level: 1, rudder: 0 }); spawnChecked = false; updateTele(); }
window.addEventListener('keydown', e => {
  const k = e.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
  if (!playing) {
    const selOpen = selectEl.classList.contains('show');
    if (k === 'escape') { if (about.classList.contains('show')) about.classList.remove('show'); else if (selOpen) closeSelect(); return; }
    if (['1', '2', '3'].includes(k) && SHIPS[0].obj) { if (selOpen) pickFromSelect(+k - 1); else if (onTitle()) previewShip(+k - 1); return; }
    if (onTitle() && !selOpen && !about.classList.contains('show')) {
      if (k === 'enter') { e.preventDefault(); if (!e.repeat) sail(); }
      if (k === 'arrowleft' || k === 'a') previewShip(shipIdx - 1);
      if (k === 'arrowright' || k === 'd') previewShip(shipIdx + 1);
    }
    return;
  }
  if (k === 'a' || k === 'arrowleft') input.left = true;
  if (k === 'd' || k === 'arrowright') input.right = true;
  if (e.repeat) return;
  if (k === 'w' || k === 'arrowup') throttle(1);
  if (k === 's' || k === 'arrowdown') throttle(-1);
  if (k === 'c') resetCam();
  if (k === 'r') resetShip();
  if (k === 't') setTime(timeIdx + 1);
  if (k === 'h') horn();
  if (k === 'l') toggleLights();
  if (k === 'f') perfEl.classList.toggle('show');
  if (k === 'm') setMapFull(!mapFull);
  if (k === 'escape') { if (mapFull) setMapFull(false); else if (about.classList.contains('show')) about.classList.remove('show'); else setMenu(!menuEl.classList.contains('show')); }
});
window.addEventListener('keyup', e => {
  const k = e.key.toLowerCase();
  if (k === 'a' || k === 'arrowleft') input.left = false;
  if (k === 'd' || k === 'arrowright') input.right = false;
});
// The sea follows the weather: height, a little extra chop on the short waves, the foam line, and the
// wind direction, which strengthens the waves running downwind. Directions themselves never rotate
// (that would make the far sea slide), and total steepness is held so the waves never fold over.
const WAVE_BASE = WAVES.map(w => w.s), STEEP_SUM = WAVE_BASE.reduce((a, b) => a + b, 0);
function applySea() {
  seaScale = wxMix.sea;
  const b = (wxMix.wind + 180) * DEG, wx = -Math.sin(b), wz = Math.cos(b); // downwind, world frame (+Z north, -X east)
  let sum = 0;
  WAVES.forEach((w, i) => { const align = Math.max(0, w.dx * wx + w.dz * wz); w.s = WAVE_BASE[i] * (0.65 + 0.55 * align) * (w.L < 12 ? 1 + 0.6 * wxMix.chop : 1); sum += w.s; });
  const norm = STEEP_SUM * (1 + 0.06 * wxMix.chop) / sum;
  WAVES.forEach((w, i) => { w.s *= norm; oceanMat.uniforms.uWaves.value[i].z = w.s; });
  oceanMat.uniforms.uScale.value = seaScale; oceanMat.uniforms.uFoamH.value = totalAmp() * 0.55 * wxMix.foam;
}
applySea();
renderSegs(); setTod('noon'); setWx('auto');

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  tiles.setResolutionFromRenderer(camera, renderer);
}
window.addEventListener('resize', resize); resize();

// ---------- floating origin + sea level ----------
function recenterTo(lat, lon) {
  originLat = lat; originLon = lon;
  reorient.transformLatLonHeightToOrigin(lat, lon, seaHeight);
}
function recenterOnShip() {
  const ll = latLonAt(ship.x, ship.z);
  const dx = ship.x, dz = ship.z;
  recenterTo(ll.lat, ll.lon);
  ship.x = 0; ship.z = 0;
  camera.position.x -= dx; camera.position.z -= dz;
  for (const w of wake) { w.x -= dx; w.z -= dz; }
  waveOff.x += dx; waveOff.y += dz;
  calibTimer = 0; camGround = null; // keep the current sea level; it is re-checked in the background
}
// Cesium heights are ellipsoidal; its sea surface sits at the local geoid height, and
// low-detail tiles put it higher than sharp ones. Once loading has settled, sample
// water-masked points near the ship and move the world so that the sea is y = 0.
let calibrated = false, calibTimer = 0;
function calibrate() {
  if (!tilesIdle()) return false;
  const hs = [];
  for (let gx = -2; gx <= 2; gx++) for (let gz = -2; gz <= 2; gz++) {
    const s = surfaceAt(ship.x + gx * 350, ship.z + gz * 350);
    if (s && s.water === true) hs.push(s.h);
  }
  if (hs.length < 4) return calibrated; // not enough open water here; keep what we have
  hs.sort((a, b) => a - b);
  const off = hs[Math.floor(hs.length / 2)];
  if (Math.abs(off) > 0.3) { seaHeight += off; reorient.transformLatLonHeightToOrigin(originLat, originLon, seaHeight); camGround = null; }
  return true;
}
// If the start point turns out to be on land, find the nearest open water.
let spawnChecked = false;
function checkSpawn() {
  if (terrainAt(ship.x, ship.z) === null) return false;
  if (!isLand(ship.x, ship.z)) return true;
  for (let r = 100; r <= 4000; r += 100) {
    for (let a = 0; a < 24; a++) {
      const x = ship.x + Math.cos(a / 24 * Math.PI * 2) * r, z = ship.z + Math.sin(a / 24 * Math.PI * 2) * r;
      const sfc = surfaceAt(x, z);
      if (sfc && (sfc.water === true || (sfc.water === null && sfc.h < -0.5))) { ship.x = x; ship.z = z; return true; }
    }
  }
  return true;
}

// ---------- map: compass-card minimap that opens into a paper chart ----------
// OpenFreeMap vector tiles (OpenStreetMap data), restyled as a nautical chart.
const MAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/positron';
const MAPC = { land: '#EFE4C8', sea: '#BBD5CE', park: '#E2DBB6', wood: '#D9D3AC', residential: '#E9DDC1', building: '#E0D2B1', road: '#D8C9A2', roadMajor: '#C7AE7E', ink: '#1D2A38', waterLabel: '#2E5D66', boundary: '#9B8F78', contour: '#8DB8B4', trail: '#2FB892' };
const mapWrap = $('mapWrap');
let map = null, mapReady = false, mapFull = false, mapFollow = true, shipMarker = null;
let shipLL = [START.lon, START.lat];
const trail = [];
let trailDirty = false;

function restyleMap(style) {
  style.layers = style.layers.filter(l => !l.id.includes('shield'));
  for (const l of style.layers) {
    const id = l.id, sl = l['source-layer'], p = (l.paint = l.paint || {});
    if (l.type === 'background') p['background-color'] = MAPC.land;
    else if (id === 'water') p['fill-color'] = MAPC.sea;
    else if (id === 'park') p['fill-color'] = MAPC.park;
    else if (id === 'landcover_wood') p['fill-color'] = MAPC.wood;
    else if (id === 'landuse_residential') { p['fill-color'] = MAPC.residential; p['fill-opacity'] = 0.6; }
    else if (id === 'building') { p['fill-color'] = MAPC.building; p['fill-opacity'] = 0.6; }
    else if (id === 'waterway') p['line-color'] = '#A6C7C0';
    else if (sl === 'transportation' && l.type === 'line') { p['line-color'] = /motorway|major|trunk|primary/.test(id) ? MAPC.roadMajor : MAPC.road; p['line-opacity'] = 0.5; }
    else if (sl === 'boundary') p['line-color'] = MAPC.boundary;
    if (l.type === 'symbol' && l.layout && l.layout['text-field']) {
      p['text-color'] = (sl === 'water_name' || sl === 'waterway') ? MAPC.waterLabel : MAPC.ink;
      p['text-halo-color'] = 'rgba(239,228,200,0.9)';
      p['text-halo-width'] = 1.2;
    }
  }
  // shore contours: three lines inside the sea along every coast, like engraved charts
  const wi = style.layers.findIndex(l => l.id === 'water');
  const shore = [[3, 1.2, 0.7], [8, 0.9, 0.4], [15, 0.7, 0.2]].map(([off, w, op], i) => ({ id: 'shore-' + i, type: 'line', source: 'openmaptiles', 'source-layer': 'water', paint: { 'line-color': MAPC.contour, 'line-width': w, 'line-offset': off, 'line-opacity': op } }));
  if (wi >= 0) style.layers.splice(wi + 1, 0, ...shore);
  return style;
}
const trailData = () => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: trail.length > 1 ? trail : [shipLL, shipLL] }, properties: {} });
// graticule every 10′ over the Aegean
function graticule() {
  const f = [], st = 1 / 6;
  for (let lon = 19; lon <= 29.001; lon += st) f.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[lon, 34], [lon, 41.5]] } });
  for (let lat = 34; lat <= 41.501; lat += st) f.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[19, lat], [29, lat]] } });
  return { type: 'FeatureCollection', features: f };
}

async function initMap() {
  if (!window.maplibregl) { $('compass').style.display = 'none'; return; }
  try {
    const style = restyleMap(await fetch(MAP_STYLE_URL).then(r => r.json()));
    map = new maplibregl.Map({ container: 'map', style, center: shipLL, zoom: 11.5, maxZoom: 16, minZoom: 5, attributionControl: false, fadeDuration: 0, dragRotate: false, pitchWithRotate: false });
    map.keyboard.disable(); map.touchZoomRotate.disableRotation();
    setMapInteractive(false);
    map.on('load', () => {
      map.addSource('grat', { type: 'geojson', data: graticule() });
      map.addLayer({ id: 'grat', type: 'line', source: 'grat', layout: { visibility: 'none' }, paint: { 'line-color': MAPC.ink, 'line-width': 0.8, 'line-opacity': 0.22 } });
      map.addSource('trail', { type: 'geojson', data: trailData() });
      map.addLayer({ id: 'trail-casing', type: 'line', source: 'trail', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': MAPC.ink, 'line-width': 5, 'line-opacity': 0.18 } });
      map.addLayer({ id: 'trail', type: 'line', source: 'trail', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': MAPC.trail, 'line-width': 2.5, 'line-dasharray': [2, 1.5] } });
      mapReady = true;
    });
    map.on('dragstart', () => { mapFollow = false; });
    map.on('move', () => { if (mapFull) updateChartFrame(); });
    const el = document.createElement('div');
    el.className = 'shipMarker';
    el.innerHTML = '<svg viewBox="0 0 28 28" width="30" height="30" aria-label="Your ship"><use href="#i-ship"/></svg>';
    shipMarker = new maplibregl.Marker({ element: el, rotationAlignment: 'map', pitchAlignment: 'map' }).setLngLat(shipLL).addTo(map);
  } catch (e) {
    console.warn('Map could not load', e);
    $('compass').style.display = 'none';
  }
}
function setMapInteractive(on) {
  for (const k of ['dragPan', 'scrollZoom', 'boxZoom', 'doubleClickZoom', 'touchZoomRotate']) on ? map[k].enable() : map[k].disable();
  if (on) map.touchZoomRotate.disableRotation();
}
function setMapFull(on) {
  if (!map || $('compass').style.display === 'none') return;
  mapFull = on;
  mapWrap.classList.toggle('full', on);
  document.body.classList.toggle('chartOpen', on);
  setMapInteractive(on);
  if (mapReady) map.setLayoutProperty('grat', 'visibility', on ? 'visible' : 'none');
  if (on) setMenu(false);
  quickBtn.map.classList.toggle('on', on);
  mapFollow = true;
  requestAnimationFrame(() => { map.resize(); map.jumpTo({ center: shipLL, zoom: on ? 10 : 11.5 }); if (on) updateChartFrame(); });
}
mapWrap.addEventListener('click', () => { if (!mapFull) setMapFull(true); });
$('mapClose').addEventListener('click', e => { e.stopPropagation(); setMapFull(false); });
$('mapCenter').addEventListener('click', e => { e.stopPropagation(); mapFollow = true; map.easeTo({ center: shipLL, duration: 600 }); });

// chart frame: latitude/longitude labels on the border and a scale bar that matches the zoom
const gratEl = $('gratLabels');
function updateChartFrame() {
  const b = map.getBounds(), c = map.getCenter(), st = 1 / 6; let h = '';
  const fmt = (v, pos, neg) => { const a = Math.abs(v), d = Math.floor(a + 1e-6), m = Math.round((a - d) * 60); return `${d}°${String(m).padStart(2, '0')}′${v >= 0 ? pos : neg}`; };
  const W0 = mapWrap.clientWidth, H0 = mapWrap.clientHeight;
  for (let lon = Math.ceil(b.getWest() / st) * st; lon < b.getEast(); lon += st) { const x = map.project([lon, c.lat]).x; if (x > 70 && x < W0 - 70) h += `<span class="lon" style="left:${x.toFixed(0)}px">${fmt(lon, 'E', 'W')}</span>`; }
  for (let lat = Math.ceil(b.getSouth() / st) * st; lat < b.getNorth(); lat += st) { const y = map.project([c.lng, lat]).y; if (y > 90 && y < H0 - 90) h += `<span class="lat" style="top:${y.toFixed(0)}px">${fmt(lat, 'N', 'S')}</span>`; }
  gratEl.innerHTML = h;
  const mpp = 40075016.686 * Math.cos(c.lat * DEG) / (512 * Math.pow(2, map.getZoom()));
  // pick the largest round distance whose bar fits in the title block (max 160 px)
  const maxNM = mpp * 160 / 1852, STEPS = [0.02, 0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10, 20, 50, 100];
  const nice = [...STEPS].reverse().find(n => n <= maxNM) || STEPS[0];
  const w = Math.min(nice * 1852 / mpp, 160);
  const nm = n => String(+n.toFixed(3));
  for (const i of $('chartScale').querySelectorAll('.bar i')) i.style.width = (w / 5).toFixed(1) + 'px';
  $('chartScale').style.width = (w + 40).toFixed(0) + 'px';
  $('scaleMid').style.left = (w / 2).toFixed(0) + 'px'; $('scaleMid').style.transform = 'translateX(-50%)'; $('scaleMid').textContent = nm(nice / 2);
  $('scaleEnd').style.left = w.toFixed(0) + 'px'; $('scaleEnd').style.transform = 'translateX(-50%)'; $('scaleEnd').textContent = nm(nice) + ' NM';
}

function updateMap(lat, lon, headingDeg) {
  if (!map) return;
  shipLL = [lon, lat];
  shipMarker.setLngLat(shipLL).setRotation(headingDeg);
  if (mapFollow && !map.isMoving()) map.jumpTo({ center: shipLL });
  // trail: add a point every ~25 m of travel
  const last = trail[trail.length - 1];
  const moved = !last ? Infinity : Math.hypot((lon - last[0]) * Math.cos(lat * DEG) * 111320, (lat - last[1]) * 110540);
  if (moved > 25) { trail.push(shipLL); if (trail.length > 20000) trail.splice(0, 1000); trailDirty = true; }
  if (trailDirty && mapReady) { trailDirty = false; map.getSource('trail').setData(trailData()); }
}
initMap();

// ---------- sky, sun and day/night ----------
// The sun follows the game clock (latitude of Piraeus, late-spring declination, solar noon at 13:00),
// so it rises around 06:20 and sets around 19:40 — inside the clock's dawn and dusk phases.
const LAT = 37.94 * DEG, DECL = 12 * DEG, NOON = 13;
const SKY_KEYS = [ // sun elevation (deg): zenith, horizon, fog, key light colour, key intensity, hemi sky, hemi ground, hemi intensity, sea brightness
  [-14, '#060f1f', '#13223a', '#0f1b2c', '#9fb5d8', 0.38, '#2a3d5c', '#070b12', 0.45, 0.24],
  [-6, '#0f1e3d', '#2f4066', '#283a58', '#9fb5d8', 0.3, '#33466a', '#0b1119', 0.5, 0.32],
  [-1.5, '#1f2f58', '#b9694f', '#6d5262', '#ff9a6a', 0.35, '#5a5a78', '#1e1a1e', 0.6, 0.45],
  [2, '#36588f', '#eea26a', '#c99a86', '#ffb27a', 1.1, '#9aa6c0', '#3a3a40', 0.85, 0.7],
  [8, '#4672aa', '#f0cfa2', '#dcccb6', '#ffd6a4', 1.7, '#c8d4e2', '#3d4a52', 1.0, 0.88],
  [20, '#4F86BA', '#C6D9E4', '#C6D9E4', '#fff1dc', 2.2, '#dfeaf2', '#3d5560', 1.15, 1.0],
  [60, '#3f7fbf', '#cfe0ea', '#cfe0ea', '#fff6ea', 2.4, '#e4eef5', '#41596a', 1.2, 1.0],
].map(k => [k[0], new THREE.Color(k[1]), new THREE.Color(k[2]), new THREE.Color(k[3]), new THREE.Color(k[4]), k[5], new THREE.Color(k[6]), new THREE.Color(k[7]), k[8], k[9]]);
const skyState = { el: 60, night: 0, amb: 1, nightUI: false };
const _ca = new THREE.Color(), _cb = new THREE.Color();
function sunAt(hour) {
  const H = (hour - NOON) * 15 * DEG;
  const sinEl = Math.sin(LAT) * Math.sin(DECL) + Math.cos(LAT) * Math.cos(DECL) * Math.cos(H);
  const el = Math.asin(sinEl);
  let az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(LAT) - Math.tan(DECL) * Math.cos(LAT)) + Math.PI; // from north, clockwise
  return { el, az };
}
const DEEP0 = C.deep.clone(), CREST0 = C.crest.clone(), DEEP_STORM = new THREE.Color('#0b1d24'), CREST_STORM = new THREE.Color('#3a4d52');
// pull a colour toward a cool grey of its own brightness, scaled by f, by amount k
function greyTo(c, f, k) { const l = (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) * f; c.r += (l * 0.94 - c.r) * k; c.g += (l - c.g) * k; c.b += (l * 1.1 - c.b) * k; return c; }
const lerpKeys = (el) => { let i = 0; while (i < SKY_KEYS.length - 2 && el > SKY_KEYS[i + 1][0]) i++; const a = SKY_KEYS[i], b = SKY_KEYS[i + 1]; return [a, b, clamp((el - a[0]) / (b[0] - a[0]), 0, 1)]; };
function updateSky() {
  const { el, az } = sunAt(world.hour);
  const ce = Math.cos(el);
  SUN_DIR.set(-Math.sin(az) * ce, Math.sin(el), Math.cos(az) * ce); // world: +Z north, -X east
  MOON_DIR.set(-SUN_DIR.x, Math.max(-SUN_DIR.y, 0.05) + 0.18, -SUN_DIR.z).normalize();
  const eld = el / DEG; skyState.el = eld;
  const [a, b, f] = lerpKeys(eld);
  C.zenith.lerpColors(a[1], b[1], f); C.horizon.lerpColors(a[2], b[2], f); C.fog.lerpColors(a[3], b[3], f);
  C.sunCol.lerpColors(a[4], b[4], f);
  const keyClear = a[5] + (b[5] - a[5]) * f;
  hemi.color.lerpColors(a[6], b[6], f); hemi.groundColor.lerpColors(a[7], b[7], f); hemi.intensity = a[8] + (b[8] - a[8]) * f;
  skyState.amb = a[9] + (b[9] - a[9]) * f;
  // clouds take their colour from the sun (or moon) and the sky before the overcast greys it
  const cu = cloudMat.uniforms, kn = keyClear / 2.2;
  const glow = smoothstep(12, 3, eld) * smoothstep(-5, 0, eld); // sunrise and sunset: bright edges, deeper shadow sides
  cu.uLit.value.copy(C.sunCol).multiplyScalar(Math.min(1.25, 0.12 + 0.95 * kn + 0.7 * glow)).lerp(C.zenith, 0.18 * (1 - glow));
  cu.uShade.value.lerpColors(C.horizon, C.zenith, 0.5 + 0.2 * glow).multiplyScalar(0.72 - 0.22 * glow);
  // weather: overcast greys the sky, dims the light, darkens the sea and closes in the fog
  const d = wxMix.dark, fl = flash.f;
  if (d > 0.001) {
    greyTo(C.zenith, 1 - 0.7 * Math.pow(d, 1.6), d); greyTo(C.horizon, 1 - 0.75 * Math.pow(d, 1.3), d); greyTo(C.fog, 1 - 0.75 * Math.pow(d, 1.3), d);
    greyTo(cu.uLit.value, 1 - 0.5 * d, d); greyTo(cu.uShade.value, 1 - 0.72 * d, d);
  }
  C.deep.lerpColors(DEEP0, DEEP_STORM, 0.9 * d); C.crest.lerpColors(CREST0, CREST_STORM, 0.9 * d); oceanMat.uniforms.uOvercast.value = d;
  const dl = d * (1 - 0.5 * skyState.night); // moonlight is already dim: overcast takes less of it, so a night storm stays readable
  const key = keyClear * (1 - 0.86 * dl);
  hemi.intensity *= 1 - 0.45 * dl; skyState.amb *= 1 - 0.3 * dl;
  if (fl > 0) { // lightning lights the sky, the clouds and the sea for a moment
    hemi.intensity += 2.4 * fl; skyState.amb += 0.45 * fl;
    C.zenith.r += 0.05 * fl; C.zenith.g += 0.06 * fl; C.zenith.b += 0.1 * fl; C.horizon.r += 0.04 * fl; C.horizon.g += 0.05 * fl; C.horizon.b += 0.08 * fl;
    cu.uLit.value.r += 0.55 * fl; cu.uLit.value.g += 0.6 * fl; cu.uLit.value.b += 0.8 * fl; cu.uShade.value.addScalar(0.12 * fl);
  }
  cu.uFog.value.copy(C.fog); cu.uSun.value.copy(eld > -3 ? SUN_DIR : MOON_DIR);
  scene.fog.density = FOG_DENSITY * wxMix.fog; oceanMat.uniforms.uFogDensity.value = scene.fog.density; cu.uFogD.value = scene.fog.density;
  skyMat.uniforms.uDim.value = Math.min(1, d * 1.05);
  skyState.night = smoothstep(-2, -10, eld);
  // key light: the sun by day, the moon once the sun is well below the horizon
  const keyDir = eld > -3 ? SUN_DIR : MOON_DIR;
  sun.position.copy(keyDir).multiplyScalar(200); sun.color.copy(C.sunCol); sun.intensity = key;
  const ou = oceanMat.uniforms; ou.uKey.value = key / 2.2; ou.uAmb.value = skyState.amb; ou.uNight.value = skyState.night; ou.uSunDir.value = keyDir;
  skyMat.uniforms.uNight.value = skyState.night;
  // UI switches to night colours at dusk, with a short fade
  const wantNight = skyState.nightUI ? eld < -1 : eld < -3;
  if (wantNight !== skyState.nightUI) {
    skyState.nightUI = wantNight;
    document.body.classList.add('themefade'); document.body.classList.toggle('night', wantNight);
    clearTimeout(updateSky.fade); updateSky.fade = setTimeout(() => document.body.classList.remove('themefade'), 1600);
  }
  // navigation lights: on automatically after dusk, or as set with L
  lightsOn = lightsOverride ?? (skyState.night > 0.35 || wxMix.dark > 0.6); // also on in rain and storm: restricted visibility
  const op = lightsOn ? 0.35 + 0.65 * Math.max(skyState.night, 0.25) : 0;
  for (const l of navLights) { const o = op > 0 && l.parent ? op * navArcFade(l) : 0; l.visible = o > 0.01; l.material.opacity = o; }
  if (quickBtn.lights.classList.contains('on') !== lightsOn) quickBtn.lights.classList.toggle('on', lightsOn);
}
// navigation lights: red port, green starboard, white masthead and stern.
// Anchored in each model's own coordinates and parented to the model, so they ride its scale, lift, pitch and roll.
const glowTex = (() => {
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const g = cv.getContext('2d'); const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.1, 'rgba(255,255,255,0.95)'); gr.addColorStop(0.24, 'rgba(255,255,255,0.35)'); gr.addColorStop(0.55, 'rgba(255,255,255,0.07)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64); const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
})();
// key, colour, size factor, visible arc: direction (model space, toward the viewer) and half-angle in degrees
const NAV = [
  ['port',  '#ff3b30', 1.0,  [1, 0, 0.38],  112.5],  // dead ahead to 22.5° abaft the port beam
  ['stbd',  '#35e08a', 1.0,  [-1, 0, 0.38], 112.5],
  ['mast',  '#fff4d6', 0.9,  [0, 0, 1],     112.5],  // all round the bow, 225°
  ['stern', '#fff4d6', 0.85, [0, 0, -1],    67.5],   // over the stern, 135°
];
const navLights = NAV.map(([key, c, f, dir, half]) => {
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: c, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false }));
  sp.visible = false; sp.renderOrder = 2;
  sp.userData = { key, f, dir: new THREE.Vector3(...dir).normalize(), cosEdge: Math.cos(half * Math.PI / 180) };
  return sp;
});
function placeNavLights() {
  if (!def || !def.nav) return;
  const model = def.obj.children[0];
  for (const l of navLights) { model.add(l); l.position.set(...def.nav[l.userData.key]); l.scale.setScalar(def.nav.size * l.userData.f); }
}
// fade each light by whether the viewer is inside its arc (soft edge of about 8°)
const _camLocal = new THREE.Vector3(), _toCam = new THREE.Vector3();
function navArcFade(l) {
  l.parent.worldToLocal(_camLocal.copy(camera.position));
  _toCam.copy(_camLocal).sub(l.position); _toCam.y = 0;
  if (_toCam.lengthSq() < 1e-6) return 1;
  const c = _toCam.normalize().dot(l.userData.dir);
  return smoothstep(l.userData.cosEdge - 0.14, l.userData.cosEdge + 0.02, c);
}

// ---------- weather effects: clouds, rain, lightning ----------
// Clouds: one shader layer high above the sea, moving with the camera. Value-noise fbm, lit from the
// sun or moon side, faded into the fog with distance. One draw call; detail is set by the quality tier.
const cloudMat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, side: THREE.DoubleSide,
  uniforms: {
    uCover: { value: 0.47 }, uLit: { value: new THREE.Color() }, uShade: { value: new THREE.Color() }, uFog: { value: new THREE.Color() },
    uFogD: { value: FOG_DENSITY }, uSun: { value: new THREE.Vector3(0, 1, 0) }, uOff: { value: new THREE.Vector2() }, uOct: { value: 6 }, uLight: { value: 1 },
  },
  vertexShader: /* glsl */`
    #include <common>
    #include <logdepthbuf_pars_vertex>
    varying vec3 vW;
    void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w;
      #include <logdepthbuf_vertex>
    }`,
  fragmentShader: /* glsl */`
    #include <common>
    #include <logdepthbuf_pars_fragment>
    uniform float uCover, uFogD, uLight; uniform int uOct; uniform vec3 uLit, uShade, uFog, uSun; uniform vec2 uOff;
    varying vec3 vW;
    float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), f.x), mix(h2(i + vec2(0.0, 1.0)), h2(i + vec2(1.0, 1.0)), f.x), f.y); }
    float fbm(vec2 p) { float a = 0.5, s = 0.0, n = 0.0;
      for (int i = 0; i < 6; i++) { if (i >= uOct) break; s += a * vn(p); n += a; p = p * 2.03 + vec2(17.3, 9.1); a *= 0.5; }
      return s / n * 0.984; }
    float dens(vec2 p) { float lo = 1.0 - uCover; return smoothstep(lo - 0.08, lo + 0.28, fbm(p * 0.00028)); }
    void main() {
      #include <logdepthbuf_fragment>
      vec2 p = vW.xz + uOff;
      float d = dens(p);
      if (d < 0.003) discard;
      float ds = uLight > 0.5 ? dens(p + normalize(uSun.xz + 1e-4) * 650.0) : d * 0.92; // one step toward the light
      float shade = clamp(0.35 + (ds - d) * 1.6 + d * 0.55, 0.0, 1.0);
      vec3 col = mix(uLit, uShade, shade);
      float dist = length(vW - cameraPosition);
      col = mix(col, uFog, clamp(1.0 - exp(-pow(dist * uFogD * 0.55, 2.0)), 0.0, 1.0));
      gl_FragColor = vec4(col, d * (1.0 - smoothstep(26000.0, 39000.0, dist)));
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
});
const clouds = new THREE.Mesh(new THREE.PlaneGeometry(80000, 80000), cloudMat);
clouds.rotation.x = -Math.PI / 2; clouds.frustumCulled = false; clouds.renderOrder = 1;
scene.add(clouds);
const cloudDrift = new THREE.Vector2();

// Rain: GPU streaks in a box that travels with the camera (drops wrap around it), so only the
// rain you can actually see is drawn. Each drop is a thin quad stretched along its fall line.
const RAIN_MAX = 6000, RAIN_BOX = new THREE.Vector3(50, 30, 50);
const rainGeo = new THREE.InstancedBufferGeometry();
rainGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0], 3));
rainGeo.setIndex([0, 1, 2, 2, 1, 3]);
{ const sd = new Float32Array(RAIN_MAX * 4); for (let i = 0; i < sd.length; i++) sd[i] = Math.random(); rainGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(sd, 4)); }
rainGeo.instanceCount = 0;
const rainMat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, side: THREE.DoubleSide, // quads can face either way
  uniforms: { uTime: { value: 0 }, uBox: { value: RAIN_BOX }, uVel: { value: new THREE.Vector3(0, -11, 0) }, uAlpha: { value: 0 }, uColor: { value: new THREE.Color() }, uPx: { value: 1 } },
  vertexShader: /* glsl */`
    #include <common>
    #include <logdepthbuf_pars_vertex>
    attribute vec4 aSeed; uniform float uTime, uPx; uniform vec3 uBox, uVel;
    varying float vA;
    void main() {
      vec3 vel = uVel * (0.8 + 0.4 * aSeed.w);
      vec3 p = mod(aSeed.xyz * uBox + vel * uTime - cameraPosition + uBox * 0.5, uBox) + cameraPosition - uBox * 0.5;
      vec3 tail = p - vel * 0.075; // motion-blurred streak
      vec3 toCam = cameraPosition - p; float dist = length(toCam);
      vec3 side = normalize(cross(vel, toCam) + vec3(1e-5));
      float wd = (0.006 + dist * 0.0011) * uPx * (0.6 + aSeed.w); // about 1 px far away, a few px up close
      vA = (1.0 - smoothstep(uBox.x * 0.25, uBox.x * 0.5, length(p.xz - cameraPosition.xz))) * (0.45 + 0.55 * aSeed.w) * (1.0 - position.y * 0.7) * smoothstep(0.8, 2.0, dist);
      vec3 wp = mix(p, tail, position.y) + side * (position.x * 2.0 - 1.0) * wd;
      gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      #include <logdepthbuf_vertex>
    }`,
  fragmentShader: /* glsl */`
    #include <common>
    #include <logdepthbuf_pars_fragment>
    uniform float uAlpha; uniform vec3 uColor; varying float vA;
    void main() {
      #include <logdepthbuf_fragment>
      gl_FragColor = vec4(uColor, vA * uAlpha);
      #include <colorspace_fragment>
    }`,
});
const rain = new THREE.Mesh(rainGeo, rainMat); rain.frustumCulled = false; rain.renderOrder = 3; rain.visible = false;
scene.add(rain);

// Lightning at the storm peak: a short double flicker that lights everything, plus a bolt far off.
const boltTex = [3, 7, 11].map(seed => {
  const cv = document.createElement('canvas'); cv.width = 128; cv.height = 512; const g = cv.getContext('2d');
  let sd = seed; const rnd = () => ((sd = (sd * 16807) % 2147483647) / 2147483647);
  const path = (x, y, y1, w) => { const pts = [[x, y]]; while (y < y1) { y += 10 + rnd() * 22; x += (rnd() - 0.5) * w; pts.push([Math.min(120, Math.max(8, x)), y]); } return pts; };
  const draw = (pts, lw) => { g.lineWidth = lw; g.beginPath(); pts.forEach((pt, i) => (i ? g.lineTo(...pt) : g.moveTo(...pt))); g.stroke(); };
  g.strokeStyle = '#fff'; g.lineJoin = 'round'; g.shadowColor = 'rgba(170,195,255,1)'; g.shadowBlur = 14;
  const main = path(64, 0, 512, 26); draw(main, 4); draw(main, 2);
  for (let k = 0; k < 3; k++) { const st = main[Math.floor(main.length * (0.15 + rnd() * 0.5))]; draw(path(st[0], st[1], st[1] + 80 + rnd() * 120, 30), 1.6); }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
});
const bolt = new THREE.Sprite(new THREE.SpriteMaterial({ map: boltTex[0], color: 0xdfe8ff, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false }));
bolt.center.set(0.5, 0); bolt.visible = false; bolt.renderOrder = 2; scene.add(bolt);
const flash = { f: 0, t: 9, next: 12 };
function strike() {
  flash.t = 0; flash.next = (8 + Math.random() * 12) / Math.max(wxMix.storm, 0.4);
  const fwd = Math.atan2(camera.position.x - ship.x, camera.position.z - ship.z) + Math.PI + (Math.random() - 0.5) * 2.4;
  const dist = 2500 + Math.random() * 3500, h = cloudAlt();
  bolt.position.set(camera.position.x + Math.sin(fwd) * dist, 0, camera.position.z + Math.cos(fwd) * dist);
  bolt.scale.set(h * 0.28, h, 1); bolt.material.map = boltTex[Math.floor(Math.random() * boltTex.length)];
}
const flashCurve = t => (t < 0.07 ? 1 : t < 0.13 ? 0.15 : t < 0.22 ? 0.85 : 0.85 * Math.exp(-(t - 0.22) * 9));
const cloudAlt = () => 1800 - 850 * wxMix.dark;

// quality tiers, picked from frame time: Low drops pixel ratio, cloud detail and rain; it never drops terrain
const TIERS = [
  { name: 'LOW', pr: 1, rain: 1800, oct: 3, light: 0, bolt: false },
  { name: 'MEDIUM', pr: 1.25, rain: 3600, oct: 5, light: 1, bolt: true },
  { name: 'HIGH', pr: 1.5, rain: 6000, oct: 6, light: 1, bolt: true },
];
const TIER_START = matchMedia('(pointer: coarse)').matches ? 1 : 2;
let tier = TIER_START;
const tierWatch = { time: 0, frames: 0, slow: 0, fast: 0, cool: 0, ups: 0 };
function applyTier() {
  const T = TIERS[tier];
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, T.pr)); resize();
  cloudMat.uniforms.uOct.value = T.oct; cloudMat.uniforms.uLight.value = T.light;
}
function watchTier(rawDt) {
  if (!playing || !ready || document.hidden) return;
  tierWatch.time += rawDt; tierWatch.frames++; tierWatch.cool -= rawDt;
  if (tierWatch.time < 3) return;
  const fps = tierWatch.frames / tierWatch.time; tierWatch.time = 0; tierWatch.frames = 0;
  tierWatch.slow = fps < 40 ? tierWatch.slow + 1 : 0;            // two slow windows in a row: step down
  tierWatch.fast = fps > 57 ? tierWatch.fast + 1 : 0;            // ~20 s of smooth running: step back up (twice at most)
  if (tierWatch.slow >= 2 && tier > 0) { tier--; applyTier(); tierWatch.slow = 0; tierWatch.cool = 20; }
  else if (tierWatch.fast >= 7 && tier < TIER_START && tierWatch.cool <= 0 && tierWatch.ups < 2) { tier++; tierWatch.ups++; applyTier(); tierWatch.fast = 0; }
}

function updateWeatherFx(dt) {
  const T = TIERS[tier];
  // clouds: cover, height and drift with the wind
  const b = (wxMix.wind + 180) * DEG, speed = 4 + WX[world.current].bft * 1.6;
  cloudDrift.x += -Math.sin(b) * speed * dt; cloudDrift.y += Math.cos(b) * speed * dt;
  cloudMat.uniforms.uCover.value = wxMix.cover;
  cloudMat.uniforms.uOff.value.set(waveOff.x + cloudDrift.x, waveOff.y + cloudDrift.y);
  clouds.position.set(camera.position.x, cloudAlt(), camera.position.z);
  // rain: density and slant follow the weather
  const r = wxMix.rain;
  rain.visible = r > 0.02;
  if (rain.visible) {
    rainGeo.instanceCount = Math.round(T.rain * Math.min(1, r * 1.1));
    const ru = rainMat.uniforms, slant = 1.5 + WX[world.current].bft * 0.55;
    ru.uTime.value = t; ru.uVel.value.set(-Math.sin(b) * slant, -11, Math.cos(b) * slant);
    ru.uAlpha.value = 0.5 * smoothstep(0.02, 0.35, r);
    ru.uColor.value.copy(C.horizon).lerp(_white, 0.62).multiplyScalar(Math.min(1, 0.45 + skyState.amb * 0.7) + flash.f * 0.6);
    ru.uPx.value = 1; // world-space width: the same on-screen size at every pixel ratio
  }
  // lightning
  flash.t += dt;
  if (wxMix.storm > 0.5 && playing) { flash.next -= dt; if (flash.next <= 0) strike(); }
  flash.f = flash.t < 0.9 ? flashCurve(flash.t) * Math.max(wxMix.storm, 0.5) : 0;
  bolt.visible = T.bolt && flash.f > 0.05; if (bolt.visible) bolt.material.opacity = Math.min(1, flash.f * 1.2);
}
const _white = new THREE.Color(1, 1, 1);
applyTier();

// ---------- loop ----------
const spd = $('spd'), hdg = $('hdg'), hdgCard = $('hdgCard'), posEl = $('pos'), warnEl = $('warn');
const perfEl = document.getElementById('perf');
let perfFrames = 0, perfTime = 0, perfWorst = 0, perfHitches = 0;
const clock = new THREE.Clock();
const ease = (k, dt) => 1 - Math.exp(-k * dt);
const desired = new THREE.Vector3();
let terrErr = TERRAIN_ERROR;
let t = 0, hudTimer = 0, landAhead = false, probeTimer = 0, camGroundTimer = 0, camGround = null;
camera.position.set(0, 20, -40);

function step() {
  const rawDt = clock.getDelta();
  const dt = Math.min(rawDt, 0.05);
  t += dt;

  // terrain housekeeping
  // the terrain plugin resets this on load; in thick weather the far coast is fogged, so coarser tiles do
  terrErr = wxMix.fog > 2.6 ? 14 : wxMix.fog < 2.2 ? TERRAIN_ERROR : terrErr;
  if (tiles.errorTarget !== terrErr) tiles.errorTarget = terrErr;
  styleTimer += dt; if (styleDirty || styleTimer > 1.5) { styleTimer = 0; styleTerrain(); }
  calibTimer += dt;
  if (terrainLoaded && calibTimer > (calibrated ? 6 : 1)) { calibTimer = 0; calibrated = calibrate(); }
  if (terrainLoaded && calibrated && !spawnChecked) spawnChecked = checkSpawn();
  if (terrainLoaded && calibrated && spawnChecked && !terrainError) setStatus(null);
  else if (!terrainError) setStatus(terrainLoaded ? 'FINDING SEA LEVEL…' : 'LOADING TERRAIN…');
  updateTitle(dt);
  updateClock(dt);

  if (def) {
    // helm
    const rTarget = playing ? (wheelDrag ?? ((input.left ? 1 : 0) - (input.right ? 1 : 0))) : 0;
    ship.rudder += (rTarget - ship.rudder) * ease(3, dt);
    const target = THROTTLE[ship.level] * def.maxSpeed;
    ship.v += (target - ship.v) * ease(def.accel * (target === 0 ? 0.6 : 1), dt);
    const steer = Math.min(Math.abs(ship.v) / (def.maxSpeed * 0.3), 1) * Math.sign(ship.v);
    ship.yaw += ship.rudder * def.turn * steer * dt * timeScale;
    const fx0 = Math.sin(ship.yaw), fz0 = Math.cos(ship.yaw);
    const cy = Math.cos(ship.yaw), sy = Math.sin(ship.yaw);

    // land check: probe ahead of the bow (or behind the stern when going astern)
    probeTimer += dt;
    if (probeTimer > 0.12) {
      probeTimer = 0; landAhead = false;
      if (terrainLoaded && calibrated && Math.abs(ship.v) > 0.05) {
        const dir = Math.sign(ship.v), reach = (L * 0.5 + 4 + Math.abs(ship.v) * (1.5 + 0.25 * timeScale)) * dir;
        for (const [lx, lz] of [[0, reach], [W * 0.45, reach * 0.8], [-W * 0.45, reach * 0.8]]) {
          if (isLand(ship.x + lx * cy + lz * sy, ship.z - lx * sy + lz * cy)) { landAhead = true; break; }
        }
      }
    }
    if (landAhead) { ship.v *= 1 - ease(4, dt); if (Math.abs(ship.v) < 0.15) ship.v = 0; }
    ship.x += fx0 * ship.v * dt * timeScale; ship.z += fz0 * ship.v * dt * timeScale;

    // float: bow, stern, port, starboard
    const at = (lx, lz) => heightAt(ship.x + lx * cy + lz * sy, ship.z - lx * sy + lz * cy, t);
    const hl = L * 0.42, hw = W * 0.45;
    const hBow = at(0, hl), hStern = at(0, -hl), hPort = at(hw, 0), hStbd = at(-hw, 0);
    const yT = (hBow + hStern + hPort + hStbd) / 4;
    const pitchT = Math.atan2(hBow - hStern, hl * 2);
    const rollT = Math.atan2(hPort - hStbd, hw * 2) - ship.rudder * (ship.v / def.maxSpeed) * def.heel;
    ship.y += (yT - ship.y) * ease(def.resp * 1.3, dt);
    ship.pitch += (pitchT - ship.pitch) * ease(def.resp, dt);
    ship.roll += (rollT - ship.roll) * ease(def.resp * 0.8, dt);
    shipRoot.position.set(ship.x, ship.y, ship.z);
    shipRoot.rotation.set(-ship.pitch, ship.yaw, ship.roll, 'YXZ');

    // wake
    const sp = Math.abs(ship.v), pw = Math.min(sp / (def.maxSpeed * 0.6), 1);
    // spawn by distance travelled, so the wake keeps its spacing at every time speed
    wakeDist += sp * dt * timeScale;
    const gap = Math.max(0.5, sp * (0.09 - 0.05 * pw)), wl = 1 / Math.sqrt(timeScale);
    let spawns = 0;
    while (sp > def.maxSpeed * 0.06 && wakeDist > gap && spawns < 6) {
      wakeDist -= gap; spawns++;
      const bx = ship.x - fx0 * wakeDist * Math.sign(ship.v), bz = ship.z - fz0 * wakeDist * Math.sign(ship.v);
      const lat = (Math.random() - 0.5) * W * 0.25;
      spawnWake(bx - fx0 * L * 0.48 + lat * cy, bz - fz0 * L * 0.48 - lat * sy, 0, 0, W * 0.55, W * 1.6, (7 + Math.random() * 2) * wl, pw);
      for (const side of [1, -1]) {
        const lx = side * W * 0.5, lz = L * 0.25, out = (0.6 + sp * 0.12) * side;
        spawnWake(bx + lx * cy + lz * sy, bz - lx * sy + lz * cy, out * cy, -out * sy, W * 0.25, W * 0.9, (5 + Math.random() * 1.5) * wl, pw * 0.8);
      }
    }
    if (spawns === 6 || sp <= def.maxSpeed * 0.06) wakeDist = 0;
    if (Math.hypot(ship.x, ship.z) > 3000) recenterOnShip();
  }
  for (let i = 0; i < WAKE_N; i++) {
    const w = wake[i];
    if (w.age > w.life) continue;
    w.age += dt; w.x += w.vx * dt; w.z += w.vz * dt; w.vx *= 1 - ease(0.4, dt); w.vz *= 1 - ease(0.4, dt);
    const k = Math.min(w.age / w.life, 1), s = w.s0 + k * w.grow;
    _p.set(w.x, dispAt(w.x, w.z, t, _d).y + 0.15, w.z); _s.set(s, 1, s);
    wakeMesh.setMatrixAt(i, _m.compose(_p, _q, _s));
    const b = (1 - k) * (1 - k) * 0.075 * w.power;
    const bb = b * skyState.amb; wakeMesh.setColorAt(i, _c.setRGB(bb, bb, bb));
  }
  wakeMesh.instanceMatrix.needsUpdate = true;
  if (wakeMesh.instanceColor) wakeMesh.instanceColor.needsUpdate = true;

  // camera: chase while playing, slow orbit on the select screen
  if (!playing && ready) cam.spin += dt * 0.12; // hold still while loading so the tiles can settle
  if (!cam.dragging && playing) { cam.idle += dt; if (cam.idle > 2.5 && Math.abs(ship.v) > 1) { cam.orbitYaw *= 1 - ease(0.8, dt); cam.orbitPitch *= 1 - ease(0.8, dt); } }
  const z = def ? cam.zoom * (playing ? 1 : 1.3) : 40, lookH = def ? Math.max(2, def.H * 0.35) : 2;
  const cYaw = ship.yaw + Math.PI + cam.orbitYaw + (playing ? 0 : cam.spin + 0.9);
  const cPitch = (def ? def.pitch : 0.3) + cam.orbitPitch;
  desired.set(ship.x + Math.sin(cYaw) * Math.cos(cPitch) * z, ship.y + lookH + Math.sin(cPitch) * z, ship.z + Math.cos(cYaw) * Math.cos(cPitch) * z);
  camera.position.lerp(desired, cam.dragging ? 0.35 : ease(3, dt));
  let floor = heightAt(camera.position.x, camera.position.z, t) + 1.5;
  camGroundTimer += dt;
  if (terrainLoaded && camGroundTimer > 0.2) { camGroundTimer = 0; camGround = terrainAt(camera.position.x, camera.position.z); }
  if (camGround !== null) floor = Math.max(floor, camGround + 5);
  if (camera.position.y < floor) camera.position.y = floor;
  camera.lookAt(ship.x, ship.y + lookH, ship.z);
  camera.updateMatrixWorld();

  ocean.position.set(Math.round(camera.position.x / 8) * 8, 0, Math.round(camera.position.z / 8) * 8);
  sky.position.copy(camera.position);
  oceanMat.uniforms.uTime.value = t; skyMat.uniforms.uTime.value = t;
  updateSky(dt);
  updateWeatherFx(dt);
  tiles.update();

  // HUD
  const fx = Math.sin(ship.yaw), fz = Math.cos(ship.yaw);
  const deg = (Math.atan2(-fx, fz) * 180 / Math.PI + 360) % 360;
  const spdTxt = knots(Math.abs(ship.v)).toFixed(1); if (spd.textContent !== spdTxt) spd.textContent = spdTxt;
  const hdgTxt = String(Math.round(deg) % 360).padStart(3, '0') + '°'; if (hdg.textContent !== hdgTxt) { hdg.textContent = hdgTxt; hdgCard.textContent = DIRS[Math.round(deg / 45) % 8]; }
  tapeStrip.style.transform = `translateX(${(100 - (deg + 360) * PPD).toFixed(1)}px)`;
  wheelEl.style.transform = `rotate(${(-ship.rudder * 120).toFixed(1)}deg)`;
  warnEl.classList.toggle('show', landAhead && playing);
  hudTimer += dt;
  if (hudTimer > 0.25 && tiles.root) {
    hudTimer = 0;
    const ll = latLonAt(ship.x, ship.z);
    const la = ll.lat / DEG, lo = ll.lon / DEG;
    const txt = `${dm(la, 'N', 'S', 2)}  ${dm(lo, 'E', 'W', 3)}`;
    posEl.textContent = txt;
    if (mapFull) { $('chPos').textContent = txt; $('chHdg').textContent = `HDG ${hdgTxt} · ${spdTxt} KN`; }
    updateMap(la, lo, deg);
  }

  // performance read-out (F key): fps, worst frame and hitches over the last second
  watchTier(rawDt);
  perfFrames++; perfTime += rawDt; perfWorst = Math.max(perfWorst, rawDt); if (rawDt > 0.05) perfHitches++;
  if (perfTime > 1) {
    if (perfEl.classList.contains('show')) perfEl.textContent = `${Math.round(perfFrames / perfTime)} FPS · WORST ${Math.round(perfWorst * 1000)} MS · HITCHES ${perfHitches} · TILES ${tiles.stats.visible} · DRAWS ${renderer.info.render.calls} · ${TIERS[tier].name}`;
    perfFrames = 0; perfTime = 0; perfWorst = 0; perfHitches = 0;
  }

  renderer.render(scene, camera);
  requestAnimationFrame(step);
}
requestAnimationFrame(step);

loadShips().catch(e => { tLoad.textContent = 'COULD NOT LOAD THE SHIP MODELS — RELOAD'; document.getElementById('loading').textContent = 'COULD NOT LOAD THE SHIP MODELS. RELOAD TO TRY AGAIN.'; console.error(e); });

// debug handle for inspecting the live page
window.__meridian = { world, wxMix, auto, flash, strike, get tier() { return tier; }, setTier: n => { tier = n; applyTier(); }, snapWeather, skyState, setTod, setWx, previewShip, cam, navLights, tiles, ship, camera, scene, renderer, THREE, get map() { return map; }, terrainAt, surfaceAt, isLand, get seaHeight() { return seaHeight; }, get calibrated() { return calibrated; }, get terrainLoaded() { return terrainLoaded; }, get spawnChecked() { return spawnChecked; } };
