// Introduces two browsers to each other; the match itself never passes through here.
//   POST {offer}               -> {room, token, id}   host opens a room
//   POST {room, token, offer}  -> {room, token, id}   host re-opens it after a disconnect
//   POST {room, id, answer}    -> {ok}                guest takes the free seat (first one wins)
//   GET  ?room=               -> {id, offer, taken}   guest looks for the host
//   GET  ?room=&id=           -> {answer}             host waits for a guest
import { randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { redis } from "../lib/store.js";

const TTL = 3600, MAX_BODY = 20000, POSTS_PER_MINUTE = 30;
const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O or 1/I
const ROOM = /^[A-HJ-NP-Z2-9]{6}$/, ID = /^[0-9a-f]{16}$/, TOKEN = /^[0-9a-f]{32}$/;

const reply = (status, body) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const isSdp = (s) => typeof s === "string" && s.startsWith("v=0") && s.length < MAX_BODY;

async function guarded(work) {
  try {
    return await work();
  } catch (e) {
    console.error(e);
    return reply(503, { error: "The room service is unavailable. Try again in a minute." });
  }
}

export const GET = (request) => guarded(async () => {
  const params = new URL(request.url, "http://localhost").searchParams;
  const room = params.get("room") ?? "", id = params.get("id");
  if (!ROOM.test(room) || (id !== null && !ID.test(id))) return reply(400, { error: "That link isn't valid." });
  if (id) return reply(200, { answer: await redis("GET", `answer:${room}:${id}`) });
  const saved = await redis("GET", `offer:${room}`);
  if (!saved) return reply(404, { error: "This game has ended or the link is wrong." });
  const offer = JSON.parse(saved);
  return reply(200, { ...offer, taken: (await redis("GET", `answer:${room}:${offer.id}`)) !== null });
});

export const POST = (request) => guarded(async () => {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "local";
  const bucket = `rate:${ip}:${Math.floor(Date.now() / 60000)}`;
  const count = await redis("INCR", bucket);
  if (count === 1) await redis("EXPIRE", bucket, 120);
  if (count > POSTS_PER_MINUTE) return reply(429, { error: "Too many tries. Wait a minute." });

  const text = await request.text();
  if (text.length > MAX_BODY) return reply(413, { error: "Request too large." });
  let body;
  try { body = JSON.parse(text); } catch { body = null; }
  if (!body || typeof body !== "object") return reply(400, { error: "Bad request." });

  if (body.answer !== undefined) {
    if (!ROOM.test(body.room) || !ID.test(body.id) || !isSdp(body.answer)) return reply(400, { error: "Bad request." });
    const saved = await redis("GET", `offer:${body.room}`);
    if (!saved || JSON.parse(saved).id !== body.id) return reply(409, { error: "The host has moved on." });
    const won = await redis("SET", `answer:${body.room}:${body.id}`, body.answer, "EX", 300, "NX");
    return won ? reply(200, { ok: true }) : reply(409, { error: "This game already has two players." });
  }

  if (!isSdp(body.offer)) return reply(400, { error: "Bad request." });
  let { room, token } = body;
  if (room !== undefined) {
    if (!ROOM.test(room) || !TOKEN.test(token)) return reply(400, { error: "Bad request." });
    const owner = await redis("GET", `owner:${room}`);
    if (!owner) return reply(404, { error: "This game has expired." });
    if (!timingSafeEqual(Buffer.from(owner), Buffer.from(token))) return reply(403, { error: "Not your game." });
    await redis("EXPIRE", `owner:${room}`, TTL);
  } else {
    room = Array.from({ length: 6 }, () => LETTERS[randomInt(LETTERS.length)]).join("");
    token = randomBytes(16).toString("hex");
    if (!(await redis("SET", `owner:${room}`, token, "EX", TTL, "NX"))) return reply(503, { error: "Try again." });
  }
  const id = randomBytes(8).toString("hex");
  await redis("SET", `offer:${room}`, JSON.stringify({ id, offer: body.offer }), "EX", TTL);
  return reply(200, { room, token, id });
});
