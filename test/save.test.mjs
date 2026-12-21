// Save in the desktop app (save.js, and the shim's `file` module): the app's
// window shows no download, so a click on Save looked like it did nothing
// (the file was in Downloads, unannounced). An app with `file` asks where
// with the system's Save dialog; one without still downloads, and the page
// says where that went; a browser downloads and says nothing more.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { resolveObjectURL } from 'node:buffer';
import { saveText } from '../save.js';

const SHIM = readFileSync(new URL('../desktop-shim.js', import.meta.url), 'utf8');

// A page: the links it clicked, each { name, href, attached (when clicked) }.
function page() {
  const clicked = [], body = [];
  return {
    clicked,
    body,
    doc: {
      body: { append: (a) => body.push(a) },
      createElement: (tag) => {
        assert.equal(tag, 'a');
        const a = { href: '', download: '', click: () => clicked.push({ name: a.download, href: a.href, attached: body.includes(a) }),
          remove: () => body.splice(body.indexOf(a), 1) };
        return a;
      },
    },
  };
}
const textAt = (href) => resolveObjectURL(href).text();
// (the link's URL is let go a minute later: not waited for here)
const noWait = (t) => t.mock.timers.enable({ apis: ['setTimeout'] });

test('an app with the file module asks where, and no download starts', async () => {
  const asked = [], p = page();
  const app = { modules: { file: 1 }, file: { saveText: async (name, text) => { asked.push({ name, text }); return 'C:\\Users\\gee\\Documents\\unit.log'; } } };
  assert.equal(await saveText('the log', 'unit.log', 'text/plain', { app, doc: p.doc }), 'Saved C:\\Users\\gee\\Documents\\unit.log');
  assert.deepEqual(asked, [{ name: 'unit.log', text: 'the log' }]);
  assert.equal(p.clicked.length, 0);
});

test('a cancelled Save dialog says nothing, and a file that could not be written is an error', async () => {
  const p = page();
  const app = (saveText_) => ({ modules: { file: 1 }, file: { saveText: saveText_ } });
  assert.equal(await saveText('x', 'a.csv', 'text/csv', { app: app(async () => null), doc: p.doc }), null);
  await assert.rejects(saveText('x', 'a.csv', 'text/csv', { app: app(async () => { throw new Error('D:\\a.csv: Access is denied.'); }), doc: p.doc }), /Access is denied/);
  assert.equal(p.clicked.length, 0);
});

test('an app without the file module downloads, and is told where the file went', async (t) => {
  noWait(t);
  const p = page();
  const said = await saveText('t,gx\n0,1\n', 'flight.gcsv', 'text/csv', { app: { modules: { serial: 1, ssh: 2 } }, doc: p.doc });
  assert.equal(said, 'Saved flight.gcsv in your Downloads folder');
  assert.equal(p.clicked.length, 1);
  assert.equal(p.clicked[0].name, 'flight.gcsv');
  // in the page when clicked, gone after, and its text still there to read
  assert.equal(p.clicked[0].attached, true);
  assert.equal(p.body.length, 0);
  assert.equal(await textAt(p.clicked[0].href), 't,gx\n0,1\n');
});

test('a browser downloads and says nothing: it shows the download itself', async (t) => {
  noWait(t);
  const p = page();
  assert.equal(await saveText('the log', 'unit.log', 'text/plain', { app: undefined, doc: p.doc }), '');
  assert.deepEqual(p.clicked.map((c) => c.name), ['unit.log']);
  assert.equal(await textAt(p.clicked[0].href), 'the log');
});

// The shim on a fake app: fpvosDesktop.file is the app's file_save command.
function loadShim(modules, invoke) {
  const ctx = {
    FPVOS_DESKTOP: { version: '1.2.9', os: 'windows', modules, usb: [], net: [], secrets: [] },
    __TAURI__: { core: { invoke, Channel: class { onmessage = null; } } },
    navigator: {},
    localStorage: { getItem: () => null, setItem: () => {} },
    document: { addEventListener: () => {} },
    location: { origin: 'https://gehee.github.io', pathname: '/fpvOS_companion/', href: 'https://gehee.github.io/fpvOS_companion/' },
    setTimeout, clearTimeout, setInterval: () => 0,
    EventTarget, Event, DOMException, URL, Uint8Array, ArrayBuffer, DataView, Promise, Map, Set, JSON, Object, Error,
  };
  ctx.window = ctx; ctx.globalThis = ctx; ctx.window.top = ctx; ctx.window.open = () => null;
  vm.runInNewContext(SHIM, ctx);
  return ctx;
}

test('the shim hands the name and the text to the app, and the page its answer', async () => {
  const calls = [];
  let answer = 'C:\\Users\\gee\\Downloads\\fpvos-flasher.log';
  const ctx = loadShim({ serial: 1, usb: 1, driver: 1, net: 1, ssh: 2, file: 1 }, async (cmd, args) => {
    if (cmd !== 'file_save') return [];   // the shim's own look at the serial ports
    calls.push({ cmd, args });
    if (answer instanceof Error) throw answer.message;   // the app rejects with a plain string
    return answer;
  });
  const p = page();
  assert.equal(await saveText('line 1\nline 2', 'fpvos-flasher.log', 'text/plain', { app: ctx.fpvosDesktop, doc: p.doc }), `Saved ${answer}`);
  // (the arguments are the shim's own objects: compared as JSON)
  assert.equal(JSON.stringify(calls), JSON.stringify([{ cmd: 'file_save', args: { name: 'fpvos-flasher.log', text: 'line 1\nline 2' } }]));
  answer = null;
  assert.equal(await saveText('x', 'a.log', 'text/plain', { app: ctx.fpvosDesktop, doc: p.doc }), null);
  answer = new Error('C:\\Windows\\a.log: Access is denied. (os error 5)');
  await assert.rejects(saveText('x', 'a.log', 'text/plain', { app: ctx.fpvosDesktop, doc: p.doc }), (e) => e instanceof Error && /Access is denied/.test(e.message));
  assert.equal(p.clicked.length, 0);
});

test('an app from before the file module is not asked for it', async (t) => {
  noWait(t);
  const calls = [];
  const ctx = loadShim({ serial: 1, usb: 1, driver: 1, net: 1, ssh: 2 }, async (cmd) => {
    if (cmd === 'serial_list') return [];
    calls.push(cmd);
    throw `${cmd} not allowed by ACL`;
  });
  const p = page();
  assert.equal(await saveText('x', 'a.log', 'text/plain', { app: ctx.fpvosDesktop, doc: p.doc }), 'Saved a.log in your Downloads folder');
  assert.deepEqual(calls, []);
  assert.equal(p.clicked.length, 1);
});
