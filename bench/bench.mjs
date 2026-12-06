// Benchmark an Ollama decision model on labelled gesture images.
// Usage: node bench/bench.mjs --model d1:3b --sizes 0,320,224,160 [--limit 60]
import { readFileSync, mkdirSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const MODEL = arg("model", "d1:3b");
const SIZES = arg("sizes", "0,320,224,160").split(",").map(Number); // 0 = original
const LIMIT = Number(arg("limit", 999));
const HOST = arg("host", "http://localhost:11434");
const DATA = "bench/data/hagrid";
const CACHE = "bench/data/.resized";

export const CRITERIA = {
  thumbs_up: "thumb up, other fingers curled",
  peace: "index and middle finger raised in a V",
  open_palm: "flat open hand, all fingers extended",
  fist: "closed fist",
  ok: "thumb and index finger form a circle",
  pointing: "only index finger extended",
  none: "no clear hand gesture",
};

function imageB64(file, size) {
  let p = join(DATA, file);
  if (size > 0) {
    const out = join(CACHE, String(size), file);
    if (!existsSync(out)) {
      mkdirSync(join(CACHE, String(size)), { recursive: true });
      execFileSync("sips", ["-Z", String(size), "-s", "formatOptions", "80", p, "--out", out], { stdio: "ignore" });
    }
    p = out;
  }
  return readFileSync(p).toString("base64");
}

async function classify(b64) {
  const t0 = performance.now();
  const r = await fetch(`${HOST}/v1/systemone`, {
    method: "POST",
    body: JSON.stringify({
      model: MODEL, keep_alive: -1,
      state: "A camera frame of a person showing a hand gesture.",
      images: [b64],
      questions: { gesture: { type: "choice", instructions: "Which hand gesture is the person showing?", criteria: CRITERIA } },
    }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(JSON.stringify(j));
  return { ms: performance.now() - t0, ans: j.answers.gesture, tokens: j.usage?.input_tokens };
}

const manifest = JSON.parse(readFileSync(join(DATA, "manifest.json"), "utf8")).slice(0, LIMIT);
await classify(imageB64(manifest[0].file, 224)); // warm-up
const pct = (a, q) => a.slice().sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(q * a.length))];

console.log(`model=${MODEL} images=${manifest.length}`);
console.log("size  | tokens | p50 ms | p90 ms | fps  | top-1 acc | mean p(true)");
for (const size of SIZES) {
  const lat = []; let correct = 0, pTrue = 0, tokens = 0;
  const confusion = {};
  for (const m of manifest) {
    const { ms, ans, tokens: t } = await classify(imageB64(m.file, size));
    lat.push(ms); tokens = t;
    if (ans.choice === m.label) correct++; else confusion[`${m.label}→${ans.choice}`] = (confusion[`${m.label}→${ans.choice}`] ?? 0) + 1;
    pTrue += ans.probabilities[m.label] ?? 0;
  }
  const p50 = pct(lat, 0.5);
  console.log(`${String(size || "orig").padEnd(5)} | ${String(tokens).padStart(6)} | ${p50.toFixed(0).padStart(6)} | ${pct(lat, 0.9).toFixed(0).padStart(6)} | ${(1000 / p50).toFixed(1).padStart(4)} | ${((100 * correct) / manifest.length).toFixed(0).padStart(8)}% | ${(pTrue / manifest.length).toFixed(2)}`);
  console.log("        errors:", JSON.stringify(confusion));
}
