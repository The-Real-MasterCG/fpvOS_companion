// An fpvOS goggle's courses as kestrel-gnd serves them (ui/remote_config.cpp, hud/ar_courses_page.cpp,
// ar/library.cpp's put), as far as the page can tell. One class with nothing of this file's around it:
// the browser check hands its source to the page's fake receiver. test/courses-goggle-check.mjs runs
// the page's code against the goggles' own.
export class CoursesGoggle {
  constructor(files = {}, { most = 3800, armed = false, now = '' } = {}) {
    this.files = { ...files }; this.most = most; this.armed = armed; this.now = now;
    this.shown = null; this.parts = []; this.asked = [];
  }
  mark(text) { let h = 2166136261; for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0; return h.toString(16).padStart(8, '0'); }
  page(id) {
    if (id !== 'courses') return this.files[id.slice(8)] ?? null;
    return Object.entries(this.files).map(([k, t]) => {
      const said = (what) => new RegExp(`^# ${what} (.*)$`, 'm').exec(t)?.[1];
      const gates = t.split('\n').filter((l) => l && l[0] !== '#').length;
      return `course.${k}: ${gates} ${said('recorded') ?? 0} ${Number(said('best') ?? 0).toFixed(3)} ${this.mark(t)}\nname.${k}: ${said('name') ?? k}\n`;
    }).join('') + (this.now in this.files ? `now: ${this.now}\n` : '');
  }
  // SET_CONFIG's: null: not for the courses; '': done; else why not.
  set(request) {
    const show = /^show: (courses(?:\/[\w-]+)?|hud)(?: (\d+))?\s*$/.exec(request);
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
    if (!request.startsWith('courses:')) return null;
    const [first, ...rest] = request.split('\n');
    this.asked.push(first);
    this.shown = null;
    const m = /^courses: (?:save (new)|(save|delete) ([\w-]+) ([0-9a-f]+))$/.exec(first);
    if (!m) return 'the goggles do not know that request';
    if (this.armed) return 'not while the aircraft is armed';
    const id = m[3];
    if (id && !(id in this.files)) return 'that course is not on the goggles';
    if (id && this.mark(this.files[id]) !== m[4]) return 'it has changed on the goggles: read the list again';
    if (m[2] === 'delete') { delete this.files[id]; return ''; }
    const gates = (t) => t.split('\n').filter((l) => l && l[0] !== '#').join('\n');
    let body = rest.join('\n').replace(/^# best .*\n/m, '');
    if (!gates(body)) return 'no gates in it';
    const best = id && gates(this.files[id]) === gates(body) && /^# best .*\n/m.exec(this.files[id])?.[0];
    if (best) body = body.replace(/^(# recorded .*\n)/m, `$1${best}`);
    this.files[id ?? `course-${Math.max(0, ...Object.keys(this.files).map((k) => Number(k.split('-')[1]) || 0)) + 1}`] = body;
    return '';
  }
}
