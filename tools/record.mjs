// Record one simulated run as an animated SVG: node tools/record.mjs <calendar.json> <out dir> <seed>
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ROWS, World, center, makeMap } from "../site/sim.js";
import { THEME, band, catLayers, monthLabels, say, status, today } from "../site/look.js";

const [file, out, seedArg] = process.argv.slice(2), seed = Number(seedArg ?? 1);
const weeks = JSON.parse(readFileSync(file)).data.user.contributionsCollection.contributionCalendar.weeks;
const map = makeMap(weeks), DT = 1 / 30, EVERY = 8, S = 20, X0 = 40, Y0 = 44, HOLD = 9;

function run(seed, limit) {
  const w = new World(map, seed), frames = [], blockers = new Set();
  let line = status(w), since = 0;
  w.mischief = true;
  for (let i = 0; i < limit / DT && !w.arrived; i++) {
    w.step(DT);
    const now = status(w);
    if (now[0] === "blocked") blockers.add(now[1]);
    if (now.join() !== line.join() && (w.time - since > 1.3 || w.arrived || now[0] === "taken" || line[0] === "taken")) { line = now; since = w.time; }
    if (i % EVERY === 0 || w.arrived)
      frames.push({ t: w.time, r: { ...w.robot }, points: w.points, fan: w.arrived ? [] : w.fan, local: w.arrived ? [] : w.local, path: w.lost || w.robot.held ? [] : w.path.slice(), thief: w.thief?.name, guesses: w.lost ? w.particles.filter((_, k) => k % 5 === 0).map(({ x, y }) => ({ x, y })) : [], line, cats: w.cats.map((c) => ({ ...c })) });
  }
  const time = w.time;
  for (let k = 1; w.arrived && k <= 18; k++) { w.step(DT); if (k % 3 === 0) frames.push({ ...frames.at(-1), t: time + k * DT, r: { ...w.robot } }); }
  return { frames, blockers, arrived: w.arrived, time };
}

// Of several honest runs, keep the one where the cats cause the most trouble. Getting lost is fine once a cat did it
const abducted = (r) => r.frames.findIndex((f) => f.thief);
const strayed = (r) => (abducted(r) < 0 ? r.frames : r.frames.slice(0, abducted(r))).some((f) => ["lost", "wrong"].includes(f.line[0]));
const kinds = (r) => new Set(r.frames.map((f) => f.line[0]));
const score = (r) => r.blockers.size * 10 + kinds(r).size * 3 + (abducted(r) < 0 ? 0 : 25) - r.time / 10
  - (r.arrived ? 0 : 200) - (strayed(r) ? 100 : 0);
let take;
for (let batch = 0; batch < 5 && !take?.arrived; batch++)
  take = Array.from({ length: 24 }, (_, i) => run(seed * 100 + batch * 24 + i, batch < 4 ? 90 : 300)).sort((a, b) => score(b) - score(a))[0];
if (!take.arrived) throw new Error("no run reached today");

const { frames } = take, total = take.time + HOLD, n1 = (v) => +v.toFixed(1), px = (x) => n1(X0 + x * S), py = (y) => n1(Y0 + y * S);
const key = (t) => +(t / total).toFixed(4);
const times = [0, ...frames.slice(1).map((f) => key(f.t)), 1].join(";");
const smooth = (tag, get) => `<${tag} dur="${total.toFixed(2)}s" repeatCount="indefinite" keyTimes="${times}" values="${[...frames.map(get), get(frames.at(-1))].join(";")}"/>`;
function discrete(tag, get) {
  const t = [], v = [];
  frames.forEach((f, i) => { const x = String(get(f)); if (x !== v.at(-1)) { t.push(i ? key(f.t) : 0); v.push(x); } });
  if (v.length === 1) { t.push(1); v.push(v[0]); }
  return `<${tag} dur="${total.toFixed(2)}s" repeatCount="indefinite" calcMode="discrete" keyTimes="${t.join(";")}" values="${v.join(";")}"/>`;
}
function route(path) {
  const pts = path.map(center).filter((p, i, a) => !(i && i < a.length - 1 && (a[i - 1].x === a[i + 1].x || a[i - 1].y === a[i + 1].y)));
  return "M" + pts.map((p) => `${px(p.x)} ${py(p.y)}`).join("L");
}
const area = (f) => f.points.map((p) => `${Math.round(px(p.x))},${Math.round(py(p.y))}`).join(" ");
const laser = (f, k) => f.points.filter((p) => p.hit && band(p.d) === k).map((p) => `M${px(p.x)} ${py(p.y)}h0`).join("") || "M0 0";
// Every frame needs the same number of points, or the shapes cannot blend into each other
const line = (pts, pick, f) => "M" + pick.map((i) => pts?.[i] ?? f.r).map((p) => `${px(p.x)} ${py(p.y)}`).join("L");
const local = (f) => line(f.local, [0, 1, 2, 3, 4, 5], f);
const arcs = (f) => [0, 2, 4, 6, 8, 10].map((i) => line(f.fan[i], [0, 2, 5], f)).join("");

const layer = (l) => `<path d="${l.d}" ${l.width ? `fill="none" stroke="${l.color}" stroke-width="${l.width}" stroke-linejoin="round"${l.butt ? "" : ' stroke-linecap="round"'}${l.dash ? ` stroke-dasharray="${l.dash.join(" ")}"` : ""}` : `fill="${l.color}"`}/>`;
function cat(c, k, t) {
  const pose = (name) => `<g opacity="${+((frames[0].cats[k].state === "sit") === (name === "sit"))}">${discrete('animate attributeName="opacity"', (f) => +((f.cats[k].state === "sit") === (name === "sit")))}${catLayers(c, name, t.bg).map(layer).join("")}</g>`;
  const at = (f) => `${px(f.cats[k].x)} ${py(f.cats[k].y + 0.45)}`;
  return `<g transform="translate(${at(frames[0])})">${smooth('animateTransform attributeName="transform" type="translate"', at)}<g>${discrete('animateTransform attributeName="transform" type="scale"', (f) => (f.cats[k].dir < 0 ? "-1 1" : "1 1"))}<g transform="scale(.95) translate(-16 -30)">${pose("sit")}${pose("walk")}</g></g></g>`;
}

const guesses = (f) => f.guesses.map((p) => `M${px(p.x)} ${py(p.y)}h0`).join("") || "M0 0";

// Photos of the culprits, shown between the arrival and the next loop
const blockers = [...take.blockers].sort().reverse();
const photo = (name, i) => {
  const file = fileURLToPath(new URL(`../site/img/${name.toLowerCase()}-${1 + ((seed + i) % 2)}.webp`, import.meta.url));
  return `data:image/webp;base64,${readFileSync(file).toString("base64")}`;
};
const thief = frames.find((f) => f.thief)?.thief, culprits = [...new Set([...blockers, ...(thief ? [thief] : [])])].sort().reverse();
const guests = culprits.length ? culprits : ["Vega", "Popo"], photos = guests.map(photo);
const fade = (from, to) => `<animate attributeName="opacity" dur="${total.toFixed(2)}s" repeatCount="indefinite" keyTimes="0;${key(take.time + from)};${key(take.time + to)};${key(total - 0.3)};1" values="0;0;1;1;0"/>`;
function arrival(t, g, font) {
  const text = today("en", map.date), w = text.length * 8 + 44, x = g.x * S + X0 - S * 0.8 - w, y = Y0 + g.y * S;
  const pulse = (wait) => `<circle cx="${px(g.x)}" cy="${py(g.y)}" r="10" fill="none" stroke="${t.ray}" stroke-width="3" opacity="0">${["r", "opacity"].map((a) =>
    `<animate attributeName="${a}" dur="${total.toFixed(2)}s" repeatCount="indefinite" keyTimes="0;${key(take.time + wait)};${key(take.time + wait + 0.01)};${key(take.time + wait + 1.1)};1" values="${a === "r" ? "10;10;10;56;56" : "0;0;.9;0;0"}"/>`).join("")}</circle>`;
  return `${pulse(0)}${pulse(0.5)}<g opacity="0">${fade(0, 0.25)}<rect x="${n1(x)}" y="${y - 15}" width="${w}" height="30" rx="15" fill="${t.ray}" stroke="${t.bg}" stroke-width="2.5"/>
<path d="M${n1(x + 14)} ${y}l4.5 4.5l8-9" fill="none" stroke="${t.bg}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/><text ${font} x="${n1(x + 34)}" y="${y + 5.5}" font-size="15" font-weight="600" fill="${t.bg}">${text}</text></g>`;
}
function cards(t, W, H, font) {
  const w = 240, h = 160, gap = 26, x0 = (W - guests.length * w - (guests.length - 1) * gap) / 2;
  return guests.map((name, i) => {
    const x = x0 + i * (w + gap);
    return `<g opacity="0" transform="rotate(${i ? 1.5 : -1.5} ${x + w / 2} ${H / 2})">${fade(2.2 + i * 0.6, 2.5 + i * 0.6)}
<rect x="${x - 5}" y="4" width="${w + 10}" height="${h + 32}" rx="6" fill="${t.bg}" stroke="${t.line}" stroke-width="1.5"/><image x="${x}" y="9" width="${w}" height="${h}" href="${photos[i]}"/><text ${font} x="${x + w / 2}" y="${h + 27}" text-anchor="middle" font-size="14" fill="${t.fg}">${name}${name === thief ? ", the kidnapper" : culprits.length ? ", who was in the way" : ", who let it pass"}</text></g>`;
  }).join("");
}
const caption = (l) => (l[0] === "arrived" && culprits.length ? `Made it to today, ${thief ? `after ${thief} ran off with me` : `delayed by ${blockers.join(" and ")}`}.` : say("en", l));

function svg(theme) {
  const t = THEME[theme], W = X0 + map.cols * S + 8, H = Y0 + ROWS * S + 38, f0 = frames[0];
  const font = `font-family="-apple-system,'Segoe UI','Noto Sans',Helvetica,Arial,sans-serif"`;
  const cells = [...map.level].map((l, i) => (l < 0 ? "" : `<rect x="${X0 + Math.floor(i / ROWS) * S + 1.5}" y="${Y0 + (i % ROWS) * S + 1.5}" width="17" height="17" rx="3" fill="${t.grass[l]}"/>`)).join("");
  const g = center(map.goal), lines = [...new Set(frames.map((f) => f.line.join()))];
  const at = (f) => `${px(f.r.x)} ${py(f.r.y)}`;
  const count = weeks.flatMap((w) => w.contributionDays).reduce((a, d) => a + d.contributionCount, 0).toLocaleString("en-US");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="A robot crosses my contribution graph toward today while two cats get in its way or carry it off">
<g ${font} font-size="13" fill="${t.sub}">${monthLabels(weeks).map(([x, m]) => `<text x="${X0 + x * S + 2}" y="${Y0 - 10}">${m}</text>`).join("")}
${[["Sun", 0], ["Wed", 3], ["Sat", 6]].map(([d, y]) => `<text x="${X0 - 8}" y="${Y0 + y * S + 15}" text-anchor="end">${d}</text>`).join("")}
<text x="${X0 + map.cols * S}" y="${H - 10}" text-anchor="end">${count} contributions in the last year</text>
${[["lidar", t.laser[0], 496], ["global plan", t.ray, 426], ["local plan", t.local, 326]].map(([name, c, x]) => `<path d="M${W - x} ${H - 14.5}h${name === "lidar" ? "0m6 0h0m6 0h0" : 13}" stroke="${c}" stroke-width="${name === "lidar" ? 3.6 : 3}" stroke-linecap="${name === "lidar" ? "square" : "round"}"/><text x="${W - x + 19}" y="${H - 10}">${name}</text>`).join("")}</g>
${cells}<rect x="${X0 + (g.x - 0.5) * S + 0.5}" y="${Y0 + (g.y - 0.5) * S + 0.5}" width="19" height="19" rx="4" fill="none" stroke="${t.ray}" stroke-width="2.5"/>
<path d="${route(f0.path)}" fill="none" stroke="${t.ray}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">${discrete('animate attributeName="d"', (f) => (f.path.length > 1 ? route(f.path) : "M0 0"))}</path>
<polygon points="${area(f0)}" fill="${t.ray}" fill-opacity=".19">${smooth('animate attributeName="points"', area)}</polygon>
${t.laser.map((c, k) => `<path d="${laser(f0, k)}" stroke="${c}" stroke-width="3.6" stroke-linecap="square">${discrete('animate attributeName="d"', (f) => laser(f, k))}</path>`).join("")}
<path d="${arcs(f0)}" fill="none" stroke="${t.local}" stroke-opacity=".6">${smooth('animate attributeName="d"', arcs)}</path>
<path d="${local(f0)}" fill="none" stroke="${t.local}" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round">${smooth('animate attributeName="d"', local)}</path>
<path d="M0 0" stroke="${t.ghost}" stroke-width="3" stroke-linecap="round">${discrete('animate attributeName="d"', guesses)}</path>
<g transform="translate(${at(f0)})">${smooth('animateTransform attributeName="transform" type="translate"', at)}<rect x="-8" y="-7.5" width="16" height="15" rx="4.5" fill="${t.fg}" stroke="${t.bg}" stroke-width="2"/><circle r="3.4" fill="${t.ray}"/></g>
${cat("Vega", 0, t)}${cat("Popo", 1, t)}
<g ${font} font-size="15" fill="${t.fg}">${lines.map((l) => `<text x="${X0 + 1}" y="${H - 9}" opacity="${+(l === f0.line.join())}">${caption(l.split(","))}${discrete('animate attributeName="opacity"', (f) => +(f.line.join() === l))}</text>`).join("")}</g>${arrival(t, g, font)}${cards(t, W, H, font)}</svg>`;
}
mkdirSync(out, { recursive: true });
for (const theme of ["light", "dark"]) writeFileSync(`${out}/run-${theme}.svg`, svg(theme));
console.log("time", take.time.toFixed(1), "frames", frames.length, "lines", [...new Set(frames.map((f) => f.line.join(":")))].join(" "));
