# F1 Web Racer

Open-wheel racing in the browser. Pick a team, line up against nine opponents or send a friend a link and race them. Nothing to install.

**[Play in the browser](https://f1-web-racer.hight1337.workers.dev)** (needs a computer with a keyboard or a gamepad)

![Full throttle down the main straight in Monza](docs/race.jpg)

## What's in the game

- **Four real circuits:** Monza, Spa-Francorchamps, Silverstone and Interlagos, with their actual shape and hills.
- **Nine opponents** who defend, overtake and leave you room, at four levels from Rookie to Ace.
- **Online races for up to 10 players.** Open a room, send the link, start. Bots fill the empty places, and the race survives a dropped connection.
- **Time trial** against the ghost of your best lap.
- **A racing line that shows the braking points:** green for full throttle, yellow for lifting off, red for braking. It is worked out by driving every corner with the same physics as your car.
- **Arcade handling on top of real physics:** weight transfer, downforce, slipstream and DRS, but the pedals can be floored at any time.
- **Everything is made with code.** Blender scripts build the cars, trees and grandstands, and the engine sound is synthesized while you drive. There are no audio files in the project.

| Menu                        | Seen from the airbox                |
| --------------------------- | ----------------------------------- |
| ![Main menu](docs/menu.jpg) | ![Onboard camera](docs/onboard.jpg) |

![The first corner of Spa](docs/corner.jpg)

## Controls

| Action            | Keyboard   | Xbox gamepad | PlayStation gamepad |
| ----------------- | ---------- | ------------ | ------------------- |
| Steer             | ← → or A D | Left stick   | Left stick          |
| Accelerate, brake | ↑ ↓ or W S | RT, LT       | R2, L2              |
| DRS               | E          | A            | ✕                   |
| Change the camera | C          | Y            | △                   |
| Look back         | B          | B            | ○                   |
| Back to track     | R          | View         | Share               |
| Pause             | Esc        | Menu         | Options             |

The right stick looks around.

## Running it locally

You need Node.js 22.12 or newer and a browser with WebGL 2.

```bash
npm install
npm run dev
```

The game and the room server open together at http://localhost:5179.

## Development

- `npm test` runs whole races on every circuit without a browser and checks the physics, the racing line and the network code.
- `npm run build` checks the types and builds the game.
- Every push to `main` is checked and published to Cloudflare automatically. If a test fails, the site stays as it was. `npm run deploy` publishes by hand (sign in once with `npx cf auth login`).
- http://localhost:5179/?dev exposes `G` in the console: `G.run(10)` drives ten seconds on autopilot. Nothing is saved in this mode.
- http://localhost:5179/viewer.html shows the car model on its own.
- `sh art/run.sh car.py bake` rebuilds a model with Blender 5.3; `art/paint.py` and `art/tex.py` paint the textures and need Python with NumPy and Pillow (`pip install numpy pillow`). Intermediate files go to `art/out`, which is not in the repository, so run the Blender step first.

| Where       | What                                                                                |
| ----------- | ----------------------------------------------------------------------------------- |
| `src/sim/`  | The race without any graphics: car physics, circuits, opponents, rules, racing line |
| `src/net/`  | Online play: messages, shared clock, prediction of the other cars                   |
| `src/game/` | The game itself: races, camera, sound, input, settings, records                     |
| `src/ui/`   | Menu, room, race screen, dialogs                                                    |
| `src/view/` | Everything that is drawn: cars, circuits, sky, effects                              |
| `src/data/` | Circuits, teams and drivers                                                         |
| `server/`   | The room server, a Cloudflare Durable Object                                        |
| `art/`      | Blender and Python scripts behind the models and textures                           |

### How online play works

Every player simulates their own car, and the host also drives the bots. Twenty times a second each game sends the state of its cars together with the pedals and the steering. The others run the same physics forward to the present moment, so cars move smoothly instead of jumping between old positions. If somebody leaves, the computer takes their car over.

## Credits

Circuit shapes come from the [TUMFTM racetrack database](https://github.com/TUMFTM/racetrack-database). This is a fan project and is not affiliated with Formula 1; the teams and drivers are invented.
