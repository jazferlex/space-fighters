// Game rules, ported from ../main.py. No browser APIs, so node can test it.
// The whole state is plain JSON: the host steps it and sends it to the guest.
export const W = 800, H = 400, TICK = 1000 / 120;
export const SHIP_DAMAGE = 0.5; // HP a ship loses per point of shot damage; pickups take the full point
export const START_HP = 10, MAX_LEVEL = 5;
const SHIP_W = 59, SHIP_H = 34, SHIP_SPEED = 2, BULLET_SPEED = 5, COOLDOWN = 300;
const SPAWN = [1000, 2500], ITEM_LIFE = 15000, MAX_ITEMS = 5;
const BOOST_MS = 10000, SHIELD_MS = 15000, SHIELD_HP = 3, STAT_MS = 30000;
const COUNTDOWN = 3000;

export const GUNS = ["normal", "spread", "laser"];
// kind: [colour, name, spawn weight, hits to claim], in the same order as icons.png
export const KINDS = {
  health: ["#00cd00", "HEALTH", 3, 3], rapid: ["#ffd700", "RAPID", 3, 3],
  speed: ["#1e90ff", "SPEED", 3, 3], shield: ["#00ffff", "SHIELD", 3, 3],
  normal: ["#ffffff", "NORMAL GUN", 4, 3], spread: ["#ffa500", "SPREAD GUN", 4, 3],
  laser: ["#ff00ff", "LASER GUN", 4, 3],
  "move+": ["#00cd00", "FASTER SHIP", 1, 6], "move-": ["#ff0000", "SLOWER SHIP", 1, 3],
  "fire+": ["#00cd00", "FASTER FIRE", 1, 6], "fire-": ["#ff0000", "SLOWER FIRE", 1, 3],
  "shot+": ["#00cd00", "FASTER BULLETS", 1, 6], "shot-": ["#ff0000", "SLOWER BULLETS", 1, 3],
};
// kind: [ship field, change]
export const STATS = {
  "move+": ["speed", 1], "move-": ["speed", -1], "fire+": ["cooldown", -75], "fire-": ["cooldown", 100],
  "shot+": ["shotSpeed", 2], "shot-": ["shotSpeed", -2],
};
export const BASE = { speed: SHIP_SPEED, cooldown: COOLDOWN, shotSpeed: BULLET_SPEED };
const LIMITS = { speed: [1, 4], cooldown: [150, 600], shotSpeed: [3, 11] };

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const between = (rng, [lo, hi]) => lo + rng() * (hi - lo);
export const dir = (i) => (i === 0 ? -1 : 1); // ship 0 is at the bottom and fires up

function newShip(i, hp) {
  return {
    x: W / 2, y: i === 0 ? H - 40 : 40, hp, gun: "normal", level: 1,
    shield: 0, shieldUntil: 0, rapidUntil: 0, speedUntil: 0, barUntil: 0, flashUntil: 0,
    ...BASE, statUntil: {}, lastShot: -1e9, shots: 0,
  };
}

export function newRound(t = 0, round = 1, wins = [0, 0], rng = Math.random, startHp = START_HP) {
  const startAt = t + COUNTDOWN;
  return {
    t, round, wins, startAt, startHp, winner: null, ships: [newShip(0, startHp), newShip(1, startHp)], bullets: [], items: [],
    nextSpawn: startAt + between(rng, SPAWN), claims: 0, claim: null,
  };
}

// dx, dy: -1..1. Each player runs this for their own ship, so steering has no lag.
export function moveShip(ship, i, dx, dy, t) {
  const v = ship.speed * (t < ship.speedUntil ? 2 : 1);
  placeShip(ship, i, ship.x + clamp(dx, -1, 1) * v, ship.y + clamp(dy, -1, 1) * v);
}

export function placeShip(ship, i, x, y) {
  const top = i === 0 ? H / 2 : 0;
  ship.x = clamp(x, SHIP_W / 2, W - SHIP_W / 2);
  ship.y = clamp(y, top + SHIP_H / 2, top + H / 2 - SHIP_H / 2);
}

export function fire(state, i) {
  const s = state.ships[i], t = state.t;
  const base = t < s.rapidUntil ? s.cooldown / 3 : s.cooldown;
  // more bullets also means a longer wait, so Lv5 is about 2.5x Lv1, not 5x
  const slower = s.gun === "laser" ? 2 : (1 + 0.25 * (s.level - 1)) * (s.gun === "spread" ? 1.5 : 1);
  if (t - s.lastShot < base * slower - 1e-6) return false;
  s.lastShot = t;
  s.shots++;
  const shot = { i, gun: s.gun, level: s.level, x: s.x, y: s.y, dx: 0, v: s.shotSpeed };
  if (s.gun === "laser") {
    state.bullets.push({ ...shot, v: s.shotSpeed * 2 });
    return true;
  }
  const n = s.level + (s.gun === "spread" ? 2 : 0);
  for (let k = 0; k < n; k++) {
    const side = 2 * k - (n - 1);
    state.bullets.push(s.gun === "spread" ? { ...shot, dx: side } : { ...shot, x: s.x + side * 10 });
  }
  return true;
}

export const shotDamage = (b) => (b.gun === "laser" ? 1 + b.level : 1);

// [x, y, w, h] boxes that can hit a ship. A normal shot is two dots with a gap.
function shotBoxes(b) {
  if (b.gun === "laser") return [[b.x - 3 * b.level, b.y - 9 - 5 * b.level, 6 * b.level, 18 + 10 * b.level]];
  if (b.gun === "spread") return [[b.x - 5, b.y - 5, 10, 10]];
  const y = b.y + dir(b.i) * 15 - 2;
  return [[b.x - 29, y, 4, 4], [b.x + 24, y, 4, 4]];
}
// Whole-shot box for pickups, so one can't slip between the two dots.
const shotOutline = (b) => (b.gun === "normal" ? [b.x - 29.5, b.y - 17, 59, 34] : shotBoxes(b)[0]);
const shipBoxes = (s, i) => [[s.x - 15, s.y - 17, 30, 34], [s.x - 29, i === 0 ? s.y - 12 : s.y - 2, 58, 14]];
const overlap = (a, b) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];

export function damage(ship, amount, t) {
  if (t < ship.shieldUntil) {
    const soaked = Math.min(ship.shield, amount);
    ship.shield -= soaked;
    amount -= soaked;
  }
  ship.hp -= amount;
  ship.barUntil = t + 1500;
  ship.flashUntil = t + 80;
}

export function collect(ship, kind, t) {
  if (kind === "health") ship.hp++;
  else if (kind === "rapid") ship.rapidUntil = t + BOOST_MS;
  else if (kind === "speed") ship.speedUntil = t + BOOST_MS;
  else if (kind === "shield") { ship.shield = SHIELD_HP; ship.shieldUntil = t + SHIELD_MS; }
  else if (GUNS.includes(kind)) {
    ship.level = kind === ship.gun ? Math.min(ship.level + 1, MAX_LEVEL) : 1;
    ship.gun = kind;
  } else {
    const [stat, change] = STATS[kind];
    ship[stat] = clamp(ship[stat] + change, ...LIMITS[stat]);
    ship.statUntil[stat] = t + STAT_MS;
  }
}

export function newItem(t, rng = Math.random) {
  const kinds = Object.keys(KINDS);
  let pick = rng() * kinds.reduce((sum, k) => sum + KINDS[k][2], 0);
  const kind = kinds.find((k) => (pick -= KINDS[k][2]) < 0) ?? "health";
  const hp = KINDS[kind][3];
  // kept off the edges so its label fits for both players (the guest's view is rotated)
  return { kind, x: 50 + rng() * (W - 100), y: 34 + rng() * (H - 68), hp, maxHp: hp, expires: t + ITEM_LIFE, barUntil: 0 };
}

// 30% of the starting health behind: 3 HP in a 10 HP round
export function trailing({ ships, startHp }) {
  const gap = ships[0].hp - ships[1].hp;
  return Math.abs(gap) < Math.floor((startHp * 3 + 5) / 10) ? -1 : gap < 0 ? 0 : 1;
}

// One tick. Ships have already been moved; firing = [bool, bool].
export function step(state, firing, rng = Math.random) {
  state.t += TICK;
  const { t, ships } = state;
  if (state.winner !== null || t < state.startAt) return;

  if (t >= state.nextSpawn) {
    if (state.items.length < MAX_ITEMS) state.items.push(newItem(t, rng));
    state.nextSpawn = t + between(rng, SPAWN);
  }
  state.items = state.items.filter((it) => t < it.expires);
  ships.forEach((s, i) => {
    for (const [stat, until] of Object.entries(s.statUntil)) {
      if (t >= until) { s[stat] = BASE[stat]; delete s.statUntil[stat]; }
    }
    if (firing[i]) fire(state, i);
  });

  const behind = trailing(state);
  state.bullets = state.bullets.filter((b) => {
    b.x += b.dx;
    b.y += dir(b.i) * b.v;
    if (b.y < -40 || b.y > H + 40 || b.x < -40 || b.x > W + 40) return false;
    const item = state.items.find((it) => it.hp > 0 && overlap(shotOutline(b), [it.x - 16, it.y - 16, 32, 32]));
    if (item) {
      item.hp -= shotDamage(b) * (b.i === behind ? 2 : 1);
      item.barUntil = t + 1500;
      if (item.hp <= 0) {
        collect(ships[b.i], item.kind, t);
        state.claims++;
        state.claim = { x: item.x, y: item.y, kind: item.kind };
      }
      return false;
    }
    const foe = 1 - b.i, target = shipBoxes(ships[foe], foe);
    if (shotBoxes(b).some((a) => target.some((c) => overlap(a, c)))) {
      damage(ships[foe], shotDamage(b) * SHIP_DAMAGE, t);
      return false;
    }
    return true;
  });
  state.items = state.items.filter((it) => it.hp > 0);

  const dead = ships.map((s) => s.hp <= 0);
  if (dead[0] || dead[1]) {
    state.winner = dead[0] && dead[1] ? "draw" : dead[0] ? 1 : 0;
    if (state.winner !== "draw") state.wins[state.winner]++;
  }
}
