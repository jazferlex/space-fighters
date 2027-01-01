"""Draws icons.png: 13 pickups, 16x16 pixels each, in the order of KINDS in main.py and web/public/sim.js.

Edit the letters below (each one is a colour) and run: python make_icons.py
"""
import os
import pygame

COLORS = {"k": "#141414", "w": "#ffffff", "g": "#e4e4e4", "G": "#a8a8a8", "d": "#606060",
          "r": "#ff3b4e", "R": "#a5102a", "p": "#ffb3bd", "y": "#fff04a", "Y": "#f2b600", "o": "#ff9a1f", "O": "#b85400",
          "b": "#35a7ff", "B": "#0f4fb0", "c": "#7df3ff", "C": "#11a9c9", "m": "#ff3df2", "M": "#8a0a8f",
          "n": "#2ee06a", "N": "#0d7a3a"}
N = 16


def grid():
    return [["."] * N for _ in range(N)]


def put(cell, rows, x, y):
    for j, row in enumerate(rows):
        for i, c in enumerate(row):
            if c != ".":
                cell[y + j][x + i] = c
    return cell


def middle(rows, y):
    return put(grid(), [row.center(N, ".") for row in rows], 0, y)


def mirror(halves, y):
    return put(grid(), [h + h[::-1] for h in halves], 0, y)


HEART = put(grid(), ["..RRRR....RRRR..", ".RrrrrR..RrrrrR.", "RrpprrrRRrrrrrrR", "RrpprrrrrrrrrrrR", "RrprrrrrrrrrrrrR",
                     "RrrrrrrrrrrrrrrR", ".RrrrrrrrrrrrrR.", "..RrrrrrrrrrrR..", "...RrrrrrrrrR...", "....RrrrrrrR....",
                     ".....RrrrrR.....", "......RrrR......", ".......RR......."], 0, 1)
BOLT = put(grid(), ["..........YY....", ".........YyY....", "........YyyY....", ".......YyyY.....", "......YyyY......",
                    ".....YywY.......", "....YywyYYYY....", "...YywwyyyyY....", "...YYYYyyyY.....", "......YyyY......",
                    ".....YyyY.......", ".....YyY........", "....YyY.........", "....YY.........."], 0, 1)
CHEVRON = [".......c", "......cb", ".....cbb", "....cbbB", "...cbbB.", "..cbbB..", "..bbB...", "..bB...."]
SPEED = mirror(CHEVRON, 0)
for j, row in enumerate(CHEVRON):
    put(SPEED, [row + row[::-1]], 0, j + 7)
SHIELD = mirror([".ccccccc", ".cBBBBBB", ".cBbbbbc", ".cBbbbbc", ".cBbbccc", ".cBbbccc", ".cBbbbbc", ".cBbbbbc",
                 "..cBbbbc", "..cBBbbb", "...cBBbb", "....cBBb", ".....ccB", ".......c"], 1)
NORMAL = middle(["gG", "gwgd", "gwggGd", "gwggGd", "gwggGd", "gwggGd", "dddddd", "yyYYoO", "yyYYoO", "yyYYoO", "yyYYoO", "OOOOOO"], 2)
BALL = [".oo.", "oyoo", "oooO", ".OO."]
SPREAD = middle(["gGGd", "gGGd", "gGGGGd"], 13)
for x, y in ((0, 4), (6, 0), (12, 4)):
    put(SPREAD, BALL, x, y)
for x, y in ((4, 9), (6, 11), (11, 9), (9, 11), (7, 6), (8, 6), (7, 9), (8, 9)):
    SPREAD[y][x] = "O"
LASER = middle(["MmmM"] + ["MmwwmM"] * 11 + ["gGGGGGGd", "dGGGGGGd", "dddddd"], 0)

SHIP = ["...ww...", "..wcCw..", "..wggG..", ".nwggGn.", "nnwggGnn", "nNwggGNn", "N.dGGd.N", "..ryyr..", "...oo..."]
BURST = [".yo..yo.", ".yY..yY.", ".OO..OO.", "........", ".yo..yo.", ".yY..yY.", ".OO..OO."]
FLYING = ["...wG...", "..gwGd..", "..gwGd..", "..gwGd..", "..yYoO..", "........", "..b.cb..", "..b.c.b.", "....b..."]
UP = ["..c..", ".ccc.", "ccccc", ".ccc.", ".ccc.", ".ccc.", ".ccc.", ".ccc."]


def tile(art, good):
    edge, cell = ("n", grid()) if good else ("r", grid())
    for y in range(N):
        for x in range(N):
            corner = x in (0, 15) and y in (0, 15)
            cell[y][x] = "." if corner else edge if x in (0, 15) or y in (0, 15) else "k"
    put(cell, art, 1, 4)
    return put(cell, [row.replace("c", edge) for row in (UP if good else UP[::-1])], 9, 4)


CELLS = [HEART, BOLT, SPEED, SHIELD, NORMAL, SPREAD, LASER] + [tile(art, good) for art in (SHIP, BURST, FLYING) for good in (True, False)]

sheet = pygame.Surface((N * len(CELLS), N), pygame.SRCALPHA)
for n, cell in enumerate(CELLS):
    for y, row in enumerate(cell):
        for x, c in enumerate(row):
            if c != ".":
                sheet.set_at((n * N + x, y), COLORS[c])
here = os.path.dirname(os.path.abspath(__file__))
for path in ("icons.png", "web/public/icons.png"):
    pygame.image.save(sheet, os.path.join(here, path))
