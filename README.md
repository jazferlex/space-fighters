# Space Fighters

A two-player space duel. Shoot the other ship, and shoot pickups to claim them: whoever lands the last hit gets it.

**Play online: https://space-fighters-rho.vercel.app** (create a game and send the link to a friend, or play against a bot)

It started as a pygame project in 2021. There are now two versions with the same rules:

- `main.py`: the desktop game, two players on one keyboard
- `web/`: the online game, two players on two devices or one against a bot

## Controls

| | Move | Fire |
|---|---|---|
| Desktop, player 1 | Arrows | `/` |
| Desktop, player 2 | `W` `A` `S` `D` | `F` |
| Online, keyboard | Arrows or `W` `A` `S` `D` | Hold `Space` |
| Online, phone | Drag anywhere | Fires while touching |

Both players start with 5, 10, 20 or 30 health. Online, whoever creates the game picks it on the menu. On the desktop,
press `H` before a round.

## Run the desktop game

```
pip install -r requirements.txt
python main.py
```

`python test_main.py` runs the checks without opening a window.

## Run the online game locally

Needs Node.js. There are no packages to install.

```
cd web
npm run dev
```

Open http://localhost:3210, or http://localhost:3210/dev/two.html to see both players in one tab. `npm test` runs the checks.

The two browsers play directly over WebRTC. `web/api/room.js` only introduces them, using Redis. To host your own copy on
Vercel, set the project's root directory to `web` and connect an Upstash Redis database, which sets `KV_REST_API_URL` and
`KV_REST_API_TOKEN`.

## Deploying

Merging to `main` publishes the online game. Every other branch gets its own preview on Vercel.

The bot is `web/public/bot.js`. `LEVELS` sets how good Easy, Medium and Hard are.

## Pickup art

Edit the pixel grids in `make_icons.py` and run `python make_icons.py` to redraw `icons.png` for both versions.

## License

Everything here, code and images, is under the [MIT License](LICENSE).
