"""Space Fighters: two-player duel.

Player 1 (bottom): arrows to move, hold / to fire.
Player 2 (top):    WASD to move, hold F to fire.
Space starts, R plays the next round, H changes the starting health, M mutes, Esc quits.
Saving this file restarts the running game.

Power-ups (3 hits to claim, 6 for the rare square buffs; last shot gets it):
    heart = 1 HP back
    bolt = rapid fire for a few seconds
    blue arrows = faster ship for a few seconds
    shield = soaks up 3 damage
    bullet = normal gun
    three balls = spread gun (3 shots in a fan)
    pink beam = laser gun (fast, double damage, slower to fire)

Guns last all round. Picking up the gun you already hold upgrades it: normal and
spread add a bullet, the laser gets bigger and hits harder. Lv5 is the top, and a
different gun starts at Lv1. If you are behind by 30% of the starting health (3 of 10),
your hits on pickups count double.

Square ones are rarer and last 30 seconds. Green buffs, red nerfs,
and whoever shoots it gets it, so don't shoot the red ones:
    ship = move speed, four bullets = fire rate, flying bullet = bullet speed
"""
import array
import math
import os
import random
import sys

import pygame

WIDTH, HEIGHT = 800, 400
FPS = 120
SHIP_SPEED = 2
BULLET_SPEED = 5
COOLDOWN_MS = 300
START_HP = 10
SHIP_DAMAGE = 0.5         # HP a ship loses per point of shot damage; power-ups take the full point
HP_CHOICES = (5, 10, 20, 30)  # H picks one; it is the same for both players
MAX_GUN_LEVEL = 5
FLASH_MS = 80
RATE = 22050              # sound sample rate
SPAWN_MS = (1000, 2500)   # random wait between power-ups
POWERUP_LIFE_MS = 15000   # uncollected ones disappear
BOOST_MS = 10000
MAX_POWERUPS = 5
# kind: spark colour
POWERUPS = {"health": "green3", "rapid": "gold", "speed": "dodgerblue", "shield": "cyan",
            "normal": "white", "spread": "orange", "laser": "magenta"}
# kind: (stat, change)
STAT_EFFECTS = {
    "move+": ("speed", 1), "move-": ("speed", -1), "fire+": ("cooldown", -75), "fire-": ("cooldown", 100),
    "shot+": ("bullet_speed", 2), "shot-": ("bullet_speed", -2),
}
KINDS = list(POWERUPS) + list(STAT_EFFECTS)  # the order of the pictures in icons.png
NAMES = {"health": "HEALTH", "rapid": "RAPID", "speed": "SPEED", "shield": "SHIELD",
         "normal": "NORMAL GUN", "spread": "SPREAD GUN", "laser": "LASER GUN", "move+": "FASTER SHIP", "move-": "SLOWER SHIP",
         "fire+": "FASTER FIRE", "fire-": "SLOWER FIRE", "shot+": "FASTER BULLETS", "shot-": "SLOWER BULLETS"}
LIMITS = {"speed": (1, 4), "cooldown": (150, 600), "bullet_speed": (3, 11)}
POWERUP_HP = 3
RARE_BUFF_HP = 6          # square buffs
GUNS = ("normal", "spread", "laser")
SHIELD_MS = 15000
SHIELD_HP = 3
STAT_MS = 30000           # how long a square buff/nerf lasts
BAR_MS = 1500             # how long a health bar shows after a hit
HERE = os.path.dirname(os.path.abspath(__file__))


def load(name):
    return pygame.image.load(os.path.join(HERE, name)).convert_alpha()


def load_icons(scale):
    """{kind: picture} cut from the one sheet both versions of the game share."""
    size = 16 * scale
    sheet = pygame.transform.scale_by(load("icons.png"), scale)
    return {kind: sheet.subsurface((i * size, 0, size, size)) for i, kind in enumerate(KINDS)}


class Ship(pygame.sprite.Sprite):
    def __init__(self, name, image, bullet_image, pos, keys, fire_key, direction, area):
        super().__init__()
        self.name, self.image, self.bullet_image = name, image, bullet_image
        self.mask = pygame.mask.from_surface(image)
        self.rect = image.get_rect(center=pos)
        self.keys, self.fire_key, self.direction = keys, fire_key, direction
        self.area = area  # each ship stays in its own half
        self.hp = self.start_hp = START_HP
        self.last_shot = float("-inf")
        self.rapid_until = self.speed_until = 0
        self.bar_until = self.flash_until = 0
        self.gun, self.gun_level = "normal", 1
        self.shield, self.shield_until = 0, 0
        self.speed, self.cooldown, self.bullet_speed = SHIP_SPEED, COOLDOWN_MS, BULLET_SPEED
        self.stat_until = {}  # stat -> when its buff/nerf wears off

    def update(self, pressed, now):
        left, right, up, down = (pressed[k] for k in self.keys)
        speed = self.speed * 2 if now < self.speed_until else self.speed
        self.rect.x += (right - left) * speed
        self.rect.y += (down - up) * speed
        self.rect.clamp_ip(self.area)

    def fire(self, now, bullets):
        cooldown = self.cooldown // 3 if now < self.rapid_until else self.cooldown
        if now - self.last_shot >= cooldown:
            # heavier guns wait longer between shots
            # more bullets also means a longer wait, so Lv5 is about 2.5x Lv1, not 5x
            slower = 1 if self.gun == "laser" else 1 + 0.25 * (self.gun_level - 1)
            if now - self.last_shot < cooldown * slower * {"normal": 1, "spread": 1.5, "laser": 2}[self.gun]:
                return False
            self.last_shot = now
            if self.gun == "laser":
                bullets.add(Bullet(self))
            else:
                n = self.gun_level + (2 if self.gun == "spread" else 0)
                for i in range(n):
                    side = 2 * i - (n - 1)  # ..., -2, 0, 2, ... or ..., -1, 1, ...
                    if self.gun == "spread":
                        bullets.add(Bullet(self, dx=side))
                    else:
                        bullets.add(Bullet(self, offset=side * 10))
            return True
        return False

    def damage(self, amount, now):
        """The shield takes damage first; whatever is left hits HP."""
        if now < self.shield_until:
            soaked = min(self.shield, amount)
            self.shield -= soaked
            amount -= soaked
        self.hp -= amount
        self.bar_until = now + BAR_MS
        self.flash_until = now + FLASH_MS

    def collect(self, kind, now):
        if kind == "health":
            self.hp += 1
        elif kind == "rapid":
            self.rapid_until = now + BOOST_MS
        elif kind == "speed":
            self.speed_until = now + BOOST_MS
        elif kind == "shield":
            self.shield, self.shield_until = SHIELD_HP, now + SHIELD_MS
        elif kind in GUNS:
            self.gun_level = min(self.gun_level + 1, MAX_GUN_LEVEL) if kind == self.gun else 1
            self.gun = kind
        elif kind in STAT_EFFECTS:
            stat, change = STAT_EFFECTS[kind]
            low, high = LIMITS[stat]
            setattr(self, stat, max(low, min(high, getattr(self, stat) + change)))
            self.stat_until[stat] = now + STAT_MS  # claiming again restarts the clock

    def expire(self, now):
        base = {"speed": SHIP_SPEED, "cooldown": COOLDOWN_MS, "bullet_speed": BULLET_SPEED}
        for stat, until in list(self.stat_until.items()):
            if now >= until:
                setattr(self, stat, base[stat])
                del self.stat_until[stat]

    def status(self, now):
        """[(icon kind, text)] for the HUD: the gun, then everything with time left."""
        base = {"speed": SHIP_SPEED, "cooldown": COOLDOWN_MS, "bullet_speed": BULLET_SPEED}
        out = [(self.gun, f"Lv{self.gun_level}")]
        for stat, name in (("speed", "move"), ("cooldown", "fire"), ("bullet_speed", "shot")):
            diff = getattr(self, stat) - base[stat]
            if diff:
                better = diff < 0 if stat == "cooldown" else diff > 0
                out.append((name + ("+" if better else "-"), f"{seconds_left(self.stat_until[stat], now)}s"))
        for kind, until in (("rapid", self.rapid_until), ("speed", self.speed_until)):
            if until > now:
                out.append((kind, f"{seconds_left(until, now)}s"))
        if self.shield and self.shield_until > now:
            out.append(("shield", f"x{self.shield:g} {seconds_left(self.shield_until, now)}s"))
        return out


class PowerUp(pygame.sprite.Sprite):
    def __init__(self, now):
        super().__init__()
        # guns are the most common, square ones the rarest
        self.kind = random.choices(KINDS, [4 if k in GUNS else 3 for k in POWERUPS] + [1] * len(STAT_EFFECTS))[0]
        self.image = load_icons(2)[self.kind]
        self.rect = self.image.get_rect(topleft=(random.randrange(WIDTH - 32), random.randrange(HEIGHT - 52)))
        self.expires = now + POWERUP_LIFE_MS
        rare_buff = self.kind in STAT_EFFECTS and self.kind.endswith("+")
        self.hp = self.max_hp = RARE_BUFF_HP if rare_buff else POWERUP_HP
        self.bar_until = 0


class Bullet(pygame.sprite.Sprite):
    def __init__(self, owner, dx=0, offset=0):
        super().__init__()
        self.owner, self.dx, self.damage = owner, dx, 1
        self.speed = owner.bullet_speed
        if owner.gun == "spread":
            self.image = pygame.Surface((10, 10), pygame.SRCALPHA)
            pygame.draw.circle(self.image, "orange", (5, 5), 5)
        elif owner.gun == "laser":
            level = owner.gun_level
            self.image = pygame.Surface((6 * level, 18 + 10 * level), pygame.SRCALPHA)
            self.image.fill("magenta")
            self.speed, self.damage = self.speed * 2, 1 + level
        else:
            self.image = owner.bullet_image
        self.mask = pygame.mask.from_surface(self.image)
        self.rect = self.image.get_rect(center=(owner.rect.centerx + offset, owner.rect.centery))

    def update(self):
        self.rect.x += self.dx
        self.rect.y += self.owner.direction * self.speed
        if self.rect.bottom < 0 or self.rect.top > HEIGHT or self.rect.right < 0 or self.rect.left > WIDTH:
            self.kill()


def seconds_left(until, now):
    return max(0, (until - now + 999) // 1000)  # round up, so it never reads 0 while active


def draw_bar(screen, rect, hp, max_hp):
    """Health bar just above rect. HP has no cap, so past max_hp the bar grows."""
    width = int(rect.width * max(hp, max_hp) / max_hp)
    back = pygame.Rect(rect.centerx - width // 2, max(rect.y - 8, 0), width, 5)
    screen.fill("red", back)
    screen.fill("green3", (back.x, back.y, int(rect.width * max(hp, 0) / max_hp), back.height))


def draw_gun(screen, ship):
    """Barrels on the ship's nose, so you can see which gun it holds."""
    nose = ship.rect.midtop if ship.direction < 0 else ship.rect.midbottom
    x, y, tip = nose[0], nose[1], nose[1] + ship.direction * 14
    level = ship.gun_level
    if ship.gun == "laser":
        pygame.draw.line(screen, "magenta", (x, y), (x, tip), 6 * level)
    elif ship.gun == "spread":
        for i in range(level + 2):
            pygame.draw.line(screen, "orange", (x, y), (x + 6 * (2 * i - level - 1), tip), 4)
    elif level > 1:
        for i in range(level):
            px = x + 4 * (2 * i - level + 1)
            pygame.draw.line(screen, "white", (px, y), (px, tip), 3)


def tone(start_hz, end_hz, ms, volume, noise=0.0):
    """A generated sound: a pitch slide that fades out, optionally mixed with noise."""
    n = RATE * ms // 1000
    samples, phase = array.array("h"), 0.0
    for i in range(n):
        phase += 2 * math.pi * (start_hz + (end_hz - start_hz) * i / n) / RATE
        value = (1 - noise) * math.sin(phase) + noise * random.uniform(-1, 1)
        samples.append(int(32767 * volume * (1 - i / n) * value))
    return pygame.mixer.Sound(buffer=samples)


def make_sounds():
    try:
        pygame.mixer.quit()
        pygame.mixer.init(RATE, -16, 1, 256, allowedchanges=0)
    except pygame.error:
        return {}  # no audio device: play silently
    return {"shoot": tone(900, 300, 90, 0.12), "hit": tone(220, 80, 140, 0.35, 0.5),
            "pickup": tone(500, 1200, 200, 0.25), "boom": tone(120, 30, 800, 0.6, 0.8)}


class Sparks:
    """Little squares that fly out of hits, pickups and explosions."""

    def __init__(self):
        self.items = []

    def burst(self, center, color, count, speed):
        for _ in range(count):
            angle, v = random.uniform(0, 2 * math.pi), random.uniform(0.3, 1) * speed
            self.items.append([*center, math.cos(angle) * v, math.sin(angle) * v, random.randint(20, 70), color])

    def draw(self, screen):
        for s in self.items:
            s[0] += s[2]
            s[1] += s[3]
            s[4] -= 1
            screen.fill(s[5], (s[0], s[1], 3, 3))
        self.items = [s for s in self.items if s[4] > 0]


def draw_start(screen, big, font, start_hp):
    lines = [(big, "SPACE FIGHTERS", 90), (font, "Player 1 (bottom):  arrows to move,  hold  /  to fire", 165),
             (font, "Player 2 (top):  W A S D to move,  hold  F  to fire", 195),
             (font, "Shoot pickups to claim them. The last hit gets it. Avoid the red ones.", 240),
             (font, "Claim the gun you already have to upgrade it.", 265),
             (font, f"Starting health: {start_hp}      Press H to change", 300),
             (font, "Press SPACE to start      M mutes      Esc quits", 335)]
    for f, line, y in lines:
        text = f.render(line, True, "white")
        screen.blit(text, text.get_rect(center=(WIDTH // 2, y)))


def reload_if_changed(loaded_mtime):
    """Restart the program when this file is saved. Returns the mtime to watch."""
    try:
        mtime = os.path.getmtime(__file__)
        if mtime == loaded_mtime:
            return loaded_mtime
        with open(__file__, "rb") as f:
            compile(f.read(), __file__, "exec")
    except OSError:
        return loaded_mtime  # mid-save; try again next frame
    except SyntaxError as e:
        print(f"not reloading, line {e.lineno}: {e.msg}")
        return mtime
    pygame.quit()
    os.execv(sys.executable, [sys.executable, os.path.abspath(__file__)])


def set_health(ships, hp):
    for ship in ships:
        ship.hp = ship.start_hp = hp


def new_game():
    half = HEIGHT // 2
    p1 = Ship("Player 1", load("spaceship.png"), load("bullet.png"), (WIDTH // 2, HEIGHT - 40),
              (pygame.K_LEFT, pygame.K_RIGHT, pygame.K_UP, pygame.K_DOWN), pygame.K_SLASH,
              -1, pygame.Rect(0, half, WIDTH, half))
    p2 = Ship("Player 2", load("spaceship2.png"), load("bullet2.png"), (WIDTH // 2, 40),
              (pygame.K_a, pygame.K_d, pygame.K_w, pygame.K_s), pygame.K_f,
              1, pygame.Rect(0, 0, WIDTH, half))
    return [p1, p2], pygame.sprite.Group()


def trailing(ships):
    """The ship that is well behind on HP, or None."""
    a, b = sorted(ships, key=lambda s: s.hp)
    return a if b.hp - a.hp >= (a.start_hp * 3 + 5) // 10 else None


def claim_powerups(bullets, powerups, now, behind=None):
    """Each hit uses up the bullet; the last one gives the power-up to its shooter."""
    for bullet in bullets.sprites():
        # whole-shot rect, not mask: a power-up could slip between the two dots
        hit = pygame.sprite.spritecollideany(bullet, powerups)
        if hit:
            bullet.kill()
            hit.hp -= bullet.damage * (2 if bullet.owner is behind else 1)
            hit.bar_until = now + BAR_MS
            if hit.hp <= 0:
                hit.kill()
                bullet.owner.collect(hit.kind, now)


def hit_check(ships, bullets, now=0):
    """Apply damage; return the winner's name, "Nobody" on a double KO, else None."""
    for ship in ships:
        for bullet in pygame.sprite.spritecollide(ship, bullets, False, pygame.sprite.collide_mask):
            if bullet.owner is not ship:
                bullet.kill()
                ship.damage(bullet.damage * SHIP_DAMAGE, now)
    alive = [s for s in ships if s.hp > 0]
    if len(alive) == len(ships):
        return None
    return alive[0].name if alive else "Nobody"


def main():
    pygame.init()
    pygame.display.set_caption("Space Fighters")
    screen = pygame.display.set_mode((WIDTH, HEIGHT))
    pygame.display.set_icon(load("ufo.png"))
    clock = pygame.time.Clock()
    font = pygame.font.Font(None, 22)
    big = pygame.font.Font(None, 64)
    small = pygame.font.Font(None, 20)
    icons = load_icons(1)

    ships, bullets = new_game()
    powerups = pygame.sprite.Group()
    next_spawn = pygame.time.get_ticks() + random.randint(*SPAWN_MS)
    winner = None
    started = muted = False
    start_hp = START_HP
    scores = {"Player 1": 0, "Player 2": 0}
    sparks, sounds = Sparks(), make_sounds()

    def play(name):
        if name in sounds and not muted:
            sounds[name].play()

    loaded_mtime = os.path.getmtime(__file__)
    while True:
        loaded_mtime = reload_if_changed(loaded_mtime)
        for event in pygame.event.get():
            if event.type == pygame.QUIT or (event.type == pygame.KEYDOWN and event.key == pygame.K_ESCAPE):
                pygame.quit()
                sys.exit()
            if event.type == pygame.KEYDOWN:
                if event.key == pygame.K_m:
                    muted = not muted
                if event.key == pygame.K_h and (winner or not started):
                    start_hp = HP_CHOICES[(HP_CHOICES.index(start_hp) + 1) % len(HP_CHOICES)]
                if not started and event.key == pygame.K_SPACE:
                    started = True
                    set_health(ships, start_hp)
                    next_spawn = pygame.time.get_ticks() + random.randint(*SPAWN_MS)
                if winner and event.key == pygame.K_r:
                    ships, bullets = new_game()
                    set_health(ships, start_hp)
                    powerups.empty()
                    next_spawn = pygame.time.get_ticks() + random.randint(*SPAWN_MS)
                    winner = None

        if not started:
            screen.fill((0, 0, 0))
            draw_start(screen, big, font, start_hp)
            pygame.display.flip()
            clock.tick(FPS)
            continue

        if not winner:
            pressed = pygame.key.get_pressed()
            now = pygame.time.get_ticks()
            if now >= next_spawn:
                if len(powerups) < MAX_POWERUPS:
                    powerups.add(PowerUp(now))
                next_spawn = now + random.randint(*SPAWN_MS)
            for item in powerups.sprites():
                if now >= item.expires:
                    item.kill()
            for ship in ships:
                ship.expire(now)
                ship.update(pressed, now)
                if pressed[ship.fire_key] and ship.fire(now, bullets):
                    play("shoot")
            bullets.update()
            items = powerups.sprites()
            claim_powerups(bullets, powerups, now, trailing(ships))
            for item in items:
                if not item.alive():
                    play("pickup")
                    color = POWERUPS.get(item.kind, "white")
                    sparks.burst(item.rect.center, color, 15, 2)
            before = [(s.hp, s.shield) for s in ships]
            winner = hit_check(ships, bullets, now)
            for ship, old in zip(ships, before):
                if (ship.hp, ship.shield) != old:
                    play("hit")
                    sparks.burst(ship.rect.center, "cyan" if ship.hp == old[0] else "orange", 8, 2)
                if ship.hp <= 0:
                    play("boom")
                    for color in ("red", "orange", "yellow", "white"):
                        sparks.burst(ship.rect.center, color, 30, 5)
            if winner in scores:
                scores[winner] += 1

        screen.fill((0, 0, 0))
        powerups.draw(screen)
        bullets.draw(screen)
        for ship in ships:
            if ship.hp <= 0:
                continue  # blown up
            screen.blit(ship.image, ship.rect)
            if pygame.time.get_ticks() < ship.flash_until:
                screen.blit(ship.mask.to_surface(setcolor="white", unsetcolor=(0, 0, 0, 0)), ship.rect)
            draw_gun(screen, ship)
            if ship.shield and pygame.time.get_ticks() < ship.shield_until:
                pygame.draw.ellipse(screen, "cyan", ship.rect.inflate(16, 16), 2)
        sparks.draw(screen)
        now = pygame.time.get_ticks()
        for thing, max_hp in [(s, s.start_hp) for s in ships] + [(u, u.max_hp) for u in powerups]:
            if now < thing.bar_until:
                draw_bar(screen, thing.rect, thing.hp, max_hp)
        if not winner:
            for item in powerups:
                label = small.render(f"{NAMES[item.kind]} {seconds_left(item.expires, now)}s", True, "white")
                spot = label.get_rect(midtop=(item.rect.centerx, item.rect.bottom + 2))
                screen.blit(label, spot.clamp(screen.get_rect()))
        for ship, label, y in ((ships[0], "P1", HEIGHT - 30), (ships[1], "P2", 10)):
            x = 10
            for kind, words in [(None, f"{label} HP: {ship.hp:g}")] + ([] if winner else ship.status(now)):
                if kind:
                    screen.blit(icons[kind], (x, y - 1))
                    x += 20
                x = screen.blit(font.render(words, True, "white"), (x, y)).right + 14
        for name, y in (("Player 1", HEIGHT - 30), ("Player 2", 10)):
            text = font.render(f"Wins: {scores[name]}", True, "white")
            screen.blit(text, text.get_rect(topright=(WIDTH - 10, y)))
        if winner:
            result = "Draw!" if winner == "Nobody" else f"{winner} wins!"
            text = big.render(f"{result}  Press R", True, "white")
            screen.blit(text, text.get_rect(center=(WIDTH // 2, HEIGHT // 2)))
            text = font.render(f"Starting health: {start_hp}      Press H to change", True, "white")
            screen.blit(text, text.get_rect(center=(WIDTH // 2, HEIGHT // 2 + 45)))
        pygame.display.flip()
        clock.tick(FPS)


if __name__ == "__main__":
    main()
