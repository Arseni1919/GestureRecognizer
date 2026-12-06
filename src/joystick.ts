import type { HandPose } from "./handFeatures";

/** Joystick tuning (gestures.json → robot.joystick). Angles in degrees, shift in knuckle-widths. */
export interface JoystickConfig {
  maxForward: number; // m/s with the hand at full height above the start point
  maxBackward: number; // m/s with the hand at full depth below the start point
  maxSideways: number; // m/s at full sideways shift
  maxTurn: number; // °/s at full steering tilt
  liftDeadzone: number; // vertical offset (in hand widths) below this = stand still
  liftFull: number; // vertical offset at which forward/backward speed is max
  rollDeadzone: number; // steering tilt below this = no turning
  rollFull: number; // steering tilt at which turning is max
  shiftDeadzone: number; // sideways offset (in hand widths) below this = no sideways
  shiftFull: number; // sideways offset at which sideways speed is max
  resetAfterMs: number; // hand missing this long → start point is cleared (brief tracking drops don't reset)
}

export const DEFAULT_JOYSTICK: JoystickConfig = {
  maxForward: 1.4,
  maxBackward: 0.6,
  maxSideways: 0.6,
  maxTurn: 45,
  liftDeadzone: 0.6,
  liftFull: 1.3,
  rollDeadzone: 18,
  rollFull: 35,
  shiftDeadzone: 0.6,
  shiftFull: 1.3,
  resetAfterMs: 400,
};

export interface Anchor {
  cx: number;
  cy: number;
  /**
   * Index-finger direction at the start (°, 0 = up, + = clockwise). Everything is relative to it:
   * turning = rotation away from it; forward/back = movement along it; sideways = movement across it.
   */
  roll0: number;
  /** Which side of the hand faced the camera at the start (0 = not known yet). Turning the hand over resets the start. */
  facing: 1 | -1 | 0;
  /**
   * Turn mode: entered by rotating past the safe angle while the palm is inside its square; held while the hand
   * stays rotated (even if the rotation swings the palm out). Movement is paused in turn mode.
   */
  turning: boolean;
}

/** Start point for a newly opened (upright) hand. */
export function makeAnchor(pose: HandPose): Anchor {
  return {
    cx: pose.cx,
    cy: pose.cy,
    roll0: pose.rollDeg,
    facing: pose.facing,
    turning: false,
  };
}

export interface DriveCommand {
  forward: number; // m/s, − = backward
  sideways: number; // m/s, + = right
  turn: number; // °/s, + = right
  lift: number; // raw inputs, for display: vertical offset (hand widths, + = up)
  roll: number;
  shift: number; // sideways offset (hand widths, + = right)
  px: number; // palm centre used for the offsets, for drawing
  py: number;
  /** Rotating can turn the robot now: in turn mode, or palm inside its square. */
  canTurn: boolean;
  /** In turn mode (turning in place, movement paused). */
  turning: boolean;
}

/** a − b wrapped to (−180°, 180°]. */
export function angleDiff(a: number, b: number): number {
  return ((((a - b + 180) % 360) + 360) % 360) - 180;
}

/** 0 inside the dead zone, ramps linearly to 1 at `full`. */
function ramp(v: number, dead: number, full: number): number {
  return Math.max(0, Math.min(1, (v - dead) / (full - dead || 1)));
}

export function driveCommand(pose: HandPose, anchor: Anchor, cfg: JoystickConfig = DEFAULT_JOYSTICK): DriveCommand {
  const palm = { x: pose.cx, y: pose.cy }; // the real palm centre — exactly what's drawn as the dot
  // movement in the START frame: "forward" = the index direction at START, "right" = 90° clockwise from it
  const r0 = (anchor.roll0 * Math.PI) / 180;
  const fwdAxis = { x: Math.sin(r0), y: -Math.cos(r0) }; // image y grows downward
  const rightAxis = { x: Math.cos(r0), y: Math.sin(r0) };
  const dx = palm.x - anchor.cx;
  const dy = palm.y - anchor.cy;
  const w = pose.width || 1e-6;
  const lift = (dx * fwdAxis.x + dy * fwdAxis.y) / w; // hand widths along the start index direction (+ = forward)
  const shift = (dx * rightAxis.x + dy * rightAxis.y) / w; // hand widths across it (+ = right)
  const roll = angleDiff(pose.rollDeg, anchor.roll0); // index-finger rotation since START
  const inSquare = Math.abs(lift) < cfg.liftDeadzone && Math.abs(shift) < cfg.shiftDeadzone;
  const rotated = Math.abs(roll) > cfg.rollDeadzone;
  if (anchor.turning) anchor.turning = rotated; // leave turn mode once the finger is back in the safe angle
  else if (rotated && inSquare) anchor.turning = true; // enter only from inside the square
  const moving = !anchor.turning;
  return {
    forward: !moving
      ? 0
      : lift >= 0
        ? cfg.maxForward * ramp(lift, cfg.liftDeadzone, cfg.liftFull)
        : -cfg.maxBackward * ramp(-lift, cfg.liftDeadzone, cfg.liftFull),
    sideways: moving ? Math.sign(shift) * cfg.maxSideways * ramp(Math.abs(shift), cfg.shiftDeadzone, cfg.shiftFull) : 0,
    // turn in place (turn mode), then move — never both
    turn: anchor.turning ? Math.sign(roll) * cfg.maxTurn * ramp(Math.abs(roll), cfg.rollDeadzone, cfg.rollFull) : 0,
    lift,
    roll,
    shift,
    px: palm.x,
    py: palm.y,
    canTurn: anchor.turning || inSquare,
    turning: anchor.turning,
  };
}

/**
 * Tracks whether the hand was turned over relative to the start point.
 * Returns true once the opposite side has been seen for `frames` frames in a row (ignores single noisy frames).
 */
export class FlipDetector {
  private streak = 0;
  constructor(private frames = 3) {}
  update(anchor: Anchor, pose: HandPose): boolean {
    if (anchor.facing === 0) {
      anchor.facing = pose.facing; // learn the start side as soon as it's clear
      return false;
    }
    if (pose.facing !== 0 && pose.facing !== anchor.facing) this.streak++;
    else if (pose.facing === anchor.facing) this.streak = 0;
    if (this.streak >= this.frames) {
      this.streak = 0;
      return true;
    }
    return false;
  }
}
