// The solo opponent. It presses the same controls as a person: a direction and a trigger.
// It only reconsiders a few times a second, misses some incoming shots and aims a little off, so it can be beaten.
import { W, GUNS, dir } from "./sim.js";

// every: ms between decisions; notice: chance per decision to see a shot coming; error: how far off it aims, in px;
// lineUp: how close to lined up before it fires, in px (a normal shot can hit from about 58);
// greed: the share of pickups it goes for; patient: whether it waits for a better gun before facing someone who holds still
export const LEVELS = {
  easy: { every: 300, notice: 0.3, error: 60, lineUp: 45, greed: 0.25 },
  medium: { every: 200, notice: 0.65, error: 35, lineUp: 56, greed: 0.7, patient: true },
  hard: { every: 80, notice: 1, error: 15, lineUp: 56, greed: 1, patient: true },
};

export function makeBot(me = 1, rng = Math.random, { every, notice, error, lineUp, greed, patient } = LEVELS.medium) {
  const ahead = dir(me); // the way it fires
  let nextThink = 0, goal = null, target = null, side = 1, foeX = null, parkedSince = 0;

  // ticks until the shot reaches the ship, and how far to the side it will be
  const incoming = (ship, b) => {
    const ticks = (b.y - ship.y) / (ahead * b.v);
    return { ticks, gap: b.x + b.dx * ticks - ship.x, reach: 36 + (b.gun === "normal" ? 29 : b.gun === "laser" ? 3 * b.level : 5) };
  };
  const wants = (ship, it) => !it.kind.endsWith("-")
    && it.x % 1 < greed // a random share of them; x is a random fraction, so its mind stays made up
    && !(GUNS.includes(it.kind) && it.kind !== ship.gun && ship.level >= 3) // keeps a gun it has upgraded
    && (it.y - ship.y) * ahead > 20;

  const power = (s, t) => s.level + (s.gun === "normal" ? 0 : 1) + (s.shield && t < s.shieldUntil ? 1 : 0) + (t < s.rapidUntil ? 1 : 0);

  function think({ t, ships, bullets, items }) {
    const ship = ships[me], foe = ships[1 - me];
    const item = items.filter((it) => wants(ship, it)).sort((a, b) => Math.abs(a.x - ship.x) - Math.abs(b.x - ship.x))[0];
    target = item ?? foe;
    if (Math.abs(foe.x - foeX) > 2) parkedSince = t;
    foeX = foe.x;
    goal = { x: target.x + (rng() * 2 - 1) * error, y: me === 1 ? 40 + rng() * 40 : 360 - rng() * 40 };

    // A parked ship fires down one lane, where dodging out and back in only takes hits. So wait beside the lane for
    // a better gun (10 s at most), then go in and trade.
    const parked = t - parkedSince;
    if (patient && target === foe && parked > 600) {
      if (power(ship, t) <= power(foe, t) && parked < 10000) goal.x = foe.x + (foe.x < W / 2 ? 110 : -110);
      return;
    }

    const shot = bullets.filter((b) => b.i !== me).map((b) => incoming(ship, b))
      .filter((s) => s.ticks > 0 && s.ticks < 50 && Math.abs(s.gap) < s.reach).sort((a, b) => a.ticks - b.ticks)[0];
    if (!shot || rng() > notice) return;
    // too late to get clear: stay and shoot back, or a steady stream of fire would only ever chase it around
    if ((shot.reach - Math.abs(shot.gap)) / (ship.speed * (t < ship.speedUntil ? 2 : 1)) > shot.ticks) return;
    if (Math.abs(shot.gap) > 8) side = shot.gap > 0 ? -1 : 1; // step away from it
    if (ship.x + side * 80 < 30 || ship.x + side * 80 > W - 30) side = -side; // not into a wall
    goal.x = ship.x + side * 80;
  }

  return function bot(state) {
    const { t, ships, items } = state, ship = ships[me];
    if (t < state.startAt || state.winner !== null) { nextThink = 0; goal = null; parkedSince = t; return { dx: 0, dy: 0, fire: false }; }
    if (t >= nextThink) { nextThink = t + every; think(state); }
    const lined = [target, ships[1 - me]].some((it) => Math.abs(it.x - ship.x) < lineUp);
    const badAhead = items.some((it) => it.kind.endsWith("-") && Math.abs(it.x - ship.x) < 50 && (it.y - ship.y) * ahead > 0);
    return { dx: (goal.x - ship.x) / ship.speed, dy: (goal.y - ship.y) / ship.speed, fire: lined && !badAhead };
  };
}
