// Small versions of the planners in Nav2. Lengths are in cells, like in grid.js.
import { ROWS, center, solid } from "./grid.js";

export const PLANNERS = { astar: "A*", navfn: "NavFn", smac: "Smac Hybrid-A*" };
export const CONTROLLERS = { dwa: "DWA", mppi: "MPPI", rpp: "RPP" };
export const SAMPLES = { dwa: 44, mppi: 160 };

// Nodes per cell, and the distance at which the body of the robot touches a cell
export const FINE = 4;
const H = ROWS * FINE, BODY = 0.3;
const node = (x, y) => Math.floor(x * FINE) * H + Math.floor(y * FINE);
const spot = (i) => ({ x: (Math.floor(i / H) + 0.5) / FINE, y: ((i % H) + 0.5) / FINE });

class Heap {
  constructor() { this.a = []; }
  get size() { return this.a.length; }
  push(f, v) {
    const { a } = this;
    let i = a.length;
    a.push(null);
    for (let p; i && a[(p = (i - 1) >> 1)][0] > f; i = p) a[i] = a[p];
    a[i] = [f, v];
  }
  pop() {
    const { a } = this, top = a[0], last = a.pop();
    if (a.length) {
      let i = 0;
      for (let c; (c = 2 * i + 1) < a.length; i = c) {
        if (c + 1 < a.length && a[c + 1][0] < a[c][0]) c++;
        if (a[c][0] >= last[0]) break;
        a[i] = a[c];
      }
      a[i] = last;
    }
    return top;
  }
}

/** Price per cell travelled, with the same 14 for a busy day and 60 for a cat as the grid A*. */
function prices(map, cats) {
  if (!empty.has(map)) empty.set(map, ground(map));
  const out = empty.get(map).slice();
  for (const c of cats) {
    const cx = Math.floor(c / ROWS), cy = c % ROWS;
    for (let i = Math.max(0, cx * FINE - 2) * H; i < Math.min(out.length, ((cx + 1) * FINE + 2) * H); i++) {
      const { x, y } = spot(i);
      if (Math.hypot(Math.max(cx - x, 0, x - cx - 1), Math.max(cy - y, 0, y - cy - 1)) < BODY) out[i] += 60;
    }
  }
  return out;
}

/** The same without cats, which never changes during a run. */
const empty = new WeakMap();
function ground(map) {
  const out = new Float32Array(map.cols * FINE * H).fill(Infinity);
  for (let i = 0; i < out.length; i++) {
    const { x, y } = spot(i), cx = Math.floor(x), cy = Math.floor(y);
    if (map.level[cx * ROWS + cy] < 0) continue;
    const gap = (a, b) => Math.hypot(Math.max(a - x, 0, x - a - 1), Math.max(b - y, 0, y - b - 1));
    out[i] = solid(map, cx, cy) ? 14 : 1;
    let tight = false;
    for (let a = cx - 1; a <= cx + 1; a++) for (let b = cy - 1; b <= cy + 1; b++) tight ||= (a !== cx || b !== cy) && solid(map, a, b) && gap(a, b) < BODY;
    // Clipping a busy day costs almost as much as crossing it
    if (tight) out[i] += out[i] > 1 ? 3 : 9;
  }
  return out;
}

/** Potential that grows from the goal like a wave: Dijkstra order, with the update that keeps the front round. */
function wave(map, price, trace) {
  const u = new Float32Array(price.length).fill(Infinity), done = new Uint8Array(price.length), heap = new Heap(), g = center(map.goal);
  for (const dx of [-0.1, 0.1]) for (const dy of [-0.1, 0.1]) { const i = node(g.x + dx, g.y + dy); u[i] = 0; heap.push(0, i); }
  const get = (i, ok) => (ok ? u[i] : Infinity);
  while (heap.size) {
    const [, i] = heap.pop();
    if (done[i]) continue;
    done[i] = 1;
    trace?.push(spot(i));
    for (const j of [i - H, i + H, i % H ? i - 1 : -1, i % H < H - 1 ? i + 1 : -1]) {
      if (j < 0 || j >= u.length || done[j] || price[j] === Infinity) continue;
      const a = Math.min(get(j - H, j >= H), get(j + H, j + H < u.length)), b = Math.min(get(j - 1, j % H), get(j + 1, j % H < H - 1)), h = price[j] / FINE;
      const v = Math.abs(a - b) >= h ? Math.min(a, b) + h : (a + b + Math.sqrt(2 * h * h - (a - b) ** 2)) / 2;
      if (v < u[j]) { u[j] = v; heap.push(v, j); }
    }
  }
  return u;
}

/** Potential and slope between the four nodes around a point. */
function slope(u, x, y) {
  const w = u.length / H, i = Math.max(0, Math.min(w - 2, Math.floor(x * FINE - 0.5))), j = Math.max(0, Math.min(H - 2, Math.floor(y * FINE - 0.5)));
  const p = x * FINE - 0.5 - i, q = y * FINE - 0.5 - j, a = u[i * H + j], b = u[(i + 1) * H + j], c = u[i * H + j + 1], d = u[(i + 1) * H + j + 1];
  return { u: (a * (1 - p) + b * p) * (1 - q) + (c * (1 - p) + d * p) * q, dx: (b - a) * (1 - q) + (d - c) * q, dy: (c - a) * (1 - p) + (d - b) * p };
}

/** Walks down the potential. Where the slope is of no use, steps to the lowest neighbour. */
function descend(map, u, from) {
  const g = center(map.goal), pts = [from];
  let p = from, low = Infinity;
  for (let n = 0; n < 4000 && Math.hypot(p.x - g.x, p.y - g.y) > 0.3; n++) {
    const s = slope(u, p.x, p.y), len = Math.hypot(s.dx, s.dy);
    let next = null;
    if (len > 0 && len < Infinity && s.u < low) {
      const q = { x: p.x - (s.dx / len) * 0.12, y: p.y - (s.dy / len) * 0.12 };
      if (slope(u, q.x, q.y).u < s.u) { next = q; low = s.u; }
    }
    if (!next) {
      const i = node(p.x, p.y), r = i % H;
      let best = i;
      for (const a of [-H, 0, H]) for (const b of [-1, 0, 1]) if (r + b >= 0 && r + b < H && u[i + a + b] < u[best]) best = i + a + b;
      if (best === i) break;
      next = spot(best);
      low = Infinity;
    }
    pts.push((p = next));
  }
  pts.push(g);
  return pts;
}

export function navfn(map, from, cats, trace) {
  return descend(map, wave(map, prices(map, cats), trace), from);
}

const TURNS = 16, BIN = (2 * Math.PI) / TURNS, HOP = 0.4;
// Bins turned over one hop: two of them make the tightest turn, with a radius of half a cell
const GREED = 1.3;
const MOVES = [0, 1, -1, 2, -2];

/** Hybrid-A*: searches position and heading together, so every curve can be driven. The heuristic is the wave of NavFn. */
export function smac(map, from, cats, trace) {
  const price = prices(map, cats), u = wave(map, price), g = center(map.goal), heap = new Heap(), seen = new Set(), all = [];
  const add = (s) => { heap.push(s.cost + GREED * u[node(s.x, s.y)], all.length); all.push(s); };
  for (let k = 0; k < TURNS; k++) {
    const a = k * BIN - from.th;
    add({ x: from.x, y: from.y, k, cost: 1.5 * Math.abs(Math.atan2(Math.sin(a), Math.cos(a))), prev: -1, mid: null });
  }
  while (heap.size && seen.size < 20000) {
    const [, id] = heap.pop(), s = all[id], key = node(s.x, s.y) * TURNS + s.k;
    if (seen.has(key)) continue;
    seen.add(key);
    if (s.mid) trace?.push([all[s.prev], s.mid, s]);
    if (Math.hypot(s.x - g.x, s.y - g.y) < 0.4) {
      const pts = [g];
      for (let q = s; q; q = all[q.prev]) { pts.unshift({ x: q.x, y: q.y }); if (q.mid) pts.unshift(q.mid); }
      return pts;
    }
    for (const turn of MOVES) {
      const a = s.k * BIN, half = turn * BIN * 0.5, go = (th) => ({ x: Math.cos(th) * HOP * 0.5, y: Math.sin(th) * HOP * 0.5 });
      const d1 = go(a + half * 0.5), d2 = go(a + half * 1.5), mid = { x: s.x + d1.x, y: s.y + d1.y }, x = mid.x + d2.x, y = mid.y + d2.y;
      if ([mid.x, x].some((v) => v < 0 || v >= map.cols) || [mid.y, y].some((v) => v < 0 || v >= ROWS)) continue;
      const cost = s.cost + HOP * 0.5 * (price[node(mid.x, mid.y)] + price[node(x, y)]) * (turn ? 1.1 : 1), k = (s.k + turn + TURNS) % TURNS;
      if (cost < Infinity && !seen.has(node(x, y) * TURNS + k)) add({ x, y, k, cost, prev: id, mid });
    }
  }
  return descend(map, u, from);
}

/** Points at even distances along a line, the cells it runs through, and those the body touches over the next five. */
export function route(pts, map) {
  let length = 0;
  for (let i = 1; i < pts.length; i++) length += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  const n = Math.max(1, Math.ceil(length / 0.25)), step = length / n, line = [pts[0]], cells = [];
  let walked = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], d = Math.hypot(b.x - a.x, b.y - a.y), at = (t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    while (d > 0 && line.length < n && line.length * step <= walked + d) line.push(at((line.length * step - walked) / d));
    for (let k = 0; k <= 4; k++) { const p = at(k / 4), c = Math.floor(p.x) * ROWS + Math.floor(p.y); if (c !== cells.at(-1)) cells.push(c); }
    walked += d;
  }
  line.push(pts.at(-1));
  const touched = new Set(), reach = BODY + 0.06;
  for (const p of line.slice(0, Math.ceil(5 / step))) for (const a of [-reach, reach]) for (const b of [-reach, reach]) {
    const x = Math.floor(p.x + a), y = Math.floor(p.y + b);
    if (y >= 0 && y < ROWS && map.level[x * ROWS + y] >= 0) touched.add(x * ROWS + y);
  }
  return { line, step, cells, touched, length };
}

/** Regulated pure pursuit: steers at one point ahead on the plan, and slows down for tight turns and near busy days. */
export function rpp(world, { vmax, wmax, ahead, blocked, allowed }) {
  const { est: e, robot: r } = world;
  // Nav2 would stop when the arc hits something; aiming closer keeps this robot out of the corners it would cut
  for (const reach of [1.1, 0.8, 0.55, 0.35]) {
    const carrot = ahead(reach), dx = carrot.x - e.x, dy = carrot.y - e.y, d2 = dx * dx + dy * dy;
    if (d2 < 0.01) continue;
    const bend = (2 * (dy * Math.cos(r.th) - dx * Math.sin(r.th))) / d2, line = [{ x: e.x, y: e.y }];
    let { x, y } = e, th = r.th, hit = false;
    for (let n = 0, h = Math.sqrt(d2) / 5; n < 5; n++) {
      th += bend * h; x += Math.cos(th) * h; y += Math.sin(th) * h;
      line.push({ x, y });
      hit ||= blocked(x, y);
    }
    if (hit) continue;
    const v = vmax * Math.max(0.3, Math.min(1, 1 / (1.2 * Math.abs(bend)), 1.25 - world.costAt(e.x, e.y, allowed)));
    return { v, w: Math.max(-wmax, Math.min(wmax, v * bend)), line, carrot };
  }
  return null;
}

const STEPS = 20, HOLD = 4;

/** MPPI: shakes the last answer at random, scores every rollout, and blends them by how well they did. */
export function mppi(world, last, { dt, vmax, wmax, project, blocked, allowed, turn }) {
  const { est: e, robot: r } = world, mean = last ? [...last.slice(1), last.at(-1)] : Array.from({ length: STEPS }, () => [vmax / 2, 0]);
  const roll = (u) => {
    let { x, y } = e, th = r.th, cost = 0;
    const line = [{ x, y }];
    for (let n = 0; n < STEPS; n++) {
      const [v, w] = u[n];
      th += w * dt; x += Math.cos(th) * v * dt; y += Math.sin(th) * v * dt;
      if (n % 2 === 0) continue;
      line.push({ x, y });
      if (blocked(x, y)) { cost += 1000 - 10 * n; break; }
      cost += 0.5 * project(x, y).d + 0.06 * world.costAt(x, y, allowed) + 0.002 * Math.abs(w);
    }
    const end = project(x, y);
    return { u, line, cost: cost + 3 * end.d - 3 * end.s + 0.5 * Math.abs(turn(th - end.a)) };
  };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), tries = [roll(mean)];
  while (tries.length < SAMPLES.mppi) {
    let a = 0, b = 0;
    tries.push(roll(mean.map(([v, w], n) => {
      if (n % HOLD === 0) { a = world.gauss() * 0.6; b = world.gauss() * 2.5; }
      return [clamp(v + a, 0, vmax), clamp(w + b, -wmax, wmax)];
    })));
  }
  const best = tries.reduce((a, b) => (b.cost < a.cost ? b : a));
  if (best.cost > 500) return { fan: tries, best: null };
  let sum = 0;
  const mix = mean.map(() => [0, 0]);
  for (const t of tries) {
    const w = Math.exp((best.cost - t.cost) / 0.3);
    sum += w;
    t.u.forEach(([v, q], n) => { mix[n][0] += w * v; mix[n][1] += w * q; });
  }
  for (const m of mix) { m[0] /= sum; m[1] /= sum; }
  const blend = roll(mix);
  // Two good ways around something can average into a bad one through it
  return { fan: tries, best: blend.cost > 500 ? best : blend };
}
