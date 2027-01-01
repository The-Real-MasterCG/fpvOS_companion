// The course drawn: from above on the map, and its heights from the side.
import { offset, place, racingLine, MAX_TOP_M, clamp } from './course.js';
import { niceStep } from './map.js';

const RAD = Math.PI / 180;
export const COLOURS = Object.freeze({ gate: '#00e5ff', chosen: '#b3ff00', first: '#ffffff', take: '#ffb021', here: '#2f7dff', edge: 'rgba(3, 18, 28, 0.85)', quiet: '#8c9eb3', bad: '#ff5a52', ground: '#7a6a4f' });
const FONT = '600 13px Chakra, system-ui, sans-serif';

// A line twice: dark and wide, then in its colour, to be seen on any picture.
function stroke(c, colour, width, path) {
  c.lineCap = 'round'; c.lineJoin = 'round';
  for (const [s, w] of [[COLOURS.edge, width + 3], [colour, width]]) { c.strokeStyle = s; c.lineWidth = w; c.beginPath(); path(); c.stroke(); }
}
function label(c, text, x, y, colour, align = 'center') {
  c.font = FONT; c.textAlign = align; c.textBaseline = 'middle';
  c.lineWidth = 4; c.lineJoin = 'round'; c.strokeStyle = COLOURS.edge; c.strokeText(text, x, y);
  c.fillStyle = colour; c.fillText(text, x, y);
}

// Where the chosen gate's turning handle is: ahead of it, the way it is flown.
export function turnHandle(map, g) {
  const m = map.mppAt(g), far = Math.max(46 * m, g.size / 2 + 26 * m);
  return map.pixel({ ...place(g, { x: Math.sin(g.heading * RAD) * far, y: Math.cos(g.heading * RAD) * far }), height: g.height });
}
// The one that raises it: over its top.
export function liftHandle(map, g) { const p = map.pixel({ ...g, height: g.height + g.size / 2 }); return { x: p.x, y: p.y - 46 }; }

// where this device is, and the circle it is somewhere in
export function drawHere(c, map) {
  if (!map.here) return;
  const spot = { ...map.here, height: map.groundUnder(map.here) }, mid = map.pixel(spot);
  if (mid.x < -1e5) return;
  if (spot.accuracy / map.mppAt(spot) > 14) {
    c.beginPath();
    map.trace(c, Array.from({ length: 65 }, (_, i) => { const p = place(spot, { x: spot.accuracy * Math.cos(i * Math.PI / 32), y: spot.accuracy * Math.sin(i * Math.PI / 32) }); return map.local(p, map.groundUnder(p)); }));
    c.save(); c.globalAlpha = 0.14; c.fillStyle = COLOURS.here; c.fill(); c.restore();
    c.lineWidth = 1.5; c.strokeStyle = COLOURS.here; c.stroke();
  }
  c.beginPath(); c.arc(mid.x, mid.y, 7, 0, 7); c.fillStyle = COLOURS.here; c.fill(); c.lineWidth = 2.5; c.strokeStyle = '#ffffff'; c.stroke();
}

// The course from the side: gates standing at their heights, each over its spot on the ground.
export function drawCourse(c, map, { course, chosen, line = racingLine(course.gates), bad = new Set() }) {
  const { gates, takeoff } = course, cam = map.camera();
  const trace = (...lines) => { for (const l of lines) map.trace(c, l); };
  const low = (p) => map.local(p, map.groundUnder(p)), depth = (l) => map.seen(l).d;
  const thick = (metres, d, least, most) => clamp(metres * cam.f / Math.max(0.1, d), least, most);
  const path = [], under = [];
  if (gates.length > 1) for (const p of line.points) { const at = place(gates[0], p); path.push(map.local(at, p.z)); under.push(low(at)); }

  // on the ground: the lap's shadow, the gates' and the take-off
  c.lineCap = 'round'; c.lineJoin = 'round';
  c.strokeStyle = 'rgba(0, 0, 0, 0.45)'; c.lineWidth = 3; c.beginPath(); trace(under); c.stroke();
  const shown = gates.map((g, i) => {
    const o = map.local(g), h = g.heading * RAD, half = g.size / 2, rx = Math.cos(h), ry = -Math.sin(h), fx = Math.sin(h), fy = Math.cos(h);
    const at = (a, up, on = 0) => ({ x: o.x + rx * a + fx * on, y: o.y + ry * a + fy * on, z: o.z + up });
    return { i, g, o, half, at, foot: low(g), d: depth(o) };
  });
  c.lineWidth = 4; c.beginPath();
  for (const { at, half, foot } of shown) trace([{ ...at(-half, 0), z: foot.z }, { ...at(half, 0), z: foot.z }]);
  c.stroke();
  if (takeoff) {
    const o = map.local(takeoff, 0), r = Math.max(1.5, 11 * map.mppAt({ ...takeoff, height: 0 })), ring = Array.from({ length: 33 }, (_, i) => ({ x: o.x + r * Math.cos(i * Math.PI / 16), y: o.y + r * Math.sin(i * Math.PI / 16), z: 0 }));
    stroke(c, COLOURS.take, 2.5, () => trace(ring));
    if (depth(o) > 0.1) { const p = map.onScreen(map.seen(o)); label(c, 'Take-off', p.x, p.y, COLOURS.take); }
  }

  // the rest from far to near
  // (the line's dark edge first, whole, and its pieces between the gates without one: no dark ring where two meet)
  const quick = path.length ? depth(path[0]) : 1, bright = (width, ...l) => { c.strokeStyle = '#d6f3ff'; c.lineWidth = width; c.lineCap = 'round'; c.beginPath(); trace(...l); c.stroke(); };
  c.strokeStyle = COLOURS.edge; c.lineWidth = thick(0.15, quick, 1.5, 4) + 3; c.beginPath(); trace(path); c.stroke();
  const parts = shown.map((s) => ({ d: s.d, draw: () => gate(s) }));
  for (let i = 0; i + 1 < path.length; i += 5) {
    const piece = path.slice(i, i + 6), d = depth(piece[piece.length >> 1]);
    if (d > 0) parts.push({ d: d + 0.01, draw: () => bright(thick(0.15, d, 1.5, 4), piece) });
  }
  line.legs?.forEach((leg, i) => {
    const a = path[i * 40 + 20], b = path[i * 40 + 21];
    if (gates.length < 2 || !a || !b || depth(a) <= 1) return;
    const n = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) || 1, u = { x: (b.x - a.x) / n, y: (b.y - a.y) / n }, s = clamp(9 * depth(a) / cam.f, 0.6, leg.straight / 4);
    parts.push({ d: depth(a), draw: () => stroke(c, '#d6f3ff', 2, () => trace([-1, 1].map((k) => ({ x: a.x - (u.x + k * u.y * 0.6) * s, y: a.y - (u.y - k * u.x * 0.6) * s, z: a.z })).toSpliced(1, 0, a))) });
  });
  function gate({ i, g, half, at, foot, d }) {
    const on = i === chosen, colour = on ? COLOURS.chosen : bad.has(i) ? COLOURS.take : COLOURS.gate, wide = thick(0.3, d, 1.5, 9);
    if (d <= -half) return;
    // as the goggles draw it: a hoop with a faint glow, a pane in it and a small ring in the middle
    const ring = (r) => Array.from({ length: 49 }, (_, n) => at(r * Math.sin(n * Math.PI / 24), r * Math.cos(n * Math.PI / 24))), hoop = ring(half);
    // its height, seen: a line down to the ground
    c.save(); c.setLineDash([4, 5]); c.strokeStyle = colour; c.lineWidth = 1.5; c.globalAlpha = 0.8;
    c.beginPath(); trace([at(0, -half), foot]); c.stroke(); c.restore();
    if (hoop.every((l) => depth(l) > 0.1)) {
      c.beginPath(); hoop.forEach((l, n) => { const p = map.onScreen(map.seen(l)); if (n) c.lineTo(p.x, p.y); else c.moveTo(p.x, p.y); }); c.closePath();
      c.save(); c.globalAlpha = on ? 0.22 : 0.12; c.fillStyle = colour; c.fill(); c.restore();
    }
    c.save(); c.globalAlpha = 0.25; c.strokeStyle = colour; c.lineWidth = wide * 2.4 + 3; c.beginPath(); trace(hoop); c.stroke(); c.restore();
    stroke(c, colour, on ? wide * 1.3 : wide, () => trace(hoop));
    if (half * cam.f / Math.max(0.1, d) > 30) { c.strokeStyle = colour; c.lineWidth = 1.5; c.beginPath(); trace(ring(half * 0.12)); c.stroke(); }
    // the way through
    const n = half * 0.5;
    if (n * cam.f / Math.max(0.1, d) > 6) stroke(c, colour, Math.max(1.5, wide * 0.6), () => trace([at(0, 0, -n), at(0, 0, n)], [at(-n * 0.5, 0, n * 0.4), at(0, 0, n), at(n * 0.5, 0, n * 0.4)]));
    if (d <= 0.1) return;
    if (on) {
      const mid = map.pixel(g), turn = turnHandle(map, g), lift = liftHandle(map, g), top = map.pixel({ ...g, height: g.height + half });
      for (const [from, to] of [[mid, turn], [top, lift]]) {
        if (to.x < -1e5) continue;
        stroke(c, colour, 1.5, () => { c.moveTo(from.x, from.y); c.lineTo(to.x, to.y); });
        c.beginPath(); c.arc(to.x, to.y, 9, 0, 7); c.fillStyle = COLOURS.edge; c.fill(); c.lineWidth = 2.5; c.strokeStyle = colour; c.stroke();
      }
      c.lineWidth = 1.5; c.beginPath();
      for (const s of [-1, 1]) { c.moveTo(lift.x - 3, lift.y + s * 2); c.lineTo(lift.x, lift.y + s * 5); c.lineTo(lift.x + 3, lift.y + s * 2); }
      c.stroke();
    }
    const p = map.pixel({ ...g, height: g.height + half });
    label(c, String(i + 1), p.x + (on ? 13 : 0), p.y - 14, i === 0 && !on ? COLOURS.first : colour);
  }
  for (const p of parts.sort((a, b) => b.d - a.d)) p.draw();
}

// ---------------------------------------------------------------- heights --

const LEFT = 40, RIGHT = 14, TOP = 16, BOTTOM = 24;
// What the side view shows: metres along the racing line across, over the take-off upward.
export function sideScale({ course, line, ground, width, height }) {
  const gates = course.gates, tops = gates.map((g) => g.height + g.size / 2);
  const low = Math.min(0, ...(ground?.line ?? []).filter((v) => v != null));
  let high = Math.max(20, ...tops) * 1.12;
  if (high > 95) high = Math.max(130, ...tops);
  const length = Math.max(1, line.length), w = width - LEFT - RIGHT, h = height - TOP - BOTTOM, span = high - low;
  return { low, high, length, x: (s) => LEFT + s / length * w, y: (z) => TOP + (high - z) / span * h, z: (y) => high - (y - TOP) / h * span,
    // one gate stands in the middle; else each where the line reaches it
    at: (i) => (gates.length === 1 ? LEFT + w / 2 : LEFT + (line.points[i * 40]?.s ?? 0) / length * w) };
}

export function drawSide(c, { course, line, ground, chosen, width, height }) {
  const k = sideScale({ course, line, ground, width, height }), gates = course.gates;
  c.clearRect(0, 0, width, height);
  c.font = '500 11px Chakra, system-ui, sans-serif'; c.textBaseline = 'middle';
  const step = niceStep((k.high - k.low) / 5);
  for (let z = Math.ceil(k.low / step) * step; z <= k.high; z += step) {
    const y = Math.round(k.y(z)) + 0.5;
    c.strokeStyle = z === 0 ? 'rgba(255, 176, 33, 0.8)' : 'rgba(140, 158, 179, 0.2)'; c.lineWidth = 1;
    c.beginPath(); c.moveTo(LEFT, y); c.lineTo(width - RIGHT, y); c.stroke();
    c.fillStyle = z === 0 ? COLOURS.take : COLOURS.quiet; c.textAlign = 'right'; c.fillText(`${z} m`, LEFT - 6, y);
  }
  if (k.high >= MAX_TOP_M) {
    const y = k.y(MAX_TOP_M);
    c.strokeStyle = COLOURS.bad; c.setLineDash([6, 5]); c.beginPath(); c.moveTo(LEFT, y); c.lineTo(width - RIGHT, y); c.stroke(); c.setLineDash([]);
    c.fillStyle = COLOURS.bad; c.textAlign = 'right'; c.fillText(`Limit ${MAX_TOP_M} m`, width - RIGHT, y - 8);
  }
  if (ground?.line?.length === line.points.length && line.points.length > 1) {
    c.beginPath(); c.moveTo(k.x(0), k.y(k.low));
    line.points.forEach((p, i) => c.lineTo(k.x(p.s), k.y(ground.line[i] ?? 0)));
    c.lineTo(k.x(line.length), k.y(k.low)); c.closePath();
    c.fillStyle = 'rgba(122, 106, 79, 0.45)'; c.fill();
    c.strokeStyle = '#b39b73'; c.lineWidth = 1.5; c.beginPath();
    line.points.forEach((p, i) => (i ? c.lineTo(k.x(p.s), k.y(ground.line[i] ?? 0)) : c.moveTo(k.x(p.s), k.y(ground.line[i] ?? 0)))); c.stroke();
  }
  if (line.points.length > 1) {
    c.strokeStyle = 'rgba(214, 243, 255, 0.7)'; c.lineWidth = 1.5; c.beginPath();
    line.points.forEach((p, i) => (i ? c.lineTo(k.x(p.s), k.y(p.z)) : c.moveTo(k.x(p.s), k.y(p.z)))); c.stroke();
  }
  const bar = (g, i, x) => {
    const colour = i === chosen ? COLOURS.chosen : COLOURS.gate, top = k.y(g.height + g.size / 2), bottom = k.y(g.height - g.size / 2);
    c.fillStyle = colour; c.beginPath(); c.ellipse(x, (top + bottom) / 2, 6, (bottom - top) / 2, 0, 0, 7); c.globalAlpha = 0.25; c.fill(); c.globalAlpha = 1;
    c.strokeStyle = colour; c.lineWidth = i === chosen ? 2.5 : 1.5; c.stroke();
    c.font = '600 12px Chakra, system-ui, sans-serif'; c.textAlign = 'center'; c.fillStyle = colour;
    c.fillText(String(i + 1), x, height - 11);
  };
  gates.forEach((g, i) => { if (i !== chosen) bar(g, i, k.at(i)); });
  if (gates[chosen]) bar(gates[chosen], chosen, k.at(chosen));
  return k;
}

// ------------------------------------------------------- what a mod places --

// A colour for each of a mod's items, in their order: none is a gate's, the chosen one's or the take-off's.
const ITEMS = ['#ff7a59', '#c792ff', '#ffe066', '#5fd38d', '#ff6fae', '#7aa8ff', '#f2f2f2', '#d8a26a', '#8be0d4', '#e0708a', '#b9c96a', '#a9b7c9'];
export const itemColour = (decl, id) => ITEMS[Math.max(0, decl.items.findIndex((i) => i.id === id)) % ITEMS.length];
// The thing whose handles are shown, as a gate would have them.
export const standIn = (p) => ({ lat: p.lat, lon: p.lon, height: p.height, heading: p.heading ?? 0, size: 3 });
// Where a zone is taken hold of to make it larger: its edge, to the right as the map is turned.
export const edgeHandle = (map, t) => { const a = map.bearing * RAD; return map.pixel({ ...place(t, { x: Math.cos(a) * t.radius, y: -Math.sin(a) * t.radius }), height: t.bottom }); };

// Zones, then paths, then the rest: each with its name, and a line down to the ground under it.
// name: (thing, i) => its name; point: which of the chosen path's points is chosen.
export function drawThings(c, map, { things, decl, chosen, point = 0, name, bad = new Set() }) {
  const cam = map.camera(), low = (p) => map.local(p, map.groundUnder(p)), depth = (l) => map.seen(l).d, trace = (...l) => { for (const x of l) map.trace(c, x); };
  const handle = (p, colour) => { c.beginPath(); c.arc(p.x, p.y, 9, 0, 7); c.fillStyle = COLOURS.edge; c.fill(); c.lineWidth = 2.5; c.strokeStyle = colour; c.stroke(); };
  const drop = (o, foot, colour) => { c.save(); c.setLineDash([4, 5]); c.strokeStyle = colour; c.lineWidth = 1.5; c.globalAlpha = 0.8; c.beginPath(); trace([o, foot]); c.stroke(); c.restore(); };
  const ball = (o, colour, on, small = false) => {
    const p = map.onScreen(map.seen(o)), r = clamp(1.4 * cam.f / Math.max(0.1, p.d), small ? 4 : 6, small ? 7 : 12);
    c.beginPath(); c.arc(p.x, p.y, r + 1.5, 0, 7); c.fillStyle = COLOURS.edge; c.fill();
    c.beginPath(); c.arc(p.x, p.y, r, 0, 7); c.fillStyle = colour; c.fill();
    if (on) { c.beginPath(); c.arc(p.x, p.y, r + 4, 0, 7); c.lineWidth = 2; c.strokeStyle = colour; c.stroke(); }
    return { ...p, r };
  };
  const lift = (t, colour) => {
    const g = standIn(t), top = map.pixel({ ...g, height: g.height + g.size / 2 }), to = liftHandle(map, g);
    if (to.x < -1e5) return;
    stroke(c, colour, 1.5, () => { c.moveTo(top.x, top.y); c.lineTo(to.x, to.y); });
    handle(to, colour);
    c.lineWidth = 1.5; c.beginPath();
    for (const s of [-1, 1]) { c.moveTo(to.x - 3, to.y + s * 2); c.lineTo(to.x, to.y + s * 5); c.lineTo(to.x + 3, to.y + s * 2); }
    c.stroke();
  };
  const rank = { zone: 0, path: 1, point: 2 }, item = (t) => decl.items.find((i) => i.id === t.item);
  const order = things.map((t, i) => ({ t, i, is: item(t) })).filter((x) => x.is).sort((a, b) => rank[a.is.shape] - rank[b.is.shape] || (a.i === chosen) - (b.i === chosen) || depth(low(b.t.points?.[0] ?? b.t)) - depth(low(a.t.points?.[0] ?? a.t)));
  for (const { t, i, is } of order) {
    const on = i === chosen, colour = on ? COLOURS.chosen : itemColour(decl, t.item), text = `${name(t, i)}${bad.has(i) && !on ? ' !' : ''}`;
    if (is.shape === 'zone') {
      const o = low(t), ring = (z) => Array.from({ length: 49 }, (_, n) => ({ x: o.x + t.radius * Math.sin(n * Math.PI / 24), y: o.y + t.radius * Math.cos(n * Math.PI / 24), z }));
      const foot = ring(Math.max(t.bottom, o.z)), roof = ring(t.top);
      if (foot.every((l) => depth(l) > 0.1)) { c.beginPath(); foot.forEach((l, n) => { const p = map.onScreen(map.seen(l)); if (n) c.lineTo(p.x, p.y); else c.moveTo(p.x, p.y); }); c.closePath(); c.save(); c.globalAlpha = on ? 0.24 : 0.16; c.fillStyle = colour; c.fill(); c.restore(); }
      c.save(); c.globalAlpha = 0.55; c.strokeStyle = colour; c.lineWidth = 1.5; c.beginPath(); trace(roof); for (let n = 0; n < 48; n += 8) trace([foot[n], roof[n]]); c.stroke(); c.restore();
      stroke(c, colour, on ? 3 : 2, () => trace(foot));
      if (depth(o) > 0.1) { const p = map.pixel({ ...t, height: t.top }); label(c, text, p.x, p.y - 14, colour); }
      if (on) { const e = edgeHandle(map, t); if (e.x > -1e5) handle(e, colour); }
      continue;
    }
    const spots = t.points ?? [t], at = spots.map((p) => map.local(p));
    if (at.length > 1) stroke(c, colour, 2.5, () => trace(at));
    spots.forEach((p, n) => {
      if (depth(at[n]) <= 0.1) return;
      drop(at[n], low(p), colour);
      const mark = ball(at[n], colour, on && (!t.points || n === point), !!t.points);
      if (is.turns && !t.points) {
        const h = t.heading * RAD, far = clamp(26 * map.mppAt(t), 2, 40), end = map.onScreen(map.seen({ x: at[n].x + Math.sin(h) * far, y: at[n].y + Math.cos(h) * far, z: at[n].z }));
        stroke(c, colour, 2.5, () => { c.moveTo(mark.x, mark.y); c.lineTo(end.x, end.y); });
      }
      if (n === 0) label(c, text, mark.x + (on ? 13 : 0), mark.y - mark.r - 11, colour, on ? 'left' : 'center');
    });
    if (on) {
      const p = spots[t.points ? point : 0];
      if (p) lift(p, colour);
      if (is.turns && !t.points) { const mid = map.pixel(t), to = turnHandle(map, standIn(t)); if (to.x > -1e5) { stroke(c, colour, 1.5, () => { c.moveTo(mid.x, mid.y); c.lineTo(to.x, to.y); }); handle(to, colour); } }
    }
  }
}
