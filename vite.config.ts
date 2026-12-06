import { defineConfig, type Plugin } from "vite";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const GESTURES_FILE = resolve(__dirname, "gestures.json");

/** Pretty-print with one gesture per line so the file stays easy to hand-edit. */
function formatConfig(cfg: { gestures: unknown[] } & Record<string, unknown>): string {
  const { gestures, ...rest } = cfg;
  const head = JSON.stringify(rest, null, 2).slice(0, -2); // drop closing "\n}"
  const items = gestures.map((g) => "    " + JSON.stringify(g).replace(/","/g, '", "').replace(/":/g, '": ')).join(",\n");
  return `${head},\n  "gestures": [\n${items}\n  ]\n}\n`;
}

/** Serves gestures.json at /api/gestures (GET/PUT) and reloads the page when the file changes. */
function gesturesApi(): Plugin {
  return {
    name: "gestures-api",
    configureServer(server) {
      server.watcher.add(GESTURES_FILE);
      server.watcher.on("change", (f) => {
        if (resolve(f) === GESTURES_FILE) server.ws.send({ type: "full-reload" });
      });
      server.middlewares.use("/api/gestures", async (req, res) => {
        try {
          if (req.method === "GET") {
            res.setHeader("Content-Type", "application/json");
            res.end(await readFile(GESTURES_FILE, "utf8"));
            return;
          }
          if (req.method === "PUT") {
            let body = "";
            for await (const chunk of req) body += chunk;
            const cfg = JSON.parse(body);
            if (!Array.isArray(cfg?.gestures)) throw new Error("gestures must be an array");
            await writeFile(GESTURES_FILE, formatConfig(cfg));
            res.end('{"ok":true}');
            return;
          }
          res.statusCode = 405;
          res.end();
        } catch (e) {
          res.statusCode = 400;
          res.end(JSON.stringify({ error: (e as Error).message }));
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [gesturesApi()],
  server: {
    // Proxy /ollama → local Ollama so the browser avoids CORS.
    proxy: {
      "/ollama": { target: "http://localhost:11434", changeOrigin: true, rewrite: (p) => p.replace(/^\/ollama/, "") },
    },
  },
});
