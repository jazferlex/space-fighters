import test from "node:test";
import assert from "node:assert/strict";
import { GET, POST } from "../api/room.js";

const sdp = "v=0\r\ntest";
let ip = 0;
const post = async (body, from = `10.0.0.${++ip}`) => {
  const r = await POST(new Request("http://x/api/room", {
    method: "POST", headers: { "x-forwarded-for": from }, body: typeof body === "string" ? body : JSON.stringify(body),
  }));
  return [r.status, await r.json()];
};
const get = async (q) => { const r = await GET(new Request(`http://x/api/room?${q}`)); return [r.status, await r.json()]; };

test("host opens, one guest joins, a second is refused", async () => {
  const [, host] = await post({ offer: sdp });
  const [, seen] = await get(`room=${host.room}`);
  assert.deepEqual(seen, { id: host.id, offer: sdp, taken: false });
  assert.equal((await get(`room=${host.room}&id=${host.id}`))[1].answer, null);
  assert.equal((await post({ room: host.room, id: host.id, answer: sdp + "1" }))[0], 200);
  assert.equal((await post({ room: host.room, id: host.id, answer: sdp + "2" }))[0], 409);
  assert.equal((await get(`room=${host.room}&id=${host.id}`))[1].answer, sdp + "1");
  assert.equal((await get(`room=${host.room}`))[1].taken, true);
});
test("only the host can re-open a room, and stale answers are refused", async () => {
  const [, host] = await post({ offer: sdp });
  assert.equal((await post({ room: host.room, token: "0".repeat(32), offer: sdp }))[0], 403);
  const [status, again] = await post({ room: host.room, token: host.token, offer: sdp + "new" });
  assert.equal(status, 200); assert.equal(again.room, host.room); assert.notEqual(again.id, host.id);
  assert.equal((await post({ room: host.room, id: host.id, answer: sdp }))[0], 409);
  assert.ok(!("token" in (await get(`room=${host.room}`))[1]));
});
test("bad input is rejected", async () => {
  for (const b of ["{", "null", {}, { offer: "x" }, { offer: 5 }, { room: "a:b", id: "1", answer: sdp }, { room: 1, token: 2, offer: sdp }])
    assert.equal((await post(b))[0], 400, JSON.stringify(b));
  assert.equal((await post({ offer: "v=0" + "x".repeat(30000) }))[0], 413);
  assert.equal((await get("room=../etc"))[0], 400);
  assert.equal((await get("room=ABCDEF"))[0], 404);
});
test("one address can't flood it", async () => {
  const codes = [];
  for (let k = 0; k < 32; k++) codes.push((await post({ offer: sdp }, "flood"))[0]);
  assert.ok(codes.slice(0, 29).every((c) => c === 200)); assert.ok(codes.includes(429));
});
