// Turns what happens in the world into ROS style log lines.
import { ROWS } from "./sim.js";
import { MONTHS } from "./look.js";
import { CONTROLLERS, PLANNERS, SAMPLES } from "./planners.js";

const JA = { Vega: "ベガ", Popo: "ポポ" };
const day = (lang, date) => {
  const d = new Date(`${date}T00:00:00Z`), m = d.getUTCMonth(), n = d.getUTCDate(), w = d.getUTCDay();
  return lang === "ja" ? `${m + 1}月${n}日（${"日月火水木金土"[w]}）` : `${"Sun Mon Tue Wed Thu Fri Sat".split(" ")[w]}, ${MONTHS[m]} ${n}`;
};
const LINES = {
  en: {
    ready: (n) => ["INFO", "planner_server", `Plan ready, ${n} cells to today`],
    rest: (off, days) => ["INFO", "planner_server", `${off} of ${days} weekend days are empty. Someone knows how to rest`],
    cross: (d) => ["WARN", "planner_server", `The way around is too long, driving over ${day("en", d)}. Please take more days off`],
    planner: (p, n) => ["INFO", "planner_server", `Switched to ${PLANNERS[p]}, ${n} cells to today`],
    controller: (c) => ["INFO", "controller_server", `Switched to ${CONTROLLERS[c]}, ${SAMPLES[c] ? `trying ${SAMPLES[c]} moves at a time` : "chasing a single point ahead"}`],
    detour: (n) => ["INFO", "planner_server", `New plan with a detour, ${n} cells to go`],
    seen: (c, d) => ["INFO", "local_costmap", `${c} on the lidar, ${d} cells away`],
    blocked: (c) => ["WARN", "controller_server", `${c} is blocking the way, waiting`],
    clear: () => ["INFO", "controller_server", "The way is clear, moving on"],
    month: (m, left) => ["INFO", "bt_navigator", `Entered ${MONTHS[m]}, ${left} days to today`],
    held: () => ["WARN", "base", "Picked up, wheels are in the air"],
    down: () => ["INFO", "base", "Back on the ground"],
    taken: (c) => ["WARN", "base", `${c} is carrying me off. So this is the kidnapped robot problem`],
    saved: (c) => ["INFO", "base", `Taken back from ${c}. Thank you`],
    bored: (c) => ["INFO", "base", `${c} got bored and left. No idea where this is`],
    lost: () => ["WARN", "amcl", "Lidar does not match the map, position lost, spreading 400 guesses"],
    split: () => ["WARN", "amcl", "The guesses disagree, cannot tell where I am"],
    found: (d) => ["INFO", "amcl", `Pretty sure this is ${day("en", d)}`],
    gnss: (off) => ["INFO", "gnss", `Fix received, position corrected by ${off} cells`],
    arrived: (d) => ["INFO", "bt_navigator", `Goal reached: today, ${day("en", d)}`],
  },
  ja: {
    ready: (n) => ["INFO", "planner_server", `経路ができました。今日まで ${n} マス`],
    rest: (off, days) => ["INFO", "planner_server", `土日 ${days} 日のうち ${off} 日が空き。週末は休むんですね`],
    cross: (d) => ["WARN", "planner_server", `回り道が遠すぎるので、${day("ja", d)}を踏んでいきます。もっと休もう`],
    planner: (p, n) => ["INFO", "planner_server", `${PLANNERS[p]} に切り替えました。今日まで ${n} マス`],
    controller: (c) => ["INFO", "controller_server", `${CONTROLLERS[c]} に切り替えました。${SAMPLES[c] ? `毎回 ${SAMPLES[c]} 通りの動きを試します` : "少し先の 1 点だけを追いかけます"}`],
    detour: (n) => ["INFO", "planner_server", `回り道に変更しました。残り ${n} マス`],
    seen: (c, d) => ["INFO", "local_costmap", `LiDAR に${JA[c]}が映りました。${d} マス先`],
    blocked: (c) => ["WARN", "controller_server", `${JA[c]}が道を塞いでいます。待機します`],
    clear: () => ["INFO", "controller_server", "道が空きました。再開します"],
    month: (m, left) => ["INFO", "bt_navigator", `${m + 1}月に入りました。今日まであと ${left} 日`],
    held: () => ["WARN", "base", "持ち上げられました。車輪が浮いています"],
    down: () => ["INFO", "base", "着地しました"],
    taken: (c) => ["WARN", "base", `${JA[c]}にさらわれました。これが噂の kidnapped robot problem です`],
    saved: (c) => ["INFO", "base", `${JA[c]}から取り返してもらいました。助かりました`],
    bored: (c) => ["INFO", "base", `${JA[c]}は飽きて帰りました。ここがどこか分かりません`],
    lost: () => ["WARN", "amcl", "LiDAR と地図が合いません。位置を見失い、候補 400 個をまき直します"],
    split: () => ["WARN", "amcl", "候補の意見が割れて、位置を絞れません"],
    found: (d) => ["INFO", "amcl", `たぶん ${day("ja", d)}にいます`],
    gnss: (off) => ["INFO", "gnss", `測位できました。位置を ${off} マス直します`],
    arrived: (d) => ["INFO", "bt_navigator", `ゴール。今日、${day("ja", d)}に着きました`],
  },
};
export const dateAt = (map, p) => map.dates[Math.floor(p.x) * ROWS + Math.floor(p.y)];
export const place = (lang, map, p) => { const d = dateAt(map, p); return d ? day(lang, d) : "-"; };
export const format = (lang, { time, key, args }) => {
  const [level, node, text] = LINES[lang][key](...args);
  return { level, text: `[${level}] [${time.toFixed(1).padStart(5, "0")}] [${node}]: ${text}` };
};

/** Call once per frame; returns the events since the last call. */
export function watcher(world) {
  const last = {}, was = { month: -1, len: 0, held: false, thief: null, rescues: 0, lost: false, fix: 0, scatters: 0, shaken: -9, blocked: null, planner: world.planner, controller: world.controller };
  return () => {
    const { map, robot: r, est } = world, out = [], len = world.path.length && world.far + 1, switched = world.planned !== was.planner;
    const add = (key, args = [], quiet = 0, id = key) => {
      if (world.time - (last[id] ?? -99) < quiet) return;
      last[id] = world.time;
      out.push({ time: world.time, key, args });
    };
    if (!was.len && len) {
      add("ready", [len - 1]);
      if (map.weekend.off / map.weekend.days > 0.8) add("rest", [map.weekend.off, map.weekend.days]);
    }
    const thief = world.thief?.name ?? null;
    if (thief && !was.thief) add("taken", [thief]);
    else if (was.thief && !thief) {
      const saved = world.rescues > was.rescues;
      add(saved ? "saved" : "bored", [was.thief]);
      if (saved && !r.held) add("down");
    } else if (r.held !== was.held) add(r.held ? "held" : "down");
    if (world.fix > was.fix) add("gnss", [world.off.toFixed(1)]);
    else if (world.lost !== was.lost) world.lost ? add(world.scatters > was.scatters ? "lost" : "split", [], 3) : add("found", [dateAt(map, est) ?? map.date]);
    if (world.lost || r.held || world.fix > was.fix) was.shaken = world.time;
    // Right after a jump in position the plan is still the old one
    const steady = world.time - was.shaken > 0.5;
    if (switched && !world.lost && !r.held) { add("planner", [world.planned, len - 1]); was.planner = world.planned; }
    if (world.controller !== was.controller) { add("controller", [world.controller]); was.controller = world.controller; }
    const under = Math.floor(est.x) * ROWS + Math.floor(est.y);
    if (steady && under !== map.goal && map.level[under] > 0 && world.path.includes(under)) add("cross", [dateAt(map, est)], 15);
    if (steady && !switched && was.len && len >= was.len + 2) add("detour", [len - 1], 3);
    for (const c of world.seen) {
      if (world.time - (last[`near${c.name}`] ?? -99) > 4) add("seen", [c.name, Math.hypot(c.x - r.x, c.y - r.y).toFixed(1)], 6, c.name);
      last[`near${c.name}`] = world.time;
    }
    const blocker = r.wait > 0.15 ? world.blocker : null;
    if (blocker && !was.blocked) add("blocked", [blocker], 1.5);
    if (!blocker && was.blocked && r.wait === 0 && !r.held && !world.lost) add("clear", [], 1.5);
    const date = steady && dateAt(map, est), month = date ? +date.slice(5, 7) - 1 : -1;
    if (month >= 0 && month !== was.month) {
      if (was.month >= 0 && month % 3 === 0 && !world.arrived) add("month", [month, Math.round((Date.parse(map.date) - Date.parse(date)) / 864e5)], 3);
      was.month = month;
    }
    if (world.arrived && !was.arrived) add("arrived", [map.date]);
    Object.assign(was, { len: len || was.len, held: r.held, thief, rescues: world.rescues, lost: world.lost, fix: world.fix, scatters: world.scatters, arrived: world.arrived });
    if (blocker || r.wait === 0) was.blocked = blocker;
    return out;
  };
}
