// The contribution graph as a grid. Units are cells: x is the week, y the weekday.
export const ROWS = 7;

export const cell = (x, y) => Math.floor(x) * ROWS + Math.floor(y);
export const inside = (map, cx, cy) => cx >= 0 && cy >= 0 && cx < map.cols && cy < ROWS;
export const center = (i) => ({ x: Math.floor(i / ROWS) + 0.5, y: (i % ROWS) + 0.5 });

export function solid(map, cx, cy) {
  if (!inside(map, cx, cy)) return true;
  const i = cx * ROWS + cy;
  return i !== map.goal && map.level[i] !== 0;
}
