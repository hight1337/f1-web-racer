/** Everything the game keeps in the browser: one JSON object per key. */
const PREFIX = 'f1-web-racer';

export function read<T extends object>(key: string, fallback: T): T {
  try {
    return { ...fallback, ...JSON.parse(localStorage.getItem(PREFIX + key) ?? '{}') };
  } catch {
    return { ...fallback };
  }
}

let locked = false;
/** races driven by a test must not touch the player's records */
export const lockStorage = () => {
  locked = true;
};
export function write(key: string, value: object) {
  if (locked) return;
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    /* private mode or no space left: the game goes on without saving */
  }
}
