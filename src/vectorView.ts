import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

/** Command in robot terms; each axis is normalized to −1..1 by its maximum. */
export interface VectorSample {
  forward: number; // + = forward
  sideways: number; // + = right
  turn: number; // + = turn right
}

/**
 * 3D view of the resulting command as one arrow:
 *   X (red) = sideways, Z (green, away from viewer) = forward, Y (blue, up) = turn rate.
 * The floor shadow shows the walking direction (forward + sideways); its height is the turn.
 * Drag to orbit.
 */
export class VectorView {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(40, 1, 0.1, 50);
  private controls: OrbitControls;
  private arrow = new THREE.Group(); // solid arrow: cylinder shaft + cone head
  private shaft: THREE.Mesh;
  private head: THREE.Mesh;
  private shadow: THREE.ArrowHelper;
  private drop: THREE.Line;
  private dot: THREE.Mesh;
  private cur = new THREE.Vector3();

  constructor(
    private host: HTMLElement,
    private read: () => VectorSample,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    host.prepend(this.renderer.domElement);
    this.scene.background = new THREE.Color("#12151a");

    this.camera.position.set(2.6, 2.1, 3.2);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.enablePan = false;
    this.controls.minDistance = 2.5;
    this.controls.maxDistance = 9;

    // unit cube frame + floor grid
    const box = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(2, 2, 2)),
      new THREE.LineBasicMaterial({ color: "#2a313b" }),
    );
    this.scene.add(box);
    const grid = new THREE.GridHelper(2, 8, "#3b4657", "#232831");
    this.scene.add(grid);

    // axes (−1..1) with labels
    const axis = (dir: THREE.Vector3, color: string, plus: string, minus: string) => {
      const pts = [dir.clone().multiplyScalar(-1), dir.clone()];
      this.scene.add(
        new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color })),
      );
      this.scene.add(this.label(plus, color, dir.clone().multiplyScalar(1.28)));
      this.scene.add(this.label(minus, "#5d6675", dir.clone().multiplyScalar(-1.28)));
    };
    axis(new THREE.Vector3(1, 0, 0), "#ff7a7a", "right →", "← left");
    axis(new THREE.Vector3(0, 0, -1), "#7cf29c", "▲ forward", "back");
    axis(new THREE.Vector3(0, 1, 0), "#8ab4ff", "⟳ turn right", "⟲ turn left");

    // resulting command arrow, its floor shadow (walking direction) and a drop line
    const orange = new THREE.MeshStandardMaterial({ color: "#ffb86b", emissive: "#ff9a3d", emissiveIntensity: 0.35, roughness: 0.4 });
    this.shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1, 16), orange);
    this.head = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.22, 20), orange);
    this.arrow.add(this.shaft, this.head);
    this.scene.add(new THREE.HemisphereLight("#ffffff", "#30343c", 2.2));
    this.shadow = new THREE.ArrowHelper(new THREE.Vector3(0, 0, -1), new THREE.Vector3(), 1, "#6b5a45", 0.12, 0.07);
    this.drop = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
      new THREE.LineDashedMaterial({ color: "#ffb86b", dashSize: 0.06, gapSize: 0.05 }),
    );
    this.dot = new THREE.Mesh(new THREE.SphereGeometry(0.045, 16, 12), new THREE.MeshBasicMaterial({ color: "#ffb86b" }));
    this.scene.add(this.shadow, this.drop, this.arrow, this.dot);

    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
    requestAnimationFrame(() => this.tick());
  }

  private label(text: string, color: string, pos: THREE.Vector3): THREE.Sprite {
    const c = document.createElement("canvas");
    c.width = 256;
    c.height = 64;
    const g = c.getContext("2d")!;
    g.font = "600 30px Inter, system-ui, sans-serif";
    g.fillStyle = color;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(text, 128, 32);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false }));
    s.scale.set(0.8, 0.2, 1);
    s.position.copy(pos);
    return s;
  }

  private resize(): void {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private tick(): void {
    const v = this.read();
    // scene axes: x = sideways, y = turn, −z = forward
    this.cur.set(v.sideways, v.turn, -v.forward);
    const len = this.cur.length();
    const show = len > 0.02;
    this.arrow.visible = show;
    this.dot.visible = !show;
    if (show) {
      // point the group's +Y along the vector; shaft fills the length minus the head
      this.arrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), this.cur.clone().normalize());
      const headLen = Math.min(0.22, len * 0.45);
      const shaftLen = Math.max(0.001, len - headLen);
      this.shaft.scale.set(1, shaftLen, 1);
      this.shaft.position.y = shaftLen / 2;
      this.head.scale.setScalar(headLen / 0.22);
      this.head.position.y = shaftLen + headLen / 2;
    }
    const floor = new THREE.Vector3(this.cur.x, 0, this.cur.z);
    const fl = floor.length();
    this.shadow.visible = fl > 0.02;
    if (this.shadow.visible) {
      this.shadow.setDirection(floor.clone().normalize());
      this.shadow.setLength(fl, Math.min(0.12, fl * 0.4), Math.min(0.07, fl * 0.25));
    }
    this.drop.geometry.setFromPoints([this.cur, floor]);
    this.drop.computeLineDistances();
    this.drop.visible = show && Math.abs(this.cur.y) > 0.02;

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    requestAnimationFrame(() => this.tick());
  }
}
