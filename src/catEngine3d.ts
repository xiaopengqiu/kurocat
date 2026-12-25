import { CatLife, pawTarget, type Features } from './catLife';
import { KnittingProps3D } from './knitting3d';
import { ScarfKnittingProps3D } from './christmasScarf3d';
import { walkSurface, legJoints, catLegRadius, FRONT_PAW_SCALE, HIND_PAW_SCALE } from './catWalkRig';
import { PetPlay3D } from './petPlay3d';
import { PetPlay, type PlayAction } from './petPlay';
import { holidayRuntime, holidayReducedMotion } from './holiday';
import { Holiday3D } from './holiday3d';
import { captureCatSwitchSequence, type CatSwitchFrame, type CatSwitchMotion, type CatSwitchRole, type CatSwitchStyle } from './catSwitch';
import * as THREE from 'three';
import {
  resolveCatContour,
  type CatContourResolved,
  type CatEarShape,
  type CatSkinConfig,
} from './catSkins';
import type { KeyboardLayoutId } from './keyboardLayout';
import type { KeyboardOrientation, TailKeyMode } from './catEngine';
import { DEFAULT_TAIL_KEY_IDS } from './catEngine';
import { catAudio } from './audio';
import { TaskFinish, type TaskFinishStyle, TaskMotion, bendTail, gentleWakeAmount, idleTailSwing, isWakeBurst, pawSideAt, PetGesture, SleepTransition, TASK_FATIGUE_MS, taskFatiguePose, type PawSide } from './petInteraction';
import {
  FurShaderSystem,
  resolveFurPalette3D,
  type FurPalette3D,
  type RenderStyle3D,
} from './furShader3d';
import {
  KeyboardAndMouse3D,
  Spring1D,
  Spring3D,
  TaperTube3D,
  approach,
  clamp,
  mergeStaticGeometries,
  mix,
  smoothstep,
} from './keyboard3d';

export type CollarColorId = 'none' | 'red' | 'blue' | 'pink' | 'green';

const COLLAR_COLORS: Record<Exclude<CollarColorId, 'none'>, string> = {
  red: '#d9483b',
  blue: '#3d7cc9',
  pink: '#e57b98',
  green: '#4fa368',
};

const EYE_MAX_RX = 0.175;
const EYE_MAX_RY = 0.160;
const Z_SCALE = 0.82;
const BODY_H = 1.98;
const HEAD_CY = 1.56;

interface PawTrack3D {
  side: -1 | 1;
  pos: THREE.Vector3;
  from: THREE.Vector3;
  last: THREE.Vector3;
  spring: Spring3D;
  keyId: string | null;
  t0: number;
  dur: number;
  down: boolean;
  lastActive: number;
  tuckWeight: number;
}

interface Popup3D {
  keyId: string;
  sprite: THREE.Sprite;
  baseW: number;
  baseH: number;
  t0: number;
  upAt: number | null;
  side: -1 | 1;
}

interface Fx3D {
  sprite: THREE.Sprite;
  kind: 'bang' | 'dust' | 'z';
  vel: THREE.Vector3;
  t0: number;
  dur: number;
  size: number;
  baseX: number;
}

interface IdleAct3D {
  kind: 'tilt' | 'ear' | 'slowBlink' | 'look' | 'tail';
  t0: number;
  dur: number;
  side: -1 | 1;
}

interface SimpleLimb3D {
  fill: TaperTube3D;
  caps: THREE.Mesh[];
  update(point: (t: number, out: THREE.Vector3) => void, radius: (t: number) => number): void;
}

/**
 * Limb end caps are plain spheres, so they carry no `along` attribute and the fur shader reads
 * them as along=0 (limb root). Bake the correct value per instance so tail/arm tips keep their
 * tip colour while still allowing clean per-instance GPU disposal.
 */
function createCapGeometry(along: number): THREE.SphereGeometry {
  const geo = new THREE.SphereGeometry(1, 10, 8);
  const count = geo.attributes.position.count;
  geo.setAttribute('along', new THREE.BufferAttribute(new Float32Array(count).fill(along), 1));
  return geo;
}

function createCleanLimb(
  parent: THREE.Object3D,
  opts: {
    segments: number;
    radial: number;
    fill: THREE.Material;
    capGeoStart: THREE.BufferGeometry;
    capGeoEnd: THREE.BufferGeometry;
    order?: number;
    capStart?: boolean;
    capEnd?: boolean;
  },
): SimpleLimb3D {
  const order = opts.order ?? 0;
  const fill = new TaperTube3D(opts.segments, opts.radial, opts.fill, order);
  parent.add(fill.mesh);

  const caps: THREE.Mesh[] = [];
  const capTs: number[] = [];
  if (opts.capStart !== false) capTs.push(0);
  if (opts.capEnd !== false) capTs.push(1);
  for (let i = 0; i < capTs.length; i++) {
    const cap = new THREE.Mesh(capTs[i] >= 1 ? opts.capGeoEnd : opts.capGeoStart, opts.fill);
    cap.renderOrder = order;
    parent.add(cap);
    caps.push(cap);
  }
  const tmp = new THREE.Vector3();

  return {
    fill,
    caps,
    update(point, radius) {
      fill.update(point, radius);
      capTs.forEach((t, idx) => {
        point(t, tmp);
        const r = Math.max(0.002, radius(t));
        caps[idx].position.copy(tmp);
        caps[idx].scale.setScalar(r);
      });
    },
  };
}

function withTowardEye(mat: THREE.Material, lift: number): THREE.Material {
  mat.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace(
      '#include <project_vertex>',
      `vec4 mvPosition = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
        mvPosition = instanceMatrix * mvPosition;
      #endif
      mvPosition = modelViewMatrix * mvPosition;
      mvPosition.xyz -= normalize(mvPosition.xyz) * ${lift.toFixed(4)};
      gl_Position = projectionMatrix * mvPosition;`,
    );
  };
  return mat;
}

const spriteTexCache = new Map<string, { tex: THREE.CanvasTexture; aspect: number }>();
const MAX_POPUP_TEX_CACHE = 48;

function disposeSpriteTexCache(): void {
  for (const entry of spriteTexCache.values()) {
    entry.tex.dispose();
  }
  spriteTexCache.clear();
}

function getPopupTexture(text: string): { tex: THREE.CanvasTexture; aspect: number } {
  const key = `pop:${text}`;
  const hit = spriteTexCache.get(key);
  if (hit) return hit;

  if (spriteTexCache.size >= MAX_POPUP_TEX_CACHE) {
    for (const [oldKey, oldEntry] of spriteTexCache) {
      if (oldKey.startsWith('pop:')) {
        oldEntry.tex.dispose();
        spriteTexCache.delete(oldKey);
        break;
      }
    }
  }

  const h = 110;
  const font = '700 48px "Segoe UI", system-ui, sans-serif';
  const probe = document.createElement('canvas').getContext('2d')!;
  probe.font = font;
  const w = Math.max(114, Math.ceil(probe.measureText(text).width) + 52);

  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  const r = 24;
  g.fillStyle = '#fbfaf3';
  g.strokeStyle = '#24262e';
  g.lineWidth = 6;
  g.beginPath();
  g.moveTo(r + 4, 5);
  g.lineTo(w - r - 4, 5);
  g.quadraticCurveTo(w - 4, 5, w - 4, r + 5);
  g.lineTo(w - 4, h - r - 5);
  g.quadraticCurveTo(w - 4, h - 5, w - r - 4, h - 5);
  g.lineTo(r + 4, h - 5);
  g.quadraticCurveTo(4, h - 5, 4, h - r - 5);
  g.lineTo(4, r + 5);
  g.quadraticCurveTo(4, 5, r + 4, 5);
  g.closePath();
  g.fill();
  g.stroke();

  g.fillStyle = '#181a20';
  g.font = font;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, w / 2, h / 2 + 2);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const entry = { tex, aspect: w / h };
  spriteTexCache.set(key, entry);
  return entry;
}

function getFxTexture(kind: 'z' | 'anger' | 'bang' | 'dust'): THREE.CanvasTexture {
  const key = `fx:${kind}`;
  const hit = spriteTexCache.get(key);
  if (hit) return hit.tex;

  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d')!;
  if (kind === 'z') {
    g.font = '800 84px "Segoe UI", system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.lineWidth = 14;
    g.strokeStyle = '#15161c';
    g.strokeText('Z', 64, 68);
    g.fillStyle = '#f8f8f2';
    g.fillText('Z', 64, 68);
  } else if (kind === 'anger') {
    g.lineCap = 'round';
    const drawArcs = () => {
      for (const [cx, cy, a0, a1] of [
        [24, 24, 0.1, 1.45],
        [104, 24, 1.7, 3.05],
        [104, 104, 3.25, 4.6],
        [24, 104, 4.82, 6.18],
      ]) {
        g.beginPath();
        g.arc(cx, cy, 31, a0, a1);
        g.stroke();
      }
    };
    g.strokeStyle = '#14151a';
    g.lineWidth = 28;
    drawArcs();
    g.stroke();
    g.strokeStyle = '#e5483d';
    g.lineWidth = 14;
    drawArcs();
    g.stroke();
  } else if (kind === 'bang') {
    g.beginPath();
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2;
      const r = i % 2 ? 26 : 58;
      if (i === 0) g.moveTo(64 + Math.cos(a) * r, 64 + Math.sin(a) * r);
      else g.lineTo(64 + Math.cos(a) * r, 64 + Math.sin(a) * r);
    }
    g.closePath();
    g.fillStyle = '#fbfaf3';
    g.fill();
    g.strokeStyle = '#1d1d1b';
    g.lineWidth = 7;
    g.stroke();
  } else {
    g.beginPath();
    g.arc(64, 64, 44, 0, Math.PI * 2);
    g.fillStyle = '#f4f1e6';
    g.fill();
    g.strokeStyle = '#b9b4a4';
    g.lineWidth = 8;
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  spriteTexCache.set(key, { tex, aspect: 1 });
  return tex;
}

function makeSoftShadowTex(): THREE.CanvasTexture {
  const key = 'shadow:cat';
  const hit = spriteTexCache.get(key);
  if (hit) return hit.tex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(128, 128, 28, 128, 128, 122);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.50)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.22)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  spriteTexCache.set(key, { tex, aspect: 1 });
  return tex;
}

function makeBlushTexture(): THREE.CanvasTexture {
  const key = 'blush:soft';
  const hit = spriteTexCache.get(key);
  if (hit) return hit.tex;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 4, 32, 32, 30);
  grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
  grad.addColorStop(0.55, 'rgba(255, 255, 255, 0.52)');
  grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  spriteTexCache.set(key, { tex, aspect: 1 });
  return tex;
}

/**
 * Analytical anti-aliased GLSL eye shader reproducing original KuroCat's signature eyes:
 * - Luminous lemon-chartreuse almond-oval with subtle cheeky outward tilt (±0.10 rad)
 * - Clean calm Black Cat stare (no distracting permanent dots), popping starlight catchlights in Curious mode
 * - Zero-seam slanted grumpy upper eyelid clip revealing real 3D shaded fur/mask underneath
 * - Strict inside-iris pupil clipping & real 3D depthTest occlusion when orbiting behind the cat
 */
function createEyeShaderMaterial(side: -1 | 1): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uSide: { value: side },
      uScale: { value: new THREE.Vector2(0.156 / EYE_MAX_RX, 0.136 / EYE_MAX_RY) },
      uTilt: { value: side * -0.09 },
      uEyeTop: { value: new THREE.Color('#d7f346') },
      uEyeBottom: { value: new THREE.Color('#bde62c') },
      uPupilCol: { value: new THREE.Color('#0c0d0f') },
      uLashCol: { value: new THREE.Color('#0b0c10') },
      uPupilCenter: { value: new THREE.Vector2(0, 0) },
      uPupilRad: { value: new THREE.Vector2(0.43, 0.67) },
      uCross: { value: 0 },
      uRestSquint: { value: 0 },
      uCurious: { value: 0 },
      uShineAmt: { value: 0 },
      uIs3D: { value: 1 },
      uLimbalAmt: { value: 0.28 },
    },
    transparent: true,
    depthTest: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    side: THREE.FrontSide,
    vertexShader: `
      varying vec2 vEye;
      void main() {
        vEye = uv * 2.0 - 1.0;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uSide;
      uniform vec2 uScale;
      uniform float uTilt;
      uniform vec3 uEyeTop;
      uniform vec3 uEyeBottom;
      uniform vec3 uPupilCol;
      uniform vec3 uLashCol;
      uniform vec2 uPupilCenter;
      uniform vec2 uPupilRad;
      uniform float uCross;
      uniform float uRestSquint;
      uniform float uCurious;
      uniform float uShineAmt;
      uniform float uIs3D;
      uniform float uLimbalAmt;
      varying vec2 vEye;

      void main() {
        // Apply KuroCat's subtle cheeky outward eye tilt
        float ct = cos(uTilt);
        float st = sin(uTilt);
        vec2 rotEye = vec2(vEye.x * ct - vEye.y * st, vEye.x * st + vEye.y * ct);
        vec2 p = rotEye / max(uScale, vec2(0.05));

        float r = length(p);
        float aa = max(fwidth(r), 0.016);
        float outerMask = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, r);
        if (outerMask < 0.004) discard;

        // Zero-seam upper eyelid (grumpy angled brow + optional Tibetan-fox resting half-lidded squint)
        float lidAlpha = 1.0;
        float lashMask = 0.0;
        float lidShadow = 0.0;
        if (uCross > 0.01 || uRestSquint > 0.01) {
          float crossY = uCross > 0.01 ? (mix(1.18, 0.22, uCross) + uSide * p.x * 0.34 * uCross) : 2.0;
          float restY = uRestSquint > 0.01 ? mix(1.06, -0.08, uRestSquint) : 2.0;
          float lidY = min(crossY, restY);
          float lidAmt = max(uCross, uRestSquint);
          float lashH = 0.105 * smoothstep(0.05, 0.32, lidAmt);
          float lidDist = p.y - lidY;
          if (lidDist > lashH + aa) discard;
          lidAlpha = 1.0 - smoothstep(lashH - aa, lashH + aa, lidDist);
          lashMask = smoothstep(-aa, aa, lidDist);
          lidShadow = smoothstep(-0.24, 0.0, lidDist) * 0.22 * lidAmt;
        }

        // Luminous glass-cabochon iris gradient
        float ty = clamp(0.5 - p.y * 0.5, 0.0, 1.0);
        vec3 col = mix(uEyeTop, uEyeBottom, ty);
        if (uIs3D > 0.5) {
          col *= mix(1.0, 0.88, smoothstep(0.26, 0.94, p.y));
          float crescent = smoothstep(0.08, 0.85, -p.y) * (1.0 - smoothstep(0.68, 0.94, r));
          col = mix(col, min(col * 1.18 + vec3(0.04), vec3(1.0)), crescent * 0.36);
        }
        float limbal = smoothstep(0.84, 0.98, r);
        col = mix(col, col * 0.50 + vec3(0.01), limbal * uLimbalAmt);

        // Crisp elliptical pupil strictly clipped inside iris boundary
        vec2 pd = (p - uPupilCenter) / max(uPupilRad, vec2(0.05));
        float pr = length(pd);
        float paa = max(fwidth(pr), 0.032);
        float pupilMask = (1.0 - smoothstep(1.0 - paa, 1.0 + paa, pr)) * (1.0 - smoothstep(0.90, 0.96, r));
        col = mix(col, uPupilCol, pupilMask);

        col *= (1.0 - lidShadow);

        // Specular catchlights (off on calm Black Cat for iconic KuroCat gaze; sparkles in Curious & light breeds!)
        if (uShineAmt > 0.02) {
          float sAmt = clamp(uShineAmt, 0.0, 1.35);
          vec2 d1 = p - (uPupilCenter * 0.42 + vec2(-0.28, 0.32));
          float r1 = 0.205 * sAmt;
          float h1 = 1.0 - smoothstep(r1 - 0.026, r1 + 0.020, length(d1));

          vec2 d2 = p - (uPupilCenter * 0.34 + vec2(0.29, -0.30));
          float r2 = 0.10 * sAmt;
          float h2 = 1.0 - smoothstep(r2 - 0.022, r2 + 0.018, length(d2));

          float h3 = 0.0;
          if (uCurious > 0.15) {
            vec2 d3 = p - (uPupilCenter * 0.30 + vec2(-0.36, -0.17));
            float r3 = 0.085 * uCurious;
            h3 = 1.0 - smoothstep(r3 - 0.020, r3 + 0.016, length(d3));
          }
          float hi = clamp(max(h1, max(h2, h3)), 0.0, 1.0) * (1.0 - smoothstep(0.90, 0.97, r));
          col = mix(col, vec3(1.0), hi * min(1.0, uShineAmt * 1.15));
        }

        col = mix(col, uLashCol, lashMask);

        float alpha = outerMask * lidAlpha;
        if (alpha < 0.008) discard;
        gl_FragColor = vec4(col, alpha);
        #include <colorspace_fragment>
      }
    `,
  });
}

/**
 * Lightweight studio-lit plastic / plush / brushed-metal shader for 3D gaming headphones.
 * Matches KuroCat's volumetric fur key light in `3d` mode and switches cleanly to flat cel colors in `3d-flat`.
 */
function createHeadsetMaterial(
  hexColor: string,
  specStrength = 0.22,
  rimStrength = 0.24,
  rimHex = '#8ea2c4',
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uBase: { value: new THREE.Color(hexColor) },
      uRim: { value: new THREE.Color(rimHex) },
      uSpec: { value: specStrength },
      uRimAmt: { value: rimStrength },
      uIs3D: { value: 1 },
    },
    vertexShader: `
      varying vec3 vNormalV;
      varying vec3 vViewPos;
      void main() {
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalV = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uBase;
      uniform vec3 uRim;
      uniform float uSpec;
      uniform float uRimAmt;
      uniform float uIs3D;
      varying vec3 vNormalV;
      varying vec3 vViewPos;
      void main() {
        vec3 col = uBase;
        if (uIs3D > 0.5) {
          vec3 N = normalize(vNormalV);
          vec3 V = normalize(vViewPos);
          vec3 L = normalize(vec3(-0.35, 0.72, 0.60));
          float ndl = dot(N, L);
          float wrap = clamp(ndl * 0.52 + 0.58, 0.22, 1.15);
          col = uBase * mix(0.62, 1.18, wrap);
          vec3 H = normalize(L + V);
          float spec = pow(max(dot(N, H), 0.0), 26.0) * uSpec;
          float fres = pow(1.0 - max(dot(N, V), 0.0), 2.4) * uRimAmt;
          col += vec3(spec) + uRim * fres;
        }
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
}

/**
 * Original KuroCat 3D Engine:
 * Sculpted directly from KuroCat's iconic continuous BODY_SLICES mochi-pear silhouette
 * (NO KeyCat white sticker rim, NO bobblehead neck seam, NO tall KeyCat ears, NO wired mouse).
 */
export class KuroCatEngine3D {
  public showKeyBubbles = true;
  public privacyMode = false;

  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly desk: KeyboardAndMouse3D;
  private readonly furSystem = new FurShaderSystem();

  private readonly catRoot = new THREE.Group();
  private readonly catLimbs = new THREE.Group();
  private switchDeskOnly = false;
  private readonly homePos = new THREE.Vector3(0.02, 0, -0.02);
  private readonly capGeoStart = createCapGeometry(0);
  private readonly capGeoEnd = createCapGeometry(1);
  private bodyGeo: THREE.LatheGeometry;
  private earGeo: THREE.LatheGeometry;
  private disposed = false;
  private readonly bodyMesh: THREE.Mesh;
  private outlineSamplePts: THREE.Vector3[];
  private currentContour: CatContourResolved = resolveCatContour(null);
  private lastContourKey = '';
  private tailFluffy = false;
  private earMountX = 0.295;
  private earMountY = 0.255;
  private earBaseTilt = 0.06;
  private earBaseScale = 1.0;
  private whiskerMesh!: THREE.Mesh;
  private noseMesh!: THREE.Mesh;
  private mouthTube!: TaperTube3D;

  // Head mount tracks exact head pivot inside the continuous one-piece body mesh
  private readonly headMount = new THREE.Group();
  private readonly headsetGroup = new THREE.Group();
  private readonly headsetShaderMats: THREE.ShaderMaterial[] = [];
  private readonly headsetLedMat = new THREE.MeshBasicMaterial({ color: '#d4f53d' });
  private readonly headsetMicLedMat = new THREE.MeshBasicMaterial({ color: '#52f7d4' });
  private readonly sHeadset = new Spring1D(0, 5.4, 0.70);
  private headsetOn = false;
  private holidayDecor: Holiday3D | null = null;
  private holidayHug = 0;
  private holidayAppearance = '';
  private readonly collarGroup = new THREE.Group();
  private readonly collarMat: THREE.MeshBasicMaterial;
  private readonly bellGroup = new THREE.Group();
  private readonly collarY = 1.32;
  private readonly collarR: number;

  private readonly ears: Array<{ group: THREE.Group; mesh: THREE.Mesh; s: -1 | 1; tilt: number }> = [];
  private readonly eyes: Array<{
    s: -1 | 1;
    mesh: THREE.Mesh;
    mat: THREE.ShaderMaterial;
    closedArc: THREE.Mesh;
    happyArc: THREE.Mesh;
    closedArcTube: TaperTube3D;
    squintSlit: THREE.Mesh;
    squintSlitTube: TaperTube3D;
    blush: THREE.Mesh;
  }> = [];
  private readonly yawnGroup = new THREE.Group();
  private externalRenderHook: ((dt: number) => void) | null = null;
  public setExternalRenderHook(hook: ((dt: number) => void) | null) {
    this.externalRenderHook = hook;
    this.triggerWakeDemo();
  }
  public setHindPawsVisible(visible: boolean) {
    for (const paw of this.hindPaws) paw.visible = visible;
  }

  private readonly faceGroup = new THREE.Group();

  // Shared materials updated on skin switch
  private readonly pawMat: THREE.ShaderMaterial;
  private readonly toeMat = new THREE.MeshBasicMaterial({ color: '#343640', depthTest: true });
  private readonly lidArcMat = new THREE.MeshBasicMaterial({
    color: '#d4f044',
    depthTest: true,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  private readonly squintMat = new THREE.MeshBasicMaterial({
    color: '#d4f044',
    depthTest: true,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  private readonly whiskerMat = new THREE.MeshBasicMaterial({
    color: '#d4d8e0',
    transparent: true,
    opacity: 0.62,
    depthTest: true,
    depthWrite: false,
  });
  private readonly noseMat = new THREE.MeshBasicMaterial({
    color: '#ee8e9e',
    depthTest: true,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  private readonly mouthMat = new THREE.MeshBasicMaterial({
    color: '#5c524c',
    depthTest: true,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  private readonly blushMat = new THREE.MeshBasicMaterial({
    color: '#f4889e',
    map: makeBlushTexture(),
    transparent: true,
    opacity: 0,
    depthTest: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  private readonly tuckLineMat = new THREE.MeshBasicMaterial({
    color: '#aeb4c0',
    transparent: true,
    opacity: 0.36,
    depthTest: true,
    depthWrite: false,
  });

  // Articulated sleek arms & graceful tail
  private readonly arms: Array<{
    s: -1 | 1;
    limb: SimpleLimb3D;
    paw: THREE.Mesh;
    tuckArc: THREE.Mesh;
    shoulderLocal: THREE.Vector3;
    shoulder: THREE.Vector3;
    c1: THREE.Vector3;
    c2: THREE.Vector3;
    hand: THREE.Vector3;
  }> = [];
  private switchWalk = 0;
  private readonly catShadow: THREE.Mesh;
  private readonly hindPaws: THREE.Mesh[] = [];
  private readonly hindLegs: SimpleLimb3D[] = [];
  private readonly tailLimb: SimpleLimb3D;
  private readonly tailCurve: THREE.CatmullRomCurve3;
  // Sleek graceful KuroCat tail curving smoothly out to the right & gently curling up at tip
  private readonly tailPounceUpPts = [
    new THREE.Vector3(0.0, 0.14, -0.44),
    new THREE.Vector3(0.0, 0.44, -0.48),
    new THREE.Vector3(0.0, 0.78, -0.50),
    new THREE.Vector3(0.0, 1.12, -0.46),
    new THREE.Vector3(0.0, 1.38, -0.38),
    new THREE.Vector3(0.0, 1.54, -0.30),
  ];
  private readonly tailRestPts = [
    new THREE.Vector3(0.56, 0.24, -0.14),
    new THREE.Vector3(0.84, 0.16, -0.18),
    new THREE.Vector3(1.10, 0.24, -0.20),
    new THREE.Vector3(1.26, 0.42, -0.18),
    new THREE.Vector3(1.36, 0.56, -0.16),
    new THREE.Vector3(1.48, 0.62, -0.14),
  ];
  private readonly tailSleepPts = [
    new THREE.Vector3(0.56, 0.12, -0.14),
    new THREE.Vector3(0.96, 0.10, 0.02),
    new THREE.Vector3(1.14, 0.10, 0.30),
    new THREE.Vector3(1.04, 0.10, 0.58),
    new THREE.Vector3(0.82, 0.10, 0.72),
    new THREE.Vector3(0.56, 0.10, 0.76),
  ];
  private readonly tailThumpPts = [
    new THREE.Vector3(0.56, 0.24, -0.14),
    new THREE.Vector3(0.84, 0.12, -0.12),
    new THREE.Vector3(1.08, 0.06, -0.02),
    new THREE.Vector3(1.26, 0.05, 0.10),
    new THREE.Vector3(1.42, 0.05, 0.18),
    new THREE.Vector3(1.56, 0.06, 0.22),
  ];

  private readonly angerSprite: THREE.Sprite;
  private readonly popups: Popup3D[] = [];
  private readonly fxList: Fx3D[] = [];
  private readonly petMeshes: THREE.Object3D[] = [];
  private readonly raycaster = new THREE.Raycaster();

  // 240Hz Springs
  private readonly sShift = new Spring1D(0, 1.85, 0.72);
  private readonly sHunch = new Spring1D(0, 1.75, 0.78);
  private readonly sSquash = new Spring1D(0, 2.3, 0.54);
  private readonly sYaw = new Spring1D(0, 2.8, 0.72);
  private readonly sPitch = new Spring1D(-0.04, 2.6, 0.70);
  private readonly sRoll = new Spring1D(0, 2.4, 0.62);
  private readonly sGazeX = new Spring1D(0, 9.2, 0.94);
  private readonly sGazeY = new Spring1D(0, 9.2, 0.94);
  private readonly sEars = new Spring1D(0, 5.2, 0.36);
  private readonly sCross = new Spring1D(0, 1.8, 0.88);
  private readonly sCurious = new Spring1D(0, 3.6, 0.74);
  private readonly sDeskHop = new Spring1D(0, 9.2, 0.34);

  // Turntable 360° orbit camera springs (0 = iconic KuroCat elevated front angle)
  private orbitAzimuthTarget = 0;
  private orbitElevTarget = 24.5;
  private readonly sOrbitAz = new Spring1D(0, 4.2, 0.86);
  private readonly sOrbitEl = new Spring1D(24.5, 4.2, 0.86);
  private readonly camAnchor = new THREE.Vector3(0.06, 0.82, 0.36);

  // State machine
  private currentSkin: CatSkinConfig | null = null;
  private currentPalette: FurPalette3D | null = null;
  private renderStyle: RenderStyle3D = '3d';
  private collarId: CollarColorId = 'none';
  private embedded = false;
  private renderScale = 1.0;
  private tailKeyMode: TailKeyMode = 'smart';
  private tailKeyIdSet = new Set<string>(DEFAULT_TAIL_KEY_IDS);
  private bend = { x: 0, z: 0, squash: 0, bellySwell: 0 };
  private headRot = { pitch: -0.04, yaw: 0, roll: 0 };

  private paws: { L: PawTrack3D; R: PawTrack3D };
  private tailTap = {
    keyId: null as string | null,
    t0: -100,
    dur: 0.17,
    from: 0,
    down: false,
    landAt: -100,
    reach: 0,
    hover: 0.12,
    tip: new THREE.Vector3(),
  };

  private rafId: number | null = null;
  private idleTimer: number | null = null;
  private isIdlePacing = false;
  private lastFrameMs = 0;
  private directRafPrevMs = 0;
  private vsyncMs = 16.67;
  private vsyncSamples = 0;
  private gameActive = false;
  private lastCamKey = '';
  private elapsed = 0;
  private lastInput = 0;
  private lastInputAtMs = performance.now();
  private lastKey = -100;
  private lastMouse = -100;
  private lastMouseNX = 0.5;
  private lastMouseNY = 0.5;
  private lastCursorRelX = 0.5;
  private lastCursorRelY = 0.5;
  private leftMouseDown = false;
  private rightMouseDown = false;
  private cursorNdc = new THREE.Vector2(0, 0);
  private cursorActiveAt = -100;
  private pointerSamples: Array<{ t: number; dist: number }> = [];
  private lastSampleX: number | null = null;
  private lastSampleY: number | null = null;
  private lastSampleT = -100;

  private petting = false;
  private readonly petGesture = new PetGesture();
  private taskFatigueAt = -Infinity;
  private highFiveActive = false;
  private readonly sleepTransition = new SleepTransition();
  private idleDelayMs: number | undefined;
  private idleAnimationsEnabled = true;
  private idleStretch = 0;
  private petUntil = -100;
  private petX = 0;
  private rub = 0;
  private squintAmt = 0;
  private asleep = false;
  private sleepAmt = 0;
  private wakeAt = -100;
  private nextBlink = 2.8;
  private nextZ = 0;
  private privacyClose = 0;

  private strokes: number[] = [];
  private excite = 0;
  private tailPhase = 0;
  private annoy = 0;
  private lastPoke = -100;
  private isCross = false;
  private crossSince = -100;
  private crossHuffDir: -1 | 1 = -1;
  private thumpPhase = 0;
  private thumpLift = 0;
  private thumpLash = 0;
  private lastSlam = -100;
  private curiousUntil = -100;
  private idleAct: IdleAct3D | null = null;
  private nextIdleAct = 4.5;

  private readonly tmpV1 = new THREE.Vector3();
  private readonly tmpV2 = new THREE.Vector3();
  private readonly tmpV3 = new THREE.Vector3();
  private readonly tmpTailAttached = new THREE.Vector3();
  private readonly tmpTailLoose = new THREE.Vector3();
  private readonly tmpTailScratch = new THREE.Vector3();
  private readonly tmpTailPath = [
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
  ];
  private readonly tmpPawLocal = new THREE.Vector3();
  private readonly tmpArmOff = new THREE.Vector3();
  private readonly tmpFxPos = new THREE.Vector3();
  private fpsCap = 0;
  private sleepTrimSent = false;
  public onDeepSleep: (() => void) | null = null;

  constructor(canvas: HTMLCanvasElement, options?: { embedded?: boolean }) {
    this.canvas = canvas;
    this.embedded = Boolean(options?.embedded);
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      stencil: false,
      premultipliedAlpha: true,
      powerPreference: 'low-power',
    });
    this.renderer.setPixelRatio(Math.min(1.5, window.devicePixelRatio || 1));
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.camera = new THREE.PerspectiveCamera(22, 1.35, 0.1, 100);
    this.desk = new KeyboardAndMouse3D(this.scene);
    this.playToy = new PetPlay3D(this.scene);
    this.pawMat = this.furSystem.createMaterial('PAW');

    // 1) Original KuroCat Continuous One-Piece Mochi-Pear Silhouette (exact BODY_SLICES proportions!)
    this.catRoot.position.copy(this.homePos);
    this.catRoot.scale.setScalar(0.90);
    this.scene.add(this.catRoot, this.catLimbs);

    // Soft studio contact shadow underneath the plush sitting body
    this.catShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(2.15, 1.75),
      new THREE.MeshBasicMaterial({
        map: makeSoftShadowTex(),
        transparent: true,
        depthWrite: false,
        opacity: 0.78,
      }),
    );
    this.catShadow.rotation.x = -Math.PI / 2;
    this.catShadow.position.set(0, 0.003, 0.02);
    this.catRoot.add(this.catShadow);

    // Exact measured KuroCat BODY_SLICES (forehead 49 -> cheeks 60 -> plush neck 52 -> chest 62 -> belly 70 -> thighs 73 -> base 46)
    const bodyCurve = new THREE.CatmullRomCurve3(
      [
        [0.0, 0.0],
        [0.46, 0.006],
        [0.60, 0.06],
        [0.74, 0.19],
        [0.80, 0.43], // widest soft thighs!
        [0.76, 0.67], // plump belly
        [0.68, 0.91], // mid chest
        [0.60, 1.12], // upper chest
        [0.57, 1.32], // gentle plush neck (NO skinny KeyCat neck!)
        [0.65, 1.50], // chubby cheeks widest
        [0.61, 1.69], // eye line
        [0.52, 1.87], // forehead
        [0.34, 1.948], // crown shoulder
        [0.0, BODY_H], // smooth rounded crown peak
      ].map(([r, y]) => new THREE.Vector3(r, y, 0)),
      false,
      'centripetal',
    );
    this.outlineSamplePts = bodyCurve.getSpacedPoints(360);
    const profile = bodyCurve
      .getSpacedPoints(48)
      .map((q) => new THREE.Vector2(Math.max(0, q.x), q.y));
    profile[0].x = 0;
    profile[profile.length - 1].x = 0;

    this.bodyGeo = new THREE.LatheGeometry(profile, 56);
    // Bake Z_SCALE directly into geometry so 3D head-tilt vertex rotation has ZERO ellipse distortion!
    const bPos = this.bodyGeo.attributes.position;
    for (let i = 0; i < bPos.count; i++) {
      bPos.setZ(i, bPos.getZ(i) * Z_SCALE);
    }
    this.bodyGeo.computeVertexNormals();
    this.bodyGeo.setAttribute('rest', this.bodyGeo.attributes.position.clone());

    this.bodyMesh = new THREE.Mesh(this.bodyGeo, this.furSystem.createMaterial('CAT_BODY'));
    this.bodyMesh.frustumCulled = false;
    this.catRoot.add(this.bodyMesh);
    this.petMeshes.push(this.bodyMesh);

    // 2) Subtle Grounded Side Hind Paws tucked cleanly beside lower thighs (zero white KeyCat outline!)
    const pawGeo = this.makePlushPawGeo();
    for (const s of [-1, 1] as const) {
      const hp = new THREE.Mesh(pawGeo, this.pawMat);
      hp.scale.set(...HIND_PAW_SCALE);
      hp.position.set(s * 0.56, 0.065, 0.34);
      hp.rotation.y = s * 0.24;
      this.catRoot.add(hp);
      this.hindPaws.push(hp);
      const leg = createCleanLimb(this.catLimbs, {
        segments: 12, radial: 10, fill: this.furSystem.createMaterial('ARM', s),
        capGeoStart: this.capGeoStart, capGeoEnd: this.capGeoEnd,
      });
      for (const mesh of [leg.fill.mesh, ...leg.caps]) mesh.visible = false;
      this.hindLegs.push(leg);
    }

    // 3) Optional 3D Collar + Swinging Gold Bell (off by default to stay 100% pure original KuroCat!)
    this.collarR = this.radiusAtY(this.collarY);
    const COLLAR_LIFT = 0.055;
    this.collarMat = withTowardEye(
      new THREE.MeshBasicMaterial({ color: '#d9483b' }),
      COLLAR_LIFT,
    ) as THREE.MeshBasicMaterial;
    const bellMat = withTowardEye(new THREE.MeshBasicMaterial({ color: '#edb938' }), COLLAR_LIFT);
    const band = createCleanLimb(this.collarGroup, {
      segments: 38,
      radial: 8,
      fill: this.collarMat,
      capGeoStart: this.capGeoStart,
      capGeoEnd: this.capGeoEnd,
      order: 2,
    });
    band.update(
      (t, out) => {
        const a = mix(-1.35, 1.35, t);
        out.set(
          Math.sin(a) * (this.collarR + 0.012),
          0.012 * (1 - Math.cos(a)),
          Math.cos(a) * (this.collarR + 0.012) * Z_SCALE,
        );
      },
      (t) => 0.032 * (0.28 + 0.72 * smoothstep(0, 0.22, Math.min(t, 1 - t))),
    );
    {
      const RB = 0.068;
      const ball = new THREE.Mesh(new THREE.SphereGeometry(RB, 20, 14), bellMat);
      const makeDecal = (color: string) =>
        withTowardEye(new THREE.MeshBasicMaterial({ color, depthTest: false }), COLLAR_LIFT + 0.01);
      const slit = new THREE.Mesh(new THREE.PlaneGeometry(0.068, 0.012), makeDecal('#1d1d1b'));
      slit.position.set(0, -0.020, Math.sqrt(RB * RB - 0.02 * 0.02) + 0.002);
      slit.rotation.x = -0.33;
      const glint = new THREE.Mesh(new THREE.CircleGeometry(0.014, 12), makeDecal('#fff6d8'));
      glint.position.set(-0.020, 0.022, Math.sqrt(RB * RB - 0.02 * 0.02 - 0.022 * 0.022) + 0.002);
      glint.rotation.set(-0.35, -0.35, 0);
      const loop = new THREE.Mesh(
        new THREE.TorusGeometry(0.019, 0.006, 8, 16),
        withTowardEye(new THREE.MeshBasicMaterial({ color: '#1d1d1b' }), COLLAR_LIFT),
      );
      loop.position.y = RB + 0.009;
      const hang = new THREE.Group();
      hang.position.y = -(RB + 0.016);
      hang.add(ball, slit, glint, loop);
      this.bellGroup.add(hang);
      this.bellGroup.position.set(0, -0.012, (this.collarR + 0.044) * Z_SCALE);
    }
    this.collarGroup.add(this.bellGroup);
    this.collarGroup.visible = false;
    this.catRoot.add(this.collarGroup);

    // 4) Head Mount (tracks exact head center y=HEAD_CY inside continuous body mesh!)
    this.headMount.position.set(0, HEAD_CY, 0);
    this.catRoot.add(this.headMount);

    // 5) Compact Rounded KuroCat 3D Ears (snug, slightly upright triangular cat tips; dynamically reshaped per earShape!)
    this.earGeo = this.buildEarGeometry('cat');
    for (const s of [-1, 1] as const) {
      const g = new THREE.Group();
      g.position.set(s * 0.295, 0.255, -0.015);
      g.rotation.set(-0.06, 0, -s * 0.06);
      g.scale.set(1.0, 1.04, 1.0);
      const mesh = new THREE.Mesh(this.earGeo, this.furSystem.createMaterial('EAR', s));
      mesh.scale.set(1, 1, 0.56);
      g.add(mesh);
      this.headMount.add(g);
      this.ears.push({ group: g, mesh, s, tilt: 0.06 });
      this.petMeshes.push(mesh);
    }

    // 6) Curved Surface-Conforming KuroCat Eyes + Petting Lazy Slits + Closed Sleep Arcs + Soft Blush
    for (const s of [-1, 1] as const) {
      const lx = s * 0.232;
      const ly = 0.105; // headMount local -> world y = 1.665 (exact KuroCat eye line!)

      const eyeGeo = this.makeCurvedFacePatchGeo(lx, ly, EYE_MAX_RX, EYE_MAX_RY, 0.024, 20);
      const eyeMat = createEyeShaderMaterial(s);
      const eyeMesh = new THREE.Mesh(eyeGeo, eyeMat);
      eyeMesh.renderOrder = 10;

      // Gentle U-shaped closed arc for sleep / password privacy / blink
      const closedArc = new TaperTube3D(18, 6, this.lidArcMat, 14);
      closedArc.update(
        (t, out) => {
          const x = lx + mix(-0.132, 0.132, t);
          const y = ly - 0.042 * Math.sin(t * Math.PI);
          out.set(x, y, this.surfaceZ(x, y) + 0.028);
        },
        (t) => 0.012 + 0.005 * Math.sin(t * Math.PI),
      );
      closedArc.mesh.visible = false;

      // Original KuroCat sleek thin lazy-slanted horizontal squint slits when petting!
      const squintSlit = new TaperTube3D(18, 6, this.squintMat, 14);
      squintSlit.update(
        (t, out) => {
          const x = lx + mix(-0.132, 0.132, t);
          const y = ly - 0.012 * Math.sin(t * Math.PI) - s * (t - 0.5) * 0.016;
          out.set(x, y, this.surfaceZ(x, y) + 0.028);
        },
        (t) => 0.011 + 0.004 * Math.sin(t * Math.PI),
      );
      squintSlit.mesh.visible = false;

      const blushGeo = this.makeCurvedFacePatchGeo(lx + s * 0.06, ly - 0.155, 0.10, 0.056, 0.016, 8);
      const blush = new THREE.Mesh(blushGeo, this.blushMat);
      blush.renderOrder = 9;
      blush.visible = false;

      this.headMount.add(blush, eyeMesh, closedArc.mesh, squintSlit.mesh);
      const happyArc = new TaperTube3D(18, 6, this.lidArcMat, 14);
      happyArc.update((u, p) => {
        const x = lx + (u - .5) * .24, y = ly + .07 * Math.sin(Math.PI * u);
        p.set(x, y, this.surfaceZ(x, y) + .025);
      }, () => .016);
      happyArc.mesh.visible = false;
      this.headMount.add(happyArc.mesh);
      this.eyes.push({
        happyArc: happyArc.mesh,
        s,
        mesh: eyeMesh,
        mat: eyeMat,
        closedArc: closedArc.mesh,
        closedArcTube: closedArc,
        squintSlit: squintSlit.mesh,
        squintSlitTube: squintSlit,
        blush,
      });
    }

    // 7) Dainty Short KuroCat Cheek Whiskers merged into 1 single static draw call (was 6 draw calls!)
    this.whiskerMesh = new THREE.Mesh(this.buildWhiskersGeometry(), this.whiskerMat);
    this.whiskerMesh.renderOrder = 12;
    this.headMount.add(this.whiskerMesh);

    // 8) Delicate 3D Nose & "ω" Mouth (shown on Ragdoll / Tabby / Calico / Tuxedo / Siamese; hidden on pure Black Cat!)
    {
      const NY = -0.042;
      const noseShape = new THREE.Shape();
      noseShape.moveTo(-0.040, 0.011);
      noseShape.quadraticCurveTo(0, 0.023, 0.040, 0.011);
      noseShape.quadraticCurveTo(0.044, 0.003, 0.011, -0.022);
      noseShape.quadraticCurveTo(0, -0.028, -0.011, -0.022);
      noseShape.quadraticCurveTo(-0.044, 0.003, -0.040, 0.011);
      this.noseMesh = new THREE.Mesh(new THREE.ShapeGeometry(noseShape, 10), this.noseMat);
      this.noseMesh.position.set(0, NY, this.surfaceZ(0, NY) + 0.024);
      this.noseMesh.renderOrder = 12;

      this.mouthTube = new TaperTube3D(24, 4, this.mouthMat, 12);
      this.mouthTube.update(
        (t, out) => {
          const x = mix(-0.064, 0.064, t);
          const y = NY - 0.032 - 0.020 * Math.sin((Math.abs(x) / 0.064) * Math.PI);
          out.set(x, y, this.surfaceZ(x, y) + 0.024);
        },
        () => 0.0050,
      );
      this.faceGroup.add(this.noseMesh, this.mouthTube.mesh);
      this.headMount.add(this.faceGroup);
      const opening = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 12), new THREE.MeshBasicMaterial({ color: '#672f43' }));
      opening.scale.set(.102, .115, .037);
      this.yawnGroup.add(opening);
      this.yawnGroup.visible = this.tongue.visible = false;
      this.headMount.add(this.yawnGroup, this.tongue);
    }

    // 8b) Sculpted 3D Gaming Headset (auto-equipped on PC game detection or manual toggle!)
    this.buildGamingHeadset();

    // 9) Graceful Tapered 3D KuroCat Tail (ZERO white border!)
    this.tailCurve = new THREE.CatmullRomCurve3(
      this.tailRestPts.map((q) => q.clone()),
      false,
      'catmullrom',
      0.5,
    );
    this.tailLimb = createCleanLimb(this.catLimbs, {
      segments: 22,
      radial: 10,
      fill: this.furSystem.createMaterial('TAIL'),
      capGeoStart: this.capGeoStart,
      capGeoEnd: this.capGeoEnd,
      capStart: false,
    });

    // 10) Sleek Unified KuroCat Arms + Soft Sculpted Plush Paws (tuck neatly onto front belly when idle!)
    const singleToeGeo = new THREE.PlaneGeometry(0.024, 0.28);
    singleToeGeo.rotateX(-Math.PI / 2);
    const mergedToesGeo = mergeStaticGeometries([
      { geo: singleToeGeo, matrix: new THREE.Matrix4().makeTranslation(-0.28, 0.68, 0.70) },
      { geo: singleToeGeo, matrix: new THREE.Matrix4().makeTranslation(0.28, 0.68, 0.70) },
    ]);
    singleToeGeo.dispose();

    for (const s of [-1, 1] as const) {
      const limb = createCleanLimb(this.catLimbs, {
        segments: 16,
        radial: 10,
        fill: this.furSystem.createMaterial('ARM', s),
        capGeoStart: this.capGeoStart,
        capGeoEnd: this.capGeoEnd,
        order: 18,
      });
      const paw = new THREE.Mesh(pawGeo, this.pawMat);
      paw.renderOrder = 20;
      const toes = new THREE.Mesh(mergedToesGeo, this.toeMat);
      toes.renderOrder = 21;
      paw.add(toes);

      const tuckArc = new THREE.Mesh();
      tuckArc.visible = false;
      this.catLimbs.add(paw);
      this.arms.push({
        s,
        limb,
        paw,
        tuckArc,
        // Cozy mid-lower plush flank shoulder (matches approved 2D 0.65/±43 proportions — shorter, cuter arms!)
        shoulderLocal: new THREE.Vector3(s * 0.54, 0.78, 0.22),
        shoulder: new THREE.Vector3(),
        c1: new THREE.Vector3(),
        c2: new THREE.Vector3(),
        hand: new THREE.Vector3(),
      });
    }

    const mkTrack = (side: -1 | 1): PawTrack3D => {
      const pos = new THREE.Vector3(side * 0.28, 0.34, 0.62);
      return {
        side,
        pos,
        from: pos.clone(),
        last: pos.clone(),
        spring: new Spring3D(pos, 3.6, 0.78),
        keyId: null,
        t0: -100,
        dur: 0.08,
        down: false,
        lastActive: -100,
        tuckWeight: 1,
      };
    };
    this.paws = { L: mkTrack(-1), R: mkTrack(1) };

    // 11) Comic anger mark 💢 sprite
    this.angerSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: getFxTexture('anger'), depthTest: false, transparent: true }),
    );
    this.angerSprite.renderOrder = 45;
    this.angerSprite.visible = false;
    this.catLimbs.add(this.angerSprite);

    this.resize();
  }

  /**
   * Builds sculpted over-ear gaming headphones on `headMount`:
   * - Arched padded headband curves cleanly behind the cat's ears (zero ear clipping!)
   * - Plush memory-foam cushions hug the chubby cheeks with brushed-titanium yokes
   * - Luminous KuroCat-lime / cyan-RGB breathing LED rings + curved boom microphone
   */
  private buildGamingHeadset(): void {
    const shellMat = createHeadsetMaterial('#242934', 0.28, 0.28, '#8da4c9');
    const padMat = createHeadsetMaterial('#384050', 0.12, 0.16, '#7f8da6');
    const metalMat = createHeadsetMaterial('#a2afc4', 0.58, 0.34, '#e6f0ff');
    const boomMat = createHeadsetMaterial('#202530', 0.20, 0.20, '#7889a6');
    this.headsetShaderMats.push(shellMat, padMat, metalMat, boomMat);

    // Collect static headset meshes by material and merge into 6 single draw calls (was 23 draw calls / 10.2k tris!)
    const shellParts: Array<{ geo: THREE.BufferGeometry; matrix?: THREE.Matrix4 }> = [];
    const padParts: Array<{ geo: THREE.BufferGeometry; matrix?: THREE.Matrix4 }> = [];
    const metalParts: Array<{ geo: THREE.BufferGeometry; matrix?: THREE.Matrix4 }> = [];
    const ledParts: Array<{ geo: THREE.BufferGeometry; matrix?: THREE.Matrix4 }> = [];
    const disposeLater: THREE.BufferGeometry[] = [];

    const makeLocalMat = (
      pos: [number, number, number],
      rot: [number, number, number],
      scl: [number, number, number],
    ) => {
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2]));
      m.compose(new THREE.Vector3(...pos), q, new THREE.Vector3(...scl));
      return m;
    };

    // 1) Main outer headband arch curving smoothly behind the upright cat ears!
    const archCurve = new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(-0.675, 0.09, -0.015),
        new THREE.Vector3(-0.635, 0.33, -0.068),
        new THREE.Vector3(-0.36, 0.495, -0.106),
        new THREE.Vector3(0.0, 0.535, -0.114),
        new THREE.Vector3(0.36, 0.495, -0.106),
        new THREE.Vector3(0.635, 0.33, -0.068),
        new THREE.Vector3(0.675, 0.09, -0.015),
      ],
      false,
      'centripetal',
    );
    const bandGeo = new THREE.TubeGeometry(archCurve, 28, 0.046, 10, false);
    const bPos = bandGeo.attributes.position;
    for (let i = 0; i < bPos.count; i++) {
      const z = bPos.getZ(i);
      const y = bPos.getY(i);
      const crownW = smoothstep(0.18, 0.52, y);
      bPos.setZ(i, z - crownW * 0.012);
    }
    bandGeo.computeVertexNormals();
    shellParts.push({ geo: bandGeo });
    disposeLater.push(bandGeo);

    // Soft plush inner headband cushion under the crown
    const padPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 12; i++) {
      const u = mix(0.24, 0.76, i / 12);
      const p = archCurve.getPoint(u);
      padPts.push(new THREE.Vector3(p.x * 0.96, p.y - 0.036, p.z + 0.012));
    }
    const innerPadGeo = new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3(padPts, false, 'centripetal'),
      16,
      0.032,
      8,
      false,
    );
    padParts.push({ geo: innerPadGeo });
    disposeLater.push(innerPadGeo);

    // Brushed-titanium headband slider arms
    for (const s of [-1, 1] as const) {
      const sliderPts = [
        archCurve.getPoint(s < 0 ? 0.02 : 0.98),
        archCurve.getPoint(s < 0 ? 0.09 : 0.91),
        archCurve.getPoint(s < 0 ? 0.16 : 0.84),
      ];
      const sliderGeo = new THREE.TubeGeometry(
        new THREE.CatmullRomCurve3(sliderPts),
        8,
        0.052,
        8,
        false,
      );
      metalParts.push({ geo: sliderGeo });
      disposeLater.push(sliderGeo);
    }

    // 2) Sculpted Over-Ear Plush Earcups (Left -1 & Right +1)
    const cushionGeo = new THREE.TorusGeometry(0.145, 0.058, 12, 20);
    cushionGeo.rotateY(Math.PI / 2);

    const shellGeo = new THREE.SphereGeometry(0.185, 16, 12);
    const rimGeo = new THREE.TorusGeometry(0.155, 0.022, 10, 20);
    rimGeo.rotateY(Math.PI / 2);

    const ledRingGeo = new THREE.TorusGeometry(0.112, 0.015, 8, 22);
    ledRingGeo.rotateY(Math.PI / 2);

    const centerCapGeo = new THREE.CylinderGeometry(0.068, 0.078, 0.032, 14);
    centerCapGeo.rotateZ(Math.PI / 2);

    const dotGeo = new THREE.SphereGeometry(0.024, 10, 8);
    const yokeGeo = new THREE.CylinderGeometry(0.036, 0.042, 0.09, 10);
    disposeLater.push(cushionGeo, shellGeo, rimGeo, ledRingGeo, centerCapGeo, dotGeo, yokeGeo);

    for (const s of [-1, 1] as const) {
      const cupMat = makeLocalMat([s * 0.652, 0.045, 0.012], [0, s * 0.08, -s * 0.10], [1, 1, 1]);
      const pushCup = (
        arr: Array<{ geo: THREE.BufferGeometry; matrix?: THREE.Matrix4 }>,
        geo: THREE.BufferGeometry,
        pos: [number, number, number],
        rot: [number, number, number],
        scl: [number, number, number],
      ) => {
        arr.push({ geo, matrix: cupMat.clone().multiply(makeLocalMat(pos, rot, scl)) });
      };

      pushCup(padParts, cushionGeo, [0, 0, 0], [0, 0, 0], [0.95, 1.18, 0.94]);
      pushCup(shellParts, shellGeo, [s * 0.048, 0, 0], [0, 0, 0], [0.56, 1.12, 0.90]);
      pushCup(metalParts, rimGeo, [s * 0.068, 0, 0], [0, 0, 0], [0.85, 1.12, 0.91]);
      pushCup(metalParts, centerCapGeo, [s * 0.132, 0, 0], [0, 0, 0], [1.0, 1.08, 0.92]);
      pushCup(ledParts, ledRingGeo, [s * 0.138, 0, 0], [0, 0, 0], [1.0, 1.10, 0.92]);
      pushCup(ledParts, dotGeo, [s * 0.150, 0, 0], [0, 0, 0], [0.45, 1.0, 1.0]);
      pushCup(metalParts, yokeGeo, [s * 0.032, 0.195, -0.025], [0, 0, s * 0.16], [1, 1, 1]);
    }

    // 3) Sleek Curved Gaming Boom Microphone extending from the left earcup (-X)
    const micCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.64, -0.065, 0.075),
      new THREE.Vector3(-0.585, -0.148, 0.31),
      new THREE.Vector3(-0.415, -0.168, 0.495),
      new THREE.Vector3(-0.235, -0.132, 0.562),
    ]);
    const micArm = new THREE.Mesh(new THREE.TubeGeometry(micCurve, 16, 0.017, 8, false), boomMat);
    this.headsetGroup.add(micArm);

    const micJointGeo = new THREE.SphereGeometry(0.032, 10, 8);
    metalParts.push({
      geo: micJointGeo,
      matrix: makeLocalMat([-0.645, -0.062, 0.072], [0, 0, 0], [1, 1, 1]),
    });
    disposeLater.push(micJointGeo);

    const micTipGeo = new THREE.SphereGeometry(0.044, 12, 10);
    padParts.push({
      geo: micTipGeo,
      matrix: makeLocalMat([-0.222, -0.128, 0.568], [0, -0.35, 0.22], [1.32, 0.88, 0.88]),
    });
    disposeLater.push(micTipGeo);

    this.headsetGroup.add(
      new THREE.Mesh(mergeStaticGeometries(shellParts), shellMat),
      new THREE.Mesh(mergeStaticGeometries(padParts), padMat),
      new THREE.Mesh(mergeStaticGeometries(metalParts), metalMat),
      new THREE.Mesh(mergeStaticGeometries(ledParts), this.headsetLedMat),
    );
    for (const g of disposeLater) g.dispose();

    const micLed = new THREE.Mesh(new THREE.SphereGeometry(0.014, 8, 6), this.headsetMicLedMat);
    micLed.position.set(-0.172, -0.118, 0.588);
    this.headsetGroup.add(micLed);

    this.headsetGroup.visible = false;
    this.headMount.add(this.headsetGroup);
  }

  private makePlushPawGeo(): THREE.SphereGeometry {
    const g = new THREE.SphereGeometry(1, 18, 12);
    const q = g.attributes.position;
    for (let i = 0; i < q.count; i++) {
      const x = q.getX(i);
      const y = q.getY(i);
      const z = q.getZ(i);
      q.setXYZ(i, x * (1 + 0.10 * z), y < 0 ? y * 0.48 : y, z);
    }
    g.computeVertexNormals();
    return g;
  }

  /** Exact piecewise-linear radius of our continuous KuroCat Lathe profile at body-local height y ∈ [0, BODY_H]. */
  private radiusAtY(y: number): number {
    const cy = clamp(y, 0, BODY_H);
    const pts = this.outlineSamplePts;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      if ((cy >= a.y && cy <= b.y) || (cy <= a.y && cy >= b.y)) {
        const span = b.y - a.y;
        const t = Math.abs(span) > 1e-6 ? clamp((cy - a.y) / span, 0, 1) : 0;
        return mix(a.x, b.x, t);
      }
    }
    return pts[pts.length - 1].x;
  }

  private buildEarGeometry(shape: CatEarShape): THREE.LatheGeometry {
    let earPts: Array<[number, number]>;
    switch (shape) {
      case 'round':
        // Semicircular tiger / panda / bear rounded ear
        earPts = [
          [0.16, -0.04],
          [0.21, 0.02],
          [0.22, 0.09],
          [0.20, 0.16],
          [0.155, 0.215],
          [0.09, 0.252],
          [0.032, 0.268],
          [0.0, 0.272],
        ];
        break;
      case 'tall':
        // Tall pointed fox / bunny / corgi ear
        earPts = [
          [0.19, -0.05],
          [0.18, 0.06],
          [0.155, 0.18],
          [0.12, 0.30],
          [0.072, 0.40],
          [0.032, 0.455],
          [0.010, 0.472],
          [0.0, 0.478],
        ];
        break;
      case 'small':
        // Compact perky Tibetan fox / sea otter ear
        earPts = [
          [0.18, -0.04],
          [0.165, 0.03],
          [0.14, 0.10],
          [0.105, 0.165],
          [0.062, 0.215],
          [0.026, 0.242],
          [0.0, 0.250],
        ];
        break;
      case 'wide':
        // Broad flared fennec / caracal ear
        earPts = [
          [0.28, -0.05],
          [0.26, 0.04],
          [0.22, 0.14],
          [0.165, 0.24],
          [0.098, 0.32],
          [0.040, 0.365],
          [0.012, 0.380],
          [0.0, 0.386],
        ];
        break;
      default:
        earPts = [
          [0.23, -0.05],
          [0.21, 0.03],
          [0.18, 0.12],
          [0.135, 0.21],
          [0.082, 0.28],
          [0.036, 0.322],
          [0.012, 0.336],
          [0.0, 0.340],
        ];
        break;
    }
    const earSplinePts = [
      new THREE.Vector2(0, earPts[0][1]),
      ...earPts.map(([r, y]) => new THREE.Vector2(r, y)),
    ];
    const geo = new THREE.LatheGeometry(new THREE.SplineCurve(earSplinePts).getSpacedPoints(20), 26);
    geo.setAttribute('rest', geo.attributes.position.clone());
    return geo;
  }

  private buildWhiskersGeometry(): THREE.BufferGeometry {
    const hw = this.currentContour.headWidth;
    const xBase = 0.38 * mix(1.0, hw, 0.55);
    const whiskerGeos: Array<{ geo: THREE.BufferGeometry }> = [];
    for (const s of [-1, 1] as const) {
      for (let i = 0; i < 3; i++) {
        const tube = new TaperTube3D(8, 4, this.whiskerMat, 12);
        const y0 = -0.085 - i * 0.048;
        const x0 = s * xBase;
        const z0 = this.surfaceZ(x0, y0) + 0.012;
        const a = new THREE.Vector3(x0, y0, z0);
        const c = new THREE.Vector3(s * (xBase + 0.10), y0 - 0.008 - i * 0.006, z0 - 0.03);
        const b = new THREE.Vector3(s * (xBase + 0.20), y0 - 0.022 - i * 0.016, z0 - 0.09);
        tube.update(
          (t, out) => {
            const u = 1 - t;
            out.set(
              u * u * a.x + 2 * u * t * c.x + t * t * b.x,
              u * u * a.y + 2 * u * t * c.y + t * t * b.y,
              u * u * a.z + 2 * u * t * c.z + t * t * b.z,
            );
          },
          (t) => 0.0042 * (1 - 0.35 * t),
        );
        whiskerGeos.push({ geo: tube.mesh.geometry });
      }
    }
    const merged = mergeStaticGeometries(whiskerGeos);
    for (const w of whiskerGeos) w.geo.dispose();
    return merged;
  }

  private applyContourGeometry(skin: CatSkinConfig): void {
    const contour = resolveCatContour(skin);
    this.currentContour = contour;
    this.tailFluffy = Boolean(skin.tailFluffy);

    const key = [
      contour.faceShape,
      contour.headWidth.toFixed(3),
      contour.jawSquareness.toFixed(3),
      contour.earShape,
      contour.earScale.toFixed(3),
      contour.bodyChubbiness.toFixed(3),
    ].join('|');
    if (key === this.lastContourKey) return;
    this.lastContourKey = key;

    const hw = contour.headWidth;
    const jawSq = contour.jawSquareness;
    const chubby = contour.bodyChubbiness;
    const isFox = contour.faceShape === 'fox';
    const isWide = contour.faceShape === 'wide';
    const isOval = contour.faceShape === 'oval';

    const ctrlPts: Array<[number, number]> = [
      [0.0, 0.0],
      [0.46 * mix(1, chubby, 0.65), 0.006],
      [0.60 * chubby, 0.06],
      [0.74 * chubby, 0.19],
      [0.80 * chubby, 0.43],
      [0.76 * chubby, 0.67],
      [0.68 * chubby, 0.91],
      [0.60 * mix(chubby, hw, 0.25), 1.12],
      [0.57 * mix(chubby, hw, 0.55) * (1 + jawSq * 0.06 - (isFox ? 0.08 : 0)), 1.32],
      [0.65 * hw * (isFox ? 0.90 : isWide ? 1.04 : 1.0) * (1 + jawSq * 0.05), 1.50],
      [0.61 * hw * (1 + jawSq * 0.08) * (isOval ? 0.96 : 1.0), 1.69],
      [0.52 * hw * (1 + jawSq * 0.18) * (isOval ? 0.95 : 1.0), 1.87],
      [0.34 * hw * (1 + jawSq * 0.38), 1.948 - jawSq * 0.018 + (isOval ? 0.025 : 0)],
      [0.0, BODY_H - jawSq * 0.022 + (isOval ? 0.04 : 0)],
    ];

    const bodyCurve = new THREE.CatmullRomCurve3(
      ctrlPts.map(([r, y]) => new THREE.Vector3(r, y, 0)),
      false,
      'centripetal',
    );
    this.outlineSamplePts = bodyCurve.getSpacedPoints(360);
    const profile = bodyCurve
      .getSpacedPoints(48)
      .map((q) => new THREE.Vector2(Math.max(0, q.x), q.y));
    profile[0].x = 0;
    profile[profile.length - 1].x = 0;

    const nextBodyGeo = new THREE.LatheGeometry(profile, 56);
    const bPos = nextBodyGeo.attributes.position;
    for (let i = 0; i < bPos.count; i++) {
      let x = bPos.getX(i);
      const y = bPos.getY(i);
      let z = bPos.getZ(i);
      if (jawSq > 0.02) {
        const headMask = smoothstep(1.24, 1.46, y) * (1 - smoothstep(1.90, 1.97, y));
        const sq = jawSq * headMask;
        if (sq > 0.005) {
          const r = Math.hypot(x, z);
          if (r > 1e-5) {
            const cx = Math.abs(x / r);
            const cz = Math.abs(z / r);
            const n = mix(2.0, 4.4, sq);
            const k = 1 / Math.pow(Math.pow(cx, n) + Math.pow(cz, n), 1 / n);
            x *= mix(1.0, k, 0.85);
            z *= mix(1.0, k, 0.72);
          }
        }
      }
      bPos.setXYZ(i, x, y, z * Z_SCALE);
    }
    nextBodyGeo.computeVertexNormals();
    nextBodyGeo.setAttribute('rest', nextBodyGeo.attributes.position.clone());
    const oldBodyGeo = this.bodyGeo;
    this.bodyGeo = nextBodyGeo;
    this.bodyMesh.geometry = nextBodyGeo;
    oldBodyGeo.dispose();

    // Update 3D ear geometry & mount offsets so ears sit proudly ON TOP of flat/wide/square crowns
    const nextEarGeo = this.buildEarGeometry(contour.earShape);
    const oldEarGeo = this.earGeo;
    this.earGeo = nextEarGeo;
    this.earMountX =
      0.295 * mix(1.0, hw, 0.78) +
      jawSq * 0.075 +
      (contour.earShape === 'round' ? 0.05 : 0);
    this.earMountY =
      0.255 +
      jawSq * 0.105 +
      (contour.earShape === 'round'
        ? 0.068
        : contour.earShape === 'small'
          ? 0.065
          : 0) +
      (isOval ? 0.028 : 0);
    this.earBaseTilt =
      contour.earShape === 'wide'
        ? 0.24
        : contour.earShape === 'round'
          ? 0.30
          : contour.earShape === 'small'
            ? 0.14
            : 0.06;
    this.earBaseScale = contour.earScale;
    for (const e of this.ears) {
      e.mesh.geometry = nextEarGeo;
      e.tilt = this.earBaseTilt;
      e.group.scale.set(this.earBaseScale, this.earBaseScale * 1.04, this.earBaseScale);
    }
    oldEarGeo.dispose();

    // Re-conform curved eyes, blush, closed arcs, squint slits, nose, mouth & whiskers onto the new face surface
    for (const e of this.eyes) {
      const lx = e.s * 0.232;
      const ly = 0.105;
      const oldEye = e.mesh.geometry;
      e.mesh.geometry = this.makeCurvedFacePatchGeo(lx, ly, EYE_MAX_RX, EYE_MAX_RY, 0.024, 20);
      oldEye.dispose();

      const oldBlush = e.blush.geometry;
      e.blush.geometry = this.makeCurvedFacePatchGeo(
        lx + e.s * (0.06 * hw),
        ly - 0.155,
        0.10,
        0.056,
        0.016,
        8,
      );
      oldBlush.dispose();

      e.closedArcTube.update(
        (t, out) => {
          const x = lx + mix(-0.132, 0.132, t);
          const y = ly - 0.042 * Math.sin(t * Math.PI);
          out.set(x, y, this.surfaceZ(x, y) + 0.028);
        },
        (t) => 0.012 + 0.005 * Math.sin(t * Math.PI),
      );

      e.squintSlitTube.update(
        (t, out) => {
          const x = lx + mix(-0.132, 0.132, t);
          const y = ly - 0.012 * Math.sin(t * Math.PI) - e.s * (t - 0.5) * 0.016;
          out.set(x, y, this.surfaceZ(x, y) + 0.028);
        },
        (t) => 0.011 + 0.004 * Math.sin(t * Math.PI),
      );
    }

    const NY = -0.042;
    this.noseMesh.position.set(0, NY, this.surfaceZ(0, NY) + 0.024);
    this.mouthTube.update(
      (t, out) => {
        const x = mix(-0.064, 0.064, t);
        const y = NY - 0.032 - 0.020 * Math.sin((Math.abs(x) / 0.064) * Math.PI);
        out.set(x, y, this.surfaceZ(x, y) + 0.024);
      },
      () => 0.0050,
    );

    const oldWhiskers = this.whiskerMesh.geometry;
    this.whiskerMesh.geometry = this.buildWhiskersGeometry();
    oldWhiskers.dispose();
  }

  /** Mathematically exact Z depth on the front face of our Lathe/squircle body at headMount-local (x, y). */
  private surfaceZ(x: number, y: number): number {
    const ly = HEAD_CY + y;
    const R = Math.max(0.05, this.radiusAtY(ly));
    const ux = clamp(x / R, -0.985, 0.985);
    const jawSq = this.currentContour.jawSquareness;
    if (jawSq > 0.02) {
      const headMask = smoothstep(1.24, 1.46, ly) * (1 - smoothstep(1.90, 1.97, ly));
      const sq = jawSq * headMask;
      if (sq > 0.005) {
        const n = mix(2.0, 4.4, sq);
        const uz = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(ux), n)), 1 / n);
        return R * Z_SCALE * uz;
      }
    }
    return R * Z_SCALE * Math.sqrt(Math.max(0, 1 - ux * ux));
  }

  private makeCurvedFacePatchGeo(
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    zOffset: number,
    segs = 16,
  ): THREE.PlaneGeometry {
    const geo = new THREE.PlaneGeometry(2, 2, segs, segs);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const u = pos.getX(i);
      const v = pos.getY(i);
      const x = cx + u * rx;
      const y = cy + v * ry;
      pos.setXYZ(i, x, y, this.surfaceZ(x, y) + zOffset);
    }
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    return geo;
  }

  private spineWeight(y: number): number {
    return smoothstep(0.14, 1.75, y) ** 1.45;
  }

  private sinkWeight(y: number): number {
    return smoothstep(0.18, BODY_H, y);
  }

  private attachLocal(local: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    const w = this.spineWeight(local.y);
    const swell =
      1 +
      this.bend.bellySwell * smoothstep(1.30, 0.65, local.y) * smoothstep(0.0, 0.25, local.y);
    out
      .set(
        local.x * swell + this.bend.x * w,
        local.y * (1 - this.bend.squash * this.sinkWeight(local.y)),
        local.z * swell + this.bend.z * w,
      );
    if (this.switchWalk > 0) {
      const pose = walkSurface(out.x, out.y, out.z, local.y);
      out.set(mix(out.x,pose[0],this.switchWalk),mix(out.y,pose[1],this.switchWalk),mix(out.z,pose[2],this.switchWalk));
    }
    return out.applyMatrix4(this.catRoot.matrixWorld);
  }

  /**
   * Pushes spine bend + rigid head rotation to the GPU CAT_BODY vertex shader (zero CPU loop,
   * zero computeVertexNormals, zero per-frame PCIe vertex upload!).
   */
  private deformCatBody(): void {
    this.furSystem.setBodyDeform(
      this.bend.x,
      this.bend.z,
      this.bend.squash,
      this.bend.bellySwell,
      this.headRot.pitch,
      this.headRot.yaw,
      this.headRot.roll,
    );
  }

  private placeHeadAndCollar(): void {
    const wHead = this.spineWeight(HEAD_CY);
    const sHead = this.sinkWeight(HEAD_CY);
    this.headMount.position.set(
      this.bend.x * wHead,
      HEAD_CY * (1 - this.bend.squash * sHead),
      this.bend.z * wHead,
    );
    if (this.switchWalk > 0) {
      const p = this.headMount.position, standing = walkSurface(p.x,p.y,p.z,HEAD_CY);
      p.lerp(new THREE.Vector3(...standing),this.switchWalk);
    }
    this.headMount.scale.setScalar(mix(1,.88,this.switchWalk));
    this.headMount.rotation.set(this.headRot.pitch, this.headRot.yaw, this.headRot.roll, 'YXZ');

    if (!this.collarGroup.visible) return;
    const y = this.collarY - 0.18 * clamp(this.headRot.pitch + 0.06, 0, 0.45);
    const s = this.radiusAtY(y) / Math.max(0.05, this.collarR);
    this.collarGroup.scale.set(s, 1, s);
    const w = this.spineWeight(y);
    const dw = (this.spineWeight(y + 0.01) - this.spineWeight(y - 0.01)) / 0.02;
    this.collarGroup.position.set(
      this.bend.x * w,
      y * (1 - this.bend.squash * this.sinkWeight(y)),
      this.bend.z * w,
    );
    const tx = clamp(Math.atan(this.bend.z * dw) * 0.45, -0.16, 0.16);
    const tz = clamp(-Math.atan(this.bend.x * dw) * 0.45, -0.16, 0.16);
    this.collarGroup.rotation.set(tx, 0, tz);
    this.bellGroup.rotation.set(-tx, 0, -tz);
  }

  // ---- Public API ----

  public resize(): void {
    const parent = this.canvas.parentElement;
    const w = Math.max(1, parent ? parent.clientWidth : this.canvas.clientWidth || 640);
    const h = Math.max(1, this.canvas.clientHeight || parent?.clientHeight || 420);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.lastCamKey = '';
  }

  public start(): void {
    if (this.disposed || this.rafId !== null || this.idleTimer !== null) return;
    this.lastFrameMs = performance.now();
    this.directRafPrevMs = 0;
    this.isIdlePacing = false;
    this.rafId = requestAnimationFrame(this.renderFrame);
  }

  public stop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.idleTimer !== null) {
      window.clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    this.isIdlePacing = false;
  }

  public setGameActive(active: boolean): void {
    this.gameActive = Boolean(active);
  }

  readonly life = new CatLife();
  private lifePose = this.life.pose(0);
  private knittingProps?: KnittingProps3D;
  private scarfProps?: ScarfKnittingProps3D;
  private readonly tongue = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), new THREE.MeshBasicMaterial({ color: '#ff8799' }));

  features(): Features {
    const r = this.canvas.getBoundingClientRect();
    const project = (v: THREE.Vector3) => {
      v.project(this.camera);
      return { x: r.left + (1 + v.x)*r.width/2, y: r.top + (1-v.y)*r.height/2 };
    };
    const mouth = project(this.headMount.localToWorld(this.yawnGroup.position.clone()));
    const edge = project(this.headMount.localToWorld(new THREE.Vector3(.55, 0, 0)));
    const tail = Array.from({ length: 10 }, (_, i) => project(this.tailCurve.getPoint(.28 + i*.08)));
    return { mouth, radius: Math.hypot(edge.x-mouth.x, edge.y-mouth.y), tail };
  }

  private readonly playToy: PetPlay3D;
  private readonly petPlay = new PetPlay();
  private playPose = this.petPlay.pose(0);
  public setDeskToy(enabled: boolean): void { this.petPlay.enabled = enabled; if (!enabled) this.stopPetPlay(); this.wakeRendering(); }
  public startPetPlay(action: PlayAction): void {
    if (this.privacyMode || this.taskWaiting || holidayReducedMotion?.matches) return;
    this.clearTaskCompletion();this.petGesture.clear();this.petting = false;
    this.triggerWakeDemo();
    this.petPlay.start(action, performance.now());
    this.playPose = this.petPlay.pose(performance.now());
  }
  public stopPetPlay(): void {
    this.petPlay.stop();this.playPose = this.petPlay.pose(performance.now());
    this.catRoot.position.copy(this.homePos);this.playToy.update(this.playPose, this.homePos);
    this.wakeRendering();
  }
  public getPetPlayState() {
    const pose = this.playPose;
    const point = this.playToy.root.position.clone().project(this.camera);
    const rect = this.canvas.getBoundingClientRect();
    return { active: pose.active, toy: this.playToy.root.visible && pose.visible && pose.mode !== 'fly' ? {
      x: rect.left + (1 + point.x) * rect.width / 2, y: rect.top + (1 - point.y) * rect.height / 2,
      radius: Math.max(10, Math.min(rect.width, rect.height) * .035 * this.renderScale),
    } : null };
  }

  public setIdlePreferences(delaySeconds: number, animationsEnabled: boolean): void {
    this.idleDelayMs = delaySeconds * 1000;
    this.idleAnimationsEnabled = animationsEnabled;
  }

  public patHead(direction: number): void {
    if (this.privacyMode) return;
    if (this.acknowledgeWaiting()) return;
    const sleepy = this.asleep || this.sleepAmt > 0.35;
    this.wake();
    this.isCross = false;
    this.annoy = 0;
    this.petGesture.tap(performance.now(), direction, sleepy ? 420 : 0);
    if (!holidayReducedMotion?.matches) holidayRuntime.interact(performance.now());
  }

  public highFive(side: PawSide): void {
    if (this.privacyMode) return;
    if (this.acknowledgeWaiting()) return;
    this.wake();
    this.petGesture.highFive(performance.now(), side);
  }

  public handoverScale(height: number): number {
    // Match the focal length of the upstream 768px capture at distance 8.1.
    return height / 768 * 8.1 / this.camera.position.distanceTo(this.camAnchor);
  }

  public handoverAccessories() {
    return { headphones: this.headsetOn, collar: this.collarId };
  }

  public setSwitchDeskOnly(active: boolean): void {
    this.switchDeskOnly = active;
    this.catRoot.visible = !active;
    this.catLimbs.visible = !active;
    for (const fx of this.fxList) fx.sprite.visible = !active;
    if (!this.isContextLost()) this.renderer.render(this.scene, this.camera);
  }

  public captureSwitchSequence(role: CatSwitchRole, style: CatSwitchStyle = 'grumpy'): HTMLCanvasElement[] {
    try {
      return captureCatSwitchSequence(role, (frame, motion) => this.captureSwitchFrame(frame, motion), style);
    } finally {
      if (!this.isContextLost()) this.renderer.render(this.scene, this.camera);
    }
  }

  public captureSwitchFrame(frame: CatSwitchFrame, motion?: CatSwitchMotion): HTMLCanvasElement | null {
    if (this.isContextLost() || !this.canvas.width || !this.canvas.height) return null;
    const snapshot = document.createElement('canvas');
    const scale = Math.min(1, 480 / Math.max(this.canvas.width, this.canvas.height));
    snapshot.width = Math.round(this.canvas.width * scale);
    snapshot.height = Math.round(this.canvas.height * scale);
    const ctx = snapshot.getContext('2d');
    if (!ctx) return null;

    const hiddenObjects = [this.playToy.root, ...(this.holidayDecor ? [this.holidayDecor.scenery] : []), this.desk.deskGroup, ...this.popups.map((p) => p.sprite), ...this.fxList.map((fx) => fx.sprite)];
    const wasVisible = hiddenObjects.map((object) => object.visible);
    const eyeState = this.eyes.map((eye) => ({
      mesh: eye.mesh.visible, closed: eye.closedArc.visible, squint: eye.squintSlit.visible,
      cross: eye.mat.uniforms.uCross.value,
      pupil: (eye.mat.uniforms.uPupilCenter.value as THREE.Vector2).clone(),
    }));
    const earTilts = this.ears.map((ear) => ear.group.rotation.z);
    const angerVisible = this.angerSprite.visible;
    const angerPosition = this.angerSprite.position.clone();
    const angerScale = this.angerSprite.scale.clone();
    const head = { ...this.headRot };
    const lean = this.bend.x;
    const pivot = new THREE.Group();
    const rootPosition = this.catRoot.position.clone();
    const rootRotation = this.catRoot.rotation.clone();
    const hindState = this.hindPaws.map(paw => ({position:paw.position.clone(), rotation:paw.rotation.clone(), scale:paw.scale.clone()}));
    const limbsPosition = this.catLimbs.position.clone();
    const collarGeometry: {mesh: THREE.Mesh; original: THREE.BufferGeometry}[] = [];
    const reachingPaw = frame === 'reach' ? this.arms.find((arm) => arm.s < 0) : undefined;
    const tailPoints = frame === 'angry' || motion ? this.tailCurve.points.map((point) => point.clone()) : null;
    try {
      for (const object of hiddenObjects) object.visible = false;
      if (motion) {
        // Stand above the planted paws and keep the head upright as the spine leans forward.
        this.switchWalk = motion.walk;
        this.furSystem.setSwitchWalk(motion.walk);
        this.catRoot.rotation.x = 0;
        this.catRoot.position.y = rootPosition.y;
        this.headRot.pitch = mix(-0.04, head.pitch, motion.liveLook) + motion.headPitch;
        this.headRot.yaw = head.yaw * motion.liveLook + motion.headYaw;
        this.headRot.roll = head.roll * motion.liveLook + motion.headRoll;
        this.bend.x = lean * motion.liveLook + motion.lean;
        this.deformCatBody();
        this.placeHeadAndCollar();
        this.catRoot.updateWorldMatrix(true, true);
        // Morph accessories on the same surface as the neck instead of floating a rigid ring ahead of it.
        if (motion.walk > 0 && this.collarGroup.visible) {
          const rootInverse=this.catRoot.matrixWorld.clone().invert();
          const bellCenter=new THREE.Vector3().setFromMatrixPosition(this.bellGroup.matrixWorld).applyMatrix4(rootInverse);
          const bellStanding=walkSurface(bellCenter.x,bellCenter.y,bellCenter.z);
          this.collarGroup.traverse(object=>{
            if (!(object instanceof THREE.Mesh)) return;
            const original=object.geometry;
            collarGeometry.push({mesh:object,original});
            object.geometry=original.clone();
            const toRoot=rootInverse.clone().multiply(object.matrixWorld), fromRoot=toRoot.clone().invert();
            const rigidBell=!!this.bellGroup.getObjectById(object.id);
            const positions=object.geometry.attributes.position, point=new THREE.Vector3();
            for(let i=0;i<positions.count;i++) {
              point.fromBufferAttribute(positions,i).applyMatrix4(toRoot);
              const standing=rigidBell ? [
                bellStanding[0]+(point.x-bellCenter.x)*.88,
                bellStanding[1]+(point.y-bellCenter.y)*.88,
                bellStanding[2]+(point.z-bellCenter.z)*.88,
              ] : walkSurface(point.x,point.y,point.z);
              point.lerp(new THREE.Vector3(...standing),motion.walk).applyMatrix4(fromRoot);
              positions.setXYZ(i,point.x,point.y,point.z);
            }
            positions.needsUpdate=true;object.geometry.computeVertexNormals();object.geometry.computeBoundingSphere();
          });
        }
        for (const arm of this.arms) {
          this.drawArm(arm, 0, 0, false, motion);
        }
        this.drawSwitchHindLegs(motion);
      }
      if (frame !== 'rest' || motion) {
        const angry = frame === 'angry';
        for (const eye of this.eyes) {
          eye.mesh.visible = true;
          eye.closedArc.visible = false;
          eye.squintSlit.visible = false;
          eye.mat.uniforms.uCross.value = motion?.anger ?? (angry ? 1 : 0);
          if (motion) {
            const pupil = eye.mat.uniforms.uPupilCenter.value as THREE.Vector2;
            pupil.set(motion.gazeX * 0.42 + pupil.x * motion.liveLook, pupil.y * motion.liveLook);
          }
        }
        for (const ear of this.ears) {
          ear.group.rotation.z = -ear.s * (ear.tilt + 0.61 * (motion?.anger ?? (angry ? 1 : 0)));
        }
        this.angerSprite.visible = (motion?.anger ?? (angry ? 1 : 0)) > .15;
        if (this.angerSprite.visible) {
          this.headMount.updateWorldMatrix(true, false);
          this.angerSprite.position.set(-0.52, 0.44, 0.18).applyMatrix4(this.headMount.matrixWorld);
          this.angerSprite.scale.setScalar(0.30);
        }
      }
      if (tailPoints) {
        if (motion) this.tailCurve.points.forEach((point, i) => {
          this.attachLocal(this.tailRestPts[i], point);
          const u=i/(this.tailCurve.points.length-1);
          const standing=new THREE.Vector3(this.homePos.x+.10*Math.sin(u*Math.PI),
            this.homePos.y+.86+.62*Math.sin(u*Math.PI*.65), this.homePos.z-.65-.60*u);
          point.lerp(standing,motion.walk).lerp(tailPoints[i],motion.liveLook);
        });
        if (motion) this.tailCurve.points.forEach((point, i) => {
          const tip = i / (this.tailCurve.points.length - 1);
          point.y += motion.walk * (.26 * tip + .12 * Math.sin(tip * Math.PI));
        });
        bendTail(this.tailCurve.points, { elapsedMs: motion?.tailMs ?? 255,
          durationMs: 1800, strength: motion?.tailStrength ?? 0.95, direction: -1 });
        this.drawTail();
      }
      if (reachingPaw) this.drawArm(reachingPaw, 0.49, 0, false);
      if (motion) {
        // Rotate the actual geometry, including the world-space limbs, around the hips.
        pivot.position.copy(this.homePos);
        pivot.position.x += motion.walk * .55;
        pivot.rotation.y = motion.turn;
        this.scene.add(pivot);
        pivot.add(this.catRoot, this.catLimbs);
        this.catRoot.position.sub(this.homePos);
        this.catLimbs.position.sub(this.homePos);
        // The anger mark is world-space; place it after both body turns are applied.
        if (this.angerSprite.visible) {
          this.headMount.updateWorldMatrix(true, false);
          this.angerSprite.position.set(-.52, .44, .18).applyMatrix4(this.headMount.matrixWorld);
        }
      }
      this.renderer.render(this.scene, this.camera);
      ctx.drawImage(this.canvas, 0, 0, snapshot.width, snapshot.height);
      return snapshot;
    } finally {
      for (const {mesh,original} of collarGeometry) { mesh.geometry.dispose(); mesh.geometry=original; }
      if (motion) {
        this.scene.add(this.catRoot, this.catLimbs);
        this.catRoot.position.copy(rootPosition);
        this.catRoot.rotation.copy(rootRotation);
        this.switchWalk = 0;
        this.furSystem.setSwitchWalk(0);
        this.hindPaws.forEach((paw, i) => {
          this.catRoot.add(paw);
          paw.position.copy(hindState[i].position); paw.rotation.copy(hindState[i].rotation); paw.scale.copy(hindState[i].scale);
        });
        this.hideSwitchHindLegs();
        this.catLimbs.position.copy(limbsPosition);
        this.scene.remove(pivot);
        // Limb endpoints use matrixWorld; do not retain the previous snapshot's turn.
        this.catRoot.updateWorldMatrix(true, false);
        Object.assign(this.headRot, head);
        this.bend.x = lean;
        this.deformCatBody();
        this.placeHeadAndCollar();
      }
      hiddenObjects.forEach((object, i) => { object.visible = wasVisible[i]; });
      this.eyes.forEach((eye, i) => {
        eye.mesh.visible = eyeState[i].mesh;
        eye.closedArc.visible = eyeState[i].closed;
        eye.squintSlit.visible = eyeState[i].squint;
        eye.mat.uniforms.uCross.value = eyeState[i].cross;
        (eye.mat.uniforms.uPupilCenter.value as THREE.Vector2).copy(eyeState[i].pupil);
      });
      this.ears.forEach((ear, i) => { ear.group.rotation.z = earTilts[i]; });
      this.angerSprite.visible = angerVisible;
      this.angerSprite.position.copy(angerPosition);
      this.angerSprite.scale.copy(angerScale);
      if (tailPoints) {
        this.tailCurve.points.forEach((point, i) => point.copy(tailPoints[i]));
        this.drawTail();
      }
      if (reachingPaw || motion) {
        const pose = this.petGesture.pose(this.lastFrameMs);
        for (const arm of this.arms) {
          const side = arm.s < 0 ? 'left' : 'right';
          this.drawArm(arm, pose.highFive?.side === side ? pose.highFive.amount : 0, pose.recovery, this.isMousing());
        }
      }
      if (!motion) this.renderer.render(this.scene, this.camera);
    }
  }

  public setFpsCap(cap: number): void {
    this.fpsCap = cap === 30 ? 30 : cap === 60 ? 60 : 0;
  }

  public isContextLost(): boolean {
    if (this.disposed) return true;
    try {
      return this.renderer.getContext().isContextLost();
    } catch {
      return true;
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stop();
    this.desk.dispose();
    this.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = mesh.material;
      if (Array.isArray(mat)) {
        for (const m of mat) {
          const anyMat = m as unknown as { map?: THREE.Texture | null };
          anyMat.map?.dispose();
          m.dispose();
        }
      } else if (mat) {
        const anyMat = mat as unknown as { map?: THREE.Texture | null };
        anyMat.map?.dispose();
        mat.dispose();
      }
    });
    this.capGeoStart.dispose();
    this.capGeoEnd.dispose();
    disposeSpriteTexCache();
    this.renderer.dispose();
    try {
      this.renderer.forceContextLoss();
    } catch {
      // Ignore if context already lost
    }
  }

  private readonly renderFrame = (nowMs: number): void => {
    if (this.disposed) return;
    const frameId = this.rafId;
    const workStart = performance.now();

    // Auto-detect native display VSync period during the first few direct rAF frames
    if (this.directRafPrevMs > 0 && this.vsyncSamples < 8) {
      const gap = nowMs - this.directRafPrevMs;
      if (gap >= 3.2 && gap <= 25) {
        this.vsyncMs = this.vsyncSamples === 0 ? gap : Math.min(this.vsyncMs, gap);
        this.vsyncSamples += 1;
      }
    }

    const dt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
    this.lastFrameMs = nowMs;
    this.update(dt);
    this.externalRenderHook?.(dt);
    this.renderer.render(this.scene, this.camera);

    if (this.rafId !== frameId) return;

    const headsetSettling =
      Math.abs(this.sHeadset.v) > 0.02 ||
      Math.abs(this.sHeadset.x - (this.headsetOn ? 1 : 0)) > 0.01;

    // Sleep particles continue drawing at the idle rate.
    const busy = this.life.active || !!this.externalRenderHook || this.playPose.active ||
      this.elapsed - this.lastInput < 3.0 ||
      this.elapsed - this.cursorActiveAt < 2.4 ||
      this.isCross ||
      this.petting || this.idleStretch > 0 || this.idleAct?.kind === 'tail' ||
      this.highFiveActive || this.petArmTuck > 0.02 || this.taskPose.acknowledge > 0 || this.taskPose.lookDown > 0 || this.taskPose.wrist > 0 ||
      this.elapsed < this.curiousUntil ||
      this.popups.length > 0 ||
      this.fxList.some((fx) => fx.kind !== 'z') ||
      (this.sleepAmt > 0.02 && this.sleepAmt < 0.98) ||
      headsetSettling ||
      Math.abs(this.sOrbitAz.v) > 0.05 ||
      Math.abs(this.sOrbitEl.v) > 0.05;

    // Trigger one-time OS working-set trim once deeply asleep to keep idle RAM minimal
    if (this.sleepAmt > 0.96) {
      if (!this.sleepTrimSent) {
        this.sleepTrimSent = true;
        this.onDeepSleep?.();
      }
    } else if (this.sleepAmt < 0.2) {
      this.sleepTrimSent = false;
    }

    // Smart adaptive frame pacing:
    // - Calibrate VSync over first 8 active frames
    // - User Eco 30 FPS or Game Eco Mode: cap cleanly at 30 FPS (cuts GPU/CPU by 2x-8x!)
    // - On 60Hz monitors in normal mode: native direct rAF (0 timer jitter)
    // - On 120-240Hz monitors in normal mode: cap cleanly at 60 FPS (cuts 240Hz GPU/CPU by 4x!)
    // - Idle awake: ~18 FPS (55ms); Deep sleep: ~12 FPS (85ms)
    const eco30 = this.gameActive || this.fpsCap === 30;
    if (busy && (this.vsyncSamples < 8 || (!eco30 && this.vsyncMs >= 13.5))) {
      this.isIdlePacing = false;
      this.directRafPrevMs = nowMs;
      this.rafId = requestAnimationFrame(this.renderFrame);
      return;
    }

    this.directRafPrevMs = 0;
    const workMs = performance.now() - workStart;
    const targetMs = busy
      ? eco30
        ? 33.33
        : 16.67
      : this.sleepAmt > 0.95
        ? 85
        : 55;
    const sleepMs = Math.max(4, Math.round(targetMs - workMs - this.vsyncMs * 0.35));

    this.rafId = null;
    this.isIdlePacing = !busy;
    this.idleTimer = window.setTimeout(() => {
      this.idleTimer = null;
      this.isIdlePacing = false;
      this.rafId = requestAnimationFrame(this.renderFrame);
    }, sleepMs);
  };

  public setCatSkin(skin: CatSkinConfig): void {
    this.currentSkin = skin;
    this.applyContourGeometry(skin);
    const p = resolveFurPalette3D(skin, this.renderStyle);
    this.currentPalette = p;
    this.furSystem.applyPalette(p, skin.spots || []);
    this.desk.setAccentColors(p.accent, p.accentRight);
    this.desk.setStyle(this.renderStyle);

    this.toeMat.color.set(p.toe);
    this.whiskerMat.color.set(p.whisker);
    this.whiskerMat.opacity = p.whiskerOpacity;
    this.blushMat.color.set(p.blush || '#f4889e');
    this.lidArcMat.color.set(p.lid);
    this.squintMat.color.set(p.squintLine);
    this.tuckLineMat.color.set(p.isDarkFur ? '#b2b8c4' : '#7b6e64');
    this.tuckLineMat.opacity = p.isDarkFur ? 0.36 : 0.24;

    this.faceGroup.visible = Boolean(p.nose);
    if (p.nose) this.noseMat.color.set(p.nose);
    if (p.mouth) this.mouthMat.color.set(p.mouth);

    const lashCol = p.isDarkFur ? '#0b0c10' : p.lid;
    for (const e of this.eyes) {
      (e.mat.uniforms.uEyeTop.value as THREE.Color).set(p.eyeTop);
      (e.mat.uniforms.uEyeBottom.value as THREE.Color).set(p.eyeBottom);
      (e.mat.uniforms.uPupilCol.value as THREE.Color).set(p.pupil);
      (e.mat.uniforms.uLashCol.value as THREE.Color).set(lashCol);
      e.mat.uniforms.uRestSquint.value = this.currentContour.eyeSquint;
      e.mat.uniforms.uIs3D.value = this.renderStyle === '3d' ? 1.0 : 0.0;
      e.mat.uniforms.uLimbalAmt.value = p.isDarkFur ? 0.22 : 0.56;
    }
  }

  public setRenderStyle(style: RenderStyle3D): void {
    this.renderStyle = style;
    const is3d = style === '3d' ? 1 : 0;
    for (const m of this.headsetShaderMats) {
      m.uniforms.uIs3D.value = is3d;
    }
    if (this.currentSkin) {
      this.setCatSkin(this.currentSkin);
    }
  }

  public setCollar(id: CollarColorId): void {
    this.collarId = id;
    if (id === 'none') {
      this.collarGroup.visible = false;
    } else {
      this.collarGroup.visible = true;
      this.collarMat.color.set(COLLAR_COLORS[id]);
      this.placeHeadAndCollar();
    }
  }

  public setHeadphones(active: boolean): void {
    const next = Boolean(active);
    if (next !== this.headsetOn) {
      this.headsetOn = next;
      if (next) {
        this.sHeadset.kick(1.8);
      }
      this.wakeRendering();
    }
  }

  public setKeyboardConfig(layout: KeyboardLayoutId, orient: KeyboardOrientation): void {
    this.desk.rebuildBoard(layout, orient);
    this.paws.L.keyId = null;
    this.paws.R.keyId = null;
    this.tailTap.keyId = null;
  }

  public setTailKeyConfig(mode: TailKeyMode, keyIds: readonly string[]): void {
    this.tailKeyMode =
      mode === 'custom' || mode === 'edge' || mode === 'off' ? mode : 'smart';
    this.tailKeyIdSet = new Set(
      (Array.isArray(keyIds) ? keyIds : []).map((id) => String(id).trim().toLowerCase()).filter(Boolean),
    );
    if (this.tailKeyMode === 'off') {
      this.tailTap.down = false;
      this.tailTap.keyId = null;
    }
  }

  public setRenderScale(scale: number): void {
    this.renderScale = clamp(scale, 0.2, 2.0);
  }

  public onPrivacyTyping(): void {
    if (this.privacyMode) {
      this.sSquash.kick(0.22);
      this.wakeRendering();
    }
  }

  public getSleepStatus(): { asleep: boolean; sleepAmt: number; idleSec: number; sleepAfterSec: number } {
    return {
      asleep: this.asleep,
      sleepAmt: this.sleepAmt,
      idleSec: Math.max(0, this.idleDelayMs === undefined
        ? this.elapsed - this.lastInput
        : (performance.now() - this.lastInputAtMs) / 1000),
      sleepAfterSec: this.idleDelayMs === undefined ? (this.embedded ? 18 : 28) : this.idleDelayMs / 1000,
    };
  }

  public setPrivacyMode(active: boolean): void {
    if (active) this.stopPetPlay();
    this.privacyMode = active;
    if (active) {
      this.desk.releaseAllKeys();
      this.paws.L.down = false;
      this.paws.R.down = false;
      this.tailTap.down = false;
      this.isCross = false;
      this.curiousUntil = -100;
    }
  }

  public addOrbitDelta(dAzDeg: number, dElDeg: number): void {
    this.orbitAzimuthTarget = clamp(this.orbitAzimuthTarget + dAzDeg, -165, 165);
    this.orbitElevTarget = clamp(this.orbitElevTarget + dElDeg, 6, 58);
    this.wakeRendering();
  }

  public resetOrbit(): void {
    this.orbitAzimuthTarget = 0;
    this.orbitElevTarget = 24.5;
    this.wakeRendering();
  }

  public triggerCuriousDemo(durSec = 3.6): void {
    this.wake('gentle');
    this.wakeAt = -100;
    this.isCross = false;
    this.annoy = 0;
    this.curiousUntil = this.elapsed + durSec;
    this.sCurious.kick(2.4);
    this.sEars.kick(2.2);
  }

  public triggerCrossDemo(): void {
    this.wake('gentle');
    this.wakeAt = -100;
    this.curiousUntil = -100;
    this.annoy = 0.96;
    this.lastPoke = this.elapsed;
    this.isCross = true;
    this.crossSince = this.elapsed;
    this.crossHuffDir = this.cursorNdc.x >= 0 ? -1 : 1;
    this.thumpPhase = 0;
  }

  public triggerSleepDemo(): void {
    this.isCross = false;
    this.annoy = 0;
    this.curiousUntil = -100;
    this.idleAct = null;
    this.asleep = true;
    this.lastInput = this.elapsed - 90;
    this.nextZ = this.elapsed + 0.45;
  }

  public triggerTailPatDemo(): void {
    this.wake('gentle');
    this.wakeAt = -100;
    this.isCross = false;
    const targetId = this.desk.getKeyById('enter') ? 'enter' : 'space';
    this.triggerTailKey(targetId, targetId === 'enter' ? 'Enter' : 'Space');
    window.setTimeout(() => {
      if (this.tailTap.keyId === targetId) this.tailTap.down = false;
    }, 180);
  }

  public triggerHappyDemo(durSec = 2.6): void {
    this.wake('gentle');
    this.wakeAt = -100;
    this.isCross = false;
    this.annoy = 0;
    this.curiousUntil = -100;
    this.petting = true;
    this.petUntil = Math.max(this.petUntil, this.elapsed + durSec);
    this.sSquash.kick(0.32);
    this.wakeRendering();
  }

  private readonly taskMotion = new TaskMotion();
  private readonly taskFinish = new TaskFinish();
  private taskWorking = false;
  private taskWaiting = false;
  private petArmTuck = 0;
  private taskPose = this.taskMotion.pose(0);

  public setTaskWorking(active: boolean): void {
    if (active && !this.taskWorking) this.stopPetPlay();
    if (active) this.setTaskWaiting(false);
    if (active === this.taskWorking) return;
    this.taskWorking = active;
    this.taskMotion.setWorking(active, performance.now());
    if (active) {
      this.idleAct = null;
      this.triggerWakeDemo();
    }
  }

  public setTaskWaiting(active: boolean): void {
    if (active) this.stopPetPlay();
    if (active === this.taskWaiting) return;
    if (active) this.setTaskWorking(false);
    this.taskWaiting = active;
    this.taskMotion.setWaiting(active, performance.now());
    if (active) {
      this.idleAct = null;
      this.curiousUntil = -10000;
      this.triggerWakeDemo();
    }
  }

  private acknowledgeWaiting(): boolean {
    if (!this.taskMotion.acknowledgeWaiting(performance.now())) return false;
    this.triggerWakeDemo();
    return true;
  }

  public shouldPauseAutoTyping(): boolean {
    const pose = this.petGesture.pose(performance.now());
    if (this.playPose.active || this.life.active || this.externalRenderHook) return true;
    return this.petting || pose.tap > 0 || pose.contentment > 0.01 || Math.abs(pose.lean) > 0.01 || pose.highFive !== null ||
      this.taskPose.wrist > 0 || this.taskPose.settle > 0 || this.holidayHug > .01;
  }

  public pauseTaskMotion(): void {
    this.petPlay.userActivity(performance.now());
    this.clearTaskCompletion();
    this.taskMotion.pause(performance.now());
  }

  public triggerTaskInterrupted(): void {
    if (this.privacyMode) return;
    this.setTaskWorking(false);
    this.setTaskWaiting(false);
    this.clearTaskCompletion();
    this.triggerWakeDemo();
    this.taskMotion.interrupt(performance.now());
  }

  public triggerTaskCompletion(tired: boolean, invite: boolean, style: TaskFinishStyle = tired ? 'tired' : 'nod'): boolean {
    if (this.privacyMode) return false;
    if (!holidayReducedMotion?.matches) this.taskFinish.start(style, performance.now());
    invite = invite && !holidayReducedMotion?.matches;
    tired = tired && !holidayReducedMotion?.matches;
    if (tired) {
      this.triggerWakeDemo();
      this.idleAct = null;
      this.curiousUntil = -100;
      this.petting = false;
      this.taskFatigueAt = performance.now();
    } else {
      this.triggerWakeDemo();
      this.idleAct = null;
    }
    if (invite) {
      this.petGesture.inviteHighFive(performance.now(), 'right', tired ? TASK_FATIGUE_MS : style === 'stretch' ? 2800 : 0);
    }
    return invite;
  }

  public clearTaskCompletion(): void {
    this.taskFinish.clear();
    this.taskFatigueAt = -Infinity;
    this.petGesture.clearHighFiveInvitation();
  }

  public triggerTaskRecovery(): void {
    this.triggerWakeDemo();
    this.petGesture.recoverTask(performance.now());
  }

  public triggerWakeDemo(): void {
    this.wake('gentle');
    this.wakeAt = -100;
    this.isCross = false;
    this.annoy = 0;
    this.wakeRendering();
  }

  public onKeyDown(vk: number, repeat = false): void {
    this.petPlay.stop();
    if (this.privacyMode) {
      if (!repeat) {
        this.sSquash.kick(0.25);
        this.wakeRendering();
      }
      return;
    }
    const k = this.desk.resolveKey(vk);
    if (!k) return;
    if (!repeat) this.strokes.push(this.elapsed);
    this.wake(!repeat && isWakeBurst(this.strokes, 0.27) ? 'abrupt' : 'gentle');
    if (repeat) return;

    this.lastKey = this.elapsed;
    const burst = this.strokes.filter((s) => this.elapsed - s < 0.18).length;
    if (burst >= 4) {
      this.pokeAnnoy(0.32);
    }

    const useTail =
      this.tailKeyMode === 'custom'
        ? this.tailKeyIdSet.has(k.spec.id)
        : !this.isCross &&
          this.tailKeyMode !== 'off' &&
          (this.desk.isRightEdgeTailKey(k.spec.id) ||
            (this.tailKeyMode === 'smart' && (k.spec.id === 'space' || k.spec.id === 'enter')));
    if (useTail) {
      this.triggerTailKey(k.spec.id, k.spec.bubble || k.spec.label || k.spec.id);
      return;
    }

    const mousingNow = this.isMousing();
    const isLeftSideScreen = k.x < 0.05;
    const pawKey: 'L' | 'R' = mousingNow ? 'R' : isLeftSideScreen ? 'L' : 'R';
    const paw = this.paws[pawKey];
    paw.from.copy(paw.pos);
    paw.keyId = k.spec.id;
    paw.t0 = this.elapsed;
    paw.lastActive = this.elapsed;
    const keyWorld = this.desk.keyTopWorld(k.spec.id, this.tmpV1);
    paw.dur = clamp(paw.pos.distanceTo(keyWorld) * 0.085, 0.048, 0.095);
    paw.down = true;
    this.desk.setKeyDown(k.spec.id, true);

    this.sSquash.kick(0.32);
    this.sPitch.kick(0.75);
    if (this.showKeyBubbles) {
      this.spawnKeyPopup(k.spec.id, k.spec.bubble || k.spec.label || k.spec.id, paw.side);
    }
  }

  public onKeyUp(vk: number): void {
    const k = this.desk.resolveKey(vk);
    if (!k) return;
    if (this.tailTap.keyId === k.spec.id) {
      this.tailTap.down = false;
    }
    this.desk.setKeyDown(k.spec.id, false);
    if (this.paws.L.keyId === k.spec.id) this.paws.L.down = false;
    if (this.paws.R.keyId === k.spec.id) this.paws.R.down = false;
    for (const p of this.popups) {
      if (p.keyId === k.spec.id && p.upAt === null) p.upAt = this.elapsed;
    }
  }

  public onGlobalMouseMove(nx: number, ny: number): void {
    const moveDelta = Math.hypot(nx - this.lastMouseNX, ny - this.lastMouseNY);
    // Ignore 0px synthetic repeats & tiny optical-sensor desk vibration so sleep countdown never falsely resets!
    const jitterThreshold = this.asleep || this.sleepAmt > 0.35 ? 0.006 : 0.0028;
    if (moveDelta < jitterThreshold) {
      return;
    }

    this.lastMouseNX = nx;
    this.lastMouseNY = ny;

    const typingNow = this.elapsed - this.lastKey < 0.5 || this.paws.L.down || this.paws.R.down;
    if (typingNow && moveDelta < 0.015) {
      return;
    }

    this.life.pointerMoved();
    this.wake(this.asleep ? 'abrupt' : 'gentle');
    const gap = this.elapsed - this.lastSampleT;
    if (this.lastSampleX !== null && this.lastSampleY !== null && gap > 0 && gap <= 0.14) {
      const dist = Math.hypot(nx - this.lastSampleX, ny - this.lastSampleY);
      if (dist > 0.0015 && dist < 0.45) {
        this.pointerSamples.push({ t: this.elapsed, dist });
      }
    }
    this.lastSampleX = nx;
    this.lastSampleY = ny;
    this.lastSampleT = this.elapsed;

    this.desk.setMouseNormalized(clamp(nx, 0, 1), clamp(ny, 0, 1));
    this.lastMouse = this.elapsed;
    this.paws.L.lastActive = this.elapsed;
  }

  public onWindowCursor(relX: number, relY: number, overCat: boolean): void {
    const dx = relX - this.lastCursorRelX;
    const delta = Math.hypot(dx, relY - this.lastCursorRelY);
    this.lastCursorRelX = relX;
    this.lastCursorRelY = relY;
    if (delta > 0.0015) {
      this.cursorNdc.set(clamp(relX * 2 - 1, -1.6, 1.6), clamp(1 - relY * 2, -1.4, 1.4));
      this.cursorActiveAt = this.elapsed;
      this.wakeRendering();
    }
    if (overCat && !this.asleep && this.sleepAmt < 0.35 && !this.leftMouseDown && !this.rightMouseDown && delta > 0.006) {
      this.petting = true;
      this.petUntil = this.elapsed + 0.36;
      this.petX = clamp(this.cursorNdc.x * 2.0, -1, 1);
      if (this.idleDelayMs !== undefined && !this.privacyMode) {
        this.petGesture.stroke(performance.now(), dx * 36);
        const now = performance.now();
        if (this.petGesture.pose(now).contentment > .15) this.life.pat(now);
      }
      this.wake();
      this.isCross = false;
      this.annoy = 0;
    }
  }

  public onMouseDown(btn: string): void {
    this.petPlay.stop();
    this.wake();
    this.lastMouse = this.elapsed;
    this.paws.L.lastActive = this.elapsed;
    if (btn === 'left') this.leftMouseDown = true;
    if (btn === 'right') this.rightMouseDown = true;
    if (btn === 'middle') this.desk.pulseScrollWheel();
    this.sSquash.kick(0.24);
  }

  public onMouseUp(btn: string): void {
    if (btn === 'left') this.leftMouseDown = false;
    if (btn === 'right') this.rightMouseDown = false;
  }

  public onMouseWheel(): void {
    this.wake();
    this.lastMouse = this.elapsed;
    this.paws.L.lastActive = this.elapsed;
    this.desk.pulseScrollWheel();
  }

  public getNotificationAnchor(): { x: number; y: number } | null {
    // The camera fit is established on the first rendered update, and again after resize.
    if (!this.lastCamKey) return null;
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    this.headMount.updateWorldMatrix(true, true);
    this.camera.updateMatrixWorld();
    const center = new THREE.Vector3().setFromMatrixPosition(this.headMount.matrixWorld).project(this.camera);
    let top = Infinity;
    for (const ear of this.ears) {
      const geometry = ear.mesh.geometry;
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      const box = geometry.boundingBox!;
      for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
        const point = new THREE.Vector3(x, y, z).applyMatrix4(ear.mesh.matrixWorld).project(this.camera);
        top = Math.min(top, rect.top + (1 - point.y) * rect.height / 2);
      }
    }
    for (const accessory of this.holidayDecor?.headwear ?? []) {
      if (!accessory.visible) continue;
      const box = new THREE.Box3().setFromObject(accessory);
      for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
        const point = new THREE.Vector3(x, y, z).project(this.camera);
        top = Math.min(top, rect.top + (1 - point.y) * rect.height / 2);
      }
    }
    return { x: rect.left + (1 + center.x) * rect.width / 2, y: top };
  }

  public pawTapSide(clientX: number, clientY: number): PawSide | null {
    if (this.privacyMode) return null;
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) return null;
    const [left, right] = this.arms;
    if (!left || !right) return null;
    const projectPaw = (paw: THREE.Object3D) => {
      const point = paw.position.clone().project(this.camera);
      return { x: rect.left + (1 + point.x) * rect.width / 2, y: rect.top + (1 - point.y) * rect.height / 2 };
    };
    return pawSideAt({ x: clientX, y: clientY }, projectPaw(left.paw), projectPaw(right.paw),
      Math.min(rect.width, rect.height) * 0.032 * this.renderScale);
  }

  public headPatDirection(clientX: number, clientY: number): number | null {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) return null;
    const x = 2 * (clientX - rect.left) / rect.width - 1;
    const y = 1 - 2 * (clientY - rect.top) / rect.height;
    this.raycaster.setFromCamera(new THREE.Vector2(x, y), this.camera);
    const [hit] = this.raycaster.intersectObjects(this.petMeshes, false);
    if (!hit || hit.point.y < 1.15) return null;
    return Math.sign(hit.point.x || 1) * clamp(Math.abs(hit.point.x) * 3, 0.35, 1);
  }

  public onPointerMove(
    clientX: number,
    clientY: number,
    insideCanvas: boolean,
    allowPetting: boolean,
  ): boolean {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) return false;

    const nx = (clientX - rect.left) / rect.width;
    const ny = (clientY - rect.top) / rect.height;
    this.cursorNdc.set(nx * 2 - 1, -(ny * 2 - 1));
    this.cursorActiveAt = this.elapsed;
    this.wakeRendering();

    const sx = clientX / 1440;
    const sy = clientY / 1440;
    const gap = this.elapsed - this.lastSampleT;
    if (this.lastSampleX !== null && this.lastSampleY !== null && gap > 0 && gap <= 0.14) {
      const dist = Math.hypot(sx - this.lastSampleX, sy - this.lastSampleY);
      if (dist > 0.0015 && dist < 0.45) {
        this.pointerSamples.push({ t: this.elapsed, dist });
      }
    }
    this.lastSampleX = sx;
    this.lastSampleY = sy;
    this.lastSampleT = this.elapsed;

    if (insideCanvas) {
      this.desk.setMouseNormalized(clamp(nx, 0, 1), clamp(ny, 0, 1));
      if (this.elapsed - this.lastKey > 0.45) {
        this.lastMouse = this.elapsed;
        this.paws.L.lastActive = this.elapsed;
      }
    }

    let overHead = false;
    if (insideCanvas && allowPetting && !this.leftMouseDown && !this.rightMouseDown) {
      this.raycaster.setFromCamera(this.cursorNdc, this.camera);
      const hits = this.raycaster.intersectObjects(this.petMeshes, false);
      overHead = hits.length > 0 && hits[0].point.y >= 1.15;
      if (overHead) {
        this.petting = true;
        this.petUntil = this.elapsed + 0.30;
        this.petX = clamp(this.cursorNdc.x * 2.5, -1, 1);
        this.wake('gentle');
        this.wakeAt = -100;
        this.isCross = false;
        this.annoy = 0;
      }
    }
    return overHead;
  }

  public getStateSummary(): {
    mood: string;
    orbitAz: number;
    orbitEl: number;
    collar: CollarColorId;
    style: RenderStyle3D;
  } {
    const mood = this.privacyMode
      ? '隐私防偷窥'
      : this.sleepAmt > 0.5
        ? '打瞌睡 Zzz'
        : this.isCross
          ? '生气飞机耳 💢'
          : this.elapsed < this.curiousUntil
            ? '好奇大圆瞳 ✨'
            : this.petting
              ? '被摸头呼噜中 💛'
              : '原版黑猫 3D 态';
    return {
      mood,
      orbitAz: Math.round(this.orbitAzimuthTarget),
      orbitEl: Math.round(this.orbitElevTarget),
      collar: this.collarId,
      style: this.renderStyle,
    };
  }

  // ---- Internal helpers ----

  private wakeRendering(): void {
    // Only interrupt idle/sleep timers so active 60 FPS / 30 FPS pacing is never defeated by high-Hz mouse storms!
    if (this.idleTimer === null || !this.isIdlePacing) return;
    window.clearTimeout(this.idleTimer);
    this.idleTimer = null;
    this.isIdlePacing = false;
    this.rafId = requestAnimationFrame(this.renderFrame);
  }

  private wake(mode: 'gentle' | 'abrupt' = 'gentle'): void {
    const t = this.elapsed;
    const wasAsleep = this.asleep;
    const recentlyWoken = wasAsleep || this.sleepAmt >= 0.45 || t - this.wakeAt < 1.2;
    this.lastInput = t;
    this.lastInputAtMs = performance.now();
    this.wakeRendering();
    if (wasAsleep) {
      this.asleep = false;
      this.wakeAt = t;
      this.sSquash.kick(mode === 'abrupt' ? -1.1 : -0.20);
    }
    if (mode === 'abrupt' && recentlyWoken && !this.privacyMode && !this.petting && !this.isCross) {
      // Grumpy wake-up ("起床气"): ~3.2s airplane ears + 3-beat tail desk-thump when rudely jolted from sleep!
      this.isCross = true;
      this.crossSince = t;
      this.crossHuffDir = this.cursorNdc.x >= 0 ? -1 : 1;
      this.thumpPhase = 0;
      this.curiousUntil = -100;
      this.idleAct = null;
      this.annoy = Math.max(this.annoy, 0.44);
      this.lastPoke = t - 1.2;
      this.wakeAt = -100;
    }
  }

  private isMousing(): boolean {
    return (
      !this.privacyMode &&
      !this.asleep &&
      (this.leftMouseDown || this.rightMouseDown || this.elapsed - this.lastMouse < 1.35)
    );
  }

  private pokeAnnoy(amount: number): void {
    this.annoy = Math.min(1, this.annoy + amount);
    this.lastPoke = this.elapsed;
  }

  private triggerTailKey(keyId: string, bubbleLabel: string): void {
    this.tailTap.keyId = keyId;
    this.tailTap.from = this.tailTap.reach;
    this.tailTap.t0 = this.elapsed;
    this.tailTap.dur = 0.135;
    this.tailTap.down = true;
    this.tailTap.landAt = this.elapsed;
    this.desk.setKeyDown(keyId, true);
    this.sSquash.kick(0.24);
    if (this.showKeyBubbles) {
      this.spawnKeyPopup(keyId, bubbleLabel, 1);
    }
    window.setTimeout(() => {
      if (!this.tailTap.down) this.desk.setKeyDown(keyId, false);
    }, 170);
  }

  private spawnKeyPopup(keyId: string, label: string, side: -1 | 1): void {
    const clean = label.length > 6 ? label.slice(0, 6) : label;
    const { tex, aspect } = getPopupTexture(clean);
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
    const sprite = new THREE.Sprite(mat);
    const baseH = 0.25;
    const baseW = baseH * aspect;
    sprite.scale.set(baseW, baseH, 1);
    sprite.renderOrder = 40;
    const kp = this.desk.keyTopWorld(keyId, this.tmpV2);
    sprite.position.set(kp.x, kp.y + 0.14, kp.z);
    this.scene.add(sprite);
    this.popups.push({
      keyId,
      sprite,
      baseW,
      baseH,
      t0: this.elapsed,
      upAt: null,
      side,
    });
    if (this.popups.length > 5) {
      const old = this.popups.shift()!;
      this.scene.remove(old.sprite);
      old.sprite.material.dispose();
    }
  }

  private spawnFx(kind: 'bang' | 'dust' | 'z', pos: THREE.Vector3, vel: THREE.Vector3, size: number, dur: number): void {
    const mat = new THREE.SpriteMaterial({
      map: getFxTexture(kind),
      transparent: true,
      depthTest: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.copy(pos);
    sprite.scale.set(size, size, 1);
    sprite.renderOrder = 44;
    this.scene.add(sprite);
    sprite.visible = !this.switchDeskOnly;
    this.fxList.push({ sprite, kind, vel, t0: this.elapsed, dur, size, baseX: pos.x });
  }

  private spawnSlamFx(): void {
    this.lastSlam = this.elapsed;
    this.sDeskHop.kick(0.70);
    this.sSquash.kick(0.32);
    const impact = this.tailCurve.points[this.tailCurve.points.length - 1];
    this.spawnFx('bang', new THREE.Vector3(impact.x, impact.y + 0.08, impact.z + 0.04), new THREE.Vector3(0, 0.08, 0), 0.34, 0.22);
    for (const side of [-1, 1] as const) {
      this.spawnFx(
        'dust',
        new THREE.Vector3(impact.x + side * 0.07, impact.y + 0.05, impact.z + 0.06),
        new THREE.Vector3(side * 0.45, 0.36, 0.16),
        0.13,
        0.38,
      );
    }
  }

  private tailRadiusAt(u: number) {
    return mix(0.068, 0.044, u) * (this.tailFluffy ? 1.38 : 1) * (1 - 0.12 * Math.sin(u * Math.PI));
  }

  private drawTail(): void {
    this.tailLimb.update(
      (u, out) => this.tailCurve.getPoint(u, out),
      (u) => this.tailRadiusAt(u),
    );
  }

  private hideSwitchHindLegs(): void {
    for (const leg of this.hindLegs) for (const mesh of [leg.fill.mesh, ...leg.caps]) mesh.visible = false;
  }

  private drawSwitchHindLegs(motion: CatSwitchMotion): void {
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const foot = motion.feet[i + 2];
      const seated=this.attachLocal(new THREE.Vector3(side*.56,.065,.34),new THREE.Vector3());
      // Unfold the whole leg with the rising pelvis; avoid a full-size thigh appearing at once.
      const joints = legJoints(true, side, foot.lift, foot.stride)
        .map(p=>new THREE.Vector3(...p).add(this.homePos).lerp(seated,1-motion.walk));
      const end=joints[3];
      const curve=new THREE.CatmullRomCurve3(joints,false,'centripetal');
      const leg=this.hindLegs[i];
      for (const mesh of [leg.fill.mesh,...leg.caps]) mesh.visible=motion.walk>.001;
      leg.update((u,out)=>curve.getPoint(u,out),u=>catLegRadius(true,u) * motion.walk);
      const paw = this.hindPaws[i];
      this.catLimbs.add(paw);
      paw.position.copy(end); paw.rotation.set(0, side * mix(.24, .12, motion.walk), 0);
      paw.scale.set(...HIND_PAW_SCALE);
    }
  }

  private drawArm(
    arm: KuroCatEngine3D['arms'][number],
    five: number,
    recovery: number,
    mousing: boolean,
    switchMotion?: CatSwitchMotion,
  ): void {
    const pawTrack = arm.s < 0 ? this.paws.L : this.paws.R;
    this.attachLocal(arm.shoulderLocal,arm.shoulder);
    arm.hand.copy(pawTrack.pos);
    let walkingCurve: THREE.CatmullRomCurve3 | undefined;
    if (switchMotion) {
      const foot=switchMotion.feet[arm.s<0?0:1];
      const joints=legJoints(false,arm.s,foot.lift,foot.stride).map(p=>new THREE.Vector3(...p).add(this.homePos));
      arm.shoulder.lerp(joints[0],switchMotion.walk);
      this.tmpPawLocal.set(arm.s*.30,.16,.54);
      this.attachLocal(this.tmpPawLocal,arm.hand);
      arm.hand.lerp(joints[3],switchMotion.walk).lerp(pawTrack.pos,switchMotion.deskBlend);
      walkingCurve=new THREE.CatmullRomCurve3(joints,false,'centripetal');
    }
    if (!switchMotion && five === 0 && this.holidayHug > .01 && !pawTrack.down && !this.leftMouseDown && !this.rightMouseDown) {
      this.tmpPawLocal.set(arm.s * .18, .68, .80);
      this.attachLocal(this.tmpPawLocal, this.tmpV2);
      arm.hand.lerp(this.tmpV2, this.holidayHug);
    }
    if (!switchMotion && five === 0 && this.holidayHug <= .01) {
      const lift = (arm.s < 0 ? 'left' : 'right') === this.taskPose.side ? this.taskPose.wrist : 0;
      const blend = Math.max(lift, this.taskPose.settle, this.petArmTuck);
      if (blend > 0) {
        this.tmpPawLocal.set(arm.s * 0.28, 0.18 + lift * 0.24, 0.54);
        this.attachLocal(this.tmpPawLocal, this.tmpV2);
        arm.hand.lerp(this.tmpV2, blend);
      }
    }
    if (!switchMotion && five === 0 && this.playPose.active && this.playPose.mode !== 'tail') {
      if (this.playPose.mode === 'peek') {
        this.tmpPawLocal.set(arm.s * .25, .18, .54);
        this.attachLocal(this.tmpPawLocal, arm.hand);
      } else if (this.playPose.hug > 0 || (this.playPose.x < 0 ? arm.s < 0 : arm.s > 0)) {
        this.tmpV2.set(this.homePos.x + this.playPose.x + arm.s * .10 * this.playPose.hug,
          .13 + this.playPose.lift, this.homePos.z + .73);
        arm.hand.lerp(this.tmpV2, this.playPose.reach);
      }
    }
    if (recovery > 0) {
      const key = arm.s < 0 ? 'f' : 'j';
      const keyTop = this.desk.keyTopWorld(key, this.tmpV1);
      keyTop.y += 0.11;
      arm.hand.lerp(keyTop, recovery * 0.62);
    }
    if (five > 0) {
      // Reach toward the viewer without affecting the keyboard or mouse tracking springs.
      arm.hand.x = mix(arm.hand.x, this.homePos.x + arm.s * 0.48, five);
      arm.hand.y = mix(arm.hand.y, 0.90, five);
      arm.hand.z = mix(arm.hand.z, this.homePos.z + 0.98, five);
    }

    const target = !switchMotion && pawTarget(this.lifePose, arm.s);
    if (target) {
      const point = this.tmpV2.set(target.x, target.y, target.z);
      if (target.face) point.applyMatrix4(this.headMount.matrixWorld);
      else if (this.lifePose.tw.pawActive) point.applyMatrix4(this.catRoot.matrixWorld);
      else point.add(this.homePos);
      arm.hand.lerp(point, target.w);
    }
    const tuck = (switchMotion ? mix(0.7, pawTrack.tuckWeight, switchMotion.deskBlend) : pawTrack.tuckWeight)
      * (1 - Math.max(five, recovery * 0.65));
    const onMouse = arm.s < 0 && mousing;
    const reach = arm.shoulder.distanceTo(arm.hand);
    const lift = mix(0.24, 0.06, clamp((reach - 0.85) / 0.85, 0, 1)) * (1 - tuck * 0.65);

    this.tmpArmOff.set(
      arm.s * (onMouse ? 0.09 : 0.14 * (1 - tuck * 0.85)),
      -0.06 + lift * 0.32,
      mix(0.18, 0.02, tuck),
    );
    arm.c1.copy(arm.shoulder).lerp(arm.hand, 0.36).add(this.tmpArmOff);

    this.tmpArmOff.set(
      arm.s * (onMouse ? 0.05 : 0.05 * (1 - tuck)),
      lift * 0.85,
      mix(0.12, 0.02, tuck),
    );
    arm.c2.copy(arm.shoulder).lerp(arm.hand, 0.72).add(this.tmpArmOff);
    const walking = switchMotion?.walk ?? 0;
    arm.c1.z -= walking * .09;
    arm.c2.z -= walking * .045;

    arm.limb.update(
      (u, out) => {
        const m = 1 - u;
        const m2 = m * m;
        const u2 = u * u;
        out.set(
          m2 * m * arm.shoulder.x + 3 * m2 * u * arm.c1.x + 3 * m * u2 * arm.c2.x + u2 * u * arm.hand.x,
          m2 * m * arm.shoulder.y + 3 * m2 * u * arm.c1.y + 3 * m * u2 * arm.c2.y + u2 * u * arm.hand.y,
          m2 * m * arm.shoulder.z + 3 * m2 * u * arm.c1.z + 3 * m * u2 * arm.c2.z + u2 * u * arm.hand.z,
        );
        if (walkingCurve) out.lerp(walkingCurve.getPoint(u,this.tmpV2),walking);
      },
      // The same limb profile is used at the desk and while walking; only the joints move.
      (u) => catLegRadius(false, u),
    );

    // Soft sculpted plush paw resting cleanly right behind top edge of keyboard when calm
    arm.paw.position.set(arm.hand.x, arm.hand.y - 0.010, arm.hand.z + 0.014);
    arm.paw.scale.set(...FRONT_PAW_SCALE);
    arm.paw.rotation.x = five * 0.9;
    arm.paw.rotation.y = Math.atan2(arm.hand.x - arm.c2.x, Math.max(0.1, arm.hand.z - arm.c2.z)) * 0.42;
  }

  private update(dt: number): void {
    this.elapsed += dt;
    const t = this.elapsed;

    // 1) Camera smooth 360° turntable framing (skip redundant lookAt matrix rebuild when static)
    const az = (this.sOrbitAz.step(this.orbitAzimuthTarget, dt) * Math.PI) / 180;
    const el = (this.sOrbitEl.step(this.orbitElevTarget, dt) * Math.PI) / 180;
    const is108 = this.desk.getLayoutId() === '108';
    const camKey = `${az.toFixed(4)}|${el.toFixed(4)}|${is108 ? 1 : 0}|${this.camera.aspect.toFixed(4)}|${this.renderScale.toFixed(3)}`;
    if (camKey !== this.lastCamKey) {
      this.lastCamKey = camKey;
      const baseDist = is108 ? 9.7 : 8.1;
      const reqHalfW = is108 ? 1.98 : 1.56;
      const tanHalfFov = Math.tan((this.camera.fov * Math.PI) / 360);
      const aspectFitDist = reqHalfW / (tanHalfFov * Math.max(0.55, this.camera.aspect));
      const dist = Math.max(baseDist, aspectFitDist) / Math.max(0.25, this.renderScale);
      this.camera.position.set(
        this.camAnchor.x + Math.sin(az) * Math.cos(el) * dist,
        this.camAnchor.y + Math.sin(el) * dist,
        this.camAnchor.z + Math.cos(az) * Math.cos(el) * dist,
      );
      this.camera.lookAt(this.camAnchor);
    }

    // 2) Emotional state machine
    this.strokes = this.strokes.filter((s) => t - s < 1.0);
    const cps = this.strokes.length;
    this.excite += (Math.min(1, cps / 7.5) - this.excite) * approach(7.5, dt);

    const sleepAfterMs = this.idleDelayMs ?? (this.embedded ? 18_000 : 28_000);
    const idleSec = t - this.lastInput;
    if (this.privacyMode || this.petting || holidayReducedMotion?.matches) this.clearTaskCompletion();
    const finish = this.taskFinish.pose(this.lastFrameMs);
    const fatigueAge = this.lastFrameMs - this.taskFatigueAt;
    const fatigue = taskFatiguePose(fatigueAge);
    const idleDuration = this.idleDelayMs === undefined ? idleSec * 1000 : this.lastFrameMs - this.lastInputAtMs;
    if (this.privacyMode || holidayReducedMotion?.matches) this.petPlay.stop();
    this.petPlay.idle(this.lastFrameMs, idleDuration, !this.life.active && !this.externalRenderHook && this.idleAnimationsEnabled && !this.gameActive && !this.asleep && !this.taskWorking && !this.taskWaiting && !this.privacyMode && !holidayReducedMotion?.matches);
    this.playPose = this.petPlay.pose(this.lastFrameMs);
    const life = this.lifePose = this.life.step(this.lastFrameMs, idleDuration,
      this.idleAnimationsEnabled && !this.asleep && !this.taskWorking && !this.taskWaiting && !this.privacyMode &&
      !this.playPose.active && !this.externalRenderHook && !this.gameActive && !holidayReducedMotion?.matches);
    const tw = life.tw;
    this.catRoot.position.copy(this.homePos);
    this.catRoot.position.x += tw.rootOffsetX;
    this.catRoot.position.y += tw.rootOffsetY - this.playPose.peek * 1.25;
    this.catRoot.rotation.set(tw.rootPitch, tw.rootYaw, tw.rootRoll, 'YXZ');
    this.furSystem.setTorsoStretch(tw.torsoStretchY, tw.torsoRumpLift, tw.torsoSlim, tw.rumpWiggleX);
    this.catShadow.position.y = .003 - tw.torsoStretchY;
    this.catShadow.visible = Math.abs(tw.rootPitch) < .1 && tw.rootOffsetY < .05;
    this.catShadow.scale.setScalar(1 - tw.torsoSlim*.35);
    const slim = 1 - tw.torsoSlim*.72;
    this.catRoot.scale.setScalar(.90 * tw.rootScale);
    this.hindPaws.forEach((paw, i) => {
      paw.position.set(
        (i ? .56 : -.56)*slim + tw.rumpWiggleX*.8,
        .065 + (i ? tw.hindLiftR : tw.hindLiftL) - tw.torsoStretchY*.94,
        .34*slim + (i ? tw.hindStrideR : tw.hindStrideL) - tw.torsoRumpLift*.85,
      );
    });
    this.playToy.update(this.privacyMode || this.life.active || this.externalRenderHook ? { ...this.playPose, visible: false } : this.playPose, this.homePos);
    const canSleep = !this.life.active && !this.externalRenderHook && !this.playPose.active && !finish.active && !this.taskWorking && !this.taskWaiting && !this.privacyMode && !this.petting && fatigueAge >= TASK_FATIGUE_MS;
    const canStretch = this.idleDelayMs !== undefined && this.idleAnimationsEnabled && !this.gameActive;
    const idleMs = this.idleDelayMs === undefined ? idleSec * 1000 : this.lastFrameMs - this.lastInputAtMs;
    const sleep = this.sleepTransition.update(canSleep ? idleMs : 0, sleepAfterMs, canStretch, canSleep && this.asleep);
    this.idleStretch = Math.max(sleep.stretch, finish.stretch);
    if (sleep.asleep && !this.asleep) {
      this.asleep = true;
      this.isCross = false;
      this.idleAct = null;
      this.nextZ = t + 0.9;
    }
    const wantSleep = this.asleep && !this.privacyMode ? 1 : 0;
    const waking = !this.asleep && !this.isCross && t - this.wakeAt < 0.48;
    const wakeMotion = waking ? gentleWakeAmount((t - this.wakeAt) * 1000) : 0;
    this.sleepAmt += (wantSleep - this.sleepAmt) * approach(wantSleep ? 1.5 : waking ? 3.6 : 6.5, dt);
    if (this.sleepAmt < 0.002 && !wantSleep) this.sleepAmt = 0;

    this.privacyClose += ((this.privacyMode ? 1 : 0) - this.privacyClose) * approach(14, dt);

    if (this.petting && t > this.petUntil) {
      this.petting = false;
    }
    const petActive = this.petting && !this.privacyMode && !this.isCross;
    if (this.privacyMode || this.asleep) this.petGesture.clear();
    const petPose = this.petGesture.pose(this.lastFrameMs);
    this.petArmTuck += (petPose.contentment - this.petArmTuck) * approach(9, dt);
    this.highFiveActive = petPose.highFive !== null;
    this.taskPose = this.taskMotion.pose(this.lastFrameMs, this.privacyMode || this.asleep || this.isCross ||
      petActive || petPose.tap > 0 || Math.abs(petPose.lean) > 0.01 || petPose.highFive !== null ||
      fatigueAge < TASK_FATIGUE_MS || Boolean(holidayReducedMotion?.matches));
    const wantSquint = petActive ? 1 : Math.max(petPose.tap, petPose.contentment * 0.85, this.idleStretch * 0.7);
    this.squintAmt += (wantSquint - this.squintAmt) * approach(12, dt);

    // Curious trigger from swift cursor sweep
    this.pointerSamples = this.pointerSamples.filter((s) => t - s.t <= 0.22);
    const pointerSpeed = this.pointerSamples.reduce((a, s) => a + s.dist, 0) / 0.22;
    const canCurious = !this.asleep && !waking && !this.privacyMode && !this.isCross &&
      fatigueAge >= TASK_FATIGUE_MS && t - this.lastKey > 0.9;
    if (canCurious && this.pointerSamples.length >= 4 && pointerSpeed > 0.92) {
      this.curiousUntil = Math.max(this.curiousUntil, t + 2.2);
    }
    const curiousNow = !this.asleep && !this.privacyMode && !this.isCross && t < this.curiousUntil;
    const curious = clamp(this.sCurious.step(curiousNow ? 1 : 0, dt), 0, 1);

    // Grumpy annoyance state
    if (!this.privacyMode && !this.asleep) {
      if (cps > 8.5) {
        this.pokeAnnoy((cps - 8.5) * 0.055 * dt);
      } else if (this.isCross && t - this.lastKey < 0.9 && cps >= 4) {
        this.lastPoke = t;
      }
      if (t - this.lastPoke > 2.2) {
        this.annoy = Math.max(0, this.annoy - 0.15 * dt);
      }
      if (!this.isCross && this.annoy >= 0.62) {
        this.isCross = true;
        this.crossSince = t;
        this.crossHuffDir = this.cursorNdc.x >= 0 ? -1 : 1;
        this.thumpPhase = 0;
        this.curiousUntil = -100;
        this.idleAct = null;
      } else if (this.isCross && this.annoy < 0.26 && t - this.crossSince > 3.2) {
        this.isCross = false;
      }
    } else {
      this.isCross = false;
      this.annoy = Math.max(0, this.annoy - 0.35 * dt);
    }
    const cross = clamp(this.sCross.step(this.isCross ? 1 : 0, dt), 0, 1);

    // Calm idle fidgets
    if (this.idleAct && (this.life.active || this.playPose.active || !this.idleAnimationsEnabled || this.idleStretch > 0 || t > this.idleAct.t0 + this.idleAct.dur)) {
      this.idleAct = null;
    }
    if (
      !this.taskWorking && !this.taskWaiting && this.idleAnimationsEnabled &&
      this.idleStretch === 0 &&
      !this.life.active && !this.playPose.active && !this.idleAct &&
      t >= this.nextIdleAct &&
      idleSec > 2.6 &&
      !this.asleep &&
      !this.privacyMode &&
      !petActive &&
      !this.isCross &&
      !curiousNow
    ) {
      const kinds: IdleAct3D['kind'][] = ['tilt', 'tilt', 'ear', 'slowBlink', 'look', 'tail'];
      const kind = kinds[Math.floor(Math.random() * kinds.length)];
      const durMap: Record<IdleAct3D['kind'], number> = {
        tilt: 1.9,
        ear: 0.46,
        slowBlink: 1.45,
        look: 2.1,
        tail: 1.5,
      };
      this.idleAct = { kind, t0: t, dur: durMap[kind], side: Math.random() < 0.5 ? -1 : 1 };
      this.nextIdleAct = t + 3.8 + Math.random() * 4.5;
    }
    const act = this.idleAct;
    const actU = act ? clamp((t - act.t0) / act.dur, 0, 1) : 0;
    const actEnv = act ? smoothstep(0, 0.25, actU) * (1 - smoothstep(0.7, 1, actU)) : 0;

    // 3) Keyboard & cordless mouse update
    const deskHopY = this.sDeskHop.step(0, dt);
    this.desk.update(dt, this.leftMouseDown, this.rightMouseDown, deskHopY, this.privacyClose);

    // 4) Spine lean, hunch, squash & breathing on continuous one-piece body
    const mousing = this.isMousing();
    const typingActive = t - this.lastKey < 0.65 || this.paws.L.down || this.paws.R.down;
    const striking =
      this.paws.L.down && (!this.paws.R.down || this.paws.L.t0 >= this.paws.R.t0)
        ? this.paws.L
        : this.paws.R.down
          ? this.paws.R
          : null;

    let targetShift = 0;
    if (mousing) targetShift = -0.24;
    else if (striking && striking.keyId) {
      const kt = this.desk.keyTopWorld(striking.keyId, this.tmpV1);
      targetShift = clamp((kt.x - 0.14) * 0.15, -0.22, 0.22);
    } else if (this.tailTap.reach > 0.1) {
      targetShift = 0.08 * this.tailTap.reach;
    }

    const fiveAmount = petPose.highFive?.amount ?? 0;
    const targetHunch = typingActive
      ? 0.09 + 0.08 * this.excite
      : curious * 0.07 + (petActive ? -0.05 : 0) + this.idleStretch * 0.23 + fiveAmount * 0.10;
    const targetSquash =
      this.sleepAmt * 0.20 +
      (petActive ? 0.06 : 0) -
      curious * 0.04 +
      this.idleStretch * 0.14 + Math.sin(t * 2.0) * 0.014;

    this.bend.x = this.sShift.step(targetShift + petPose.lean * 0.18, dt);
    this.bend.z = this.sHunch.step(targetHunch + fatigue.slump * 0.13 + petPose.recovery * 0.07, dt);
    this.bend.squash = this.sSquash.step(this.playPose.crouch * .10 + targetSquash + fatigue.slump * 0.15 - fatigue.breath * 0.04, dt);
    this.bend.bellySwell = this.sleepAmt * 0.095 + (typingActive ? 0.035 : 0) + fatigue.breath * 0.062;

    this.bend.x += .065 * life.knead * Math.sin(life.phase*5) + tw.bendX;
    this.bend.z += tw.bendZ + (life.asking ? .09 : 0);
    this.bend.squash += life.squash;
    this.bend.bellySwell += tw.bellySwell;

    // 5) Head pose & silky eye tracking
    const gx = Math.tanh(this.cursorNdc.x * 1.45);
    const gy = Math.tanh(this.cursorNdc.y * 1.35);
    const lookCursor = t - this.cursorActiveAt < 2.5;

    let targetYaw = 0;
    let targetPitch = -0.03;
    let targetRoll = 0;
    let targetGazeX = 0;
    let targetGazeY = 0;

    if (this.asleep || this.privacyMode) {
      targetPitch = 0.16;
      targetRoll = 0.08;
    } else if (petActive) {
      this.rub += dt * 4.5;
      targetYaw = this.petX * 0.16;
      targetPitch = -0.10;
      targetRoll = Math.sin(this.rub) * 0.14;
    } else if (lookCursor && (curiousNow || t - this.lastKey > 0.65)) {
      targetYaw = gx * (0.20 + curious * 0.14);
      targetPitch = -0.04 - gy * 0.14;
      targetRoll = gx * (0.05 + curious * 0.13);
      targetGazeX = gx;
      targetGazeY = gy;
    } else if (striking && striking.keyId) {
      const kt = this.desk.keyTopWorld(striking.keyId, this.tmpV1);
      const bias = clamp((kt.x - 0.12) * 0.42, -1, 1);
      targetYaw = bias * 0.18;
      targetPitch = 0.04;
      targetRoll = bias * 0.07;
      targetGazeX = bias * 0.68;
      targetGazeY = -0.52;
    }

    targetYaw = mix(targetYaw, petPose.look * 0.2, Math.min(1, petPose.tap + petPose.contentment));
    targetGazeX = mix(targetGazeX, petPose.look, Math.min(1, petPose.tap + petPose.contentment));
    targetYaw = mix(targetYaw, 0, this.taskPose.attention);
    targetPitch = mix(targetPitch, -0.09, this.taskPose.attention);
    targetGazeX = mix(targetGazeX, 0, this.taskPose.attention);
    targetGazeY = mix(targetGazeY, 0.2, this.taskPose.attention);
    targetRoll += this.taskPose.acknowledge * 0.13;
    targetYaw += petPose.lean * 0.17;
    targetRoll += petPose.lean * 0.22 + this.taskPose.headRoll;
    targetPitch += this.taskPose.lookDown * 0.09;
    targetGazeY = mix(targetGazeY, -0.5, this.taskPose.lookDown);
    targetPitch += finish.nod * 0.12;
    targetPitch += this.idleStretch * 0.18 - petPose.tap * 0.1 + fatigue.slump * 0.21 - fatigue.breath * 0.055;
    targetRoll = mix(targetRoll, 0.065, fatigue.slump);
    targetGazeY = mix(targetGazeY, -0.44, fatigue.eyelids);

    if (act) {
      if (act.kind === 'tilt') targetRoll += act.side * 0.19 * actEnv;
      if (act.kind === 'look') {
        targetYaw += act.side * 0.22 * actEnv;
        targetGazeX = mix(targetGazeX, act.side * 0.85, actEnv);
      }
    }
    if (cross > 0.05) {
      targetYaw = mix(targetYaw, this.crossHuffDir * 0.20, cross * 0.65);
      targetGazeX = mix(targetGazeX, this.crossHuffDir * 0.72, cross * 0.65);
    }


    if (this.playPose.active) {
      targetYaw = this.playPose.turn;
      targetGazeX = this.playPose.mode === 'peek' ? this.playPose.turn : this.playPose.x * .7;
      targetGazeY = this.playPose.mode === 'peek' ? .1 : this.playPose.mode === 'fly' ? this.playPose.lift - .85 : -.55;
      targetPitch += this.playPose.crouch * .08;
    }
    if (life.look) {
      targetGazeX = life.gaze;
      targetGazeY = life.gazeY;
      targetYaw = life.gaze * (.32 + life.tail * .23);
    }
    targetPitch += life.pitch;
    targetRoll += life.roll;
    this.headRot.pitch = this.sPitch.step(targetPitch - wakeMotion * 0.08, dt) + tw.headPitch;
    this.headRot.yaw = this.sYaw.step(targetYaw, dt);
    this.headRot.roll = this.sRoll.step(targetRoll, dt);

    // Deform one-piece body+head smoothly & sync headMount + optional collar!
    this.deformCatBody();
    this.placeHeadAndCollar();

    const opening = Math.max(life.yawn, life.sneeze*.58, life.lick*.46);
    const mouthZ = this.surfaceZ(0,-.11);
    this.yawnGroup.position.set(0, -.117, mouthZ+.018);
    this.yawnGroup.visible = opening > .01;
    this.yawnGroup.scale.set(.55 + opening*.45, opening, 1);
    this.mouthTube.mesh.visible = !this.yawnGroup.visible;
    this.tongue.visible = life.lick > .02 || life.yawn > .3;
    this.tongue.position.set(0, -.135 - .044*life.lick, mouthZ+.065);
    this.tongue.scale.set(.056, .028 + life.lick * .058, .021 + life.lick * .048);
    const holiday = holidayRuntime.frame(performance.now(), new Date(), {
      interacting: petActive, quiet: this.privacyMode || this.playPose.active, reducedMotion: holidayReducedMotion?.matches,
    });
    // The boat and café provide their own headwear and scenery.
    if (this.externalRenderHook) holiday.theme = 'none';
    const knit = this.life.knitting;
    holiday.hat = !this.externalRenderHook && knit.wearSantaHat;
    holiday.scarf = !this.externalRenderHook && knit.wearChristmasScarf;
    this.holidayHug = holiday.theme === 'mid-autumn' && !petPose.highFive ? holiday.gesture : 0;
    if ((holiday.theme !== 'none' || holiday.hat || holiday.scarf) && !this.holidayDecor) this.holidayDecor = new Holiday3D(this.headMount, this.catRoot, this.scene);
    this.holidayDecor?.update(holiday.theme === 'mid-autumn' ? { ...holiday, gesture: this.holidayHug } : holiday, this.bend, this.headsetOn, this.headRot.roll, this.currentContour.headWidth, Boolean(holidayReducedMotion?.matches || this.privacyMode), this.radiusAtY(1.26));
    const holidayAppearance = holiday.theme + '/' + holiday.hat + '/' + this.headsetOn;
    if (holidayAppearance !== this.holidayAppearance) {
      this.holidayAppearance = holidayAppearance;
      window.dispatchEvent(new Event('pet-renderer-change'));
    }
    this.collarGroup.visible = holiday.theme === 'none' && !holiday.scarf && this.collarId !== 'none';

    // 5b) Smooth drop-on gaming headset animation + reactive KuroCat-lime/cyan RGB earcup glow!
    const hsVal = clamp(this.sHeadset.step(this.headsetOn ? 1 : 0, dt), 0, 1.18);
    if (hsVal > 0.015) {
      this.headsetGroup.visible = true;
      const settled = Math.min(1, hsVal);
      const dropOffset = (1 - settled) * 0.42;
      const sc = mix(0.84, 1.0, settled) + Math.max(0, hsVal - 1) * 0.14;
      this.headsetGroup.position.set(0, dropOffset, 0);
      this.headsetGroup.scale.setScalar(sc);
      const rgbMix = 0.5 + 0.5 * Math.sin(t * 2.3 + this.excite * 2.0);
      // Smoothly breathe between KuroCat neon-lime (#d4f53d) and electric gaming cyan (#3df2e8)
      const pulse = 0.88 + 0.12 * Math.sin(t * 5.2) + this.excite * 0.16;
      const r = clamp(mix(0.83, 0.24, rgbMix * 0.58) * pulse, 0, 1);
      const g = clamp(mix(0.96, 0.95, rgbMix * 0.58) * pulse, 0, 1);
      const b = clamp(mix(0.24, 0.92, rgbMix * 0.58) * pulse, 0, 1);
      this.headsetLedMat.color.setRGB(r, g, b);
      const micPulse = 0.78 + 0.22 * Math.sin(t * 3.8);
      this.headsetMicLedMat.color.setRGB(0.22 * micPulse, 0.97 * micPulse, 0.82 * micPulse);
    } else {
      this.headsetGroup.visible = false;
    }

    const gazeX = this.sGazeX.step(targetGazeX, dt);
    const gazeY = this.sGazeY.step(targetGazeY, dt);

    // 6) Compact ears: perk when curious, fold flat sideways into airplane ears when cross
    const earTarget =
      0.12 * this.excite * (1 - cross) +
      0.16 * curious -
      (petActive ? 0.15 : 0) -
      0.56 * cross -
      0.10 * this.sleepAmt -
      0.12 * fatigue.slump;
    const earState = this.sEars.step(earTarget, dt);
    const earFlick = act && act.kind === 'ear' ? Math.sin(actU * Math.PI * 2) * 0.22 : 0;
    for (const e of this.ears) {
      const flick = (act?.kind === 'ear' && act.side === e.s ? earFlick : 0) + petPose.ear * 0.42 + wakeMotion * 0.10;
      const airplaneFold = cross * 0.56;
      e.group.rotation.z = -e.s * (e.tilt + airplaneFold - earState * 0.28 + flick);
      e.group.rotation.z += e.s * (life.perk*.23 - (life.side === e.s ? life.wipe*.6 : 0) - tw.airplaneEars*.45);
      e.group.rotation.x = -0.06 - cross * 0.14 + curious * 0.10;
      e.group.position.set(
        e.s * (this.earMountX + cross * 0.06),
        this.earMountY - cross * 0.045,
        -0.015,
      );
    }

    // 7) Iconic KuroCat Eyes: open / curious / grumpy zero-seam / petting lazy slits / sleep arcs
    if (curiousNow && t > this.nextBlink - 0.25) this.nextBlink = t + 0.65;
    let blinkClose = 0;
    if (t >= this.nextBlink) {
      const bt = t - this.nextBlink;
      if (bt < 0.14) blinkClose = Math.sin((bt / 0.14) * Math.PI);
      else this.nextBlink = t + 2.8 + Math.random() * 3.8;
    }
    if (act && act.kind === 'slowBlink') {
      blinkClose = Math.max(blinkClose, Math.sin(actU * Math.PI));
    }

    blinkClose = Math.max(blinkClose, life.closed);
    const isSleepOrPrivacy = this.sleepAmt > 0.45 || this.privacyClose > 0.45;
    const isPetSquint = !isSleepOrPrivacy && this.squintAmt > 0.38 && blinkClose < 0.3;
    const isBlinkClosed = !isSleepOrPrivacy && !isPetSquint && blinkClose > 0.58;
    const showOpenEye = !isSleepOrPrivacy && !isPetSquint && !isBlinkClosed;

    this.blushMat.opacity += ((petActive ? 0.46 : petPose.tap * 0.35) - this.blushMat.opacity) * approach(8, dt);
    if (this.blushMat.opacity < 0.004 && !petActive) this.blushMat.opacity = 0;
    const showBlush = this.blushMat.opacity > 0.004;
    catAudio.setPurrIntensity(petActive ? 0.85 : life.purr*.78);

    const pal = this.currentPalette;
    // Match original KuroCat 2D: Black Cat shows NO permanent catchlights when calm, sparkling catchlights when Curious!
    const shineAmt = pal?.eyeCatchlight ? 1.0 + curious * 0.20 : Math.min(1.16, curious * 1.25);

    for (const e of this.eyes) {
      e.happyArc.visible = false;
      e.blush.visible = showBlush;
      e.mesh.visible = showOpenEye;
      e.closedArc.visible = isSleepOrPrivacy || isBlinkClosed;
      e.squintSlit.visible = isPetSquint;

      if (showOpenEye) {
        const irisRx = 0.156 * (1 + curious * 0.06);
        const eyeClose = Math.max(blinkClose, this.sleepAmt * 1.65, fatigue.eyelids * 0.78);
        const irisRy = Math.max(0.02, 0.136 * (1 + curious * 0.09) * (1 - eyeClose * 0.8));

        const pRx = clamp(
          (0.064 + curious * 0.048 + this.excite * 0.008) * (1 - cross * 0.32),
          0.036,
          irisRx - 0.018,
        );
        const pRy = clamp((0.094 + curious * 0.020) * (1 - cross * 0.08), 0.052, irisRy - 0.010);

        const maxTx = Math.max(0.024, irisRx - pRx - 0.012);
        const maxTy = Math.max(0.020, irisRy - pRy - 0.010);
        const px = clamp(gazeX * maxTx, -maxTx, maxTx);
        const py = clamp(gazeY * maxTy, -maxTy, maxTy);

        (e.mat.uniforms.uScale.value as THREE.Vector2).set(irisRx / EYE_MAX_RX, irisRy / EYE_MAX_RY);
        e.mat.uniforms.uTilt.value = e.s * -(0.06 + 0.06 * (typingActive ? 1 : 0));
        (e.mat.uniforms.uPupilCenter.value as THREE.Vector2).set(px / irisRx, py / irisRy);
        (e.mat.uniforms.uPupilRad.value as THREE.Vector2).set(pRx / irisRx, pRy / irisRy);
        e.mat.uniforms.uCross.value = cross;
        e.mat.uniforms.uCurious.value = curious;
        e.mat.uniforms.uShineAmt.value = shineAmt;
      }
    }

    // 8) Graceful 3D KuroCat Tail (sway, sleep curl, tail key patting, 3-beat grumpy desk-thump)
    let targetThumpLift = 0;
    let targetThumpLash = 0;
    if (cross > 0.08 && this.tailTap.reach < 0.25) {
      const prev = this.thumpPhase;
      this.thumpPhase += dt * 2.55;
      const beat = Math.floor(this.thumpPhase);
      const u = this.thumpPhase - beat;
      const restBeat = beat % 4 === 3;
      if (!restBeat) {
        targetThumpLift = u < 0.58 ? smoothstep(0, 0.58, u) : u < 0.72 ? 1 - ((u - 0.58) / 0.14) ** 2 : 0;
      }
      targetThumpLash = Math.sin(this.thumpPhase * Math.PI * 0.5);
      const slamAt = beat + 0.72;
      if (!restBeat && this.isCross && prev < slamAt && this.thumpPhase >= slamAt) {
        this.spawnSlamFx();
      }
    }
    this.thumpLift += (targetThumpLift - this.thumpLift) * approach(38, dt);
    this.thumpLash += (targetThumpLash - this.thumpLash) * approach(18, dt);

    const swayRate = mix(1.0, 2.5, this.excite) * (1 - 0.75 * this.sleepAmt);
    this.tailPhase += dt * swayRate;
    const tailSway = (1 - 0.7 * this.sleepAmt) * (1 + 0.42 * curious);
    const swing = petPose.tail ?? (act?.kind === 'tail'
      ? idleTailSwing((t - act.t0) * 1000, act.dur * 1000, act.side)
      : null);

    const attached = this.tmpTailAttached;
    const loose = this.tmpTailLoose;
    const tmpTail = this.tmpTailScratch;
    const counterPitch = -tw.rootPitch*tw.tailUpright;
    const cosPitch = Math.cos(counterPitch), sinPitch = Math.sin(counterPitch);
    const root = this.tailRestPts[0], up = this.tailPounceUpPts[0];
    const anchorY = mix(root.y, up.y, tw.tailUpright), anchorZ = mix(root.z, up.z, tw.tailUpright);
    this.catRoot.updateMatrixWorld(false);
    for (let i = 0; i < this.tailRestPts.length; i++) {
      const w = i / (this.tailRestPts.length - 1);
      const pt = this.tailCurve.points[i].lerpVectors(this.tailRestPts[i], this.tailSleepPts[i], this.sleepAmt);
      if (cross > 0.01) {
        tmpTail.copy(this.tailThumpPts[i]);
        tmpTail.y += this.thumpLift * 1.02 * w ** 1.4;
        tmpTail.x -= this.thumpLift * 0.18 * w ** 2;
        tmpTail.z += this.thumpLash * 0.34 * w ** 1.5;
        pt.lerp(tmpTail, cross);
      }
      pt.x += Math.sin(this.tailPhase * 1.5 + i * 0.68) * 0.045 * w * tailSway;
      pt.y += Math.sin(this.tailPhase * 1.25 + i * 0.85) * 0.05 * w * w * tailSway;
      pt.x += sleep.sleepTail * 0.06 * w * w;
      pt.y += sleep.sleepTail * 0.08 * w * w;
      if (this.playPose.mode === 'tail' && this.playPose.active) {
        const wave = this.playPose.reach;
        pt.x += Math.sin(t * 5.4 + w * 2.2) * 0.16 * wave * w;
        pt.y += (0.14 + Math.sin(t * 5.4 + w * 1.7) * 0.10) * wave * w;
        pt.z += Math.cos(t * 5.4 + w) * 0.08 * wave * w;
      }
      if (tw.weight > 0) {
        pt.lerp(this.tailPounceUpPts[i], tw.tailUpright);
        const dy = pt.y - anchorY, dz = pt.z - anchorZ;
        // Mirror the free end around the moving rump, keeping the root inside the fur.
        pt.x = pt.x*(1 - 2*tw.tailMirror) + tw.rumpWiggleX*.92 + tw.tailX*w*w;
        pt.y = anchorY + dy*cosPitch - dz*sinPitch - tw.torsoStretchY*.90 + tw.tailY*w*w;
        pt.z = anchorZ + dy*sinPitch + dz*cosPitch - tw.torsoRumpLift*.96 + tw.torsoSlim*.28 + tw.tailZ*w;
        pt.z += (1-w)*tw.tailUpright*.32;
        pt.applyMatrix4(this.catRoot.matrixWorld);
        continue;
      }
      pt.x -= life.tail*.48 * w*w;
      pt.y += life.tail*(.31+.13*Math.sin(life.phase*12)) * w*w;
      this.attachLocal(pt, attached);
      loose.copy(pt).add(this.homePos);
      pt.lerpVectors(attached, loose, smoothstep(0.1, 0.7, w));
    }

    if (swing) bendTail(this.tailCurve.points, swing, 1 - cross);

    if (this.tailTap.reach > 0.01 && this.tailTap.keyId) {
      const tipWorld = this.desk.keyTopWorld(this.tailTap.keyId, this.tailTap.tip);
      tipWorld.y += this.tailTap.hover + 0.045;
      const root = this.tailCurve.points[0];
      this.tmpTailPath[0].set(root.x + 0.36, 0.28, root.z + 0.22);
      this.tmpTailPath[1].set(tipWorld.x + 0.36, 0.30, mix(root.z, tipWorld.z, 0.52));
      this.tmpTailPath[2].set(tipWorld.x + 0.26, 0.32, tipWorld.z - 0.06);
      this.tmpTailPath[3].set(tipWorld.x + 0.12, mix(0.32, tipWorld.y + 0.02, 0.5), tipWorld.z + 0.02);
      for (let i = 1; i < this.tailCurve.points.length; i++) {
        const dst = i - 1 < 4 ? this.tmpTailPath[i - 1] : tipWorld;
        this.tailCurve.points[i].lerp(dst, this.tailTap.reach);
      }
    }

    const tailActive = this.tailTap.down || t - this.tailTap.landAt < 0.28;
    this.tailTap.reach += ((tailActive ? 1 : 0) - this.tailTap.reach) * approach(tailActive ? 24 : 9, dt);
    const tailHoverTarget = this.tailTap.down ? 0 : 0.095;
    this.tailTap.hover += (tailHoverTarget - this.tailTap.hover) * approach(34, dt);

    this.drawTail();

    // 9) Sleek Unified KuroCat Arms + Cozy Tucked Idle Belly Paws!
    const updatePaw = (paw: PawTrack3D, isLeft: boolean) => {
      const activeForMouse = isLeft && mousing;
      const activeForKey = Boolean(paw.keyId && (paw.down || t - paw.t0 < 0.52)) && !this.asleep && !this.privacyMode;
      const wantTuck = !activeForMouse && !activeForKey ? 1 : 0;
      paw.tuckWeight += (wantTuck - paw.tuckWeight) * approach(wantTuck ? 6.5 : 22, dt);

      this.tmpPawLocal.set(paw.side * 0.24, 0.16 - this.sleepAmt * 0.06, 0.54 + this.idleStretch * 0.34);
      const tuckHome = this.attachLocal(this.tmpPawLocal, this.tmpV3);

      if (activeForMouse) {
        const mt = this.desk.mouseTopWorld(this.tmpV1);
        paw.pos.copy(paw.spring.step(mt, dt));
        paw.last.copy(paw.pos);
        return;
      }
      if (activeForKey && paw.keyId) {
        const kt = this.desk.keyTopWorld(paw.keyId, this.tmpV1);
        if (paw.down) {
          const u = clamp((t - paw.t0) / paw.dur, 0, 1);
          paw.pos.lerpVectors(paw.from, kt, smoothstep(0, 1, u));
          paw.pos.y += Math.sin(u * Math.PI) * 0.22;
          paw.spring.x.copy(paw.pos);
          paw.spring.v.set(0, 0, 0);
        } else {
          const hover = this.tmpV2.set(kt.x, kt.y + 0.14, kt.z - 0.05);
          paw.pos.copy(paw.spring.step(hover, dt));
        }
        paw.last.copy(paw.pos);
        return;
      }

      // Smoothly tuck sleek paws onto front tummy above the keyboard when calm/idle!
      paw.pos.copy(paw.spring.step(tuckHome, dt));
      paw.last.copy(paw.pos);
    };
    updatePaw(this.paws.L, true);
    updatePaw(this.paws.R, false);

    for (const arm of this.arms) {
      const side = arm.s < 0 ? 'left' : 'right';
      const five = petPose.highFive?.side === side ? fiveAmount : 0;
      this.drawArm(arm, five, petPose.recovery, mousing);
    }

    if (this.knittingProps) this.knittingProps.root.visible = false;
    if (this.scarfProps) this.scarfProps.root.visible = false;
    if (life.knit > 0) {
      const props = this.life.scarf ? this.scarfProps ??= new ScarfKnittingProps3D() : this.knittingProps ??= new KnittingProps3D();
      if (!props.root.parent) this.catLimbs.add(props.root);
      props.update({ dt, knitAmt: life.knit, knitPhase: life.phase * 3.15, progress: this.life.progress,
        style: 'nordic', pawL: this.arms[0].hand, pawR: this.arms[1].hand,
        stitchCenter: this.tmpV1.set(this.homePos.x, .68, this.homePos.z + .84),
        yarnHome: this.tmpV2.set(this.homePos.x - 1, .185, this.homePos.z + .32), renderStyle: this.renderStyle });
    }

    // 10) Floating Key Bubbles, Anger Mark 💢 & Sleep Zzz FX
    for (let i = this.popups.length - 1; i >= 0; i--) {
      const p = this.popups[i];
      const age = t - p.t0;
      const tailAge = p.upAt !== null ? t - p.upAt : 0;
      if (age > 1.2 || tailAge > 0.55) {
        this.scene.remove(p.sprite);
        p.sprite.material.dispose();
        this.popups.splice(i, 1);
        continue;
      }
      const pop = smoothstep(0, 0.12, age);
      const fade = p.upAt !== null ? 1 - smoothstep(0.18, 0.55, tailAge) : 1;
      p.sprite.position.y += dt * 0.20;
      const s = 0.72 + 0.28 * pop;
      p.sprite.scale.set(p.baseW * s, p.baseH * s, 1);
      p.sprite.material.opacity = fade;
    }

    if (cross > 0.25) {
      this.angerSprite.visible = true;
      const pulse = 1 + 0.10 * Math.sin(t * 14) + (t - this.lastSlam < 0.22 ? 0.16 : 0);
      this.headMount.updateMatrixWorld(false);
      this.tmpFxPos.set(-0.52, 0.44, 0.18).applyMatrix4(this.headMount.matrixWorld);
      this.angerSprite.position.copy(this.tmpFxPos);
      this.angerSprite.scale.setScalar(0.30 * pulse * smoothstep(0.25, 0.65, cross));
    } else {
      this.angerSprite.visible = false;
    }

    if (this.sleepAmt > 0.65 && t >= this.nextZ) {
      this.nextZ = t + 1.35;
      this.headMount.updateMatrixWorld(false);
      const zPos = this.tmpFxPos.set(0.46, 0.42, 0.16).applyMatrix4(this.headMount.matrixWorld);
      this.spawnFx('z', zPos, new THREE.Vector3(0.08, 0.36, 0), 0.22, 2.3);
    }

    for (let i = this.fxList.length - 1; i >= 0; i--) {
      const fx = this.fxList[i];
      const u = (t - fx.t0) / fx.dur;
      if (u >= 1) {
        this.scene.remove(fx.sprite);
        fx.sprite.material.dispose();
        this.fxList.splice(i, 1);
        continue;
      }
      fx.sprite.position.addScaledVector(fx.vel, dt);
      if (fx.kind === 'z') {
        fx.sprite.position.x = fx.baseX + Math.sin(u * Math.PI * 2.2) * 0.08 + u * 0.14;
        const sc = fx.size * (0.65 + 0.65 * u);
        fx.sprite.scale.set(sc, sc, 1);
        fx.sprite.material.opacity = smoothstep(0, 0.18, u) * (1 - smoothstep(0.62, 1, u));
      } else if (fx.kind === 'bang') {
        const sc = fx.size * (0.55 + 0.65 * smoothstep(0, 0.4, u));
        fx.sprite.scale.set(sc, sc, 1);
        fx.sprite.material.opacity = 1 - smoothstep(0.35, 1, u);
      } else {
        fx.vel.multiplyScalar(1 - approach(3.2, dt));
        const sc = fx.size * (0.8 + 0.9 * u);
        fx.sprite.scale.set(sc, sc, 1);
        fx.sprite.material.opacity = (1 - u) * 0.85;
      }
    }
  }
}
