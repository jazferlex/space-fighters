import test from "node:test";
import assert from "node:assert/strict";
import * as S from "../public/sim.js";

const rng = (seed) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
function live() { // a round past its countdown with no pickups
  const s = S.newRound(0, 1, [0, 0], rng(1));
  s.t = s.startAt; s.nextSpawn = 1e12;
  return s;
}
const run = (s, n, firing = [false, false]) => { for (let k = 0; k < n; k++) S.step(s, firing, rng(2)); };

test("gun levels, fire rate and laser damage match main.py", () => {
  for (let lv = 1; lv <= 5; lv++) {
    for (const [gun, count, wait] of [["normal", lv, 300 + 75 * (lv - 1)], ["spread", lv + 2, 450 * (1 + 0.25 * (lv - 1))], ["laser", 1, 600]]) {
      const s = live(); Object.assign(s.ships[0], { gun, level: lv });
      assert.ok(S.fire(s, 0)); assert.equal(s.bullets.length, count);
      if (gun === "laser") assert.equal(S.shotDamage(s.bullets[0]), 1 + lv);
      const t = s.t;
      s.t = t + wait - 1; assert.equal(S.fire(s, 0), false);
      s.t = t + wait; assert.ok(S.fire(s, 0));
    }
  }
});
test("a shot crosses and hits either way; no shots in the countdown", () => {
  for (const i of [0, 1]) {
    const s = live(); S.fire(s, i); run(s, 120);
    assert.equal(s.ships[1 - i].hp, 9.5); assert.equal(s.ships[i].hp, 10); assert.equal(s.bullets.length, 0);
  }
  const s = S.newRound(0); run(s, 100, [true, true]); assert.equal(s.bullets.length, 0);
});
test("every gun does half damage to ships", () => {
  for (const [gun, level, lost] of [["normal", 1, 0.5], ["laser", 1, 1], ["laser", 5, 3]]) {
    const s = live(); Object.assign(s.ships[0], { gun, level }); S.fire(s, 0); run(s, 120);
    assert.equal(s.ships[1].hp, 10 - lost);
  }
});
test("shield soaks, overflows and expires", () => {
  const p = live().ships[0];
  S.collect(p, "shield", 0); S.damage(p, 5, 1); assert.deepEqual([p.hp, p.shield], [8, 0]);
  S.collect(p, "shield", 0); S.damage(p, 1, 15001); assert.equal(p.hp, 7);
});
test("guns upgrade to Lv5 and reset on a switch", () => {
  const p = live().ships[0];
  for (let k = 0; k < 9; k++) S.collect(p, "laser", 0);
  assert.equal(p.level, 5); S.collect(p, "normal", 0); assert.deepEqual([p.gun, p.level], ["normal", 1]);
});
test("timed stats apply, then wear off after 30 s", () => {
  for (const [kind, [stat, change]] of Object.entries(S.STATS)) {
    const s = live(), p = s.ships[0]; S.collect(p, kind, s.t);
    assert.equal(p[stat], S.BASE[stat] + change);
    s.t += 29900; run(s, 1); assert.equal(p[stat], S.BASE[stat] + change);
    s.t += 100; run(s, 1); assert.equal(p[stat], S.BASE[stat]);
  }
});
test("last hit claims a pickup; hits count double when 3+ behind", () => {
  for (const [hp, left] of [[8, 2], [7, 1]]) {
    const s = live(); s.ships[0].hp = hp;
    s.items.push({ kind: "shield", x: 400, y: 200, hp: 3, maxHp: 3, expires: 1e12, barUntil: 0 });
    S.fire(s, 0); run(s, 60); assert.equal(s.items[0].hp, left);
  }
  const s = live(); s.items.push({ kind: "shield", x: 400, y: 200, hp: 1, maxHp: 3, expires: 1e12, barUntil: 0 });
  S.fire(s, 1); run(s, 60); assert.equal(s.ships[1].shield, 3); assert.equal(s.claims, 1); assert.equal(s.items.length, 0);
});
test("starting health applies to both ships, and the comeback gap scales with it", () => {
  for (const [hp, gap] of [[5, 2], [10, 3], [20, 6], [30, 9]]) {
    const s = S.newRound(0, 1, [0, 0], rng(1), hp);
    assert.deepEqual(s.ships.map((x) => x.hp), [hp, hp]);
    s.ships[0].hp = hp - gap + 1; assert.equal(S.trailing(s), -1);
    s.ships[0].hp = hp - gap; assert.equal(S.trailing(s), 0);
  }
  assert.equal(S.newRound().startHp, 10);
});
test("ships stay in their own half", () => {
  const s = live();
  for (let k = 0; k < 500; k++) { S.moveShip(s.ships[0], 0, 9, -9, s.t); S.moveShip(s.ships[1], 1, -9, 9, s.t); }
  assert.deepEqual([s.ships[0].x, s.ships[0].y, s.ships[1].x, s.ships[1].y], [770.5, 217, 29.5, 183]);
});
test("win is scored once, double KO is a draw, state survives JSON", () => {
  let s = live(); s.ships[1].hp = 1; S.fire(s, 0); run(s, 300, [true, true]);
  assert.equal(s.winner, 0); assert.deepEqual(s.wins, [1, 0]);
  s = live(); s.ships[0].hp = s.ships[1].hp = 0.5; S.fire(s, 0); S.fire(s, 1); run(s, 120);
  assert.equal(s.winner, "draw"); assert.deepEqual(s.wins, [0, 0]);
  assert.deepEqual(JSON.parse(JSON.stringify(s)), s);
});
test("every pickup kind spawns, at most three at once", () => {
  const r = rng(3), kinds = new Set(Array.from({ length: 5000 }, () => S.newItem(0, r).kind));
  assert.equal(kinds.size, Object.keys(S.KINDS).length);
  const s = S.newRound(0, 1, [0, 0], r); let peak = 0;
  for (let k = 0; k < 120 * 120; k++) { S.step(s, [false, false], r); peak = Math.max(peak, s.items.length); }
  assert.equal(peak, 3);
});
