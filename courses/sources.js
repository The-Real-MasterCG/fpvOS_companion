// Whose maps, pictures and ground heights the Course Builder asks for, all in
// this one file. Each allows a public page without a key or an account (checked
// 2026-12-28); each sees the asker's internet address and the area looked at, so the
// page asks for none of them before the pilot does.
//
// Satellite pictures of the whole world are Esri's, for a page that has an Esri key
// (esri-key.json beside index.html: {"key": "..."}; never in the repository, the deploy
// writes it). Without one, or where Esri has none: countries' own open ones, else the map.

const OSM = {
  id: 'osm', name: 'OpenStreetMap', maxZoom: 19,
  // policy: operations.osmfoundation.org/policies/tiles: credit, a referrer, no prefetch and no offline copies
  url: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
  credit: [['© OpenStreetMap contributors', 'https://www.openstreetmap.org/copyright']],
};

const HALF = 20037508.342789244;
const bbox3857 = (z, x, y) => { const s = 2 * HALF / 2 ** z; return [-HALF + x * s, HALF - (y + 1) * s, -HALF + (x + 1) * s, HALF - y * s].map((v) => v.toFixed(3)).join(','); };

// The USGS's ready-made tiles are quick and end at 16 (2 m a dot). Its sharper pictures are cut as asked, which
// takes seconds: fewer and larger ones, over the quick ones.
const US_CREDIT = [['U.S. Geological Survey, National Geospatial Program', 'https://www.usgs.gov/programs/national-geospatial-program']];
const USGS = { maxZoom: 16, url: (z, x, y) => `https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/${z}/${y}/${x}`, credit: US_CREDIT };
const NAIP = { id: 'us-sharp', maxZoom: 17, side: 512, under: { id: 'us', photo: true, ...USGS }, credit: US_CREDIT,
  url: (z, x, y) => `https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer/exportImage?bbox=${bbox3857(z, x, y)}&bboxSR=3857&imageSR=3857&size=512,512&format=jpg&f=image` };

// box: west, south, east, north, the smaller countries first: near a border another one's may be the
// right one, so all that cover a place are offered. From `from` on; farther out the map is shown.
export const PHOTOS = Object.freeze([
  { id: 'nl', name: 'Netherlands · PDOK', box: [3.2, 50.7, 7.3, 53.7], maxZoom: 20,
    url: (z, x, y) => `https://service.pdok.nl/hwh/luchtfotorgb/wmts/v1_0/Actueel_orthoHR/EPSG:3857/${z}/${x}/${y}.jpeg`,
    credit: [['Beeldmateriaal.nl, PDOK (CC BY 4.0)', 'https://www.pdok.nl/']] },
  { id: 'ch', name: 'Switzerland · swisstopo', box: [5.9, 45.8, 10.6, 47.9], maxZoom: 20,
    url: (z, x, y) => `https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/${z}/${x}/${y}.jpeg`,
    credit: [['© Data: swisstopo', 'https://www.swisstopo.admin.ch/']] },
  { id: 'at', name: 'Austria · basemap.at', box: [9.5, 46.3, 17.2, 49.1], maxZoom: 20,
    url: (z, x, y) => `https://mapsneu.wien.gv.at/basemap/bmaporthofoto30cm/normal/google3857/${z}/${y}/${x}.jpeg`,
    credit: [['Data source: basemap.at', 'https://basemap.at/']] },
  { id: 'fr', name: 'France · IGN', box: [-5.3, 41.3, 9.7, 51.2], maxZoom: 19,
    url: (z, x, y) => `https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&FORMAT=image/jpeg&TILEMATRIXSET=PM&TILEMATRIX=${z}&TILEROW=${y}&TILECOL=${x}`,
    credit: [['© IGN Géoplateforme (Licence Ouverte)', 'https://cartes.gouv.fr/cgu/']] },
  { id: 'es', name: 'Spain · PNOA', box: [-18.3, 27.5, 4.5, 43.9], maxZoom: 19,
    url: (z, x, y) => `https://www.ign.es/wmts/pnoa-ma?service=WMTS&request=GetTile&version=1.0.0&layer=OI.OrthoimageCoverage&style=default&format=image/jpeg&tilematrixset=GoogleMapsCompatible&tilematrix=${z}&tilerow=${y}&tilecol=${x}`,
    credit: [['PNOA CC BY 4.0 scne.es', 'https://www.scne.es/']] },
  { id: 'jp', name: 'Japan · GSI', box: [122.8, 24, 146, 45.7], maxZoom: 18,
    url: (z, x, y) => `https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/${z}/${x}/${y}.jpg`,
    credit: [['地理院タイル (GSI)', 'https://maps.gsi.go.jp/development/ichiran.html']] },
  { id: 'us', name: 'United States · USGS', box: [-125, 24.4, -66.9, 49.5], ...USGS, sharp: { from: 16, photo: true, ...NAIP } },
].map((p) => ({ ...p, photo: true })));
const FROM_ZOOM = 11;

// The key is for all to see in what the page asks; Esri answers it only for the pages named with it.
let esri = null;
export function useEsri(key) {
  esri = !/^[\w.~-]{20,600}$/.test(key ?? '') ? null : Object.freeze({
    id: 'esri', name: 'Esri', maxZoom: 19, photo: true,
    url: (z, x, y) => `https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}?blankTile=false&token=${key}`,
    credit: [['Powered by Esri', 'https://www.esri.com/'], ['Esri, Vantor, Earthstar Geographics, and the GIS User Community', 'https://www.arcgis.com/home/item.html?id=10df2279f9684e4a9f6a7f08febac2a9']],
  });
  return !!esri;
}
// from the page's own server
export async function loadKey(url = new URL('esri-key.json', document.baseURI)) {
  try { const r = await fetch(url); return useEsri(r.ok ? (await r.json()).key : ''); } catch { return useEsri(''); }
}

export const sources = () => [
  { id: 'photo', name: 'Satellite', host: esri ? 'Esri, and OpenStreetMap from far off' : 'your country’s map service, else OpenStreetMap' },
  { id: 'map', name: 'Map', host: 'OpenStreetMap' },
];

export const photosAt = ({ lat, lon }) => [...(esri ? [esri] : []), ...PHOTOS.filter(({ box: [w, s, e, n] }) => lon >= w && lon <= e && lat >= s && lat <= n)];
// What to draw for a choice ('photo', 'map', a photo's id, or '' for the grid) where the map now is.
// photos: those to choose from, best first.
export function sourceFor(choice, centre, zoom, photos = photosAt(centre)) {
  if (!choice) return null;
  if (choice === 'map') return OSM;
  const one = zoom >= FROM_ZOOM && (photos.find((p) => p.id === choice) ?? photos[0]);
  return !one ? OSM : one.sharp && zoom >= one.sharp.from ? one.sharp : one;
}

// ---------------------------------------------------------- ground heights --

// Mapterhorn: open national height models put together, no key. Mostly the bare ground, to
// 0.25 to 10 m; elsewhere Copernicus at 30 m, whose heights go over trees and roofs.
export const GROUND = Object.freeze({
  ask: 'Gates stand over the take-off point, not over the ground under them: on a slope that matters. This asks a height server (tiles.mapterhorn.com) for the ground around your course, which tells it the area. The 3D view then shows the slope too.',
  askMap: 'Heights count from the take-off point. This asks a height server (tiles.mapterhorn.com) how the ground rises around your map, which tells it the area.',
  about: 'The ground as a height model has it, against the take-off point. Good to a metre or so in many countries, several metres elsewhere; there it can include trees and roofs. It shows no wires.',
  credit: [['© Mapterhorn', 'https://mapterhorn.com/attribution/']],
});
const DEEPEST = 15, COARSEST = 11, MOST_TILES = 16;
export const terrarium = (r, g, b) => r * 256 + g + b / 256 - 32768;

async function heightTile(z, x, y) {
  const r = await fetch(`https://tiles.mapterhorn.com/${z}/${x}/${y}.webp`, { credentials: 'omit', signal: AbortSignal.timeout(20000) });
  if (r.status === 404 || r.status === 204) return null;
  if (!r.ok) throw new Error(`the height server answered ${r.status}`);
  // the colours are the heights: none of a picture's usual corrections
  const bmp = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const cv = new OffscreenCanvas(bmp.width, bmp.height), c = cv.getContext('2d', { willReadFrequently: true });
  c.drawImage(bmp, 0, 0);
  return { side: bmp.width, data: c.getImageData(0, 0, bmp.width, bmp.height).data };
}

// Metres over the sea at each place (null: not known), all of them from tiles of one depth: two
// depths are two height models, and only the difference between places is used.
export async function groundAt(places, { load = heightTile, world } = {}) {
  const toWorld = world ?? (await import('./map.js')).toWorld;
  for (let z = DEEPEST; z >= COARSEST; z--) {
    const n = 2 ** z, at = places.map((p) => { const w = toWorld(p); return { x: w.x * n, y: w.y * n }; });
    const keys = [...new Set(at.map((p) => `${Math.floor(p.x)}/${Math.floor(p.y)}`))];
    if (keys.length > MOST_TILES) continue;
    let tiles;
    try { tiles = new Map(await Promise.all(keys.map(async (k) => [k, await load(z, ...k.split('/').map(Number))]))); }
    catch (e) { throw e.name === 'TimeoutError' || e instanceof TypeError ? new Error('the height server does not answer. Is there internet?') : e; }
    if ([...tiles.values()].some((t) => !t)) continue;   // none so deep here
    return at.map((p) => {
      const { side, data } = tiles.get(`${Math.floor(p.x)}/${Math.floor(p.y)}`);
      const u = (p.x % 1) * side - 0.5, v = (p.y % 1) * side - 0.5, i = Math.floor(u), j = Math.floor(v);
      const px = (a, b) => { const o = 4 * (Math.min(side - 1, Math.max(0, b)) * side + Math.min(side - 1, Math.max(0, a))); return terrarium(data[o], data[o + 1], data[o + 2]); };
      const fu = u - i, fv = v - j;
      return (px(i, j) * (1 - fu) + px(i + 1, j) * fu) * (1 - fv) + (px(i, j + 1) * (1 - fu) + px(i + 1, j + 1) * fu) * fv;
    });
  }
  throw new Error('none are known for this place.');
}
