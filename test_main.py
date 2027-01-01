"""Headless check: run this on a copy before installing main.py (see CLAUDE.md)."""
import os, sys, random
os.environ["SDL_VIDEODRIVER"] = os.environ["SDL_AUDIODRIVER"] = "dummy"
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import pygame, main
pygame.init(); pygame.display.set_mode((800, 400))
HP = main.START_HP
def run(b, ships, now):
    for _ in range(100):
        b.update(); main.hit_check(ships, b, now)

(p1, p2), b = main.new_game()
p2.collect("shield", 0); p1.fire(0, b); run(b, [p1, p2], 10)
assert (p2.hp, p2.shield) == (HP, 2.5)
p1.collect("laser", 1000); p1.fire(1000, b); assert b.sprites()[0].damage == 2
assert not p1.fire(1400, b); run(b, [p1, p2], 1500)
assert (p2.hp, p2.shield) == (HP, 1.5)
assert p1.fire(2000, b); run(b, [p1, p2], 2000); assert (p2.hp, p2.shield) == (HP, 0.5)
p2.shield = 0; p1.fire(3000, b); run(b, [p1, p2], 3000); assert p2.hp == HP - 1
p2.collect("shield", 0); p2.damage(5, 0); assert p2.hp == HP - 3      # overflow hits HP
p2.collect("shield", 0); p2.damage(1, 20000); assert p2.hp == HP - 4  # expired shield
print("shield and laser ok")

def volley(*kinds):
    (s, _), b = main.new_game()
    for k in kinds: s.collect(k, 0)
    s.fire(0, b)
    return s, b
def wait(s, b):  # ms until it can fire again
    return next(t for t in range(1, 5000) if s.fire(t, b))
for lv in range(1, main.MAX_GUN_LEVEL + 1):
    s, b = volley(*["normal"] * (lv - 1)); shots = b.sprites()
    assert (s.gun_level, len(shots), len({x.rect.x for x in shots})) == (lv, lv, lv)
    assert wait(s, b) == 300 + 75 * (lv - 1)
    s, b = volley(*["spread"] * lv); shots = b.sprites()
    assert (s.gun_level, len(shots), sum(x.dx for x in shots)) == (lv, lv + 2, 0)
    s, b = volley(*["laser"] * lv); shots = b.sprites()
    assert len(shots) == 1 and shots[0].rect.size == (6 * lv, 18 + 10 * lv) and shots[0].damage == 1 + lv
    assert wait(s, b) == 600
assert volley(*["laser"] * 20)[0].gun_level == main.MAX_GUN_LEVEL
s, b = volley("laser", "laser", "spread"); assert (s.gun, s.gun_level, len(b)) == ("spread", 1, 3)
s, b = volley("laser", "normal"); assert (s.gun, s.gun_level, len(b)) == ("normal", 1, 1)
print("gun levels ok")

(p1, p2), b = main.new_game()
p1.hp = p2.hp - 2; assert main.trailing([p1, p2]) is None
p1.hp = p2.hp - 3; assert main.trailing([p1, p2]) is p1
for ship, left in ((p1, 1), (p2, 2)):
    u = main.PowerUp(0); u.hp = 3; u.rect.center = (400, 200); ups = pygame.sprite.Group(u); b.empty()
    ship.fire(0, b)
    for _ in range(100): b.update(); main.claim_powerups(b, ups, 0, p1)
    assert u.hp == left
for hp, gap in ((5, 2), (20, 6), (30, 9)):
    main.set_health([p1, p2], hp)
    p1.hp = hp - gap + 1; assert main.trailing([p1, p2]) is None
    p1.hp = hp - gap; assert main.trailing([p1, p2]) is p1
print("comeback ok")
random.seed(5)
assert {main.PowerUp(0).kind for _ in range(3000)} == set(main.POWERUPS) | set(main.STAT_EFFECTS) == set(main.NAMES)

# Play the real loop: start screen, hold-to-fire to a win, next round, quit.
SHOTS = os.environ.get("SHOTS")  # folder for screenshots, optional
held, played = set(), []
class Keys:
    def __getitem__(self, k): return k in held
pygame.key.get_pressed = lambda: Keys()
t = [0]; pygame.time.get_ticks = lambda: t[0]
def press(k): pygame.event.post(pygame.event.Event(pygame.KEYDOWN, key=k))
def snap(name):
    if SHOTS: pygame.image.save(pygame.display.get_surface(), os.path.join(SHOTS, name + ".png"))
games = []; orig = main.new_game
def ng():
    g = orig(); games.append(g); return g
main.new_game = ng
real_sounds = main.make_sounds
class Spy:
    def __init__(self, name): self.name = name
    def play(self): played.append(self.name)
def sounds():
    real = real_sounds(); assert set(real) == {"shoot", "hit", "pickup", "boom"}
    return {k: Spy(k) for k in real}
main.make_sounds = sounds
main.SPAWN_MS = (10**9, 10**9)  # no pickups in the way
n = [0]; dead = []; flip = pygame.display.flip
def tick():
    flip(); n[0] += 1; t[0] += 8
    if n[0] == 5: snap("start"); held.add(pygame.K_SLASH)
    if n[0] == 10: press(pygame.K_h)  # 10 becomes 20
    if n[0] == 20: assert not played; press(pygame.K_SPACE)   # nothing happens before the start
    if n[0] == 30: assert games[0][0][1].start_hp == 20; press(pygame.K_h)  # ignored mid-round
    if n[0] == 110: assert 10 < games[0][0][1].hp < 20; snap("fight")
    if len(games) == 1 and games[0][0][1].hp <= 0:
        dead.append(n[0])
        if len(dead) == 12: snap("boom")
        if len(dead) == 200: assert played.count("boom") == 1; held.clear(); press(pygame.K_h); press(pygame.K_r)
    if len(games) == 2 and len(dead) == 200:
        dead.append(0); assert [s.hp for s in games[1][0]] == [30, 30]; snap("round2"); press(pygame.K_ESCAPE)
    assert n[0] < 5000, "round never ended"
pygame.display.flip = tick
try: main.main()
except SystemExit: pass
assert len(games) == 2 and {"shoot", "hit", "boom"} <= set(played)
print("game loop ok")
