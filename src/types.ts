/** What the robot does when a gesture is recognized (from gestures.json). Robot-relative. */
export interface RobotAction {
  /** Forward walking speed in m/s along the robot's current facing. */
  speed?: number;
  /** Turn-in-place rate in degrees/s: negative = left, positive = right. */
  turn?: number;
  /** Stop walking and turning. */
  stop?: boolean;
  /** Power: "off" (lies down, ignores other commands), "on", or "toggle". */
  power?: "toggle" | "on" | "off";
  /** Open-hand joystick: hand pose relative to the start point drives forward / sideways / turn. */
  drive?: boolean;
  /** Clear the joystick start point (the next open hand sets a new one). */
  reset?: boolean;
}

/** Per-finger rule: "up"|"down"|"left"|"right" (extended that way), "extended", "curled", or "any". */
export type FingerPattern = Partial<Record<"thumb" | "index" | "middle" | "ring" | "pinky", string>>;

export interface Category {
  id: string;
  label: string;
  emoji: string;
  /** Optional visual description sent to the model (falls back to label). */
  description?: string;
  /** Group key from gestures.json "groups" (e.g. military, dog). */
  group?: string;
  /** Finger pattern for rules mode (MediaPipe, no LLM). */
  fingers?: FingerPattern;
  /** Robot command; omitted = the robot keeps its current command. */
  action?: RobotAction;
}

/** Scores keyed by category id, each in [0,1], summing to ~1. */
export type Scores = Record<string, number>;

export interface ScoreResult {
  scores: Scores;
  latencyMs: number;
  /** Hand landmarks (mirrored, normalized) for the overlay; null = no hand. */
  hand?: { x: number; y: number }[] | null;
  /** Continuous hand pose (rules mode) for the joystick. */
  pose?: import("./handFeatures").HandPose | null;
  /** Discrete finger states (landmarks mode). */
  fingers?: Record<string, string> | null;
  /** Human-readable input that was decided on (e.g. finger states). */
  detail?: string;
  /** True when the decision came from cache / no model call was needed. */
  cached?: boolean;
}

/** Anything that can turn a video frame into per-category scores. */
export interface Scorer {
  readonly name: string;
  /** Classify the current frame. Must resolve with one score per category. */
  score(video: HTMLVideoElement, categories: Category[]): Promise<ScoreResult>;
}
