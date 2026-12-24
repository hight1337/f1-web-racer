import { TRACKS } from '../data/tracks';
import { guideSpeeds } from '../sim/guide';
import { racingLine, type Line } from '../sim/line';
import { Track } from '../sim/track';
import { GuideLine } from '../view/guideLine';
import type { Stage } from '../view/stage';
import { buildTrack, type TrackView } from '../view/trackView';

/** The circuit being driven: its shape, its racing line and what is built around it. */
export class World {
  id = '';
  track!: Track;
  line!: Line;
  view!: TrackView;
  guide!: GuideLine;

  constructor(private readonly stage: Stage) {}

  /** does nothing when this circuit is already standing */
  async load(id: string, progress: (share: number) => void = () => {}) {
    if (id === this.id) return;
    const def = TRACKS[id],
      scene = this.stage.scene;
    progress(0.35);
    await new Promise((done) => setTimeout(done, 30)); // let the browser show the progress first
    const track = new Track(def.data, def.tune),
      line = racingLine(track);
    await this.stage.ready;
    progress(0.55);
    const view = await buildTrack(track, line, def, this.stage.quality),
      guide = new GuideLine(track, line, guideSpeeds(track, line));
    if (this.id) {
      scene.remove(this.view.group, this.guide.mesh);
      this.view.dispose();
      this.guide.dispose();
    }
    this.id = id;
    this.track = track;
    this.line = line;
    this.view = view;
    this.guide = guide;
    scene.add(view.group, guide.mesh);
    progress(0.85);
  }
}
