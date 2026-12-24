// Robot, cats and localization. Runs in the browser and in Node.
import { ROWS, cell, center, inside, solid } from "./grid.js";
import { mppi, navfn, route, rpp, smac } from "./planners.js";

export { ROWS, center };
export const BEAMS = 128, RAYS = BEAMS / 4, RANGE = 10, PARTICLES = 400;
// Mean squared residual above which the best particle is not believed
const BAD = 1.6;
const SPEED = 2.6, SPIN = 9, RADIUS = 0.3;

export function random(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const LEVELS = ["NONE", "FIRST_QUARTILE", "SECOND_QUARTILE", "THIRD_QUARTILE", "FOURTH_QUARTILE"];

/** Adds empty days up to `date`, for the time between midnight and the next update. */
export function upTo(weeks, date) {
  const out = weeks.map((w) => ({ contributionDays: [...w.contributionDays] })), last = Date.parse(out.at(-1).contributionDays.at(-1).date), days = (Date.parse(date) - last) / 864e5;
  // Older data is a sign of failed updates, not of idle days
  if (!(days > 0 && days <= 2)) return weeks;
  for (let i = 1; i <= days; i++) {
    const d = new Date(last + i * 864e5), weekday = d.getUTCDay();
    if (weekday === 0) { out.push({ contributionDays: [] }); if (out.length > 53) out.shift(); }
    out.at(-1).contributionDays.push({ date: d.toISOString().slice(0, 10), weekday, contributionCount: 0, contributionLevel: "NONE" });
  }
  return out;
}

export function makeMap(weeks) {
  const cols = weeks.length, level = new Int8Array(cols * ROWS).fill(-1), dates = [];
  let goal = 0, busy = 0;
  const weekend = { days: 0, off: 0 };
  weeks.forEach((w, x) => w.contributionDays.forEach((d) => {
    level[x * ROWS + d.weekday] = LEVELS.indexOf(d.contributionLevel);
    goal = x * ROWS + d.weekday;
    dates[goal] = d.date;
    if (d.weekday % 6 && d.contributionLevel !== "NONE") busy++;
    if (d.weekday % 6 === 0) { weekend.days++; weekend.off += d.contributionLevel === "NONE"; }
  }));
  const free = [...level.keys()].filter((i) => level[i] === 0 || i === goal);
  const first = level.findIndex((l) => l >= 0), open = free[0] < ROWS && free[0] !== goal ? free[0] : first;
  return { cols, level, goal, free, start: open, busy: busy / (cols * 5), weekend, dates, date: dates[goal] };
}

/** Distance to the first occupied cell, by grid traversal (DDA). */
export function raycast(map, x, y, angle) {
  const dx = Math.cos(angle), dy = Math.sin(angle);
  let cx = Math.floor(x), cy = Math.floor(y);
  const sx = Math.sign(dx), sy = Math.sign(dy);
  const ddx = Math.abs(1 / dx), ddy = Math.abs(1 / dy);
  let tx = (sx > 0 ? cx + 1 - x : x - cx) * ddx, ty = (sy > 0 ? cy + 1 - y : y - cy) * ddy, t = 0;
  while (t < RANGE) {
    if (tx < ty) { t = tx; tx += ddx; cx += sx; } else { t = ty; ty += ddy; cy += sy; }
    if (solid(map, cx, cy)) return Math.min(t, RANGE);
  }
  return RANGE;
}

/** A*. Working days can be crossed, but only when there is no better way. */
export function plan(map, from, cats, trace) {
  const n = map.level.length, cost = new Float32Array(n).fill(Infinity), prev = new Int32Array(n).fill(-1);
  const g = center(map.goal), open = new Set([from]), busy = new Set(cats);
  const h = (i) => { const c = center(i); return Math.abs(c.x - g.x) + Math.abs(c.y - g.y); };
  cost[from] = 0;
  while (open.size) {
    let best = -1, f = Infinity;
    for (const i of open) if (cost[i] + h(i) < f) { f = cost[i] + h(i); best = i; }
    if (best === map.goal) break;
    open.delete(best);
    trace?.push(best);
    const x = Math.floor(best / ROWS), y = best % ROWS;
    for (const [nx, ny] of [[x + 1, y], [x, y + 1], [x, y - 1], [x - 1, y]]) {
      if (!inside(map, nx, ny)) continue;
      const i = nx * ROWS + ny;
      if (map.level[i] < 0) continue;
      const c = cost[best] + (solid(map, nx, ny) ? 14 : 1) + (busy.has(i) ? 60 : 0);
      if (c < cost[i]) { cost[i] = c; prev[i] = best; open.add(i); }
    }
  }
  const path = [];
  for (let i = map.goal; i >= 0; i = prev[i]) path.unshift(i);
  return path[0] === from ? path : [from];
}

export class World {
  constructor(map, seed = 1) {
    this.map = map;
    this.rand = random(seed);
    const s = center(map.start);
    this.robot = { x: s.x, y: s.y, th: 0, v: 0, w: 0, held: false, wait: 0, stuck: 0 };
    this.est = { ...s };
    this.lost = false;
    this.time = 0;
    this.path = [];
    // What the user chose, and what the current plan was made with
    this.planner = this.planned = "astar";
    this.controller = "dwa";
    this.route = this.mean = this.carrot = null;
    // Every place the search looked at, in order, kept only when the planner was just swapped
    this.trace = null;
    this.crossing = new Set();
    this.far = 0;
    this.scan = [];
    this.points = [];
    this.fan = [];
    this.local = [];
    this.astray = this.fix = this.off = this.scatters = 0;
    this.seen = [];
    this.memory = new Map();
    this.blocker = null;
    this.arrived = false;
    this.toy = null;
    // With mischief on, a cat may carry the robot off once per run
    this.mischief = false;
    this.thief = null;
    this.rescues = 0;
    this.bad = 0;
    this.nextPlan = this.nextScan = this.nextControl = 0;
    this.particles = Array.from({ length: PARTICLES }, () => ({ x: s.x + this.gauss() * 0.2, y: s.y + this.gauss() * 0.2 }));
    this.cats = [
      { name: "Vega", x: 9.5, y: 0.5, speed: 5, sight: 11, state: "sit", timer: 1.5, dir: -1 },
      { name: "Popo", x: 17.5, y: 6.5, speed: 3.2, sight: 6, state: "sit", timer: 4, dir: 1 },
    ];
  }

  gauss() {
    return Math.sqrt(-2 * Math.log(1 - this.rand())) * Math.cos(2 * Math.PI * this.rand());
  }

  step(dt) {
    if (this.arrived) return this.park(dt);
    this.time += dt;
    for (const c of this.cats) c === this.thief ? this.carry(c, dt) : this.moveCat(c, dt);
    if (this.mischief) this.plot(dt);
    if ((this.nextPlan -= dt) < 1e-9) {
      this.nextPlan += 0.2;
      const { x, y } = this.est;
      const from = this.map.level[cell(x, y)] >= 0 ? cell(x, y) : this.map.start;
      const cats = this.recall(), trace = this.planned === this.planner ? null : [];
      this.route = null;
      if (this.planner === "astar") this.path = plan(this.map, from, cats, trace);
      else {
        const start = from === cell(x, y) ? this.est : center(from);
        this.route = route((this.planner === "smac" ? smac : navfn)(this.map, { x: start.x, y: start.y, th: this.robot.th }, cats, trace), this.map);
        this.path = this.route.cells;
      }
      // Busy days that may be driven over
      this.crossing = this.route?.touched ?? new Set(this.path.slice(0, 5));
      if (trace) this.trace = { planner: this.planner, steps: trace };
      this.planned = this.planner;
      this.far = this.route ? Math.round(this.route.length) : this.path.length - 1;
    }
    if (!this.robot.held) {
      if ((this.nextControl -= dt) < 1e-9) {
        this.nextControl += 0.05;
        this.control(0.05);
      }
      this.drive(dt);
    } else {
      this.fan = this.local = [];
      this.carrot = this.mean = null;
      this.robot.wait = 0;
      this.blocker = null;
    }
    if ((this.nextScan -= dt) < 1e-9) {
      this.nextScan += 0.1;
      this.localize();
    }
    this.checkGnss(dt);
    const { goal } = this.map;
    this.arrived = !this.robot.held && !this.lost && cell(this.robot.x, this.robot.y) === goal && cell(this.est.x, this.est.y) === goal;
  }

  /** Swap a planner while driving. */
  use({ planner = this.planner, controller = this.controller }) {
    if (planner !== this.planner) this.nextPlan = 0;
    if (controller !== this.controller) this.nextControl = 0;
    Object.assign(this, { planner, controller, mean: null });
    if (!this.path.length) this.planned = planner;
  }

  /** Roll from the edge of today to its middle. */
  park(dt) {
    const { robot: r, est: e } = this, g = center(this.map.goal), k = Math.min(1, dt * 7);
    for (const p of [r, e]) { p.x += (g.x - p.x) * k; p.y += (g.y - p.y) * k; }
  }

  /** A cat counts only when it is in range and nothing on the graph hides it. */
  sees(cat) {
    const dx = cat.x - this.robot.x, dy = cat.y - this.robot.y, d = Math.hypot(dx, dy);
    return d < RANGE && raycast(this.map, this.robot.x, this.robot.y, Math.atan2(dy, dx)) > d - 0.6;
  }

  /** Cells of the cats seen lately. Forgetting one behind a corner would send the robot straight back to it. */
  recall() {
    const { robot: r, memory } = this;
    for (const c of this.cats) {
      const old = memory.get(c.name);
      // Bumping into a cat for long is as good as seeing it
      if (this.sees(c) || (this.blocker === c.name && r.wait > 5)) c.state === "sit" ? memory.set(c.name, { x: c.x, y: c.y, until: this.time + 8 }) : memory.delete(c.name);
      else if (old && (this.time > old.until || (Math.hypot(old.x - r.x, old.y - r.y) < 2 && this.sees(old)))) memory.delete(c.name);
    }
    return [...memory.values()].map((c) => cell(c.x, c.y));
  }

  /** After twelve seconds in the wrong place, take one GNSS fix, as an outdoor robot would. */
  checkGnss(dt) {
    const { robot: r, est: e } = this, { goal } = this.map;
    const early = cell(e.x, e.y) === goal && cell(r.x, r.y) !== goal;
    this.fix = Math.max(0, this.fix - dt);
    this.astray = !r.held && (this.lost || early || Math.hypot(e.x - r.x, e.y - r.y) > 1.5) ? this.astray + dt : 0;
    if (this.astray < 12) return;
    this.astray = this.bad = 0;
    this.fix = 2.5;
    this.off = Math.hypot(e.x - r.x, e.y - r.y);
    this.lost = false;
    this.est = { x: r.x, y: r.y };
    for (const p of this.particles) { p.x = r.x + this.gauss() * 0.25; p.y = r.y + this.gauss() * 0.25; }
  }

  /** Local costmap: 1 on an obstacle, fading out around it. Cells the plan crosses can be left out. */
  costAt(x, y, crossed) {
    const cx = Math.floor(x), cy = Math.floor(y);
    let d = 1;
    for (let i = cx - 1; i <= cx + 1; i++) for (let j = cy - 1; j <= cy + 1; j++) {
      if (!solid(this.map, i, j) || (crossed && inside(this.map, i, j) && crossed.has(i * ROWS + j))) continue;
      d = Math.min(d, Math.hypot(Math.max(i - x, 0, x - i - 1), Math.max(j - y, 0, y - j - 1)));
    }
    for (const c of this.seen) d = Math.min(d, Math.max(0, Math.hypot(c.x - x, c.y - y) - 0.4));
    return Math.exp(-5 * d);
  }

  /** Local planner: a dynamic window over speed and turn rate, MPPI or pure pursuit, scored against the global plan. */
  control(dt) {
    const { robot: r, est: e, map } = this, turn = (a) => Math.atan2(Math.sin(a), Math.cos(a));
    this.fan = []; this.local = []; this.carrot = null;
    const waited = r.wait, mean = this.mean;
    this.mean = null;
    r.v = r.w = r.wait = 0;
    this.blocker = null;
    const face = (a, v) => { const d = turn(a - r.th); r.w = Math.max(-SPIN, Math.min(SPIN, d * SPIN)); r.v = Math.abs(d) < 0.5 ? v : 0; };
    if (this.lost) {
      // Wander toward open space: a new viewpoint tells similar places apart
      if ((r.turn = (r.turn ?? 0) - dt) <= 0) {
        r.turn = 0.8 + this.rand();
        const pick = Array.from({ length: 4 }, () => Math.floor(this.rand() * RAYS));
        r.heading = (pick.reduce((a, b) => (this.scan[b] > this.scan[a] ? b : a)) / RAYS) * 2 * Math.PI;
      }
      return face(r.heading, SPEED * 0.7);
    }
    if (this.path.length < 2) return face(Math.atan2(center(this.path[0]).y - e.y, center(this.path[0]).x - e.x), Math.hypot(center(this.path[0]).y - e.y, center(this.path[0]).x - e.x) > 0.2 ? 0.8 : 0);
    const gap = this.route?.step ?? 1, pts = this.route ? this.route.line.slice(0, Math.ceil(5 / gap) + 1) : this.path.slice(0, 6).map(center), allowed = this.crossing;
    /** Progress along the plan and distance from it. */
    const project = (x, y) => {
      let best = { s: 0, d: Infinity, a: 0 };
      for (let i = 0; i + 1 < pts.length; i++) {
        const dx = pts[i + 1].x - pts[i].x, dy = pts[i + 1].y - pts[i].y, along = (x - pts[i].x) * dx + (y - pts[i].y) * dy;
        const t = Math.max(0, Math.min(1, along / (gap * gap))), d = Math.hypot(x - pts[i].x - dx * t, y - pts[i].y - dy * t);
        if (d < best.d - 1e-6) best = { s: (i + t) * gap, d, a: Math.atan2(dy, dx) };
      }
      return best;
    };
    const at = (q) => {
      const k = Math.min(pts.length - 2, Math.floor(q / gap)), f = Math.min(1, q / gap - k);
      return { x: pts[k].x + (pts[k + 1].x - pts[k].x) * f, y: pts[k].y + (pts[k + 1].y - pts[k].y) * f };
    };
    const s0 = project(e.x, e.y).s + 0.75, aim = at(s0);
    const toward = Math.atan2(aim.y - e.y, aim.x - e.x);
    // Only a cat on the way counts, not one straight ahead of a corner
    const ahead = [0.3, 0.6, 0.9, 1.2].map((q) => at(s0 - 0.75 + q));
    // With a wrong estimate the plan may run past a cat that is nowhere near
    const cat = this.cats.find((c) => Math.hypot(c.x - r.x, c.y - r.y) < 2.5 && ahead.some((p) => Math.hypot(c.x - p.x, c.y - p.y) < 0.5));
    if (cat) {
      this.blocker = cat.name;
      r.wait = waited + dt;
      // Ask again every 2.2 seconds
      if (Math.floor(r.wait / 2.2) > Math.floor(waited / 2.2)) {
        this.send(cat, 5);
        // Even a cat with a toy has enough at some point, or it could sit on today for good
        if (r.wait > 6) cat.fedUp = this.time + 4;
      }
      return;
    }
    if (Math.abs(turn(toward - r.th)) > 0.9) return face(toward, 0);
    const blocked = (x, y) => [[-1, -1], [1, -1], [-1, 1], [1, 1]].some(([a, b]) => {
      const cx = Math.floor(x + a * RADIUS), cy = Math.floor(y + b * RADIUS);
      return solid(map, cx, cy) && !(inside(map, cx, cy) && allowed.has(cx * ROWS + cy));
    });
    if (this.controller === "mppi") {
      const { fan, best } = mppi(this, mean, { dt, vmax: SPEED, wmax: SPIN, project, blocked, allowed, turn });
      this.fan = fan.filter((_, i) => i % 6 === 0).map((t) => t.line);
      if (!best) return face(toward, 0.5);
      this.mean = best.u; this.local = best.line;
      [r.v, r.w] = best.u[0];
      return;
    }
    if (this.controller === "rpp") {
      const move = rpp(this, { vmax: SPEED, wmax: SPIN, ahead: (d) => at(s0 - 0.75 + d), blocked, allowed });
      if (!move) return face(toward, 0.5);
      this.local = move.line; this.carrot = move.carrot;
      r.v = move.v; r.w = move.w;
      return;
    }
    let best = null;
    for (const v of [0.35, 0.65, 0.85, 1].map((q) => q * SPEED)) for (let i = -5; i <= 5; i++) {
      const w = i * 1.4, line = [{ x: e.x, y: e.y }];
      let { x, y } = e, th = r.th, hit = false, off = 0, near = 0;
      for (let n = 0; n < 5; n++) {
        th += w * 0.1; x += Math.cos(th) * v * 0.1; y += Math.sin(th) * v * 0.1;
        line.push({ x, y });
        hit ||= blocked(x, y);
        off = Math.max(off, project(x, y).d);
        near = Math.max(near, this.costAt(x, y, allowed));
      }
      if (v === SPEED) this.fan.push(line);
      if (hit) continue;
      const end = project(x, y), cost = 4 * end.d + 2 * off - 3 * end.s + 0.8 * Math.abs(turn(th - end.a)) + 0.02 * Math.abs(w) + 0.5 * near;
      if (!best || cost < best.cost) best = { cost, v, w, line };
    }
    if (!best) return face(toward, 0.5);
    r.v = best.v; r.w = best.w; this.local = best.line;
  }

  drive(dt) {
    const r = this.robot;
    r.th += r.w * dt;
    const vx = Math.cos(r.th) * r.v, vy = Math.sin(r.th) * r.v;
    const crossing = this.lost ? new Set() : this.crossing;
    const under = (x, y) => [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([a, b]) => [Math.floor(x + a * RADIUS), Math.floor(y + b * RADIUS)]);
    // Cells the robot already touches never block it, or it could not leave them
    const touching = new Set(under(r.x, r.y).filter(([cx, cy]) => inside(this.map, cx, cy)).map(([cx, cy]) => cx * ROWS + cy));
    const hits = (x, y) => under(x, y).some(([cx, cy]) => solid(this.map, cx, cy) && !(inside(this.map, cx, cy) && (crossing.has(cx * ROWS + cy) || touching.has(cx * ROWS + cy))));
    const slip = () => 1 + this.gauss() * 0.15;
    const nx = r.x + vx * dt * slip(), ny = r.y + vy * dt * slip();
    const ox = r.x, oy = r.y;
    if (!hits(nx, r.y)) r.x = nx;
    if (!hits(r.x, ny)) r.y = ny;
    // Wheels turn but nothing moves: the robot is not where it thinks it is
    const wanted = Math.hypot(vx, vy) * dt, moved = Math.hypot(r.x - ox, r.y - oy);
    r.stuck = wanted > 0 && moved < wanted * 0.2 && !this.lost ? r.stuck + dt : 0;
    if (r.stuck > 1) { r.stuck = 0; this.scatter(); }
    // Wheel odometry: what the robot believes it moved
    const mx = (r.x - ox) * slip(), my = (r.y - oy) * slip();
    for (const p of this.particles) {
      p.x += mx * slip();
      p.y += my * slip();
    }
    this.est.x += mx;
    this.est.y += my;
  }

  /** Monte Carlo localization against the known graph; the cats are not on the map. */
  localize() {
    const { map, robot, particles } = this;
    const near = this.cats.filter((c) => Math.hypot(c.x - robot.x, c.y - robot.y) < RANGE + 1);
    const beam = (a) => {
      let d = raycast(map, robot.x, robot.y, a);
      for (const c of near) {
        const along = (c.x - robot.x) * Math.cos(a) + (c.y - robot.y) * Math.sin(a);
        const off = Math.abs((c.y - robot.y) * Math.cos(a) - (c.x - robot.x) * Math.sin(a));
        if (along > 0 && off < 0.4) d = Math.min(d, Math.max(0.1, along - Math.sqrt(0.16 - off * off)));
      }
      return Math.min(RANGE, Math.max(0, d + this.gauss() * 0.04));
    };
    this.seen = this.cats.filter((c) => this.sees(c));
    this.points = Array.from({ length: BEAMS }, (_, i) => {
      const a = (i / BEAMS) * 2 * Math.PI, d = beam(a);
      return { x: robot.x + Math.cos(a) * d, y: robot.y + Math.sin(a) * d, d, hit: d < RANGE - 0.2 };
    });
    this.scan = Array.from({ length: RAYS }, (_, i) => this.points[i * 4].d);
    if (robot.held) return;
    let sum = 0, best = particles[0];
    for (const p of particles) {
      let e = 0;
      if (!inside(map, Math.floor(p.x), Math.floor(p.y))) e = 1e3;
      else for (let i = 0; i < RAYS; i++) {
        const d = (raycast(map, p.x, p.y, (i / RAYS) * 2 * Math.PI) - this.scan[i]) / 0.35;
        e += Math.min(d * d, 9);
      }
      p.w = Math.exp(-e / 12);
      p.e = e / RAYS;
      sum += p.w;
      if (p.w > best.w) best = p;
    }
    // A poor best match for half a second means the robot was moved
    this.bad = best.e > BAD ? this.bad + 1 : 0;
    if (this.bad > 5 || !(sum > 0)) return this.scatter();
    let x = 0, y = 0, w = 0;
    for (const p of particles) if (Math.hypot(p.x - best.x, p.y - best.y) < 1) { x += p.x * p.w; y += p.y * p.w; w += p.w; }
    this.est = { x: x / w, y: y / w };
    this.lost = w / sum < (this.lost ? 0.85 : 0.4);
    const out = [], stride = sum / PARTICLES;
    let u = this.rand() * stride, acc = particles[0].w, j = 0;
    const jitter = this.lost ? 0.12 : 0.05;
    for (let i = 0; i < PARTICLES; i++, u += stride) {
      while (acc < u && j < PARTICLES - 1) acc += particles[++j].w;
      out.push({ x: particles[j].x + this.gauss() * jitter, y: particles[j].y + this.gauss() * jitter, w: 0, e: 0 });
    }
    this.particles = out;
  }

  scatter() {
    const { free } = this.map;
    this.scatters++;
    this.lost = true;
    this.bad = 0;
    for (const p of this.particles) {
      const c = center(free[Math.floor(this.rand() * free.length)]);
      p.x = c.x + this.rand() - 0.5;
      p.y = c.y + this.rand() - 0.5;
    }
  }

  send(cat, far) {
    const x = Math.floor(cat.x) + Math.round((this.rand() - 0.5) * 2 * far), y = Math.floor(this.rand() * ROWS);
    cat.goal = { x: Math.max(0, Math.min(this.map.cols - 1, x)) + 0.5, y: y + 0.5 };
    cat.state = "walk";
  }

  /** The kidnapped robot problem, with real kidnappers. */
  plot(dt) {
    const { robot: r, map } = this, g = center(map.goal);
    if (this.time < 4 || r.held || this.lost || Math.hypot(g.x - r.x, g.y - r.y) < 8) return;
    const busy = (c) => this.toy && Math.hypot(this.toy.x - c.x, this.toy.y - c.y) < c.sight;
    const cat = this.cats.find((c) => c.state === "sit" && !busy(c) && Math.hypot(c.x - r.x, c.y - r.y) < 1.6);
    if (!cat || this.rand() > dt * 1.5) return;
    const spots = map.free.map(center).filter((p) => { const d = Math.hypot(p.x - r.x, p.y - r.y); return d > 9 && d < 18 && Math.hypot(g.x - p.x, g.y - p.y) > 6; });
    if (!spots.length) return;
    // Weekends and quiet months are an easy way home, so the cats prefer the weekdays with the most work around them
    const weekdays = spots.filter((p) => p.y > 1 && p.y < ROWS - 1);
    const walls = (p) => [-1, 0, 1].flatMap((i) => [-1, 0, 1].map((j) => solid(map, Math.floor(p.x) + i, Math.floor(p.y) + j))).filter(Boolean).length;
    const drops = weekdays.length ? weekdays.map((p) => [walls(p), p]).sort((a, b) => b[0] - a[0]).slice(0, Math.ceil(weekdays.length / 3)).map(([, p]) => p) : spots;
    this.mischief = false;
    this.thief = cat;
    cat.goal = drops[Math.floor(this.rand() * drops.length)];
    cat.state = "walk";
    r.held = true;
  }

  carry(cat, dt) {
    const { robot: r } = this, dx = cat.goal.x - cat.x, dy = cat.goal.y - cat.y, d = Math.hypot(dx, dy), s = 4.5 * dt;
    if (Math.abs(dx) > 0.05) cat.dir = Math.sign(dx);
    if (d > s) {
      cat.x += (dx / d) * s; cat.y += (dy / d) * s;
      r.x = Math.max(0.5, Math.min(this.map.cols - 0.5, cat.x + 0.6 * cat.dir)); r.y = cat.y;
      return;
    }
    // Bored already
    Object.assign(r, { x: cat.goal.x, y: cat.goal.y, held: false });
    this.thief = null;
    this.send(cat, 6);
  }

  /** The user takes the robot away from the cat. */
  rescue() {
    if (!this.thief) return;
    this.send(this.thief, 6);
    this.rescues++;
    this.thief = null;
  }

  moveCat(cat, dt) {
    if (this.toy && !(cat.fedUp > this.time) && Math.hypot(this.toy.x - cat.x, this.toy.y - cat.y) < cat.sight) {
      cat.goal = this.toy;
      cat.state = Math.hypot(this.toy.x - cat.x, this.toy.y - cat.y) > 0.5 ? "walk" : "sit";
      cat.timer = 1.5;
    }
    if (cat.state === "sit") {
      if ((cat.timer -= dt) > 0) return;
      // Cats prefer the exact spot where somebody is about to work
      const ahead = this.path[6 + Math.floor(this.rand() * 7)];
      if (ahead !== undefined && this.rand() < 0.75) { cat.goal = center(ahead); cat.state = "walk"; } else this.send(cat, 6);
      return;
    }
    const dx = cat.goal.x - cat.x, dy = cat.goal.y - cat.y, d = Math.hypot(dx, dy), s = cat.speed * dt;
    if (Math.abs(dx) > 0.05) cat.dir = Math.sign(dx);
    if (d <= s) { cat.x = cat.goal.x; cat.y = cat.goal.y; cat.state = "sit"; cat.timer = 3 + this.rand() * 4; }
    else { cat.x += (dx / d) * s; cat.y += (dy / d) * s; }
  }
}
