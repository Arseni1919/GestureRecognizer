import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import type { RobotAction } from "./types";

const MARKER_TILE = 24;
const UPPER = 0.15; // upper leg length (m)
const LOWER = 0.15; // lower leg length (m)
const HIP_Y = 0.27; // hip height when standing
/** Third-person camera: metres behind / above the robot, look-ahead distance, heading follow time (s). */
const CAM = { back: 1.6, up: 0.8, ahead: 0.9, headingEase: 0.35 };

/**
 * A small quadruped robot on an endless grid floor.
 * Commands are robot-relative: walk forward along the current facing, or turn in place.
 */
export class RobotView {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(38, 1, 0.05, 80);
  private robot = new THREE.Group();
  private body = new THREE.Group();
  private legs: { hip: THREE.Group; knee: THREE.Group; phase: number; front: boolean }[] = [];

  private heading = 0; // facing, radians (0 = away from the viewer, positive = clockwise from above)
  private speed = 0; // forward speed m/s, current
  private targetSpeed = 0;
  private turnRate = 0; // rad/s, current (positive = right)
  private targetTurn = 0;
  private side = 0; // sideways speed m/s, current (positive = robot's right)
  private targetSide = 0;
  private gait = 0; // gait phase accumulator
  private lastT = performance.now();

  /** Seconds to reach ~63% of a new walking speed / turn rate (larger = smoother). */
  private walkEase = 0.35;
  private turnEase = 0.5;

  constructor(private host: HTMLElement, opts: { walkEase?: number; turnEase?: number } = {}) {
    this.walkEase = opts.walkEase ?? this.walkEase;
    this.turnEase = opts.turnEase ?? this.turnEase;
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    host.prepend(this.renderer.domElement);

    const bg = new THREE.Color("#0e1116");
    this.scene.background = bg;
    this.scene.fog = new THREE.Fog(bg, 7, 20);

    this.buildWorld();
    this.buildRobot();
    this.scene.add(this.robot);

    this.camera.position.set(0, CAM.up, CAM.back);
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
    requestAnimationFrame((t) => this.tick(t));
  }

  /** Apply a gesture's action. */
  setAction(action: RobotAction): void {
    // every command replaces walking, sideways and turning; stop = all zero
    this.setVelocity(action.stop ? 0 : (action.speed ?? 0), 0, action.stop ? 0 : (action.turn ?? 0));
  }

  /** Continuous command: forward m/s, sideways m/s (+ = right), turn °/s (+ = right). Ignored when off. */
  setVelocity(forward: number, sideways: number, turnDeg: number): void {
    if (!this.powered) return;
    this.targetSpeed = forward;
    this.targetSide = sideways;
    this.targetTurn = THREE.MathUtils.degToRad(turnDeg);
  }

  /** Power off: stop, lie down, visor dark. Power on: stand up, ready for commands. */
  setPower(on: boolean): void {
    this.powered = on;
    this.targetSpeed = 0;
    this.targetSide = 0;
    this.targetTurn = 0;
  }

  get isOn(): boolean {
    return this.powered;
  }

  get isMoving(): boolean {
    return this.targetSpeed > 0 || this.targetSide !== 0 || this.targetTurn !== 0;
  }

  /** Current speed (m/s) and world position, for the HUD and tests. */
  state(): { speed: number; side: number; turnDeg: number; headingDeg: number; x: number; z: number } {
    const deg = THREE.MathUtils.radToDeg;
    return {
      speed: this.speed,
      side: this.side,
      turnDeg: deg(this.turnRate),
      headingDeg: deg(this.heading),
      x: this.robot.position.x,
      z: this.robot.position.z,
    };
  }

  // ---------- scene ----------
  private buildWorld(): void {
    this.scene.add(new THREE.HemisphereLight("#cfe3ff", "#1a1f27", 1.1));
    const sun = new THREE.DirectionalLight("#ffffff", 2.2);
    sun.position.set(3, 6, 2);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    const s = sun.shadow.camera as THREE.OrthographicCamera;
    s.left = s.bottom = -5;
    s.right = s.top = 5;
    this.scene.add(sun, sun.target);
    this.sun = sun;

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(200, 200),
      new THREE.MeshStandardMaterial({ color: "#1a2029", roughness: 1 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);

    const grid = new THREE.GridHelper(200, 400, "#3b4657", "#2a323e");
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.9;
    grid.position.y = 0.001;
    this.scene.add(grid);

    // scattered markers so motion is readable
    const markerGeo = new THREE.CylinderGeometry(0.06, 0.08, 0.25, 12);
    const markerMat = new THREE.MeshStandardMaterial({ color: "#3ed3c4", roughness: 0.5 });
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    // markers live in a 24×24 m tile that wraps around the robot, so there are always some in view
    for (let i = 0; i < 110; i++) {
      const m = new THREE.Mesh(markerGeo, markerMat);
      m.position.set((rnd() - 0.5) * MARKER_TILE, 0.125, (rnd() - 0.5) * MARKER_TILE);
      if (m.position.length() < 1.5) continue;
      m.castShadow = true;
      this.scene.add(m);
      this.markers.push(m);
    }
  }
  private sun!: THREE.DirectionalLight;
  private markers: THREE.Mesh[] = [];
  private camHeading = 0; // chase camera's heading, eased toward the robot's
  private visor!: THREE.MeshStandardMaterial;
  private powered = true;
  private crouch = 0; // 0 = standing, 1 = lying down (powered off)

  private buildRobot(): void {
    const shell = new THREE.MeshStandardMaterial({ color: "#dfe3ea", roughness: 0.45, metalness: 0.1 });
    const dark = new THREE.MeshStandardMaterial({ color: "#2a2f38", roughness: 0.6, metalness: 0.3 });
    const glow = new THREE.MeshStandardMaterial({ color: "#7cf29c", emissive: "#7cf29c", emissiveIntensity: 1.4 });
    this.visor = glow;


    const torso = new THREE.Mesh(new RoundedBoxGeometry(0.26, 0.11, 0.46, 3, 0.04), shell);
    torso.position.y = HIP_Y + 0.05;
    torso.castShadow = true;
    const spine = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.02, 0.3), dark);
    spine.position.y = HIP_Y + 0.11;
    const head = new THREE.Mesh(new RoundedBoxGeometry(0.17, 0.09, 0.1, 3, 0.03), dark);
    head.position.set(0, HIP_Y + 0.07, -0.27);
    head.castShadow = true;
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.025, 0.01), glow);
    visor.position.set(0, HIP_Y + 0.08, -0.322);
    this.body.add(torso, spine, head, visor);

    // legs: front-left, front-right, back-left, back-right — trot pairs FL+BR, FR+BL
    const spots: [number, number, number][] = [
      [-0.15, -0.17, 0],
      [0.15, -0.17, Math.PI],
      [-0.15, 0.17, Math.PI],
      [0.15, 0.17, 0],
    ];
    for (const [x, z, phase] of spots) {
      const hip = new THREE.Group();
      hip.position.set(x, HIP_Y, z);
      const joint = new THREE.Mesh(new THREE.SphereGeometry(0.035, 16, 12), dark);
      const upper = new THREE.Mesh(new RoundedBoxGeometry(0.05, UPPER, 0.055, 2, 0.02), shell);
      upper.position.y = -UPPER / 2;
      upper.castShadow = true;
      const knee = new THREE.Group();
      knee.position.y = -UPPER;
      const kneeJ = new THREE.Mesh(new THREE.SphereGeometry(0.028, 14, 10), dark);
      const lower = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, LOWER, 10), dark);
      lower.position.y = -LOWER / 2;
      lower.castShadow = true;
      const foot = new THREE.Mesh(new THREE.SphereGeometry(0.026, 12, 10), dark);
      foot.position.y = -LOWER;
      knee.add(kneeJ, lower, foot);
      hip.add(joint, upper, knee);
      this.body.add(hip);
      this.legs.push({ hip, knee, phase, front: z < 0 });
    }
    this.robot.add(this.body);
  }

  // ---------- animation ----------
  private resize(): void {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private tick(t: number): void {
    const dt = Math.min(0.05, (t - this.lastT) / 1000);
    this.lastT = t;

    // ease speed and turn rate toward their targets
    this.speed += (this.targetSpeed - this.speed) * (1 - Math.exp(-dt / this.walkEase));
    this.side += (this.targetSide - this.side) * (1 - Math.exp(-dt / this.walkEase));
    this.turnRate += (this.targetTurn - this.turnRate) * (1 - Math.exp(-dt / this.turnEase));

    // turn, then walk along the facing (heading 0 → -z, away from the viewer)
    this.heading += this.turnRate * dt;
    // forward = (sin h, -cos h); robot's right = (cos h, sin h)
    this.robot.position.x += (Math.sin(this.heading) * this.speed + Math.cos(this.heading) * this.side) * dt;
    this.robot.position.z += (-Math.cos(this.heading) * this.speed + Math.sin(this.heading) * this.side) * dt;
    this.robot.rotation.y = -this.heading;

    // trot gait: stride from walking (forward swing) and turning (front/back legs step opposite ways)
    const walk = Math.max(-1, Math.min(1, this.speed / 0.5)); // negative = stepping backward
    const strafe = Math.max(-1, Math.min(1, this.side / 0.4));
    const spin = Math.max(-1, Math.min(1, this.turnRate / 0.5));
    const amt = Math.max(Math.abs(walk), Math.abs(spin), Math.abs(strafe));
    this.gait += dt * Math.PI * 2 * (1.6 + Math.hypot(this.speed, this.side) * 1.4);
    this.crouch += ((this.powered ? 0 : 1) - this.crouch) * (1 - Math.exp(-dt / 0.3));
    const hipBase = 0.45 + 0.65 * this.crouch; // fold the legs when powered off
    const kneeBase = -0.9 - 1.3 * this.crouch;
    for (const leg of this.legs) {
      const p = this.gait + leg.phase;
      const swing = Math.sin(p) * 0.45;
      const lift = Math.max(0, Math.cos(p)) * 0.9 * amt; // bend knee while the foot moves forward
      leg.hip.rotation.x = hipBase + swing * walk;
      // sideways: all legs swing the same way; turning: front and back legs swing opposite ways
      leg.hip.rotation.z = swing * (strafe * 0.6 + spin * (leg.front ? 0.6 : -0.6));
      leg.knee.rotation.x = kneeBase - lift;
    }
    // keep the feet on the ground: lower the body by however much the bent legs got shorter
    const legHeight = UPPER * Math.cos(hipBase) + LOWER * Math.cos(hipBase + kneeBase);
    this.body.position.y = legHeight - HIP_Y + Math.abs(Math.sin(this.gait)) * 0.012 * amt;
    this.body.rotation.z = Math.sin(this.gait) * 0.02 * amt;
    // idle breathing when standing
    this.body.position.y += Math.sin(t / 600) * 0.003 * (1 - amt) * (1 - this.crouch);
    this.visor.emissiveIntensity = 1.4 * (1 - this.crouch);
    this.visor.color.setRGB(0.49 * (1 - this.crouch) + 0.15 * this.crouch, 0.95 * (1 - this.crouch) + 0.15 * this.crouch, 0.61 * (1 - this.crouch) + 0.17 * this.crouch);

    // third-person chase camera: behind and a little above the robot, turning with its heading (eased)
    const target = this.robot.position;
    this.camHeading += wrapAngle(this.heading - this.camHeading) * (1 - Math.exp(-dt / CAM.headingEase));
    const fx = Math.sin(this.camHeading);
    const fz = -Math.cos(this.camHeading); // robot forward on the ground
    const want = new THREE.Vector3(target.x - fx * CAM.back, CAM.up, target.z - fz * CAM.back);
    this.camera.position.lerp(want, 1 - Math.exp(-dt / 0.15));
    this.camera.lookAt(target.x + fx * CAM.ahead, 0.18, target.z + fz * CAM.ahead);
    const half = MARKER_TILE / 2;
    for (const m of this.markers) {
      m.position.x = target.x + mod(m.position.x - target.x + half, MARKER_TILE) - half;
      m.position.z = target.z + mod(m.position.z - target.z + half, MARKER_TILE) - half;
    }
    this.sun.position.set(target.x + 3, 6, target.z + 2);
    this.sun.target.position.copy(target);

    this.renderer.render(this.scene, this.camera);
    requestAnimationFrame((tt) => this.tick(tt));
  }
}

function mod(a: number, n: number): number {
  return ((a % n) + n) % n;
}

/** Wrap an angle (radians) to (−π, π] so the camera turns the short way. */
function wrapAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}
