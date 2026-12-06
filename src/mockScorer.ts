import type { Category, Scorer, ScoreResult } from "./types";

/** Fake scorer: one category "wins" for a couple of seconds, others jitter. */
export class MockScorer implements Scorer {
  readonly name = "mock (no model)";
  private winner = 0;
  private switchAt = 0;

  async score(_video: HTMLVideoElement, categories: Category[]): Promise<ScoreResult> {
    const t0 = performance.now();
    await new Promise((r) => setTimeout(r, 30 + Math.random() * 40));
    const now = performance.now();
    if (now > this.switchAt) {
      this.winner = Math.floor(Math.random() * categories.length);
      this.switchAt = now + 1800 + Math.random() * 1500;
    }
    const raw = categories.map((_, i) => (i === this.winner ? 8 + Math.random() * 1.5 : 0.2 + Math.random() * 0.3));
    const sum = raw.reduce((a, b) => a + b, 0) || 1;
    const scores: Record<string, number> = {};
    categories.forEach((c, i) => (scores[c.id] = raw[i] / sum));
    return { scores, latencyMs: performance.now() - t0 };
  }
}
