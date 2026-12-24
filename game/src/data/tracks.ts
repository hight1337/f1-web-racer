import type { TrackData, TrackTune } from '../sim/track';
import monza from './monza.json';
import spa from './spa.json';
import silverstone from './silverstone.json';
import interlagos from './interlagos.json';

export interface TrackDef {
  data: TrackData;
  tune: TrackTune;
  title: string;
  place: string;
  trees: [number, number, number];
  forest: number;
  /** pit side, 1 = left */ pit?: 1 | -1;
  bridges?: number[];
}
/** heights are drawn by hand after the real circuits: the source data is flat */
export const TRACKS: Record<string, TrackDef> = {
  monza: {
    data: monza as TrackData,
    title: 'Monza',
    place: 'Italy',
    trees: [0.62, 0.26, 0.12],
    forest: 1,
    tune: {
      hills: [
        [0, 3],
        [0.12, 3.5],
        [0.25, 5],
        [0.38, 9],
        [0.45, 7],
        [0.55, 0],
        [0.66, 4],
        [0.78, 5.5],
        [0.9, 3.5],
      ],
      paved: [0, 1],
      drs: [
        [0.9, 0.105],
        [0.505, 0.63],
      ],
    },
  },
  spa: {
    data: spa as TrackData,
    title: 'Spa',
    place: 'Belgium',
    trees: [0.3, 0.1, 0.6],
    forest: 1.2,
    tune: {
      hills: [
        [0, 40],
        [0.035, 44],
        [0.12, 16],
        [0.16, 24],
        [0.2, 44],
        [0.32, 78],
        [0.42, 60],
        [0.52, 38],
        [0.62, 12],
        [0.72, 6],
        [0.82, 14],
        [0.93, 34],
      ],
      paved: [0],
      drs: [
        [0.17, 0.315],
        [0.985, 0.022],
      ],
    },
  },
  silverstone: {
    data: silverstone as TrackData,
    title: 'Silverstone',
    place: 'Great Britain',
    trees: [0.8, 0.2, 0],
    forest: 0.25,
    tune: {
      hills: [
        [0, 6],
        [0.2, 3],
        [0.4, 8],
        [0.55, 11],
        [0.7, 6],
        [0.85, 2],
      ],
      paved: [2, 3, 8],
      drs: [
        [0.22, 0.32],
        [0.62, 0.74],
      ],
    },
  },
  interlagos: {
    data: interlagos as TrackData,
    title: 'Interlagos',
    place: 'Brazil',
    trees: [0.6, 0.1, 0.3],
    forest: 0.5,
    tune: {
      hills: [
        [0, 36],
        [0.08, 30],
        [0.2, 10],
        [0.33, 6],
        [0.45, 20],
        [0.55, 14],
        [0.68, 8],
        [0.75, 6],
        [0.9, 28],
      ],
      paved: [0],
      drs: [
        [0.88, 0.055],
        [0.13, 0.27],
      ],
    },
  },
};
