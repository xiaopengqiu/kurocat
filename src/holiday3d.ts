import * as THREE from 'three';
import type { HolidayFrame } from './holiday';

/** Small, real geometry attached to the animated skeleton; no screen-space hat stickers. */
export class Holiday3D {
  readonly scenery = new THREE.Group();
  private readonly hat = new THREE.Group();
  private readonly tip = new THREE.Group();
  private readonly scarf = new THREE.Group();
  private readonly pendant = new THREE.Group();
  private readonly sceneProps = new THREE.Group();
  private readonly tree = new THREE.Group();
  private readonly lantern = new THREE.Group();
  private readonly flakes: THREE.Mesh[] = [];
  private readonly red = new THREE.MeshStandardMaterial({ color: '#c82e45', roughness: 0.95 });
  private readonly cream = new THREE.MeshStandardMaterial({ color: '#fff3d9', roughness: 1 });
  private readonly gold = new THREE.MeshStandardMaterial({ color: '#efbd62', roughness: 0.5, metalness: 0.25 });
  private readonly green = new THREE.MeshStandardMaterial({ color: '#21735c', roughness: 1 });

  constructor(head: THREE.Group, body: THREE.Group, scene: THREE.Scene) {
    const mesh = (parent: THREE.Group, geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number) => {
      const m = new THREE.Mesh(geometry, material);
      m.position.set(x, y, z);
      parent.add(m);
      return m;
    };
    const ball = (parent: THREE.Group, r: number, material: THREE.Material, x: number, y: number, z = 0) =>
      mesh(parent, new THREE.SphereGeometry(r, 16, 12), material, x, y, z);

    scene.add(new THREE.HemisphereLight('#fff7eb', '#67717d', 2.0));
    const keyLight = new THREE.DirectionalLight('#fff0dd', 2.4);
    keyLight.position.set(-3, 5, 4);
    scene.add(keyLight);
    this.hat.position.set(-0.04, 0.36, 0);
    const rim = mesh(this.hat, new THREE.TorusGeometry(0.315, 0.055, 10, 32), this.cream, 0, 0, 0);
    rim.rotation.x = Math.PI / 2;
    rim.scale.y = 0.76;
    // Bent cone: decreasing rings follow a drooping center line, rather than stretching a cone.
    const rings = [[0, 0, .32], [.02, .15, .26], [.10, .29, .18], [.23, .32, .10], [.33, .22, .018]];
    const vertices: number[] = [], indices: number[] = [];
    for (const [x, y, r] of rings) {
      for (let i = 0; i <= 24; i++) {
        const a = i / 24 * Math.PI * 2;
        vertices.push(x + Math.cos(a) * r, y, Math.sin(a) * r * .76);
      }
    }
    for (let j = 0; j < rings.length - 1; j++) for (let i = 0; i < 24; i++) {
      const a = j * 25 + i, b = a + 25;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    mesh(this.tip, geo, this.red, 0, 0, 0);
    ball(this.tip, .09, this.cream, .33, .22);
    this.hat.add(this.tip);
    head.add(this.hat);

    const collar = mesh(this.scarf, new THREE.TorusGeometry(.60, .045, 10, 36), this.red, 0, 0, 0);
    collar.rotation.x = Math.PI / 2;
    collar.scale.y = .82;
    const end = mesh(this.scarf, new THREE.CapsuleGeometry(.052, .23, 4, 10), this.red, .25, -.12, .53);
    end.rotation.z = -.22;
    ball(this.scarf, .058, this.cream, .28, -.28, .53);
    const plaque = mesh(this.pendant, new THREE.BoxGeometry(.18, .18, .035), this.gold, 0, 0, 0);
    plaque.rotation.z = Math.PI / 4;
    const label = document.createElement('canvas');
    label.width = label.height = 128;
    const ctx = label.getContext('2d')!;
    ctx.fillStyle = '#b32336'; ctx.font = 'bold 96px serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('福', 64, 68);
    const texture = new THREE.CanvasTexture(label);
    texture.colorSpace = THREE.SRGBColorSpace;
    mesh(this.pendant, new THREE.PlaneGeometry(.16, .16), new THREE.MeshBasicMaterial({ map: texture, transparent: true }), 0, 0, .02);
    this.pendant.position.set(0, -.15, .57);
    this.scarf.add(this.pendant);
    body.add(this.scarf);
    this.scenery.add(this.sceneProps);
    scene.add(this.scenery);

    this.sceneProps.position.set(1.03, .03, -.08);
    const shadow = mesh(this.sceneProps, new THREE.CircleGeometry(.28, 24), new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: .16, depthWrite: false }), 0, -.025, 0);
    shadow.rotation.x = -Math.PI / 2;
    mesh(this.tree, new THREE.CylinderGeometry(.045, .065, .16, 10), this.gold, 0, .08, 0);
    for (let i = 0; i < 3; i++) {
      mesh(this.tree, new THREE.ConeGeometry(.24 - i * .055, .32, 20), this.green, 0, .24 + i * .17, 0);
    }
    const star = new THREE.Shape();
    for (let i = 0; i < 10; i++) {
      const a = Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? .035 : .08;
      if (!i) star.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      else star.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    star.closePath();
    mesh(this.tree, new THREE.ExtrudeGeometry(star, { depth: .025, bevelEnabled: false }), this.gold, 0, .76, 0);
    for (let i = 0; i < 7; i++) {
      const a = i * 2.4;
      ball(this.tree, .025, i % 2 ? this.red : this.gold, Math.cos(a) * (.17 - i * .015), .22 + i * .06, Math.sin(a) * .14 + .03);
    }
    this.sceneProps.add(this.tree, this.lantern);
    // A free-standing lantern, so it stays beside the paws and never floats over the UI.
    mesh(this.lantern, new THREE.CylinderGeometry(.10, .13, .06, 16), this.gold, 0, .03, 0);
    mesh(this.lantern, new THREE.CylinderGeometry(.012, .012, .72, 8), this.gold, -.13, .39, -.02);
    const arm = mesh(this.lantern, new THREE.CylinderGeometry(.012, .012, .20, 8), this.gold, -.04, .75, -.02);
    arm.rotation.z = Math.PI / 2;
    const lamp = ball(this.lantern, .17, this.red, .04, .52);
    lamp.scale.set(1, 1.15, .8);
    for (const y of [.33, .71]) mesh(this.lantern, new THREE.CylinderGeometry(.065, .065, .035, 16), this.gold, .04, y, 0);
    for (let i = -1; i <= 1; i++) mesh(this.lantern, new THREE.CylinderGeometry(.006, .006, .14, 6), this.gold, .04 + i * .025, .25, 0);
    mesh(this.lantern, new THREE.BoxGeometry(.20, .035, .27), this.red, -.18, .055, .2).rotation.y = -.2;
    const particleMaterial = new THREE.MeshBasicMaterial({ color: '#fff7e2', transparent: true, depthWrite: false });
    const particleGeo = new THREE.SphereGeometry(.015, 6, 4);
    for (let i = 0; i < 22; i++) {
      const flake = mesh(this.scenery, particleGeo, particleMaterial, 0, 0, 0);
      flake.visible = false;
      this.flakes.push(flake);
    }
    this.hat.visible = this.scarf.visible = this.sceneProps.visible = false;
  }

  update(frame: HolidayFrame, bend: { x: number; z: number; squash: number }, headphones: boolean, headRoll: number, headWidth = 1, reduced = false, neckRadius = .6): void {
    const enabled = frame.theme !== 'none';
    this.hat.visible = frame.theme === 'christmas' && !headphones;
    this.scarf.visible = enabled;
    this.pendant.visible = frame.theme === 'lunar-new-year';
    this.sceneProps.visible = enabled && frame.effects !== 'off';
    this.tree.visible = frame.theme === 'christmas';
    this.lantern.visible = frame.theme === 'lunar-new-year';
    this.hat.position.y = .36 + (1 - frame.reveal) * .25;
    this.hat.scale.setScalar(Math.max(.85, Math.min(1.15, headWidth)));
    this.tip.rotation.z = reduced ? 0 : frame.sway - headRoll * .18;
    this.scarf.position.set(bend.x * .65, 1.26 * (1 - bend.squash * .7), bend.z * .65);
    this.scarf.scale.set(neckRadius / .6, 1, neckRadius / .6);
    this.scarf.rotation.z = -bend.x * .3;
    this.pendant.rotation.z = frame.sway;
    this.lantern.rotation.z = frame.sway * .15;
    const count = frame.effects === 'full' ? 22 : 9;
    for (let i = 0; i < this.flakes.length; i++) {
      const flake = this.flakes[i];
      flake.visible = enabled && frame.burst > 0 && i < count;
      if (!flake.visible) continue;
      const phase = (frame.age * .27 + i * .618) % 1;
      flake.position.set(Math.sin(i * 12.4) * .94 + Math.sin(frame.age + i) * .08, 2.42 - phase * 2.25, .30 + Math.cos(i * 3.7) * .32);
      flake.scale.setScalar(frame.burst * (frame.theme === 'christmas' ? 1 : 1.4));
    }
    const mat = this.flakes[0].material as THREE.MeshBasicMaterial;
    mat.color.set(frame.theme === 'christmas' ? '#fff7e2' : '#efbd62');
    mat.opacity = frame.burst * .8;
  }
}
