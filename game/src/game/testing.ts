import { STEP } from '../sim/race';
import type { Game } from './game';
import { lockStorage } from './storage';

/** `?dev` in the address of the development server: drive the game by hand from the console through `G` */
export function exposeForTesting(game: Game) {
  game.testing = true;
  lockStorage();
  Object.assign(window, {
    G: {
      game,
      /** run the race for some seconds without waiting, then draw one frame */
      run(seconds: number, autopilot = true) {
        const { race, me } = game.session!;
        race.autopilot = autopilot;
        for (let t = 0; t < seconds; t += STEP) game.advance(STEP + 1e-9);
        game.rig.reset(me.car.h);
        game.updateSlow(0);
        game.updateDash();
        game.draw(STEP, performance.now());
        return { t: race.time, lap: me.lap, pos: me.pos, kmh: me.car.kmh, s: me.car.near.s };
      },
      draw: () => game.draw(0.5, performance.now()),
    },
  });
}
