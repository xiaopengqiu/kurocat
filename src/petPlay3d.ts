import * as THREE from 'three';
import type {PlayPose} from './petPlay';

export class PetPlay3D {
  readonly root = new THREE.Group();
  private readonly ball = new THREE.Group();
  private readonly fly = new THREE.Group();
  private readonly floorMask: THREE.Mesh;
  constructor(scene: THREE.Scene) {
    // Baked vertex shading works with the pet's self-lit scene, including everyday mode.
    const geometry = new THREE.SphereGeometry(.12,20,14), normals = geometry.getAttribute('normal');
    const colors = [], light = new THREE.Vector3(-.5,.7,.5).normalize();
    for(let i=0;i<normals.count;i++) {
      const shade = .72 + .28 * Math.max(0,new THREE.Vector3().fromBufferAttribute(normals,i).dot(light));
      const color = new THREE.Color('#d4a56d').multiplyScalar(shade);colors.push(color.r,color.g,color.b);
    }
    geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
    this.ball.add(new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({vertexColors:true})));
    // An invisible depth-only floor hides the crouched body below the desk, leaving the desktop transparent.
    this.floorMask = new THREE.Mesh(new THREE.PlaneGeometry(12,12),new THREE.MeshBasicMaterial({colorWrite:false,depthWrite:true,side:THREE.DoubleSide}));
    this.floorMask.rotation.x = -Math.PI/2;this.floorMask.position.y=-.025;this.floorMask.renderOrder=-10;this.floorMask.visible=false;scene.add(this.floorMask);
    const seam = new THREE.MeshBasicMaterial({color:'#a9754d'});
    for(const angle of [-.7,0,.7]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(.12,.006,6,28),seam);ring.rotation.y=angle;ring.rotation.x=.3;this.ball.add(ring);
    }
    const flyBody = new THREE.Mesh(new THREE.SphereGeometry(.07, 12, 8), new THREE.MeshBasicMaterial({color:'#ffdb56'}));
    const wingMat = new THREE.MeshBasicMaterial({color:'#9be7ff', transparent:true, opacity:.72, side:THREE.DoubleSide});
    for (const side of [-1, 1]) {
      const wing = new THREE.Mesh(new THREE.SphereGeometry(.06, 10, 6), wingMat);
      wing.scale.set(1.4, .65, .5); wing.rotation.z = side * .55; wing.position.set(side * .09, .07, 0); this.fly.add(wing);
    }
    this.fly.add(flyBody);
    this.root.add(this.ball, this.fly);this.root.visible=false;scene.add(this.root);
  }
  update(pose:PlayPose,home:THREE.Vector3):void {
    this.root.visible=pose.visible;this.floorMask.visible=pose.peek>.01;
    this.ball.visible=pose.mode !== 'fly';
    this.fly.visible=pose.mode === 'fly';
    this.root.position.set(home.x+pose.x,.13+pose.lift,home.z + (pose.mode === 'fly' ? .9 : .72));
    this.ball.rotation.z=-pose.x*3;
  }
}
