// Builds the game map from real US county geometry (us-atlas, public domain Census data).
// Output:
//   webapp/shared/map.js  rules data: names, adjacency, groups, ports, forts (used by client AND server)
//   webapp/data/geo.js    drawing data: outlines, label points, rivers, mountains (client only)
// Run: npm run build:map   (dev dependencies required)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as tc from 'topojson-client';
import { topology } from 'topojson-server';
import * as ts from 'topojson-simplify';
import { geoAlbersUsa, geoCentroid } from 'd3-geo';
import polylabel from 'polylabel';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules/us-atlas', f), 'utf8'));

// us-atlas "albers" files are pre-projected with exactly this projection into a 975 x 610 box.
const project = geoAlbersUsa().scale(1300).translate([487.5, 305]);
const W = 975, H = 610;

// ---------------------------------------------------------------------------------------------
// Territory definitions. `fips` are state codes; `pick` narrows a state to some of its counties
// by county-centre [lon, lat]. side: who holds it at the start (R = Railmen, F = Frontiersmen).
// ---------------------------------------------------------------------------------------------
const REGIONS = [
  // Northeast
  { id: 'ME', name: 'Maine', fips: ['23'], side: 'R', group: 'NE', biome: 'town', port: ['Portland', -70.26, 43.66] },
  { id: 'NEN', name: 'New England', fips: ['33', '50', '25', '44', '09'], side: 'R', group: 'NE', biome: 'town', port: ['Boston', -71.06, 42.36] },
  { id: 'NY', name: 'New York', fips: ['36'], side: 'R', group: 'NE', biome: 'town', port: ['New York', -74.0, 40.71] },
  { id: 'PA', name: 'Pennsylvania', fips: ['42'], side: 'R', group: 'NE', biome: 'town' },
  { id: 'MAT', name: 'Mid-Atlantic', fips: ['34', '10', '24', '11'], side: 'R', group: 'NE', biome: 'town', port: ['Baltimore', -76.61, 39.29] },
  // The South
  { id: 'VA', name: 'Virginia', fips: ['51', '54'], side: 'R', group: 'SE', biome: 'town', port: ['Norfolk', -76.29, 36.85] },
  { id: 'NC', name: 'North Carolina', fips: ['37'], side: 'R', group: 'SE', biome: 'town', port: ['Wilmington', -77.94, 34.23] },
  { id: 'SC', name: 'South Carolina', fips: ['45'], side: 'R', group: 'SE', biome: 'town', port: ['Charleston', -79.93, 32.78] },
  { id: 'GA', name: 'Georgia', fips: ['13'], side: 'R', group: 'SE', biome: 'town', port: ['Savannah', -81.1, 32.08] },
  { id: 'FL', name: 'Florida', fips: ['12'], side: 'R', group: 'SE', biome: 'town', port: ['Jacksonville', -81.66, 30.33] },
  { id: 'AL', name: 'Alabama', fips: ['01'], side: 'R', group: 'SE', biome: 'town' },
  { id: 'MS', name: 'Mississippi', fips: ['28'], side: 'R', group: 'SE', biome: 'town' },
  { id: 'TN', name: 'Tennessee', fips: ['47'], side: 'R', group: 'SE', biome: 'town' },
  { id: 'KY', name: 'Kentucky', fips: ['21'], side: 'R', group: 'SE', biome: 'town' },
  // Great Lakes
  { id: 'OH', name: 'Ohio', fips: ['39'], side: 'R', group: 'GL', biome: 'town' },
  { id: 'MI', name: 'Michigan', fips: ['26'], side: 'R', group: 'GL', biome: 'town' },
  { id: 'IN', name: 'Indiana', fips: ['18'], side: 'R', group: 'GL', biome: 'town' },
  { id: 'IL', name: 'Illinois', fips: ['17'], side: 'R', group: 'GL', biome: 'town' },
  { id: 'WI', name: 'Wisconsin', fips: ['55'], side: 'R', group: 'GL', biome: 'town' },
  // Mississippi Valley: the jumping-off line
  { id: 'MN', name: 'Minnesota Territory', fips: ['27'], side: 'R', group: 'MV', biome: 'plains' },
  { id: 'IA', name: 'Iowa', fips: ['19'], side: 'R', group: 'MV', biome: 'plains' },
  { id: 'MO', name: 'Missouri', fips: ['29'], side: 'R', group: 'MV', biome: 'town' },
  { id: 'AR', name: 'Arkansas', fips: ['05'], side: 'R', group: 'MV', biome: 'town' },
  { id: 'LA', name: 'Louisiana', fips: ['22'], side: 'R', group: 'MV', biome: 'town' },
  // Great Plains
  { id: 'DK', name: 'Dakota Country', fips: ['38'], side: 'F', group: 'GP', biome: 'plains' },
  { id: 'BH', name: 'Black Hills', fips: ['46'], side: 'F', group: 'GP', biome: 'plains' },
  { id: 'NB', name: 'Nebraska Territory', fips: ['31'], side: 'F', group: 'GP', biome: 'plains' },
  { id: 'KS', name: 'Kansas Territory', fips: ['20'], side: 'F', group: 'GP', biome: 'plains' },
  { id: 'IT', name: 'Indian Territory', fips: ['40'], side: 'F', group: 'GP', biome: 'plains' },
  { id: 'ET', name: 'East Texas', fips: ['48'], pick: ([lon]) => lon > -99.0, side: 'F', group: 'GP', biome: 'plains' },
  { id: 'WT', name: 'Llano Estacado', fips: ['48'], pick: ([lon]) => lon <= -99.0, side: 'F', group: 'GP', biome: 'desert' },
  // Rockies and the Great Basin
  { id: 'YS', name: 'Yellowstone Country', fips: ['30'], side: 'F', group: 'RM', biome: 'mountain', fort: ['Fort Benton', -110.67, 47.82] },
  { id: 'WY', name: 'Wind River Country', fips: ['56'], side: 'F', group: 'RM', biome: 'mountain', fort: ['South Pass', -108.9, 42.37] },
  { id: 'CO', name: 'Pikes Peak Country', fips: ['08'], side: 'F', group: 'RM', biome: 'mountain', fort: ["Bent's Fort", -103.43, 38.04] },
  { id: 'NM', name: 'New Mexico Territory', fips: ['35'], side: 'F', group: 'RM', biome: 'desert', fort: ['Santa Fe', -105.94, 35.69] },
  { id: 'UT', name: 'Deseret', fips: ['49'], side: 'F', group: 'RM', biome: 'desert' },
  { id: 'NV', name: 'Great Basin', fips: ['32'], side: 'F', group: 'RM', biome: 'desert' },
  { id: 'AZ', name: 'Gila Country', fips: ['04'], side: 'F', group: 'RM', biome: 'desert' },
  { id: 'ID', name: 'Snake River Country', fips: ['16'], side: 'F', group: 'RM', biome: 'mountain' },
  // Pacific
  { id: 'WA', name: 'Washington Territory', fips: ['53'], side: 'F', group: 'PC', biome: 'mountain', port: ['Seattle', -122.33, 47.61] },
  { id: 'OR', name: 'Oregon Territory', fips: ['41'], side: 'F', group: 'PC', biome: 'mountain', port: ['Astoria', -123.83, 46.19] },
  { id: 'NCA', name: 'Gold Country', fips: ['06'], pick: ([, lat]) => lat > 36.0, side: 'F', group: 'PC', biome: 'mountain', port: ['San Francisco', -122.42, 37.77] },
  { id: 'SCA', name: 'Southern California', fips: ['06'], pick: ([, lat]) => lat <= 36.0, side: 'F', group: 'PC', biome: 'desert', port: ['San Diego', -117.16, 32.72] },
];

const GROUPS = {
  NE: 'Northeast', SE: 'The South', GL: 'Great Lakes', MV: 'Mississippi Valley',
  GP: 'Great Plains', RM: 'Rockies and Great Basin', PC: 'Pacific Slope',
};
const EAST_COAST = new Set(['ME', 'NEN', 'NY', 'MAT', 'VA', 'NC', 'SC', 'GA', 'FL']);
const WEST_COAST = new Set(['WA', 'OR', 'NCA', 'SCA']);

// ---------------------------------------------------------------------------------------------
// 1. Assign every county to a territory and merge.
// ---------------------------------------------------------------------------------------------
const alb = read('counties-albers-10m.json');
const ll = read('counties-10m.json');
const centre = new Map(tc.feature(ll, ll.objects.counties).features.map((f) => [f.id, geoCentroid(f)]));

const bucket = new Map(REGIONS.map((r) => [r.id, []]));
let unassigned = 0;
for (const g of alb.objects.counties.geometries) {
  const st = String(g.id).slice(0, 2);
  const cands = REGIONS.filter((r) => r.fips.includes(st));
  if (!cands.length) continue; // Alaska, Hawaii, territories
  const c = centre.get(g.id);
  const r = cands.find((x) => !x.pick || x.pick(c));
  if (!r) { unassigned++; continue; }
  bucket.get(r.id).push(g);
}
if (unassigned) throw new Error(`${unassigned} counties matched a state but no territory`);

const features = REGIONS.map((r) => ({
  type: 'Feature', id: r.id, properties: {}, geometry: tc.merge(alb, bucket.get(r.id)),
}));

// ---------------------------------------------------------------------------------------------
// 2. Rebuild a topology of the territories so shared borders simplify identically on both sides.
// ---------------------------------------------------------------------------------------------
let topo = topology({ regions: { type: 'FeatureCollection', features } }, 2e5);
topo = ts.presimplify(topo);
const MIN_AREA = 0.55; // px^2: point-removal threshold
const MIN_ISLAND = 9;  // px^2: drop detached islands smaller than this
topo = ts.filter(topo, ts.filterAttachedWeight(topo, MIN_ISLAND));
topo = ts.simplify(topo, MIN_AREA);

const geoms = topo.objects.regions.geometries;
const fc = tc.feature(topo, topo.objects.regions);
const nb = tc.neighbors(geoms);
const idAt = geoms.map((g) => g.id);

const r1 = (n) => Math.round(n * 10) / 10;
const ringPath = (ring) => 'M' + ring.map(([x, y]) => `${r1(x)},${r1(y)}`).join('L') + 'Z';
const polys = (geom) => (geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates);
const ringArea = (ring) => {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  return Math.abs(a / 2);
};

const geo = { w: W, h: H, regions: {} };
const rules = {};
let points = 0;
fc.features.forEach((f, i) => {
  const def = REGIONS.find((r) => r.id === f.id);
  const ps = polys(f.geometry).sort((a, b) => ringArea(b[0]) - ringArea(a[0]));
  const d = ps.map((p) => p.map(ringPath).join('')).join('');
  ps.forEach((p) => p.forEach((ring) => { points += ring.length; }));
  const [lx, ly] = polylabel(ps[0], 0.5);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  ps.forEach((p) => p[0].forEach(([x, y]) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }));
  const area = ps.reduce((s, p) => s + ringArea(p[0]), 0);
  geo.regions[f.id] = { d, lx: r1(lx), ly: r1(ly), box: [r1(x0), r1(y0), r1(x1), r1(y1)], area: Math.round(area) };
  const xy = (lon, lat) => project([lon, lat]).map(r1);
  rules[f.id] = {
    name: def.name,
    group: def.group,
    side: def.side,
    biome: def.biome,
    adj: nb[i].map((j) => idAt[j]).sort(),
    ...(EAST_COAST.has(f.id) ? { coast: 'E' } : WEST_COAST.has(f.id) ? { coast: 'W' } : {}),
    ...(def.port ? { port: def.port[0] } : {}),
    ...(def.fort ? { fort: def.fort[0] } : {}),
  };
  if (def.port) geo.regions[f.id].port = xy(def.port[1], def.port[2]);
  if (def.fort) geo.regions[f.id].fort = xy(def.fort[1], def.fort[2]);
});

// Sanity: adjacency symmetric, map connected, every coast territory has a port.
for (const [id, r] of Object.entries(rules)) {
  for (const a of r.adj) if (!rules[a].adj.includes(id)) throw new Error(`asymmetric adjacency ${id}-${a}`);
  if (r.coast && !r.port) throw new Error(`${id} is a coast territory without a port`);
}
{
  const seen = new Set(['ME']); const q = ['ME'];
  while (q.length) for (const a of rules[q.pop()].adj) if (!seen.has(a)) { seen.add(a); q.push(a); }
  if (seen.size !== REGIONS.length) throw new Error('map is not connected');
}

// Outline of the whole country and the interior border mesh (each border drawn once).
const linePath = (lines) => lines.map((l) => 'M' + l.map(([x, y]) => `${r1(x)},${r1(y)}`).join('L')).join('');
const nation = tc.merge(topo, geoms);
geo.nation = polys(nation).map((p) => p.map(ringPath).join('')).join('');
geo.borders = linePath(tc.mesh(topo, topo.objects.regions, (a, b) => a !== b).coordinates);

// ---------------------------------------------------------------------------------------------
// 3. Decoration: rivers and mountain hachures, in the manner of an 1850s survey sheet.
// ---------------------------------------------------------------------------------------------
const P = (pts) => pts.map(([lon, lat]) => project([lon, lat])).filter(Boolean);
const inv = ([x, y]) => project.invert([x, y]);

// Rivers that ARE borders come straight from the border geometry, so they sit exactly on it.
function borderRiver(pairs, keep = () => true) {
  const set = new Set(pairs.flatMap(([a, b]) => [`${a}|${b}`, `${b}|${a}`]));
  const mesh = tc.mesh(topo, topo.objects.regions, (a, b) => set.has(`${a.id}|${b.id}`));
  const out = [];
  for (const line of mesh.coordinates) {
    let run = [];
    for (const pt of line) {
      const g = inv(pt);
      if (g && keep(g)) run.push(pt); else { if (run.length > 1) out.push(run); run = []; }
    }
    if (run.length > 1) out.push(run);
  }
  return out;
}
// Smooth hand-plotted courses through known river towns (Catmull-Rom to cubic Bezier).
function smooth(pts) {
  if (pts.length < 3) return linePath([pts]);
  let d = `M${r1(pts[0][0])},${r1(pts[0][1])}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${r1(c1[0])},${r1(c1[1])} ${r1(c2[0])},${r1(c2[1])} ${r1(p2[0])},${r1(p2[1])}`;
  }
  return d;
}
const riverBorders = [
  // Mississippi
  ...borderRiver([['IA', 'WI'], ['IA', 'IL'], ['MO', 'IL'], ['MO', 'KY'], ['MO', 'TN'], ['AR', 'TN'], ['AR', 'MS']]),
  ...borderRiver([['LA', 'MS']], ([, lat]) => lat > 31.02),
  // Ohio
  ...borderRiver([['KY', 'OH'], ['KY', 'IN'], ['KY', 'IL'], ['VA', 'OH']]),
  // Missouri where it is a border
  ...borderRiver([['NB', 'IA'], ['NB', 'MO'], ['KS', 'MO']], ([lon, lat]) => lat > 39.1 || lon > -94.7),
  ...borderRiver([['BH', 'NB']], ([lon]) => lon > -98.5),
  // Red River
  ...borderRiver([['ET', 'IT'], ['WT', 'IT']], ([lon, lat]) => lat < 34.6 && lon > -100.0),
  // Columbia and lower Colorado
  ...borderRiver([['WA', 'OR']], ([lon]) => lon < -118.95),
  ...borderRiver([['AZ', 'SCA']]),
  ...borderRiver([['AZ', 'NV']], ([, lat]) => lat < 36.05),
];
const riverCourses = [
  // Upper Missouri: Three Forks to the Nebraska line
  [[-111.55, 45.93], [-111.3, 47.5], [-110.67, 47.82], [-108.6, 47.6], [-106.4, 48.0], [-104.0, 48.0], [-102.3, 47.6], [-100.8, 46.8], [-100.4, 45.5], [-100.35, 44.37], [-99.3, 43.7], [-98.55, 42.85]],
  // Platte
  [[-106.3, 42.85], [-104.9, 42.2], [-103.66, 41.87], [-100.76, 41.13], [-99.08, 40.7], [-97.37, 41.43], [-96.0, 41.05]],
  // Arkansas
  [[-106.3, 39.25], [-104.6, 38.25], [-103.43, 38.04], [-100.02, 37.75], [-98.76, 38.36], [-97.34, 37.69], [-95.99, 36.15], [-94.4, 35.39], [-92.29, 34.75], [-91.15, 33.8]],
  // Lower Mississippi through Louisiana
  [[-91.6, 31.0], [-91.19, 30.45], [-90.07, 29.95], [-89.4, 29.2]],
  // Upper Mississippi above the Wisconsin line
  [[-95.2, 47.2], [-94.4, 46.35], [-93.26, 44.98], [-92.8, 44.75]],
  // Colorado above Black Canyon
  [[-108.55, 39.07], [-109.55, 38.57], [-110.4, 37.9], [-111.46, 36.86], [-112.1, 36.1], [-113.5, 36.2], [-114.6, 36.05]],
  // Snake
  [[-110.7, 43.8], [-112.03, 43.49], [-114.46, 42.56], [-116.2, 43.0], [-116.96, 44.03], [-116.9, 45.4], [-117.02, 46.42], [-118.4, 46.55], [-119.03, 46.2]],
  // Columbia above the Oregon line
  [[-117.6, 48.99], [-118.98, 47.96], [-120.31, 47.42], [-119.9, 46.7], [-119.1, 46.25], [-118.97, 46.0]],
  // Rio Grande through New Mexico
  [[-106.3, 37.2], [-105.75, 36.2], [-106.65, 35.08], [-106.95, 33.4], [-106.5, 31.78]],
];
geo.rivers = linePath(riverBorders) + riverCourses.map((c) => smooth(P(c))).join('');

// Mountain hachures: little shaded peaks walked along each range's spine.
let seed = 1848;
const rnd = () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const RANGES = [
  { w: 2, pts: [[-115.6, 48.9], [-113.9, 47.7], [-113.3, 46.3], [-112.2, 45.1], [-110.7, 44.5], [-109.7, 43.3], [-108.9, 42.7]] }, // Northern Rockies
  { w: 2, pts: [[-106.7, 41.0], [-105.9, 40.2], [-106.3, 39.1], [-106.6, 38.0], [-105.7, 37.0], [-105.6, 35.9]] },                 // Colorado Rockies
  { w: 1, pts: [[-107.9, 39.6], [-107.8, 38.3], [-107.7, 37.6]] },                                                                 // San Juans
  { w: 1, pts: [[-111.8, 41.8], [-111.6, 40.6], [-112.0, 39.2], [-112.6, 37.9]] },                                                 // Wasatch
  { w: 1, pts: [[-116.1, 48.3], [-115.1, 46.9], [-114.4, 45.7], [-114.6, 44.6]] },                                                 // Bitterroots
  { w: 2, pts: [[-121.3, 40.3], [-120.4, 39.3], [-119.7, 38.3], [-118.8, 37.1], [-118.3, 36.1]] },                                 // Sierra Nevada
  { w: 1, pts: [[-121.4, 48.7], [-121.6, 47.1], [-121.9, 45.6], [-122.1, 43.9], [-122.3, 42.3]] },                                 // Cascades
  { w: 1, pts: [[-84.4, 34.8], [-83.1, 35.7], [-81.7, 36.6], [-80.3, 37.6], [-79.3, 38.6], [-78.3, 39.8], [-77.1, 40.8], [-75.7, 41.6]] }, // Appalachians
  { w: 1, pts: [[-109.5, 34.0], [-110.9, 34.4], [-112.3, 34.9]] },                                                                 // Mogollon Rim
  { w: 1, pts: [[-103.9, 44.3], [-103.6, 43.8]] },                                                                                 // Black Hills
  { w: 1, pts: [[-116.9, 40.9], [-116.6, 39.8], [-117.2, 38.8]] },                                                                 // Basin ranges
  { w: 1, pts: [[-115.2, 40.6], [-114.9, 39.5], [-115.4, 38.6]] },
];
let mtn = '';
for (const range of RANGES) {
  const pts = P(range.pts);
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
    const len = Math.hypot(bx - ax, by - ay), n = Math.max(1, Math.round(len / 6.5));
    const nx = -(by - ay) / len, ny = (bx - ax) / len;
    for (let k = 0; k < n; k++) for (let row = 0; row < range.w; row++) {
      const t = (k + rnd() * 0.6) / n;
      const off = (row - (range.w - 1) / 2) * 6 + (rnd() - 0.5) * 3;
      const x = ax + (bx - ax) * t + nx * off, y = ay + (by - ay) * t + ny * off;
      const s = 2.3 + rnd() * 1.6;
      // peak: left flank, right flank, and two shading strokes on the lee side
      mtn += `M${r1(x - s)},${r1(y + s * 0.55)}L${r1(x)},${r1(y - s * 0.75)}L${r1(x + s)},${r1(y + s * 0.55)}`
        + `M${r1(x + s * 0.2)},${r1(y - s * 0.3)}L${r1(x + s * 0.45)},${r1(y + s * 0.5)}`
        + `M${r1(x + s * 0.5)},${r1(y)}L${r1(x + s * 0.72)},${r1(y + s * 0.5)}`;
    }
  }
}
geo.mountains = mtn;

// Map lettering for the lands and waters around the country.
const at = (lon, lat) => project([lon, lat]) || null;
geo.labels = [
  { t: 'Pacific Ocean', p: [38, 330], r: -72 },
  { t: 'Atlantic Ocean', p: [905, 330], r: 62 },
  { t: 'Gulf of Mexico', p: [600, 560], r: 0 },
  { t: 'British Possessions', p: [350, 14], r: 0 },
  { t: 'Mexico', p: [330, 545], r: 0 },
];
void at;

// ---------------------------------------------------------------------------------------------
// 4. Write the modules.
// ---------------------------------------------------------------------------------------------
const banner = '// GENERATED by tools/build-map.mjs. Edit the definitions there, then run: npm run build:map\n';
fs.mkdirSync(path.join(ROOT, 'webapp/shared'), { recursive: true });
fs.mkdirSync(path.join(ROOT, 'webapp/data'), { recursive: true });
const order = REGIONS.map((r) => r.id);
fs.writeFileSync(path.join(ROOT, 'webapp/shared/map.js'),
  banner + `export const REGIONS = ${JSON.stringify(rules, null, 1)};\n`
  + `export const REGION_IDS = ${JSON.stringify(order)};\n`
  + `export const GROUPS = ${JSON.stringify(GROUPS, null, 1)};\n`);
fs.writeFileSync(path.join(ROOT, 'webapp/data/geo.js'), banner + `export const GEO = ${JSON.stringify(geo)};\n`);

const sz = (f) => (fs.statSync(path.join(ROOT, f)).size / 1024).toFixed(1) + ' KB';
console.log(`territories: ${order.length}, outline points: ${points}`);
console.log(`shared/map.js ${sz('webapp/shared/map.js')}, data/geo.js ${sz('webapp/data/geo.js')}`);
for (const id of order) console.log(id.padEnd(4), rules[id].name.padEnd(22), rules[id].adj.join(' '));
