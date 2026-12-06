import { HandTracker } from "./handTracker";
import { handState, handPose, describe, type HandState } from "./handFeatures";
import type { Category, Scorer, ScoreResult } from "./types";

const FINGERS = ["thumb", "index", "middle", "ring", "pinky"] as const;

/**
 * How well one finger's state fits one pattern value.
 * Pattern values: "up" | "down" | "left" | "right" (extended that way), "extended" (any way), "curled", "any".
 * "any" counts half, so a specific pattern beats a vaguer one that also fits.
 */
function fit(state: string, want: string | undefined): number {
  if (!want || want === "any") return 0.5;
  const extended = state.startsWith("extended");
  if (want === "curled") return extended ? 0 : 1; // "folded" thumb counts as curled
  if (want === "extended") return extended ? 1 : 0;
  return extended && state.endsWith(want) ? 1 : 0;
}

/** Scores every gesture against the hand: softmax over matched fingers (5/5 vs 4/5 ≈ 95% vs 5%). */
export function matchGestures(state: HandState, categories: Category[]): Record<string, number> {
  const SHARPNESS = 3;
  const raw: Record<string, number> = {};
  let sum = 0;
  for (const c of categories) {
    if (!c.fingers) continue;
    const matched = FINGERS.reduce((n, f) => n + fit(state[f], c.fingers![f]), 0);
    raw[c.id] = Math.exp(SHARPNESS * matched);
    sum += raw[c.id];
  }
  for (const id in raw) raw[id] /= sum || 1;
  return raw;
}

/** MediaPipe hand landmarks → finger states → rule match against the patterns in gestures.json. No LLM. */
export class RuleScorer implements Scorer {
  readonly name: string;

  private constructor(private tracker: HandTracker) {
    this.name = `mediapipe(${tracker.delegate}) + rules`;
  }

  static async create(): Promise<RuleScorer> {
    return new RuleScorer(await HandTracker.create());
  }

  async score(video: HTMLVideoElement, categories: Category[]): Promise<ScoreResult> {
    const t0 = performance.now();
    const hand = this.tracker.detect(video);
    const zero = Object.fromEntries(categories.map((c) => [c.id, 0]));
    if (!hand) {
      return { scores: { ...zero, none: 1 }, latencyMs: performance.now() - t0, hand: null, fingers: null, pose: null, detail: "no hand" };
    }
    const state = handState(hand);
    const scores = { ...zero, ...matchGestures(state, categories) };
    return { scores, latencyMs: performance.now() - t0, hand: hand.image, fingers: state, pose: handPose(hand), detail: describe(state) };
  }
}
