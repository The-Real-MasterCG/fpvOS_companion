// An fpvOS goggle's maps for mods as kestrel-gnd serves them (hud/ar_maps_page.cpp, hud/ar_maps.cpp), as far as
// the page can tell. One class with nothing of this file's around it: the browser checks hand its source to the
// page's fake receiver. test/courses-goggle-check.mjs runs the page's code against the goggles' own.
export class MapsGoggle {
  // takes: { mod: { title, content: its mod.json's } }; files: { 'mod/which': { id: text } }; chosen: { 'mod/which': id }
  constructor(takes = {}, files = {}, { most = 3800, mostMap = 65536, armed = false, chosen = {} } = {}) {
    Object.assign(this, { takes, files: { ...files }, most, mostMap, armed, chosen: { ...chosen }, shown: null, parts: [], asked: [], bytes: null, next: 0 });
  }
  mark(text) { let c = ~0; for (const b of new TextEncoder().encode(text)) { c ^= b; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; } return (~c >>> 0).toString(16).padStart(8, '0'); }
  // JSON in short lines, all of it ASCII
  lines(text) { let n = 0; return `${JSON.stringify(JSON.parse(text)).replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`).replace(/,"/g, (c, i) => (i - n > 200 ? (n = i, ',\n"') : c))}\n`; }
  page(id) {
    const [, mod, which, map] = id.split('/'), decl = this.takes[mod]?.content.find((c) => c.id === which);
    if (mod) return !decl ? null : !map ? this.lines(JSON.stringify(decl)) : this.files[`${mod}/${which}`]?.[map] ? this.lines(this.files[`${mod}/${which}`][map]) : null;
    return `most: ${this.mostMap}\n${Object.entries(this.takes).map(([m, t]) => `mod.${m}: ${t.title}\n${t.content.map((c) => {
      const key = `${m}/${c.id}`, is = `${m}.${c.id}`, kept = this.files[key] ?? {}, on = this.chosen[key];
      return `takes.${is}: ${c.name}\n${Object.entries(kept).map(([i, text]) => { const j = JSON.parse(text); return `map.${is}.${i}: ${j.things.length} ${this.mark(text)}\nname.${is}.${i}: ${j.name}\n`; }).join('')}${on in kept ? `now.${is}: ${on}\n` : ''}`;
    }).join('')}`).join('')}`;
  }
  // SET_CONFIG's: null: not for the maps; '': done; else why not.
  set(request) {
    const show = /^show: (maps(?:\/[\w-]+){0,3}|hud)(?: (\d+))?\s*$/.exec(request);
    if (show) {
      this.asked.push(request.trim());
      if (show[1] === 'hud') { this.shown = null; return ''; }
      const part = Number(show[2] ?? 1);
      if (part === 1) {
        const all = this.page(show[1]);
        if (all === null) return 'it is not on the goggles';
        this.parts = [''];
        for (const line of all.split('\n').slice(0, -1)) {
          if (this.parts.at(-1) && this.parts.at(-1).length + line.length + 1 > this.most) this.parts.push('');
          this.parts[this.parts.length - 1] += `${line}\n`;
        }
      }
      if (this.parts[part - 1] == null) return 'no such part of it';
      this.shown = `format: 1\npage: ${show[1]} ${part} ${this.parts.length}\n${this.parts[part - 1]}`;
      return '';
    }
    if (!request.startsWith('maps:')) return null;
    const at = request.indexOf('\n'), first = at < 0 ? request : request.slice(0, at), body = at < 0 ? '' : request.slice(at + 1), w = first.slice(5).trim().split(' ');
    this.asked.push(first);
    this.shown = null;
    if (this.armed) return 'not while the aircraft is armed';
    const no = (why) => { this.next = 0; this.bytes = []; return why; };
    if (w[0] === 'begin') { if (Number(w[1]) > this.mostMap) return no('the map is too large (64 KB at the most)'); this.size = Number(w[1]); this.sum = w[2]; this.bytes = []; this.next = 1; return ''; }
    if (w[0] === 'part') { if (!this.next || Number(w[1]) !== this.next) return no('the parts did not come in order: send it again'); this.bytes.push(...Uint8Array.from(atob(body.replace(/\s/g, '')), (c) => c.charCodeAt(0))); this.next++; return ''; }
    const [what, mod, which, id, mark] = w, key = `${mod}/${which}`;
    if (!['save', 'delete', 'choose'].includes(what)) return 'the goggles do not know that request';
    if (!this.takes[mod]?.content.some((c) => c.id === which)) return 'that mod is not on the goggles, or takes no such map';
    const kept = this.files[key] ??= {};
    if (what === 'choose') { if (id === 'none') delete this.chosen[key]; else if (!(id in kept)) return 'that map is not on the goggles'; else this.chosen[key] = id; return ''; }
    if (id !== 'new') {
      if (!(id in kept)) return 'that map is not on the goggles';
      if (this.mark(kept[id]) !== mark) return 'it has changed on the goggles: read the list again';
    }
    if (what === 'delete') { delete kept[id]; if (this.chosen[key] === id) delete this.chosen[key]; return ''; }
    const text = new TextDecoder().decode(Uint8Array.from(this.bytes ?? []));
    if (!this.next || this.bytes.length !== this.size || this.mark(text) !== this.sum) return no('the map did not come whole: send it again');
    no('');
    let j = null;
    try { j = JSON.parse(text); } catch { /* below */ }
    if (j?.mod !== mod || j.content !== which) return 'that is not a map';
    let to = id;
    if (to === 'new') { for (to = 1; to in kept; to++); to = String(to); if (!Object.keys(kept).length) this.chosen[key] = to; }
    kept[to] = text;
    return '';
  }
}
