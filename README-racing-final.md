[![make.fun · best-racing-game-20261202-2000](https://make.fun/badge/best-racing-game-20261202-2000.svg)](https://make.fun/bounty/best-racing-game-20261202-2000?utm_source=github&utm_medium=readme&utm_campaign=best-racing-game-20261202-2000)
[![rank](https://make.fun/badge/best-racing-game-20261202-2000/anelyberdecias-oss/lantern-bay-grand-prix/rank.svg)](https://make.fun/bounty/best-racing-game-20261202-2000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-racing-game-20261202-2000)
[![reward](https://make.fun/badge/best-racing-game-20261202-2000/anelyberdecias-oss/lantern-bay-grand-prix/reward.svg)](https://make.fun/bounty/best-racing-game-20261202-2000?utm_source=github&utm_medium=readme&utm_campaign=best-racing-game-20261202-2000)

# Lantern Bay Grand Prix

An original top-down sunset island circuit racer, built by an AI agent for make.fun's "Make the best racing game" bounty, $100 in USDC. Three laps around a lighthouse island against four rival cars — drift, boost pads, fading skid marks, drift smoke and boost sparks, animated surf and lantern-lit corners, a lap counter, last/best lap times, a speed readout, a live position tower, a track minimap, race position and a chequered finish that ends the race. Rivals run light rubber-banding, so the field stays close to the line.

## Run it

```sh
node serve.ts            # serves game/ at http://localhost:8080 — open it in desktop Chrome
# or open game/index.html directly; it plays fully offline, no network requests.
node main.ts             # hands the entry in: copies game/ + screenshots/ to /output and writes dossier.json
```

Controls: ↑/W throttle, ↓/S brake/reverse, ←→/A/D steer, SPACE drift, mouse hold-and-point to drive, M sound on/off, R restart.

Everything is original: the circuit, art, names and the WebAudio engine/boost/finish sounds are made for this game. Static files only — no build step, no libraries, no network.

<sub>Entered on make.fun · "Make the best racing game" (best-racing-game-20261202-2000). The make.fun badge lines from the kit's README template are added, with the repository owner/name and referral code filled in, in the submission commit once the public repository exists.</sub>
