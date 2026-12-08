/** Standing coordinates: +z faces forward. The seated mesh morphs onto a horizontal spine. */
export type Joint = [number, number, number];
const blend = (y: number) => { const t = Math.max(0, Math.min(1, (y - 1.02) / .38)); return t*t*(3-2*t); };
export function walkSurface(x: number, y: number, z: number, restY = y): Joint {
  const head = blend(restY);
  const torso: Joint = [x*.68, .98-z*.45, -.72+y*1.55];
  const face: Joint = [x*.88, 1.46+(y-1.56)*.88, 1.25+z*.88];
  return torso.map((v,i)=>v+(face[i]-v)*head) as Joint;
}
// Same surface mapping as walkSurface, shared by all fur materials for the transition.
export const WALK_SURFACE_GLSL = `
vec3 walkSurface(vec3 p, float restY) {
 float h = smoothstep(1.02, 1.40, restY);
 return mix(vec3(p.x*.68, .98-p.z*.45, -.72+p.y*1.55),
            vec3(p.x*.88, 1.46+(p.y-1.56)*.88, 1.25+p.z*.88), h);
}`;

/** Shoulder/elbow/wrist/toes versus hip/knee/hock/toes, never four identical rods. */
export function legJoints(hind: boolean, side: number, lift: number, stride: number): Joint[] {
  const x = side * .29;
  const root: Joint = hind ? [x, .84, -.43] : [x, .90, .64];
  const paw: Joint = [x, .09 + lift, (hind ? -.43 : .72) + stride];
  const raised = Math.min(1, lift / .085);
  const flex = raised * raised * (3 - 2 * raised);
  const onSupportLine = (t: number, bend: number): Joint => [
    x,
    root[1] + (paw[1] - root[1]) * t,
    root[2] + (paw[2] - root[2]) * t + bend,
  ];
  return hind ? [
    root,
    onSupportLine(.38, .07 + .13 * flex),
    onSupportLine(.78, -.045 - .075 * flex),
    paw,
  ] : [
    root,
    onSupportLine(.40, -.15 * flex),
    onSupportLine(.86, -.025 * flex),
    paw,
  ];
}

/** Rounded upper limb, a readable joint, then a substantial wrist above the paw. */
export function catLegRadius(hind: boolean, u: number): number {
  const knee = hind ? .38 : .42;
  const upper = hind ? .24 : .205;
  const joint = hind ? .17 : .16;
  const wrist = hind ? .11 : .115;
  const t = u < knee ? u / knee : (u - knee) / (1 - knee);
  const eased = t * t * (3 - 2 * t);
  return u < knee ? upper + (joint - upper) * eased : joint + (wrist - joint) * eased;
}

// A paw keeps its shape when the cat stands, walks, sits or reaches for a key.
export const FRONT_PAW_SCALE: Joint = [.18, .11, .16];
export const HIND_PAW_SCALE: Joint = [.185, .11, .165];
