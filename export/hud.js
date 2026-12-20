// The receiver's HUD renderer (export/hud/kestrel-hud-web.wasm, built from
// kestrel-gnd by export/wasm/build.sh) and the assets it draws with.
// Works in a page, a worker and Node (tests): load(fetchAsset) takes how to
// read a file of export/hud/.
//
// A sidecar's HUD states changed form twice, with nothing in them to say
// which: receivers before fpvOS 2026.12.alpha4 wrote one, alpha4 to alpha6
// another (a third figure a blade; from alpha6 the spots' content after it,
// which the same reader takes). export/hud/ is kestrel-gnd at alpha6's pin and
// draws the second; export/hud-legacy/ is the module this app shipped before
// (kestrel-gnd a2d6ecc0), with the fonts only it reads, and draws the first.
// start() is given a state of the recording (probe) and takes the module
// that reads it; the older one is fetched only when the newer one refuses.

const ASSET_ROOT = '/hud';
const LEGACY = '../hud-legacy';

export class Hud {
  static async load(fetchAsset, moduleUrl = null) {
    const { default: createHudModule } = await import(moduleUrl || new URL('./hud/kestrel-hud-web.js', import.meta.url).href);
    const wasm = await fetchAsset('kestrel-hud-web.wasm');
    const m = await createHudModule({ wasmBinary: wasm, print: () => {}, printErr: () => {} });
    const manifest = new TextDecoder().decode(await fetchAsset('MANIFEST')).split('\n').filter(Boolean);
    const hud = new Hud(m, manifest, fetchAsset);
    // the older module: its own files from export/hud-legacy/, the rest (the
    // wings, the Betaflight glyphs: the same bytes) from export/hud/
    if (!moduleUrl) hud.loadOlder = async () => {
      const own = new Set(new TextDecoder().decode(await fetchAsset(`${LEGACY}/MANIFEST`)).split('\n').filter(Boolean));
      return Hud.load((f) => fetchAsset(own.has(f) ? `${LEGACY}/${f}` : f), new URL('./hud-legacy/kestrel-hud-web.js', import.meta.url).href);
    };
    return hud;
  }
  constructor(m, manifest, fetchAsset) {
    this.m = m;
    this.manifest = manifest;
    this.fetchAsset = fetchAsset;
    this.loaded = new Set();
    this.open = m.cwrap('kx_open', 'number', ['number', 'number', 'string', 'string', 'number']);
    this.frameFn = m.cwrap('kx_frame', 'number', ['number']);
    this.sampleFn = m.cwrap('kx_sample', null,
      ['number', 'number', 'number', 'number', 'number', 'number', 'number', 'number', 'number', 'number', 'number']);
    this.noSample = m.cwrap('kx_no_sample', null, []);
    this.errorFn = m.cwrap('kx_error', 'string', []);
    this.pixelsFn = m.cwrap('kx_pixels', 'number', []);
    this.hadHudFn = m.cwrap('kx_had_hud', 'number', []);
    this.closeFn = m.cwrap('kx_close', null, []);
    this.grid = m._malloc(53 * 20 * 2);
    this.hudBuffer = m._malloc(16384);
    this.width = 0;
    this.height = 0;
    this.loadOlder = null;   // how to get the older module (null: there is none)
    this.older = null;       // it, once a recording needed it
    this.use = null;         // the module that draws this session, when not this one
  }
  // The files of a profile (WxH) and the shared glyph atlases, into the
  // module's file system, once.
  async fetchProfile(profile) {
    const FS = this.m.FS;
    const wanted = this.manifest.filter((f) => f.startsWith(`${profile}/`) || f.startsWith('menu-fonts/'));
    await Promise.all(wanted.filter((f) => !this.loaded.has(f)).map(async (f) => {
      const data = await this.fetchAsset(f);
      const dir = `${ASSET_ROOT}/${f.slice(0, f.lastIndexOf('/'))}`;
      FS.mkdirTree(dir);
      FS.writeFile(`${ASSET_ROOT}/${f}`, data);
      this.loaded.add(f);
    }));
  }
  // A session for width x height (1920x1080 or 1280x720), drawn as the
  // receiver draws it with its settings file's text (null: its defaults).
  // probe: an entry of the recording that has a HUD state (telemetry.js's
  // firstHud): the older module draws the session when this one refuses it
  // and that one does not.
  async start(width, height, { settings = null, vector = false, probe = null } = {}) {
    this.use = null;
    await this.startOwn(width, height, settings, vector);
    if (!probe?.state?.hud?.length || !this.loadOlder || this.reads(probe)) return;
    this.older = this.older || await this.loadOlder();
    await this.older.startOwn(width, height, settings, vector);
    if (this.older.reads(probe)) this.use = this.older;
  }
  // Whether this module draws the entry's HUD state; the session is as new after.
  reads(entry) {
    let ok = true;
    this.sample(entry);
    try { this.frame(entry.us); } catch { ok = false; }
    // the module knows a sample by its id, and every reader counts from one:
    // the probe is not left to be taken for the recording's own entry
    this.noSample();
    if (this.open(...this.opened)) throw new Error(this.errorFn());
    return ok;
  }
  async startOwn(width, height, settings, vector) {
    const profile = `${width}x${height}`;
    if (!this.manifest.some((f) => f.startsWith(`${profile}/`)))
      throw new Error('Export supports 720p and 1080p recordings');
    await this.fetchProfile(profile);
    let settingsPath = '-';
    if (settings) {
      settingsPath = '/settings.conf';
      this.m.FS.writeFile(settingsPath, settings);
    }
    this.noSample();   // none of the recording before
    this.opened = [width, height, `${ASSET_ROOT}/${profile}`, settingsPath, vector ? 1 : 0];
    if (this.open(...this.opened)) throw new Error(this.errorFn());
    this.width = width;
    this.height = height;
    this.sampleId = null;
  }
  // The telemetry entry for the next picture ({id, us, state}, null: none).
  sample(entry) {
    if (this.use) return this.use.sample(entry);
    if (!entry) { this.noSample(); return; }
    const { id, us, state } = entry;
    const m = this.m;
    if (state.hud.length > 16384) throw new Error('Invalid recorded HUD size');
    m.HEAPU8.set(state.hud, this.hudBuffer);
    m.HEAPU16.set(state.grid, this.grid >> 1);
    const value = (k) => state.values.get(k) ?? 0;
    const clock = state.text.has('clock') ? state.text.get('clock') : null;
    const clockPtr = clock === null ? 0 : m.stringToNewUTF8(clock);
    try {
      this.sampleFn(id, us, this.hudBuffer, state.hud.length, this.grid, value('osd.fresh') ? 1 : 0,
        value('motion.dx'), value('motion.dy'), value('motion.bank_rad'), Math.trunc(value('link.warning')), clockPtr);
    } finally {
      if (clockPtr) m._free(clockPtr);
    }
  }
  // Draws the overlay at us. Returns the RGBA pixels (a view into the
  // module's memory, valid until the next call) when they changed, else null.
  frame(us) {
    if (this.use) return this.use.frame(us);
    const r = this.frameFn(us);
    if (r < 0) throw new Error(this.errorFn());
    if (!r) return null;
    const p = this.pixelsFn();
    return new Uint8ClampedArray(this.m.HEAPU8.buffer, p, this.width * this.height * 4);
  }
  hadHud() { return this.use ? this.use.hadHud() : !!this.hadHudFn(); }
  close() { this.closeFn(); this.older?.close(); this.use = null; }
}
