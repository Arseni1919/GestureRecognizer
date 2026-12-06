import { FilesetResolver, HandLandmarker } from "@mediapipe/tasks-vision";

/** One landmark in normalized image coords (0..1), already mirrored to match the on-screen selfie view. */
export interface Pt {
  x: number;
  y: number;
  z: number;
}

export interface Hand {
  image: Pt[];
  world: Pt[];
  aspect: number;
}

/** MediaPipe Hand Landmarker (21 points per hand), running in the browser on the GPU. */
export class HandTracker {
  private constructor(
    private lm: HandLandmarker,
    readonly delegate: "GPU" | "CPU",
  ) {}

  static async create(): Promise<HandTracker> {
    const fileset = await FilesetResolver.forVisionTasks("/mediapipe-wasm");
    const make = (delegate: "GPU" | "CPU") =>
      HandLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: "/models/hand_landmarker.task", delegate },
        runningMode: "VIDEO",
        numHands: 1,
        minHandDetectionConfidence: 0.5,
        minHandPresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });
    try {
      return new HandTracker(await make("GPU"), "GPU");
    } catch (e) {
      console.warn("MediaPipe GPU delegate failed, using CPU:", e);
      return new HandTracker(await make("CPU"), "CPU");
    }
  }

  private lastTs = -1;

  /**
   * Returns the hand (mirrored like the screen), or null when no hand is visible.
   * - image: normalized 0..1 coords for drawing
   * - world: 3D metric coords (hand-centered) — undistorted, used for finger shape
   * - aspect: video width / height, to make image-coord directions aspect-correct
   */
  detect(video: HTMLVideoElement): Hand | null {
    let ts = performance.now();
    if (ts <= this.lastTs) ts = this.lastTs + 1; // VIDEO mode needs strictly increasing timestamps
    this.lastTs = ts;
    const res = this.lm.detectForVideo(video, ts);
    const img = res.landmarks[0];
    const world = res.worldLandmarks[0];
    if (!img || !world) return null;
    return {
      image: img.map((p) => ({ x: 1 - p.x, y: p.y, z: p.z })),
      world: world.map((p) => ({ x: -p.x, y: p.y, z: p.z })),
      aspect: video.videoWidth / video.videoHeight || 16 / 9,
    };
  }
}
