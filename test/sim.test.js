import assert from "node:assert/strict";
import { test } from "node:test";
import { ROWS, World, center, makeMap, plan, random, raycast, upTo } from "../site/sim.js";
import { format, watcher } from "../site/log.js";

/** A year of made-up days: `busy` is the share of days with contributions, `last` the length of the final week. */
export function year(busy, last, seed = 7) {
  const rand = random(seed), names = ["FIRST_QUARTILE", "SECOND_QUARTILE", "THIRD_QUARTILE", "FOURTH_QUARTILE"];
  return Array.from({ length: 53 }, (_, x) => ({
    contributionDays: Array.from({ length: x === 52 ? last : 7 }, (_, weekday) => {
      const on = rand() < busy;
      return { date: "2026-01-01", weekday, contributionCount: +on, contributionLevel: on ? names[Math.floor(rand() * 4)] : "NONE" };
    }),
  }));
}
const run = (map, seed, limit = 120) => {
  const w = new World(map, seed);
  while (!w.arrived && w.time < limit) w.step(1 / 30);
  return w;
};

for (const busy of [0, 0.2, 0.5, 0.8, 1])
  test(`the robot arrives when ${busy * 100}% of the days are busy`, () => {
    for (const last of [1, 4, 7]) assert.ok(run(makeMap(year(busy, last)), last).arrived, `last week of ${last} days`);
  });

test("a plan prefers a detour over a busy day", () => {
  const weeks = year(0, 7);
  weeks[1].contributionDays[0].contributionLevel = "FOURTH_QUARTILE";
  const map = makeMap(weeks);
  assert.ok(!plan(map, 0, []).includes(7));
});

test("a beam stops at the edge of the graph", () => {
  assert.equal(raycast(makeMap(year(0, 7)), 2.5, 3.5, Math.PI), 2.5);
});

test("a cat follows the pointer", () => {
  const w = new World(makeMap(year(0.3, 7)), 1);
  w.toy = { x: 13.5, y: 3.5 };
  for (let i = 0; i < 60; i++) w.step(1 / 30);
  assert.ok(Math.hypot(w.cats[0].x - 13.5, w.cats[0].y - 3.5) < 0.6);
});

test("the estimate stays close to the robot", () => {
  const w = new World(makeMap(year(0.4, 5)), 3);
  for (let i = 0; i < 150; i++) w.step(1 / 30);
  assert.ok(Math.hypot(w.est.x - w.robot.x, w.est.y - w.robot.y) < 0.5);
  assert.ok(center(0).x === 0.5);
});

test("putting the robot on today does not count until it knows where it is", () => {
  const map = makeMap(year(0.4, 5)), w = new World(map, 2);
  for (let i = 0; i < 60; i++) w.step(1 / 30);
  Object.assign(w.robot, center(map.goal));
  w.step(1 / 30);
  assert.ok(!w.arrived);
});

test("a cat out of range does not change the plan", () => {
  const w = new World(makeMap(year(0, 7)), 1);
  Object.assign(w.cats[0], { x: 30.5, y: 0.5 });
  assert.ok(!w.sees(w.cats[0]));
  Object.assign(w.cats[0], { x: 5.5, y: 0.5 });
  assert.ok(w.sees(w.cats[0]));
});

test("the log tells the story of a robot that was carried away", () => {
  const w = new World(makeMap(year(0.6, 4)), 11), news = watcher(w), log = [];
  const go = (until) => { while (!until()) { w.step(1 / 60); log.push(...news()); } };
  go(() => w.time > 3);
  w.robot.held = true; w.step(1 / 60); log.push(...news());
  Object.assign(w.robot, center(w.map.free[Math.floor(w.map.free.length / 2)]), { held: false });
  go(() => w.arrived || w.time > 120);
  const keys = log.map((e) => e.key);
  assert.equal(keys[0], "ready");
  assert.ok(keys.indexOf("held") < keys.indexOf("down") && keys.indexOf("down") < keys.indexOf("lost"));
  assert.equal(keys.at(-1), "arrived");
  for (const e of log) for (const lang of ["en", "ja"]) assert.match(format(lang, e).text, /^\[(INFO|WARN)\] \[\d{3}\.\d\] \[\w+\]: (?!.*(undefined|NaN)).+/);
});

test("the costmap is highest on a busy day and fades away from it", () => {
  const w = new World(makeMap(year(0, 7)), 1);
  w.map.level[20 * ROWS + 3] = 2;
  assert.equal(w.costAt(20.5, 3.5), 1);
  assert.ok(w.costAt(19.9, 3.5) > w.costAt(19.6, 3.5) && w.costAt(19.6, 3.5) > w.costAt(18.5, 3.5));
});

test("a robot that believes it has arrived next to today gets there in the end", () => {
  const w = new World(makeMap(year(1, 5)), 1), g = center(w.map.goal);
  for (let i = 0; i < 60; i++) w.step(1 / 60);
  Object.assign(w.robot, { x: g.x - 1, y: g.y - 1 });
  Object.assign(w.est, g);
  for (const p of w.particles) Object.assign(p, g);
  while (!w.arrived && w.time < 90) w.step(1 / 60);
  assert.ok(w.arrived);
});

test("a cat held in place is passed, not circled", () => {
  const w = new World(makeMap(year(0.35, 5)), 1), at = center(w.path[14] ?? plan(w.map, w.map.start, [])[14]);
  w.toy = at;
  while (!w.arrived && w.time < 90) w.step(1 / 60);
  assert.ok(w.arrived);
});

test("the robot arrives through a slalom of weekends", () => {
  const weeks = year(0, 5).map((k, x) => ({ contributionDays: k.contributionDays.map((d) => ({ ...d, contributionLevel: d.weekday === 6 * (Math.floor(x / 2) % 2) || x % 2 ? "NONE" : "FIRST_QUARTILE" })) }));
  for (const seed of [1, 2, 3]) { const w = new World(makeMap(weeks), seed); while (!w.arrived && w.time < 120) w.step(1 / 60); assert.ok(w.arrived, `seed ${seed}`); }
});

test("the graph grows an empty today after midnight, also into a new week", () => {
  const day = (date) => ({ date, weekday: new Date(date).getUTCDay(), contributionCount: 1, contributionLevel: "FIRST_QUARTILE" });
  const weeks = [{ contributionDays: [day("2026-12-25"), day("2026-12-26")] }];
  assert.equal(upTo(weeks, "2026-12-26"), weeks);
  const next = upTo(weeks, "2026-12-27");
  assert.deepEqual([next.length, next[1].contributionDays[0].date, next[1].contributionDays[0].weekday], [2, "2026-12-27", 0]);
  assert.equal(makeMap(next).date, "2026-12-27");
  assert.equal(upTo(weeks, "2027-01-20"), weeks);
});
