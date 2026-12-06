// Run: npm test — checks the finger-state geometry on synthetic hands (no camera/model needed).
import { handState } from "../src/handFeatures";
import type { Pt } from "../src/handTracker";
import { matchGestures } from "../src/ruleScorer";
import config from "../gestures.json";
import type { Category } from "../src/types";

const P = (x: number, y: number): Pt => ({ x, y, z: 0 });
/** A fist (palm facing camera, fingers curled) with the thumb placed by the caller. Coords: y grows downward. */
function hand(thumb: Pt[]): Pt[] {
  const pts: Pt[] = [P(0, 0)]; // 0 wrist
  pts.push(...thumb); // 1–4 thumb
  for (const x of [-0.3, -0.1, 0.1, 0.3]) {
    // MCP, PIP, DIP, TIP — curled: the tip folds back toward the wrist
    pts.push(P(x, -0.9), P(x, -1.2), P(x, -1.0), P(x, -0.8));
  }
  return pts;
}
const asHand = (pts: Pt[]) => ({ image: pts.map((p) => ({ ...p, x: (p.x + 2) / 4, y: (p.y + 2) / 4 })), world: pts, aspect: 1 });

const cases: [string, Pt[], string][] = [
  ["thumb level, pointing left", [P(-0.3, -0.2), P(-0.6, -0.35), P(-0.9, -0.45), P(-1.2, -0.5)], "extended, pointing left"],
  ["thumb level, pointing right", [P(0.3, -0.2), P(0.6, -0.35), P(0.9, -0.45), P(1.2, -0.5)], "extended, pointing right"],
  ["thumb 45° up-left (still left)", [P(-0.3, -0.2), P(-0.55, -0.45), P(-0.8, -0.7), P(-1.0, -0.95)], "extended, pointing left"],
  ["thumb straight up", [P(-0.3, -0.2), P(-0.4, -0.6), P(-0.45, -1.0), P(-0.5, -1.4)], "extended, pointing up"],
  ["thumb folded over fingers", [P(-0.25, -0.2), P(-0.2, -0.5), P(-0.1, -0.7), P(0.0, -0.85)], "folded"],
];
let fail = 0;
for (const [name, thumb, want] of cases) {
  const got = handState(asHand(hand(thumb))).thumb;
  const ok = got === want;
  if (!ok) fail++;
  console.log(`${ok ? "✅" : "❌"} ${name.padEnd(32)} → ${got}${ok ? "" : `  (expected ${want})`}`);
}
const s = handState(asHand(hand([P(-0.25, -0.2), P(-0.2, -0.5), P(-0.1, -0.7), P(0.0, -0.85)])));
const fingersOk = ["index", "middle", "ring", "pinky"].every((f) => s[f as keyof typeof s] === "curled");
console.log(`${fingersOk ? "✅" : "❌"} curled fingers detected as curled`);
if (!fingersOk) fail++;

// ---- rules: each sign's finger states → the gesture from gestures.json (≥ threshold = robot acts)
const cats = config.gestures as Category[];
const threshold = config.robot.threshold;
const E = "extended, pointing ";
const signs: [string, Record<string, string>][] = [
  ["drive", { thumb: E + "left", index: E + "up", middle: E + "up", ring: E + "up", pinky: E + "up" }],
  ["drive", { thumb: "folded", index: E + "down", middle: E + "down", ring: E + "down", pinky: E + "down" }], // tilted far forward
  ["fist", { thumb: "folded", index: "curled", middle: "curled", ring: "curled", pinky: "curled" }],
  ["fist", { thumb: E + "up", index: "curled", middle: "curled", ring: "curled", pinky: "curled" }], // thumb out still a fist
  ["power_off", { thumb: "folded", index: E + "up", middle: E + "up", ring: "curled", pinky: "curled" }],
  ["power_on", { thumb: "folded", index: E + "up", middle: "curled", ring: "curled", pinky: E + "up" }],
  ["power_on", { thumb: E + "left", index: E + "up", middle: "curled", ring: "curled", pinky: E + "up" }], // thumb out
  ["(unsure) pointing", { thumb: "folded", index: E + "up", middle: "curled", ring: "curled", pinky: "curled" }],
];
for (const [want, st] of signs) {
  const t0 = performance.now();
  const scores = matchGestures(st as never, cats);
  const ms = performance.now() - t0;
  const [top, p] = Object.entries(scores).sort((a, b) => b[1] - a[1])[0];
  const decided = p >= threshold ? top : "none (unsure)";
  const ok = want.startsWith("(unsure)") ? decided === "none (unsure)" : decided === want;
  if (!ok) fail++;
  console.log(`${ok ? "✅" : "❌"} rules: ${want.padEnd(20)} → ${decided.padEnd(14)} ${(p * 100).toFixed(0)}%  (${(ms * 1000).toFixed(0)} µs)`);
}
process.exit(fail ? 1 : 0);
