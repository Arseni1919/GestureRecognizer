import { HandTracker } from "./handTracker";
import { handState, describe } from "./handFeatures";
import type { Category, Scorer, ScoreResult } from "./types";

/**
 * MediaPipe hand landmarks → discrete finger states → d1 decides (text only, no image).
 * - no hand → "none" instantly, no model call
 * - same finger states as before → cached d1 answer, no model call
 */
export class LandmarkScorer implements Scorer {
  readonly name: string;
  private cache = new Map<string, Record<string, number>>();
  private cacheKey = "";

  private constructor(
    private tracker: HandTracker,
    private model: string,
    private instructions: string,
    private endpoint = "/ollama/v1/systemone",
  ) {
    this.name = `mediapipe(${tracker.delegate}) + ${model}`;
  }

  static async create(model: string, instructions: string): Promise<LandmarkScorer> {
    return new LandmarkScorer(await HandTracker.create(), model, instructions);
  }

  async score(video: HTMLVideoElement, categories: Category[]): Promise<ScoreResult> {
    const t0 = performance.now();
    const hand = this.tracker.detect(video);
    const zero = Object.fromEntries(categories.map((c) => [c.id, 0]));

    if (!hand) {
      const scores = { ...zero, none: 1 };
      return { scores, latencyMs: performance.now() - t0, hand: null, fingers: null, detail: "no hand", cached: true };
    }

    const state = handState(hand);
    const detail = describe(state);
    // gestures the model chooses between: everything except "none" (that is decided by the tracker)
    const options = categories.filter((c) => c.id !== "none");
    const criteria = Object.fromEntries(options.map((c) => [c.id, c.description || c.label]));
    const key = JSON.stringify(criteria);
    if (key !== this.cacheKey) {
      this.cache.clear(); // gestures changed → old answers are invalid
      this.cacheKey = key;
    }

    const stateKey = JSON.stringify(state);
    let probs = this.cache.get(stateKey);
    const cached = !!probs;
    if (!probs) {
      const res = await fetch(this.endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: this.model,
          keep_alive: -1,
          state: { hand: state },
          questions: { gesture: { type: "choice", instructions: this.instructions, criteria } },
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
      probs = json.answers.gesture.probabilities as Record<string, number>;
      this.cache.set(stateKey, probs);
    }
    return { scores: { ...zero, ...probs }, latencyMs: performance.now() - t0, hand: hand.image, fingers: state, detail, cached };
  }
}
