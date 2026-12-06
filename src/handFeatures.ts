import type { Hand, Pt } from "./handTracker";

/**
 * Turns 21 hand landmarks into a short, discrete description of the hand shape.
 * Discrete on purpose: a held gesture yields the same description every frame, so d1's answer can be cached.
 *
 * Landmark indices: 0 wrist · thumb 1–4 · index 5–8 · middle 9–12 · ring 13–16 · pinky 17–20 (MCP, PIP, DIP, TIP).
 * Extended/curled uses 3D world coords (true proportions); directions use aspect-corrected image coords.
 */
export type HandState = Record<"thumb" | "index" | "middle" | "ring" | "pinky", string>;

const dist3 = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

export function handState(hand: Hand): HandState {
  const w = hand.world;
  const im = hand.image;

  /**
   * Screen direction of landmark a → b (y grows downward).
   * hBias < 1 favours left/right: 0.7 counts up to ~55° from horizontal as sideways.
   */
  const direction = (a: number, b: number, hBias = 1): "up" | "down" | "left" | "right" => {
    const dx = (im[b].x - im[a].x) * hand.aspect;
    const dy = im[b].y - im[a].y;
    if (Math.abs(dx) > Math.abs(dy) * hBias) return dx < 0 ? "left" : "right";
    return dy < 0 ? "up" : "down";
  };

  // A finger is extended when its tip is clearly farther from the wrist than its middle joint (PIP).
  const finger = (mcp: number, pip: number, tip: number): string => {
    const extended = dist3(w[0], w[tip]) > dist3(w[0], w[pip]) * 1.15;
    return extended ? `extended, pointing ${direction(mcp, tip)}` : "curled";
  };

  // The thumb is extended when its tip reaches away from the pinky side (a folded thumb tucks back toward it)
  // and is not resting on the index knuckle.
  const palm = dist3(w[0], w[9]) || 1e-6;
  const thumbOut = dist3(w[4], w[17]) > dist3(w[3], w[17]) * 1.1 && dist3(w[4], w[5]) / palm > 0.4;
  // thumbs are rarely held level, so a diagonal thumb still counts as left/right
  const thumb = thumbOut ? `extended, pointing ${direction(2, 4, 0.7)}` : "folded";

  return {
    thumb,
    index: finger(5, 6, 8),
    middle: finger(9, 10, 12),
    ring: finger(13, 14, 16),
    pinky: finger(17, 18, 20),
  };
}

/** Compact one-line form for the on-screen readout: arrow = extended in that direction, ✕ = curled/folded. */
export function describe(s: HandState): string {
  const arrow: Record<string, string> = { up: "↑", down: "↓", left: "←", right: "→" };
  const short = (v: string) => (v.startsWith("extended") ? arrow[v.split(" ").pop()!] : "✕");
  return `thumb ${short(s.thumb)} · index ${short(s.index)} · middle ${short(s.middle)} · ring ${short(s.ring)} · pinky ${short(s.pinky)}`;
}

/**
 * Continuous hand pose for joystick control, all from the 2D image (mirrored selfie view: "right" = the user's right).
 * - cx, cy: palm centre in aspect-correct units (the START point and offsets are measured here)
 * - width: knuckle-line length (index → pinky base) — the scale for offsets, so distance to the camera doesn't matter
 * - rollDeg: direction of the index finger (knuckle → tip): 0 = straight up, + = clockwise (leaning right)
 * - facing: which side of the hand faces the camera, +1 / −1 (which is "palm" depends on left vs right hand);
 *   0 = can't tell (hand seen edge-on)
 */
export interface HandPose {
  cx: number;
  cy: number;
  wx: number; // wrist (pivot of steering), same units
  wy: number;
  width: number;
  rollDeg: number;
  facing: 1 | -1 | 0;
}

export function handPose(hand: Hand): HandPose {
  const im = hand.image;
  const a = hand.aspect;
  let kx = (im[17].x - im[5].x) * a;
  let ky = im[17].y - im[5].y;
  if (kx < 0) {
    kx = -kx; // orient left → right on screen (either hand, palm or back facing)
    ky = -ky;
  }
  const width = Math.hypot(kx, ky) || 1e-6;
  return {
    // palm centre: mean of the wrist and the four knuckles
    cx: ([0, 5, 9, 13, 17].reduce((t, i) => t + im[i].x, 0) / 5) * a,
    cy: [0, 5, 9, 13, 17].reduce((t, i) => t + im[i].y, 0) / 5,
    wx: im[0].x * a,
    wy: im[0].y,
    width,
    rollDeg: (Math.atan2((im[8].x - im[5].x) * a, -(im[8].y - im[5].y)) * 180) / Math.PI,
    facing: facingOf(im, a),
  };
}

/**
 * Winding of wrist → index knuckle → pinky knuckle on screen. It reverses when the hand is turned over.
 * Only trusted when the triangle is clearly open (|sin| > 0.25); otherwise 0 = unknown.
 */
function facingOf(im: Pt[], a: number): 1 | -1 | 0 {
  const ax = (im[5].x - im[0].x) * a;
  const ay = im[5].y - im[0].y;
  const bx = (im[17].x - im[0].x) * a;
  const by = im[17].y - im[0].y;
  const sin = (ax * by - ay * bx) / ((Math.hypot(ax, ay) * Math.hypot(bx, by)) || 1e-6);
  if (Math.abs(sin) < 0.25) return 0;
  return sin > 0 ? 1 : -1;
}
