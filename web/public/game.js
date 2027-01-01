import * as S from "./sim.js";
import { connect } from "./net.js";
import { LEVELS, makeBot } from "./bot.js";

const { W, H, TICK } = S;
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const joining = params.has("room") && !params.has("host");
const me = joining ? 1 : 0; // the host is ship 0 and runs the rules; the guest is ship 1

let bot = null, level = null; // solo play: the bot flies ship 1
let link = null, linked = false, state = null, lastHeard = 0;
let guest = null; // host: the guest's latest input
let mine = null; // guest: my own ship's position, moved here so steering has no lag
let again = false; // I asked for the next round
const fresh = () => bot !== null || linked && performance.now() - lastHeard < 1000;

// ---------- input ----------
const keys = new Set();
const MOVE = {
  ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0],
  ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1],
};
const FIRE = ["Space", "Slash", "KeyF"];
let finger = null; // {id, x, y, wantX, wantY}: how far the drag still wants the ship to go

addEventListener("keydown", (e) => {
  if (!$("panel").hidden && ["BUTTON", "INPUT", "SELECT"].includes(document.activeElement.tagName)) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.code in MOVE || FIRE.includes(e.code)) { keys.add(e.code); e.preventDefault(); }
  if (e.repeat) return;
  if (e.code === "KeyM") toggleMute();
  if (e.code === "KeyR") playAgain();
});
addEventListener("keyup", (e) => keys.delete(e.code));
addEventListener("blur", () => { keys.clear(); finger = null; });

addEventListener("pointerdown", (e) => {
  if (e.pointerType === "mouse" || finger || !$("panel").hidden || e.target.closest?.("button")) return;
  finger = { id: e.pointerId, x: e.clientX, y: e.clientY, wantX: 0, wantY: 0 };
});
addEventListener("pointermove", (e) => {
  if (!finger || e.pointerId !== finger.id) return;
  const scale = (W / $("stage").clientWidth) * 1.3;
  finger.wantX += (e.clientX - finger.x) * scale;
  finger.wantY += (e.clientY - finger.y) * scale;
  finger.x = e.clientX;
  finger.y = e.clientY;
});
for (const type of ["pointerup", "pointercancel"]) {
  addEventListener(type, (e) => { if (e.pointerId === finger?.id) finger = null; });
}

const firing = () => finger !== null || FIRE.some((k) => keys.has(k));

function steer(ship) {
  const sign = me === 1 ? -1 : 1; // the guest's view is turned around, so both players see themselves at the bottom
  if (!finger) {
    let dx = 0, dy = 0;
    for (const k of keys) if (k in MOVE) { dx += MOVE[k][0]; dy += MOVE[k][1]; }
    return S.moveShip(ship, me, dx * sign, dy * sign, state.t);
  }
  const v = ship.speed * (state.t < ship.speedUntil ? 2 : 1), { x, y } = ship;
  S.moveShip(ship, me, (finger.wantX / v) * sign, (finger.wantY / v) * sign, state.t);
  // at a wall, forget the leftover drag so reversing responds at once
  finger.wantX = ship.x === x ? 0 : finger.wantX - (ship.x - x) * sign;
  finger.wantY = ship.y === y ? 0 : finger.wantY - (ship.y - y) * sign;
}

// ---------- sound ----------
let audio = null, muted = false, sounds = {};
function toggleMute() {
  muted = !muted;
  $("mute").textContent = muted ? "Unmute" : "Mute";
  $("mute").setAttribute("aria-pressed", muted);
}
function tone(from, to, ms, volume, noise = 0) {
  const n = Math.floor((audio.sampleRate * ms) / 1000);
  const buffer = audio.createBuffer(1, n, audio.sampleRate), out = buffer.getChannelData(0);
  for (let i = 0, phase = 0; i < n; i++) {
    phase += (2 * Math.PI * (from + ((to - from) * i) / n)) / audio.sampleRate;
    out[i] = volume * (1 - i / n) * ((1 - noise) * Math.sin(phase) + noise * (Math.random() * 2 - 1));
  }
  return buffer;
}
function startAudio() { // browsers only allow sound after a click
  try {
    audio = new AudioContext();
    sounds = {
      shoot: tone(900, 300, 90, 0.1), hit: tone(220, 80, 140, 0.3, 0.5),
      pickup: tone(500, 1200, 200, 0.2), boom: tone(120, 30, 800, 0.5, 0.8),
    };
  } catch { audio = null; }
}
function play(name) {
  if (!audio || muted) return;
  const source = audio.createBufferSource();
  source.buffer = sounds[name];
  source.connect(audio.destination);
  source.start();
}

// ---------- effects: worked out from what changed, so a lost message doesn't matter ----------
let sparks = [], before = null;
function burst(x, y, color, count, speed) {
  for (let k = 0; k < count; k++) {
    const a = Math.random() * 2 * Math.PI, v = (0.3 + 0.7 * Math.random()) * speed;
    sparks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 170 + Math.random() * 410, color });
  }
}
function effects() {
  const now = {
    round: state.round, claims: state.claims,
    ships: state.ships.map(({ shots, hp, shield, shieldUntil }) => ({ shots, hp, shield, shieldUntil })),
  };
  if (before?.round === now.round) {
    now.ships.forEach((s, i) => {
      const old = before.ships[i], { x, y } = state.ships[i];
      if (s.shots > old.shots) play("shoot");
      if (s.hp < old.hp || (s.shield < old.shield && s.shieldUntil === old.shieldUntil)) {
        play("hit");
        burst(x, y, s.hp < old.hp ? "#ffa500" : "#00ffff", 8, 2);
      }
      if (s.hp <= 0 && old.hp > 0) {
        play("boom");
        for (const c of ["red", "orange", "yellow", "white"]) burst(x, y, c, 30, 5);
      }
    });
    if (now.claims > before.claims) {
      play("pickup");
      burst(state.claim.x, state.claim.y, S.KINDS[state.claim.kind][0], 15, 2);
    }
  }
  before = now;
}

// ---------- drawing ----------
const canvas = $("screen"), g = canvas.getContext("2d");
const image = (name) => Object.assign(new Image(), { src: `/${name}.png` });
const SHIP = [image("spaceship"), image("spaceship2")], SHOT = [image("bullet"), image("bullet2")];
const ICONS = image("icons");
const at = (x, y) => (me === 1 ? [W - x, H - y] : [x, y]);
const secs = (until) => Math.max(0, Math.ceil((until - state.t) / 1000));

function sprite(img, x, y, white = false) {
  if (!img.complete || !img.naturalWidth) return;
  g.save();
  g.translate(...at(x, y));
  if (me === 1) g.rotate(Math.PI);
  if (white) g.filter = "brightness(0) invert(1)";
  g.drawImage(img, -img.width / 2, -img.height / 2);
  g.restore();
}
function text(str, x, y, size, align = "left", color = "#fff") {
  g.font = `bold ${size}px Helvetica, Arial, sans-serif`;
  g.textAlign = align;
  g.textBaseline = "middle";
  g.fillStyle = color;
  g.fillText(str, x, y);
}
function icon(kind, left, top, size) {
  if (!ICONS.complete || !ICONS.naturalWidth) return;
  g.imageSmoothingEnabled = false; // keep the pixels sharp
  g.drawImage(ICONS, Object.keys(S.KINDS).indexOf(kind) * 16, 0, 16, 16, left, top, size, size);
  g.imageSmoothingEnabled = true;
}
function box(x, y, w, h, color) {
  const [vx, vy] = at(x, y);
  g.fillStyle = color;
  g.fillRect(vx - w / 2, vy - h / 2, w, h);
}
function disc(x, y, r, color) {
  g.fillStyle = color;
  g.beginPath();
  g.arc(...at(x, y), r, 0, 7);
  g.fill();
}
function bar(x, y, above, width, hp, max) { // HP has no cap, so past max the bar grows
  const [vx, vy] = at(x, y), full = (width * Math.max(hp, max)) / max, top = Math.max(vy - above, 0);
  g.fillStyle = "red";
  g.fillRect(vx - full / 2, top, full, 5);
  g.fillStyle = "#00cd00";
  g.fillRect(vx - full / 2, top, (width * Math.max(hp, 0)) / max, 5);
}
function barrels(s, i) {
  const [x, nose] = at(s.x, s.y + S.dir(i) * 17), tip = nose + (i === me ? -14 : 14);
  const line = (x1, x2, color, width) => {
    g.strokeStyle = color;
    g.lineWidth = width;
    g.beginPath();
    g.moveTo(x1, nose);
    g.lineTo(x2, tip);
    g.stroke();
  };
  if (s.gun === "laser") line(x, x, "#f0f", 6 * s.level);
  else if (s.gun === "spread") {
    for (let k = 0; k < s.level + 2; k++) line(x, x + 6 * (2 * k - s.level - 1), "#ffa500", 4);
  } else if (s.level > 1) {
    for (let k = 0; k < s.level; k++) { const px = x + 4 * (2 * k - s.level + 1); line(px, px, "#fff", 3); }
  }
}
function hud(i) {
  const s = state.ships[i], y = i === me ? H - 16 : 16;
  const parts = [[null, `${i === me ? "YOU" : "ENEMY"}  HP ${Math.max(s.hp, 0)}`], [s.gun, `Lv${s.level}`]];
  if (state.winner === null) {
    for (const [stat, name] of [["speed", "move"], ["cooldown", "fire"], ["shotSpeed", "shot"]]) {
      const diff = (s[stat] - S.BASE[stat]) * (stat === "cooldown" ? -1 : 1);
      if (diff && s.statUntil[stat]) parts.push([name + (diff > 0 ? "+" : "-"), `${secs(s.statUntil[stat])}s`]);
    }
    if (s.rapidUntil > state.t) parts.push(["rapid", `${secs(s.rapidUntil)}s`]);
    if (s.speedUntil > state.t) parts.push(["speed", `${secs(s.speedUntil)}s`]);
    if (s.shield && s.shieldUntil > state.t) parts.push(["shield", `x${s.shield} ${secs(s.shieldUntil)}s`]);
  }
  let x = 10;
  for (const [kind, label] of parts) {
    if (kind) { icon(kind, x, y - 9, 16); x += 20; }
    text(label, x, y, 14);
    x += g.measureText(label).width + 14;
  }
  text(`Wins: ${state.wins[i]}`, W - 10, y, 14, "right");
}
function draw(dt) {
  const k = Math.min(3, ($("stage").clientWidth * devicePixelRatio) / W) || 1, width = Math.round(W * k);
  if (canvas.width !== width) { canvas.width = width; canvas.height = Math.round(H * k); }
  g.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
  g.fillStyle = "#000";
  g.fillRect(0, 0, W, H);
  if (!state) return;
  const { t } = state;

  for (const it of state.items) {
    const [x, y] = at(it.x, it.y);
    icon(it.kind, x - 16, y - 16, 32);
    if (state.winner === null) text(`${S.KINDS[it.kind][1]} ${secs(it.expires)}s`, x, y + 25, 12, "center");
    if (t < it.barUntil) bar(it.x, it.y, 25, 32, it.hp, it.maxHp);
  }
  for (const b of state.bullets) {
    if (b.gun === "laser") box(b.x, b.y, 6 * b.level, 18 + 10 * b.level, "#f0f");
    else if (b.gun === "spread") disc(b.x, b.y, 5, "#ffa500");
    else sprite(SHOT[b.i], b.x, b.y);
  }
  state.ships.forEach((s, i) => {
    if (s.hp <= 0) return; // blown up
    sprite(SHIP[i], s.x, s.y, t < s.flashUntil);
    barrels(s, i);
    if (s.shield && t < s.shieldUntil) {
      g.strokeStyle = "#0ff";
      g.lineWidth = 2;
      g.beginPath();
      g.ellipse(...at(s.x, s.y), 37, 25, 0, 0, 7);
      g.stroke();
    }
    if (t < s.barUntil) bar(s.x, s.y, 25, 59, s.hp, state.startHp);
  });
  for (const p of sparks) {
    p.x += (p.vx * dt) / TICK;
    p.y += (p.vy * dt) / TICK;
    p.life -= dt;
    box(p.x, p.y, 3, 3, p.color);
  }
  sparks = sparks.filter((p) => p.life > 0);
  hud(0);
  hud(1);
  if (linked && !fresh()) text("Other player paused", W / 2, H / 2, 32, "center");
  else if (linked && t < state.startAt) text(secs(state.startAt), W / 2, H / 2, 64, "center");
}

// ---------- loop ----------
let last = performance.now(), spare = 0, sentAt = 0;
function frame(now) {
  const dt = Math.max(0, Math.min(now - last, 100));
  last = now;
  if (state && fresh()) {
    for (spare += dt; spare >= TICK; spare -= TICK) {
      if (me === 0) hostTick();
      else guestTick();
    }
    effects();
    showResult();
  }
  draw(dt);
  if (linked && !bot && now - sentAt > 15) {
    sentAt = now;
    if (me === 0) link.send({ k: "state", s: state });
    else link.send({ k: "input", round: state?.round, x: mine?.x, y: mine?.y, fire: firing(), again });
  }
  requestAnimationFrame(frame);
}
function hostTick() {
  const [a, b] = state.ships, ready = guest?.round === state.round, move = bot?.(state);
  if (state.winner === null) {
    steer(a);
    // ponytail: trusts where the guest says it is, so a friend could cheat. Move them here if strangers ever play.
    if (move) S.moveShip(b, 1, move.dx, move.dy, state.t);
    else if (ready && Number.isFinite(guest.x) && Number.isFinite(guest.y)) S.placeShip(b, 1, guest.x, guest.y);
  }
  S.step(state, [firing(), move ? move.fire : ready && guest.fire === true]);
  if (state.winner !== null && (again || (ready && guest.again === true))) {
    again = false;
    state = S.newRound(state.t, state.round + 1, state.wins, Math.random, startHp());
  }
}
function guestTick() {
  if (state.winner !== null) return;
  const ship = state.ships[1];
  steer(ship);
  mine = { x: ship.x, y: ship.y };
}
function receive(data) {
  lastHeard = performance.now();
  if (me === 0) {
    if (data.k === "input") guest = data;
    return;
  }
  if (data.k !== "state" || (state && data.s.t < state.t)) return; // arrived out of order
  if (data.s.round !== state?.round) { mine = null; again = false; }
  state = data.s;
  if (mine && state.winner === null) Object.assign(state.ships[1], mine);
}

// ---------- panel ----------
const startHp = () => Number($("hp").value); // the host picks, and it's the same for both players
function panel(title, status, { button = null, second = null, help = false, share = false, levels = false, health = false } = {}) {
  $("panel").hidden = false;
  document.body.classList.remove("playing");
  $("title").textContent = title;
  $("status").textContent = status;
  $("go").hidden = !button;
  if (button) $("go").textContent = button;
  $("solo").hidden = !second;
  if (second) $("solo").textContent = second;
  $("help").hidden = !help;
  $("share").hidden = !share;
  $("levels").hidden = !levels;
  $("health").hidden = !health;
}
function hidePanel() {
  $("panel").hidden = true;
  document.activeElement?.blur();
  document.body.classList.add("playing");
}
let shownFor = null; // the round whose result is on screen
function showResult() {
  if (state.winner === null) {
    if (shownFor !== null) { shownFor = null; hidePanel(); }
    return;
  }
  if (shownFor === state.round) return;
  const round = (shownFor = state.round);
  setTimeout(() => { // let the explosion play first
    if (shownFor !== round || !linked) return;
    const title = state.winner === "draw" ? "DRAW" : state.winner === me ? "YOU WIN" : "YOU LOSE";
    panel(title, `Wins: you ${state.wins[me]}, ${bot ? `${level} bot` : "enemy"} ${state.wins[1 - me]}`, { button: "Play again", second: bot && "Main menu", health: me === 0 });
  }, 1000);
}
function playAgain() {
  if (!linked || !state || state.winner === null || again) return;
  again = true;
  $("status").textContent = "Starting…";
}

function startSolo(chosen) {
  startAudio();
  level = chosen;
  bot = makeBot(1, Math.random, LEVELS[level]);
  linked = true;
  state = S.newRound(0, 1, [0, 0], Math.random, startHp());
  hidePanel();
}

function begin() {
  startAudio();
  const title = "SPACE FIGHTERS";
  let shareable = false;
  panel(title, joining ? "Looking for the host…" : "Creating your game…", { help: true });
  link = connect({
    host: me === 0,
    room: params.get("room") ?? undefined,
    on: {
      status: (s) => panel(title, s, { help: true, share: shareable }),
      room(code) {
        shareable = true;
        history.replaceState(null, "", `?room=${code}&host=1`);
        $("link").value = `${location.origin}/?room=${code}`;
      },
      open() {
        linked = true;
        lastHeard = performance.now();
        shownFor = guest = mine = before = null;
        again = false;
        // the host keeps the score across a dropped link, but starts the round over
        state = me === 0 ? S.newRound(state?.t ?? 0, (state?.round ?? 0) + 1, state?.wins ?? [0, 0], Math.random, startHp()) : null;
        hidePanel();
      },
      message: receive,
      down() {
        linked = false;
        keys.clear();
        finger = null;
        panel(title, "The other player disconnected.", { help: true, share: shareable });
      },
      fail: (s) => panel(title, s, { help: true }),
    },
  });
}

$("go").onclick = () => (link || bot ? playAgain() : begin());
$("solo").onclick = () => {
  if (bot) location.reload();
  else if ($("levels").hidden) panel("PLAY AGAINST A BOT", "How good should it be?", { levels: true, health: true, second: "Back", help: true });
  else menu();
};
for (const b of document.querySelectorAll("[data-level]")) b.onclick = () => startSolo(b.dataset.level);
$("mute").onclick = (e) => { toggleMute(); e.currentTarget.blur(); };
$("link").onfocus = (e) => e.target.select();
$("copy").onclick = async () => {
  const url = $("link").value;
  if (navigator.share && matchMedia("(pointer: coarse)").matches) {
    return navigator.share({ title: "Space Fighters", url }).catch(() => {});
  }
  try {
    await navigator.clipboard.writeText(url);
    $("copy").textContent = "Copied";
  } catch {
    $("link").select();
    $("copy").textContent = "Press copy";
  }
  setTimeout(() => { $("copy").textContent = "Copy link"; }, 2000);
};

const resuming = params.has("host");
const menu = () => panel(
  "SPACE FIGHTERS",
  joining ? "A friend invited you to a duel." : resuming ? "Your game was interrupted." : "Duel a friend on another device, or fly solo against a bot.",
  { button: joining ? "Join the game" : resuming ? "Resume" : "Create a game", second: !joining && !resuming && "Play against a bot", health: !joining, help: true },
);
menu();
requestAnimationFrame(frame);

// for testing on this machine only
if (location.hostname === "localhost") {
  window.game = {
    get state() { return state; },
    get linked() { return linked; },
    get sparks() { return sparks.length; },
    give: (i, kind) => S.collect(state.ships[i], kind, state.t),
  };
}
