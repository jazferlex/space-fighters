// Local stand-in for Vercel: serves public/ and api/room.js.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import * as room from "../api/room.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".png": "image/png" };
const port = Number(process.env.PORT ?? 3210);

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  try {
    if (url.pathname === "/api/room") {
      const handler = room[req.method];
      if (!handler) return res.writeHead(405).end();
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const reply = await handler(new Request(url, {
        method: req.method, headers: req.headers, body: chunks.length ? Buffer.concat(chunks) : undefined,
      }));
      return res.writeHead(reply.status, Object.fromEntries(reply.headers)).end(await reply.text());
    }
    // /dev/two.html shows both players side by side for testing
    const file = url.pathname === "/dev/two.html" ? "dev/two.html"
      : join("public", normalize(url.pathname === "/" ? "/index.html" : url.pathname));
    res.writeHead(200, { "Content-Type": types[extname(file)] ?? "application/octet-stream", "Cache-Control": "no-store" })
      .end(await readFile(join(root, file)).catch(() => { throw 404; }));
  } catch (e) {
    if (e !== 404) console.error(e);
    if (!res.headersSent) res.writeHead(e === 404 ? 404 : 500);
    res.end();
  }
}).listen(port, "127.0.0.1", () => console.log(`http://localhost:${port}`));
