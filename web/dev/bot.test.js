import test from "node:test";
import assert from "node:assert/strict";
import * as S from "../public/sim.js";
import { LEVELS, makeBot } from "../public/bot.js";

const rng = (seed) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
// a casual person: drifts after the bot or about half the good pickups, changing their mind about twice a second,
// and holds fire down
function casual(r) {
  let next = 0, x = 400;
  return (s) => {
    if (s.t >= next) { next = s.t + 300 + r() * 400; 
      const item = s.items.find((it) => !it.kind.endsWith("-") && (it.x * 10) % 1 < 0.5);
      x = item ? item.x + (r() * 2 - 1) * 60 : s.ships[1].x + (r() * 2 - 1) * 130;
    }
    return { dx: (x - s.ships[0].x) / 2, dy: 0, fire: true };
  };
}
const idle = () => () => ({ dx: 0, dy: 0, fire: false });
function match(seed, makePlayer, options, maxMs = 300000) {
  const r = rng(seed), s = S.newRound(0, 1, [0, 0], r), players = [makePlayer(r), makeBot(1, r, options)];
  const log = { nerfs: 0, claims: 0 };
  while (s.winner === null && s.t < maxMs) {
    const moves = players.map((p) => p(s));
    moves.forEach((m, i) => S.moveShip(s.ships[i], i, m.dx, m.dy, s.t));
    const claims = s.claims, before = Object.keys(s.ships[1].statUntil).length;
    S.step(s, moves.map((m) => m.fire), r);
    if (s.claims > claims) {
      log.claims++;
      if (s.claim.kind.endsWith("-") && Object.keys(s.ships[1].statUntil).length > before) log.nerfs++;
    }
  }
  return { ...log, s, ms: s.t - 3000 };
}

test("the bot beats a player who does nothing, within a minute", () => {
  for (let seed = 1; seed <= 20; seed++) {
    const { s, ms } = match(seed, idle);
    assert.equal(s.winner, 1); assert.ok(ms < 60000, `took ${ms} ms`);
  }
});
test("easy, medium and hard are clearly apart against a casual player, and rounds end", () => {
  const rate = (level) => {
    const games = Array.from({ length: 200 }, (_, k) => match(k + 1, casual, LEVELS[level]));
    assert.ok(games.every(({ s }) => s.winner !== null));
    return games.filter(({ s }) => s.winner === 1).length / 200;
  };
  const [easy, medium, hard] = ["easy", "medium", "hard"].map(rate), seen = `bot won ${easy}, ${medium}, ${hard}`;
  assert.ok(easy < 0.3, seen); assert.ok(medium > 0.4 && medium < 0.7, seen); assert.ok(hard > 0.75, seen);
});
test("standing still and holding fire doesn't beat medium or hard", () => {
  const still = () => () => ({ dx: 0, dy: 0, fire: true });
  for (const level of ["medium", "hard"]) {
    const won = Array.from({ length: 200 }, (_, k) => match(k + 1, still, LEVELS[level])).filter(({ s }) => s.winner === 1).length;
    assert.ok(won > 120, `${level} won ${won} of 200`);
  }
});
test("the bot waits out the countdown, and holds fire behind a nerf", () => {
  const s = S.newRound(0, 1, [0, 0], rng(1)), bot = makeBot(1, rng(2), { every: 200, notice: 1, error: 0, lineUp: 56, greed: 1 });
  assert.deepEqual(bot(s), { dx: 0, dy: 0, fire: false });
  s.t = s.startAt; assert.equal(bot(s).fire, true);
  s.items.push({ kind: "fire-", x: 400, y: 200, hp: 3, maxHp: 3, expires: 1e12, barUntil: 0 });
  assert.equal(bot(s).fire, false);
});
