import type { Category, Scorer, ScoreResult } from "./types";

/**
 * Scores frames with an Ollama *decision model* (e.g. Liquid AI d1) via /v1/systemone.
 * One forward pass, zero output tokens → a probability for every category.
 */
export class OllamaScorer implements Scorer {
  readonly name: string;
  private canvas = document.createElement("canvas");
  private ctx = this.canvas.getContext("2d")!;

  constructor(
    private model = "d1:2b-nvfp4",
    private maxSide = 224, // frame is downscaled so its longest side is this many px
    private prompt: { state: string; instructions: string; mirror?: boolean } = { state: "A camera frame of a person showing a hand gesture.", instructions: "Which hand gesture is the person showing?" },
    private endpoint = "/ollama/v1/systemone",
  ) {
    this.name = `${model} @ ${maxSide}px`;
  }

  private grabFrame(video: HTMLVideoElement): string {
    const s = this.maxSide / Math.max(video.videoWidth, video.videoHeight);
    const w = Math.round(video.videoWidth * s);
    const h = Math.round(video.videoHeight * s);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    // high-quality downscale: the default filter aliases away thin fingers (1280 → 224 px)
    this.ctx.imageSmoothingEnabled = true;
    this.ctx.imageSmoothingQuality = "high";
    if (this.prompt.mirror) {
      // match the on-screen selfie view so "left" means the person's left = image left
      this.ctx.setTransform(-1, 0, 0, 1, w, 0);
    } else {
      this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
    this.ctx.drawImage(video, 0, 0, w, h);
    return this.canvas.toDataURL("image/jpeg", 0.8).split(",")[1];
  }

  async score(video: HTMLVideoElement, categories: Category[]): Promise<ScoreResult> {
    if (categories.length < 2) throw new Error("need ≥ 2 categories");
    const t0 = performance.now();
    const criteria: Record<string, string> = {};
    for (const c of categories) criteria[c.id] = c.description || c.label;

    const res = await fetch(this.endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: this.model,
        keep_alive: -1,
        state: this.prompt.state,
        images: [this.grabFrame(video)],
        questions: {
          gesture: { type: "choice", instructions: this.prompt.instructions, criteria },
        },
      }),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
    return { scores: json.answers.gesture.probabilities, latencyMs: performance.now() - t0 };
  }
}
