// Redis over Upstash's REST API (what Vercel's Redis integration provides).
// With no credentials it falls back to memory, for local development only.
const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
const token = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;

const memory = new Map();
function local([cmd, key, value, ...opts]) {
  const hit = memory.get(key);
  const live = hit && hit.until > Date.now() ? hit : null;
  if (cmd === "GET") return live?.value ?? null;
  if (cmd === "INCR") {
    const next = { value: String(Number(live?.value ?? 0) + 1), until: live?.until ?? Infinity };
    memory.set(key, next);
    return Number(next.value);
  }
  if (cmd === "EXPIRE") { if (live) live.until = Date.now() + value * 1000; return live ? 1 : 0; }
  if (cmd === "SET") {
    if (opts.includes("NX") && live) return null;
    memory.set(key, { value, until: Date.now() + opts[opts.indexOf("EX") + 1] * 1000 });
    return "OK";
  }
  throw new Error(`unsupported command ${cmd}`);
}

export async function redis(...command) {
  if (!url || !token) {
    if (process.env.VERCEL) throw new Error("Redis is not connected to this project");
    return local(command);
  }
  const res = await fetch(url, {
    method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(command),
  });
  const body = await res.json();
  if (!res.ok || body.error) throw new Error(`Redis: ${body.error ?? res.status}`);
  return body.result;
}
