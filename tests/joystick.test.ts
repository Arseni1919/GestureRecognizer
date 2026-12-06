// Joystick maths on synthetic hands: pose → forward / sideways / turn.
import { handPose } from "../src/handFeatures";
import { driveCommand, makeAnchor, FlipDetector, DEFAULT_JOYSTICK as J } from "../src/joystick";
import type { Pt } from "../src/handTracker";
import config from "../gestures.json";

/** Upright open hand (y grows downward), rotated by steering roll (in the image plane) and forward tilt (toward camera). */
function makeHand(rollDeg: number, tiltDeg: number, shiftX = 0, liftY = 0) {
  const base: [number, number][] = [
    [0, 0], // 0 wrist
    [-0.03, -0.02], [-0.045, -0.04], [-0.055, -0.06], [-0.065, -0.08], // thumb
    [-0.03, -0.09], [-0.03, -0.13], [-0.03, -0.155], [-0.03, -0.175], // index
    [-0.01, -0.095], [-0.01, -0.14], [-0.01, -0.165], [-0.01, -0.185], // middle
    [0.01, -0.09], [0.01, -0.13], [0.01, -0.155], [0.01, -0.172], // ring
    [0.03, -0.08], [0.03, -0.11], [0.03, -0.13], [0.03, -0.145], // pinky
  ];
  const r = (rollDeg * Math.PI) / 180;
  const t = (tiltDeg * Math.PI) / 180;
  const world: Pt[] = base.map(([x, y]) => {
    const yt = y * Math.cos(t); // tilt: fingers swing toward the camera (z < 0)
    const z = y * Math.sin(t);
    return { x: x * Math.cos(r) - yt * Math.sin(r), y: x * Math.sin(r) + yt * Math.cos(r), z };
  });
  const image = world.map((p) => ({ x: 0.5 + shiftX + p.x * 2, y: 0.6 - liftY + p.y * 2, z: p.z }));
  return { image, world, aspect: 1 };
}

const start = makeAnchor(handPose(makeHand(0, 0)));
let fail = 0;
const check = (name: string, cond: boolean, info: string) => { if (!cond) fail++; console.log(`${cond ? "✅" : "❌"} ${name.padEnd(40)} ${info}`); };
const run = (roll: number, tilt: number, shift = 0, lift = 0) => driveCommand(handPose(makeHand(roll, tilt, shift, lift)), { ...start }, J);
const fmt = (d: ReturnType<typeof run>) => `fwd ${d.forward.toFixed(2)} · side ${d.sideways.toFixed(2)} · turn ${d.turn.toFixed(0)} | lift ${d.lift.toFixed(2)} roll ${d.roll.toFixed(0)}° shift ${d.shift.toFixed(2)}`;

let d = run(0, 0);       check("upright at start → stand still", d.forward === 0 && d.sideways === 0 && d.turn === 0, fmt(d));
// knuckle width in the synthetic hand ≈ 0.12 image units → 1 hand width ≈ 0.12
d = run(0, 0, 0, 0.03);  check("small raise (dead zone) → still", d.forward === 0, fmt(d));
d = run(0, 0, 0, 0.15);  check("raise ~1.25 hands → partial forward", d.forward > 0.3 && d.forward < J.maxForward, fmt(d));
d = run(0, 0, 0, 0.30);  check("raise ~2.5 hands → max forward", Math.abs(d.forward - J.maxForward) < 1e-9, fmt(d));
d = run(0, 0, 0, -0.15); check("lower ~1.25 hands → partial backward", d.forward < -0.1 && d.forward > -J.maxBackward, fmt(d));
d = run(0, 0, 0, -0.30); check("lower ~2.5 hands → max backward", Math.abs(d.forward + J.maxBackward) < 1e-9, fmt(d));
d = run(0, 50);          check("tilting the hand no longer moves the robot", d.forward === 0 && d.turn === 0 && d.sideways === 0, fmt(d));
d = run(30, 0);          check("steer right 30° → turn right", d.turn > 0 && d.forward === 0, fmt(d));
d = run(-30, 0);         check("steer left 30° → turn left", d.turn < 0, fmt(d));
d = run(0, 0, 0.12);     check("hand moved right → sideways right", d.sideways > 0 && d.forward === 0, fmt(d));
d = run(0, 0, -0.12);    check("hand moved left → sideways left", d.sideways < 0, fmt(d));
d = run(0, 0, 0.02);     check("tiny shift (dead zone) → no sideways", d.sideways === 0, fmt(d));
d = run(25, 0, 0.1, 0.2); check("moving + rotating → moves, turning locked", d.forward > 0 && d.sideways > 0 && d.turn === 0, fmt(d));
d = run(25, 0, -0.2, -0.2); check("down-left + rotating → back + left, turning locked", d.forward < 0 && d.sideways < 0 && d.turn === 0, fmt(d));
d = run(30, 0);          check("inside the square + rotating → turns, no movement", d.turn > 0 && d.turning && d.forward === 0 && d.sideways === 0, fmt(d));
{
  // sequence on one anchor: turn in place → big rotation (palm swings) keeps turning → leave the square while
  // turning → turning stops and movement takes over immediately
  const a = { ...start };
  const step = (roll: number, dx = 0, dy = 0) => driveCommand(handPose(makeHand(roll, 0, dx, dy)), a, J);
  const s1 = step(25);
  const s2 = step(40); // rotation swings the real palm out — not "leaving"
  const s3 = step(40, 0, 0.2); // hand really raised out of the square while turning
  const s4 = step(0, 0, 0.2); // finger straight, still outside
  const s5 = step(30, 0, 0.2); // rotating while outside (move mode) → ignored
  const s6 = step(30, 0, 0); // back in the square, rotated → turns again
  check("turn in place", s1.turning && s1.turn > 0, fmt(s1));
  check("rotation's own swing doesn't count as leaving", s2.turning && s2.turn > 0 && s2.shift > J.shiftDeadzone, fmt(s2));
  check("leave the square while turning → turning stops, moves forward right away", !s3.turning && s3.turn === 0 && s3.forward > 0, fmt(s3));
  check("finger straight outside → keeps moving", s4.forward > 0 && s4.turn === 0, fmt(s4));
  check("rotating while outside → no turning", !s5.turning && s5.turn === 0 && s5.forward > 0, fmt(s5));
  check("back in the square, rotated → turns again", s6.turning && s6.turn > 0, fmt(s6));
}
d = run(30, 0);          check("steering doesn't cause forward/back", d.forward === 0, fmt(d));
const r = run(30, 0), l = run(-30, 0);
check("steering is symmetric (±30° → same speed)", Math.abs(r.turn + l.turn) < 1, `right ${r.turn.toFixed(1)} · left ${l.turn.toFixed(1)}`);
check("steering 30° stays inside the rest square (no sideways)", run(30, 0).sideways === 0, `shift ${run(30, 0).shift.toFixed(2)} hands`);
{
  // angle relative to the captured hand; movement along fixed screen axes, relative to the START position
  const t = makeAnchor(handPose(makeHand(25, 0)));
  const at = (dx: number, dy: number, roll = 25) => driveCommand(handPose(makeHand(roll, 0, dx, dy)), { ...t }, J);
  const z = at(0, 0);
  check("captured at 25° → that's 0° (no turning)", z.turn === 0 && z.roll === 0, fmt(z));
  const tr = at(0, 0, 55);
  check("…+30° from the captured angle → turns right", tr.turn > 0 && Math.abs(tr.turn - run(30, 0).turn) < 1, fmt(tr));
  const up = at(0, 0.15);
  check("palm straight up the screen → forward only (fixed axes)", up.forward > 0.3 && up.sideways === 0, fmt(up));
  const right = at(0.15, 0);
  check("palm straight right on screen → sideways only", right.sideways > 0 && right.forward === 0, fmt(right));
}

// ---- turning the hand over (palm ↔ back) resets the start point
const flipped = (h: ReturnType<typeof makeHand>) => ({ ...h, image: h.image.map((p) => ({ ...p, x: 1 - p.x })) });
const front = handPose(makeHand(0, 0)), back = handPose(flipped(makeHand(0, 0)));
check("front and back report opposite sides", front.facing !== 0 && back.facing === -front.facing, `front ${front.facing} · back ${back.facing}`);
const edge = handPose(makeHand(0, 88));
check("hand seen edge-on → side unknown (0)", edge.facing === 0, `facing ${edge.facing}`);
{
  const fd = new FlipDetector(3), a = makeAnchor(front);
  const seq = [back, back].map((p) => fd.update(a, p));
  check("2 flipped frames → no reset yet", !seq.some(Boolean), seq.join(","));
  check("3rd flipped frame → reset", fd.update(a, back), "");
  const fd2 = new FlipDetector(3), a2 = makeAnchor(front);
  const noisy = [back, front, back, front, edge, back].map((p) => fd2.update(a2, p));
  check("noisy single frames → never reset", !noisy.some(Boolean), noisy.join(","));
  const fd3 = new FlipDetector(3), a3 = makeAnchor(front);
  const tilting = [...Array(10)].map(() => fd3.update(a3, edge));
  check("edge-on hand (side unknown) → never reset", !tilting.some(Boolean), "");
}
{
  const pose = handPose(makeHand(40, 0, 0.05, 0.05));
  const dc = driveCommand(pose, { ...start }, J);
  check("dot = the real palm centre (also when rotated)", dc.px === pose.cx && dc.py === pose.cy, `rotated 40°: dot (${dc.px.toFixed(3)}, ${dc.py.toFixed(3)})`);
}
{
  // with the real gestures.json: rotating (around the wrist) just past the safe angle must still start a turn,
  // i.e. the palm swing at that angle stays inside the rest square
  const C = { ...J, ...config.robot.joystick };
  const a = makeAnchor(handPose(makeHand(0, 0)));
  const d = driveCommand(handPose(makeHand(C.rollDeadzone + 2, 0)), { ...a }, C);
  check(`real config: rotate to ${C.rollDeadzone + 2}° from START → turn mode starts`, d.turning && d.turn > 0, fmt(d) + ` | square ±${C.shiftDeadzone}`);
  // same rotation but pivoting at the palm: shift the rotated hand so its palm centre is back at START
  const rotated = makeHand(C.rollDeadzone + 2, 0);
  const pc = handPose(rotated);
  const dx = a.cx - pc.cx, dy = a.cy - pc.cy;
  const atPalm = { ...rotated, image: rotated.image.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy })) };
  const d2 = driveCommand(handPose(atPalm), { ...a }, C);
  check(`real config: same rotation pivoting at the palm → turn mode starts`, d2.turning && d2.turn > 0, fmt(d2));
}
process.exit(fail ? 1 : 0);
