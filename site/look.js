// Shared drawing data for the page and the README recording.
export const THEME = {
  light: { bg: "#ffffff", fg: "#1f2328", sub: "#59636e", line: "#d1d9e0", ray: "#0969da", ghost: "#bc4c00", local: "#7a4a00", laser: ["#e0123c", "#c81fb0", "#7a3ff2"], grass: ["#ebedf0", "#9be9a8", "#40c463", "#30a14e", "#216e39"] },
  dark: { bg: "#0d1117", fg: "#f0f6fc", sub: "#9198a1", line: "#3d444d", ray: "#58a6ff", ghost: "#f0883e", local: "#ffdf5d", laser: ["#ff5470", "#f07af0", "#b094ff"], grass: ["#1b212b", "#0e4429", "#006d32", "#26a641", "#39d353"] },
};
// Cats face right in a 32x32 box with their feet at (16, 30). Each layer is filled, or stroked if it has a width.
const dot = (x, y, rx, ry = rx) => `M${x - rx} ${y}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0Z`;
const POSE = {
  sit: { body: "M8 30Q5 18 13 14L20 14Q26 19 25 30ZM10.5 10a6.8 6.3 0 1 0 13.6 0a6.8 6.3 0 1 0-13.6 0ZM11 8L11.2 .5L16.4 4.4ZM23.6 8L23.4 .5L18.2 4.4Z", ears: "M12.2 6L12.3 2.8L14.6 4.6ZM22.4 6L22.3 2.8L20 4.6Z", tail: "M9 28.5Q1 29 3.5 20.5", tip: [3.5, 20.5], face: 17.8 },
  walk: { body: "M5 17Q5 13.5 9 13.5L23 13.5Q27 14 26.5 20L25.5 30H22.5L21.5 23.5H12L10.5 30H7.5ZM19.5 10a6.2 5.8 0 1 0 12.4 0a6.2 5.8 0 1 0-12.4 0ZM20 8L20.4 1L25 4.8ZM31.4 8L31 1L26.6 4.8Z", ears: "M21.2 6.2L21.4 3.2L23.6 5ZM30.2 6.2L30 3.2L27.8 5Z", tail: "M6.5 16Q1 11 4 4", tip: [4, 4], face: 26.4 },
};
const COAT = {
  // Bengal: gold with dark spots and wide open eyes
  Vega: {
    base: "#d6924c", mark: "#3a2418", pale: "#f6e2c4", ear: "#f0b9a0",
    sit: [[12, 19, 1.7, 1.2], [16.6, 19.6, 1.8, 1.3], [21.6, 19.4, 1.5, 1.2], [10.8, 23.6, 1.5, 1.3], [15, 24, 1.8, 1.3], [19.8, 24, 1.7, 1.3], [12.6, 27.8, 1.7, 1.2], [17.6, 28, 1.6, 1.1], [22.6, 27.6, 1.3, 1.2]].map((a) => dot(...a)).join(""),
    walk: [[8.6, 16.6, 1.5, 1.2], [12.8, 16, 1.8, 1.2], [17, 16.8, 1.7, 1.2], [21.4, 18.2, 1.5, 1.2], [10.6, 20.6, 1.7, 1.2], [15, 20.8, 1.7, 1.2], [19, 21.4, 1.5, 1.1], [9.4, 26, 1.2, 0.8], [24, 25.6, 1.2, 0.8]].map((a) => dot(...a)).join(""),
  },
  // American Shorthair: silver with a bullseye swirl and half-closed eyes
  Popo: {
    base: "#c3c8cf", mark: "#2b2e34", pale: "#f7f7f5", ear: "#e3b3ab", sleepy: true,
    sit: "M10.6 26.5Q9.6 20.4 14.4 20.2Q18.6 20.4 18.2 24.4Q17.6 27 14.6 26.4Q13 25.6 14 23.8M11.4 17.4Q14.6 16.2 17.4 17.4M21.6 18Q23.4 21 23.2 24.4M21 23Q21.8 26 21.4 29",
    walk: "M10.4 20.6Q9.6 15.8 14 15.8Q18.4 16 18 19.4Q17.2 21.8 14.4 21.2Q13 20.2 14.2 18.6M7.4 15.4Q6.6 18 7.6 21M20.8 15.8Q21.8 18.4 21 21.6M24 17.4Q24.8 19.6 24.2 21.8M8.6 26H10.8M23.2 25.8H25.4",
  },
};
export function catLayers(name, pose, bg) {
  const c = COAT[name], p = POSE[pose], f = p.face, eyes = [f - 2.7, f + 2.7], out = [];
  out.push({ d: p.tail, color: bg, width: 6.8 }, { d: p.body, color: bg, width: 3 });
  out.push({ d: p.tail, color: c.base, width: 3.8 }, { d: p.tail, color: c.mark, width: 3.8, dash: [0, 3, 1.7, 1.9, 1.7, 1.9, 20], butt: true }, { d: dot(...p.tip, 1.9), color: c.mark });
  // Filled one by one: overlapping subpaths would cut holes into each other
  out.push(...p.body.split(/(?=M)/).map((d) => ({ d, color: c.base })), { d: p.ears, color: c.ear });
  out.push(c.sleepy ? { d: c[pose], color: c.mark, width: 1.35 } : { d: c[pose], color: c.mark });
  out.push({ d: `M${f - 2} 4.6V6.8M${f - 0.3} 4.2V7M${f + 1.4} 4.6V6.8`, color: c.mark, width: 0.95 }, { d: dot(f, 13, 3, 1.9), color: c.pale });
  if (c.sleepy) out.push({ d: eyes.map((x) => `M${x - 1.6} 9.6A1.6 1.5 0 0 0 ${x + 1.6} 9.6Z`).join(""), color: "#a9ad5c" }, { d: eyes.map((x) => dot(x, 10.1, 0.6)).join(""), color: "#15171c" }, { d: eyes.map((x) => `M${x - 1.9} 9.4H${x + 1.9}`).join(""), color: c.mark, width: 0.9 });
  else out.push({ d: eyes.map((x) => dot(x, 9.7, 1.8, 1.9)).join(""), color: "#b9d56a" }, { d: eyes.map((x) => dot(x, 9.8, 0.95, 1.2)).join(""), color: "#15171c" });
  out.push({ d: `M${f - 0.9} 11.7H${f + 0.9}L${f} 12.8Z`, color: "#9c4a3c" });
  return out;
}
/** Laser points are coloured by distance, as in RViz. */
export const band = (d) => (d < 2 ? 0 : d < 5 ? 1 : 2);
export const TEXT = {
  en: {
    weekend: (i) => ["Taking the weekend. Weekdays are full.", "Hardly any commits on weekends, I see. Very convenient.", "Someone rests on weekends. I drive on them."][i],
    overtime: "Someone worked this weekend. Unusual. Excuse me.", edge: "Taking the weekend.", gnss: "Asked a satellite. Found myself.", drive: "Cutting through a quiet weekday.", cross: "Crossing a busy day. Excuse me.",
    blocked: (c) => `${c} is in the way. Waiting politely.`, lost: "Where am I?", wrong: "Very confident. Also wrong.", held: "Please put me down.", taken: (c) => `${c} is taking me somewhere. Help.`, arrived: "Made it to today.",
  },
  ja: {
    weekend: (i) => ["平日は埋まっているので、週末を通ります。", "週末は休むんですね。おかげで走りやすいです。", "土日はしっかり休む派のようです。助かります。"][i],
    overtime: "この週末は働いていたんですね。珍しい。失礼します。", edge: "週末を通ります。", gnss: "衛星に聞いて、居場所が分かりました。", drive: "空いている平日を通ります。", cross: "忙しい日を横切ります。失礼します。",
    blocked: (c) => `${{ Vega: "ベガ", Popo: "ポポ" }[c]}が通してくれません。待ちます。`, lost: "ここはどこ？", wrong: "自信満々ですが、違う場所です。", held: "おろしてください。", taken: (c) => `${{ Vega: "ベガ", Popo: "ポポ" }[c]}にさらわれています。助けてください。`, arrived: "今日に着きました。",
  },
};
export function status(w) {
  const r = w.robot, i = Math.floor(r.x) * 7 + Math.floor(r.y);
  if (w.arrived) return ["arrived"];
  if (w.thief) return ["taken", w.thief.name];
  if (r.held) return ["held"];
  if (w.lost) return ["lost"];
  if (Math.hypot(w.est.x - r.x, w.est.y - r.y) > 1.5) return ["wrong"];
  if (w.fix > 0) return ["gnss"];
  if (r.wait > 0.15) return ["blocked", w.blocker];
  const weekend = i % 7 === 0 || i % 7 === 6, rests = w.map.weekend.off / w.map.weekend.days > 0.8;
  if (w.map.level[i] > 0 && i !== w.map.goal) return [weekend && rests ? "overtime" : "cross"];
  if (!weekend) return ["drive"];
  return w.map.busy > 0.5 ? ["weekend", rests ? Math.floor(r.x / 12) % 3 : 0] : ["edge"];
}
export const say = (lang, [k, c]) => (typeof TEXT[lang][k] === "function" ? TEXT[lang][k](c) : TEXT[lang][k]);
export const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
export function today(lang, date) {
  const [, m, d] = date.split("-").map(Number);
  return lang === "ja" ? `今日（${m}月${d}日）に到着` : `Today, ${MONTHS[m - 1]} ${d}`;
}
export function monthLabels(weeks) {
  const month = (w) => +w.contributionDays[0].date.slice(5, 7) - 1;
  const starts = weeks.flatMap((w, x) => (x && month(w) === month(weeks[x - 1]) ? [] : [[x, MONTHS[month(w)]]]));
  // A month with less than three columns has no room for its name
  return starts.filter(([x], i) => (starts[i + 1]?.[0] ?? weeks.length + 1) - x > 2);
}
