import './style.css';
import { Game } from './game/game';
import { loadSettings } from './game/settings';
import { UI } from './ui/ui';
import { Stage } from './view/stage';

const ui = new UI(),
  canvas = document.getElementById('c') as HTMLCanvasElement;

function openStage() {
  try {
    return new Stage(canvas, loadSettings().gfx);
  } catch (e) {
    console.error(e);
    ui.failed('No 3D graphics', 'The game needs WebGL 2. Turn on hardware acceleration or try another browser.');
    return null;
  }
}

const stage = openStage();
if (stage) {
  canvas.addEventListener('webglcontextlost', () =>
    ui.failed('Graphics stopped', 'The browser took the graphics card away from the game.'),
  );
  const game = new Game(ui, stage);
  if (import.meta.env.DEV && new URLSearchParams(location.search).has('dev'))
    (await import('./game/testing')).exposeForTesting(game);
  await game.open();
}
