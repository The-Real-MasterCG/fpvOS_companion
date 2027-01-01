// An fpvOS goggle's AR settings as kestrel-gnd serves them (ui/remote_config.cpp,
// hud/ar_settings.cpp), over the page's text it printed (fixtures/ar-page.txt:
// its ar_settings_test --text); or its Wi-Fi settings (id 'wifi'; hud/wifi_page.cpp,
// fixtures/wifi-page.txt: its wifi_page_test --text). One class with nothing of this file's around
// it: the browser check hands its source to the page's fake receiver.
export class ArGoggle {
  constructor(text, { most = 3800, refuse = null, id = 'ar' } = {}) {
    this.id = id; this.joining = 0;
    this.text = text; this.most = most; this.refuse = refuse;
    this.parts = []; this.shown = null; this.sets = []; this.shows = [];
  }
  // SET_CONFIG's: null: not the page's, for the HUD's settings; '': taken; else why not.
  set(request) {
    const m = /^show: (\w+)(?: (\d+))?\s*$/.exec(request);
    if (m) {
      this.shows.push(request.trim());
      if (m[1] === 'hud') { this.shown = null; return null; }
      const part = Number(m[2] ?? 1);
      if (m[1] !== this.id) return null;
      if (part === 1) {
        // joining takes it a while: under way for two readings, then there
        if (this.joining && !--this.joining) this.text = this.text.replace(/^again: .*\n/m, '').replace(/^facts.wifi: .*$/m, 'facts.wifi: State=Joined|Video and recordings=http://10.1.2.3');
        this.parts = [''];
        for (const line of this.text.split('\n').filter(Boolean)) {
          if (this.parts.at(-1) && this.parts.at(-1).length + line.length + 1 > this.most) this.parts.push('');
          this.parts[this.parts.length - 1] += `${line}\n`;
        }
      }
      if (!this.parts[part - 1]) return 'no such part of it';
      this.shown = `format: 1\npage: ${this.id} ${part} ${this.parts.length}\n${this.parts[part - 1]}`;
      return '';
    }
    const lines = request.split('\n').filter((l) => l && !l.startsWith('format:'));
    const ours = lines.filter((l) => this.text.includes(`item.${l.split(': ')[0]}: `));
    if (!ours.length) return null;
    this.sets.push(request);
    if (this.refuse) return this.refuse;
    this.shown = null;
    for (const l of ours) {
      const [key, value] = l.split(': ');
      if (key.endsWith('.learn')) {   // forgotten: its facts, and nothing left to learn again
        const quad = key.slice(0, -6);
        this.text = this.text.split('\n').filter((x) => !x.split(': ')[0].endsWith(key))
          .map((x) => (x.startsWith(`facts.${quad}: `) ? `facts.${quad}: Camera tilt=not learned yet|Lens width=not learned yet` : x)).join('\n');
        continue;
      }
      const said = (what) => this.text.split('\n').find((x) => x.startsWith(`${what}: `))?.split(': ')[1];
      const secret = this.text.includes(`item.${key}: `) && / secret$/.test(said(`item.${key}`));
      const def = said(`default.${key}`) ?? said(`default.${said(`as.${key}`)}`);
      this.text = this.text.split('\n').map((x) => (x.startsWith(`${key}: `) ? `${key}: ${value === 'default' ? def : secret ? 'set' : value}` : x)).join('\n');
      if (key === 'wifi_mode' && value === '2') {
        this.joining = 3;
        this.text = this.text.replace(/^facts.wifi: .*$/m, 'facts.wifi: State=Joining\nagain: 1');
      }
    }
    return '';
  }
}
