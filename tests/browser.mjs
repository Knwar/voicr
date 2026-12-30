// Drives the built app in real Chrome. The "microphone" is the video's own sound, so a correct
// recording has its clicks at exactly the same times as the video.
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

// The parts share nothing, so they run at the same time in separate browsers.
const part = process.argv[2];
if (!part) {
  const codes = await Promise.all(['record', 'interface', 'playback', 'folder', 'prompter', 'projects', 'takes', 'face', 'camera'].map((p) => new Promise((ok) => {
    let text = '';
    const c = spawn(process.execPath, [new URL(import.meta.url).pathname, p]);
    c.stdout.on('data', (d) => (text += d)); c.stderr.on('data', (d) => (text += d));
    c.on('close', (code) => { console.log(`--- ${p}\n${text}`); ok(code); });
  })));
  process.exit(codes.some(Boolean) ? 1 : 0);
}
const port = { record: 4199, interface: 4198, playback: 4197, folder: 4196, prompter: 4195, projects: 4193, takes: 4192, face: 4191, camera: 4190 }[part] - 10 * Number(process.env.COPY ?? 0);
const out = new URL(`./out/${part}${process.env.COPY ?? ''}/`, import.meta.url).pathname;
rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
const CLICKS = [0.7, 1.9, 2.6, 4.1, 5.3, 6.2, 7.7, 8.5, 9.9, 11.1];
const RATE = 48000;
const pcm = new Int16Array(12 * RATE);
for (const c of CLICKS) for (let i = 0; i < 1400; i++) pcm[Math.round(c * RATE) + i] = 22000 * Math.sin((i * 2 * Math.PI * 1000) / RATE) * Math.exp(-i / 350);
writeFileSync(out + 'clicks.raw', Buffer.from(pcm.buffer));
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=12', '-f', 's16le', '-ar', '48000', '-ac', '1', '-i', out + 'clicks.raw', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-bf', '2', '-c:a', 'aac', '-shortest', out + 'demo.mp4']);
writeFileSync(out + 'demo.srt', `1
00:00:00,500 --> 00:00:03,000
Welcome back. Today we are making a tiny desk lamp.

2
00:00:03,600 --> 00:00:06,800
Start with the base, and keep the cable clear of the screws.

3
00:00:07,300 --> 00:00:08,300
This one line has far too many words to say in a single second.

4
00:00:08,400 --> 00:00:11,500
ਧੰਨਵਾਦ, ਅਗਲੀ ਵੀਡੀਓ ਵਿੱਚ ਮਿਲਾਂਗੇ।
`);

let failed = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info ? '  ' + info : ''}`); if (!ok) failed++; };
const onsets = (file) => {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-map', '0:a', '-f', 's16le', '-ac', '1', '-ar', '48000', '-'], { maxBuffer: 1e9 });
  const s = new Int16Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
  const found = [];
  for (let i = 0; i < s.length; i++) if (Math.abs(s[i]) > 3000) { found.push(i / 48000); i += 14400; }
  return found;
};
const compare = (name, file, want, limit) => {
  const got = onsets(file);
  const errs = want.map((w) => Math.min(...got.map((g) => Math.abs(g - w))) * 1000);
  check(name, got.length === want.length && Math.max(...errs) < limit, `${got.length}/${want.length} clicks, worst ${Math.max(...errs).toFixed(1)} ms`);
};

const server = await preview({ preview: { port, strictPort: true } });
const browser = await chromium.launch({ channel: 'chrome', args: [part === 'camera' ? '--use-fake-device-for-media-stream=fps=60' : '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
const context = await browser.newContext({ viewport: { width: 1440, height: 860 }, acceptDownloads: true, colorScheme: 'dark' });
await context.addInitScript(() => {
  delete window.showSaveFilePicker; delete window.showDirectoryPicker;
  // Notes when each click in the played-back voice will be heard, in video time.
  window.__heard = [];
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (when = 0, offset = 0) {
    const c = this.context, d = this.buffer.getChannelData(0), v = document.querySelector('.frame > video').currentTime;
    for (let i = Math.ceil(offset * c.sampleRate); i < d.length; i++) if (Math.abs(d[i]) > 0.09) {
      window.__heard.push(v + when - c.currentTime + i / c.sampleRate - offset + (c.outputLatency || c.baseLatency || 0));
      i += 0.3 * c.sampleRate;
    }
    return start.call(this, when, offset);
  };
  const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (c) => {
    if (!c.audio) return real(c);
    const ctx = (window.__ctx ??= new AudioContext());
    window.__src ??= ctx.createMediaElementSource(document.querySelector('.frame > video'));
    const d = (window.__mic = ctx.createMediaStreamDestination());
    window.__src.connect(d);
    return d.stream;
  };
});
context.setDefaultTimeout(8000);
const page = await context.newPage();
const problems = [];
page.on('pageerror', (e) => problems.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
page.on('framenavigated', (f) => { if (process.env.TRACE) console.log('     navigated', f.url()); });
page.on('crash', () => problems.push('page crashed'));
const external = [];
page.on('request', (r) => { if (!r.url().startsWith(`http://localhost:${port}/`) && !/^(blob|data):/.test(r.url())) external.push(r.url()); });
// Ticks exactly these outputs, exports them, and saves each download under the given name.
const save = async (wanted) => {
  const got = [];
  const take = (d) => got.push(d);
  page.on('download', take);
  if (!(await page.locator('dialog details').evaluate((d) => d.open))) await moreFormats();
  for (const l of await page.locator(':is(.exports, .usual) label').all()) { const b = l.locator('input'); if (await b.isEnabled()) await b.setChecked(Object.keys(wanted).includes(await l.locator('span').evaluate((e) => e.firstChild.textContent))); }
  await page.locator('dialog .primary').click();
  await page.waitForFunction(() => /files? saved|could not|stopped/.test(document.querySelector('dialog [role=status]').textContent), null, { timeout: 60000 });
  await page.waitForTimeout(300); page.off('download', take);
  const names = Object.values(wanted);
  check(`${names.length} exported`, got.length === names.length, await page.locator('dialog [role=status]').textContent());
  for (const [i, d] of got.entries()) await d.saveAs(out + names[i]);
};
const probe = (f, e) => execFileSync('ffprobe', ['-v', 'error', '-show_entries', e, '-of', 'csv=p=0', out + f]).toString().trim();
const shot = (n) => page.screenshot({ path: `${out}${n}.png` });
const set = (values) => page.evaluate((v) => { const k = 'voiceover-prompter-settings'; localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k) ?? '{}'), ...v })); }, values);
const recordLine = async (i) => {
  await page.locator('.lines li').nth(i).click();
  await page.locator('.selected').getByRole('button', { name: 'Record line' }).click();
  await page.waitForSelector('body[data-mode=recording]'); await page.waitForSelector('body[data-mode=edit]', { timeout: 20000 });
  await page.waitForFunction(() => document.querySelectorAll('.status.has').length === 1);
};
const menu = async (item, button = 'More') => { await page.getByRole('button', { name: button, exact: true }).click(); await page.getByRole('menuitem', { name: item }).click(); };
const moreFormats = () => page.getByText('More formats and sound options').click();
const choose = async (slot, file) => { const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.slots button').nth(slot).click()]); await fc.setFiles(file); };
const view = (v) => page.waitForSelector(`body[data-view=${v}]`);
const ready = () => page.waitForSelector('body[data-ready=yes]');

try {
  await page.goto('http://localhost:' + port + '/'); await ready(); await shot('1-empty');
  await set({ monitor: 100, countdown: 1 }); await page.reload(); await ready();
  if (part === 'projects') {
    // Work saved by the first version of the page: one voiceover and one script, under fixed names.
    await page.evaluate(() => new Promise((ok) => {
      const r = indexedDB.open('voiceover-prompter');
      r.onsuccess = () => {
        const tx = r.result.transaction('kv', 'readwrite'), s = tx.objectStore('kv');
        s.put({ captions: [{ id: 'a', start: 0, end: 2, text: 'An older line' }, { id: 'b', start: 2, end: 3, text: 'Not recorded' }], choices: { a: 't1' } }, 'project');
        s.put({ id: 't1', n: 1, start: 0, rate: 48000, pcm: new Float32Array(96000).fill(0.1) }, 'take:t1');
        s.put('[wave] An older script that has to survive the update.', 'prompter');
        tx.oncomplete = ok;
      };
    }));
    await page.reload(); await ready();
    check('earlier voiceover becomes a project', (await page.locator('.card small').allTextContents()).join().includes('1 of 2 lines recorded'));
    await page.getByRole('link', { name: 'Teleprompter' }).click(); await page.waitForSelector('.words');
    check('earlier script becomes a project', (await page.locator('.card b').nth(1).textContent()) === 'An older script that has to');
    await page.locator('.card .open').nth(1).click(); await view('teleprompter');
    check('its text is complete', (await page.locator('.tele-text').textContent()) === '[wave] An older script that has to survive the update.');
    await page.goBack(); await view('home');
    check('Back returns to the scripts', (await page.locator('.home h2').textContent()) === 'Teleprompter scripts');
    await page.getByRole('link', { name: 'Voiceover' }).click(); await page.waitForFunction(() => document.querySelector('.home h2').textContent === 'Voiceover projects' && document.querySelectorAll('.card').length === 2);
    await page.locator('.card .open').nth(1).click(); await view('voiceover');
    check('its recording is still there', (await page.locator('.status.has').count()) === 1);
    await page.getByRole('button', { name: 'Projects' }).click(); await view('home');
  }
  await page.locator('.open.new').click();
  if (part === 'projects') {
    check('nothing to create yet', await page.getByRole('button', { name: 'Create project' }).isDisabled());
    writeFileSync(out + 'broken.mp4', 'not a video'); await choose(0, out + 'broken.mp4');
    await page.waitForSelector('.toast.error');
    check('a broken video is refused at once', await page.getByRole('button', { name: 'Create project' }).isDisabled());
  }
  await choose(0, out + 'demo.mp4'); await page.waitForSelector('.slots img');
  await choose(1, out + 'demo.srt'); await page.waitForSelector('.peek');
  await shot('1-new');
  await page.getByRole('button', { name: 'Create project' }).click(); await view('voiceover');
  await page.waitForFunction(() => document.querySelector('.clock').textContent.includes('/ 00:12'));
  await page.waitForFunction(() => document.querySelectorAll('.lines li').length === 4);
  check('captions load', (await page.locator('.lines li').count()) === 4);
  check('fast line is flagged', (await page.locator('.lines li.is-fast').count()) === 1);

  if (part === 'projects') {
    await shot('2-editor');
    await page.getByLabel('Project name').fill('Desk lamp: part 1'); await page.keyboard.press('Enter');
    await recordLine(0);
    const address = page.url();
    await page.getByRole('button', { name: 'Projects' }).click(); await view('home'); await page.waitForFunction(() => document.querySelectorAll('.card').length === 3);
    const newest = page.locator('.card').nth(1);
    check('newest project comes first, with its new name', (await newest.locator('b').textContent()) === 'Desk lamp: part 1');
    check('card shows a frame, length and progress', (await newest.locator('img').evaluate((i) => i.naturalWidth)) === 480 && (await newest.locator('.badge').textContent()) === '00:12' && (await newest.locator('small').textContent()).includes('1 of 4 lines recorded'));
    check('a project without a video has an empty picture', (await page.locator('.card').nth(2).locator('.blank').count()) === 1);
    check('leaving frees the microphone', (await page.locator('.transport select[aria-label=Microphone]').first().inputValue()) === '');
    await shot('3-home');

    // A second project must not see or change the first one.
    await page.locator('.open.new').click(); await choose(0, out + 'demo.mp4'); await page.waitForSelector('.slots img');
    await page.getByRole('button', { name: 'Create project' }).click(); await view('voiceover');
    check('a new project starts empty', (await page.locator('.status').count()) === 0 && await page.getByRole('button', { name: 'Paste a script' }).isVisible());
    await page.goto(address); await page.waitForFunction(() => document.querySelectorAll('.status.has').length === 1);
    check('the first project is unchanged', (await page.locator('.lines li').count()) === 4 && (await page.locator('.clock').textContent()).includes('/ 00:12'));

    // An edit made right before leaving is kept, and so is a recording that is still running.
    await page.locator('.lines textarea').first().fill('Changed at the last second'); await page.goBack(); await page.waitForFunction(() => document.querySelectorAll('.status').length === 0);
    await page.goto(address); await page.waitForFunction(() => document.querySelectorAll('.lines textarea').length === 4);
    check('a last-second edit is saved', (await page.locator('.lines textarea').first().inputValue()) === 'Changed at the last second');
    await page.locator('h1').evaluate(() => document.activeElement.blur()); await page.keyboard.press('r');
    await page.waitForSelector('body[data-mode=recording]'); await page.waitForTimeout(3800); await page.goBack(); await page.waitForFunction(() => document.body.dataset.mode === 'edit' && document.querySelectorAll('.status').length === 0);
    await page.goto(address); await page.waitForFunction(() => document.querySelectorAll('.lines textarea').length === 4);
    await page.locator('.lines li').first().click();
    check('going back while recording keeps the take', (await page.locator('.selected .take').count()) === 2, `${await page.locator('.selected .take').count()} takes`);

    const other = await context.newPage(); await other.goto(address); await other.waitForSelector('.toast.error');
    check('a second tab cannot open the same project', (await other.locator('.toast.error').textContent()).includes('already open') && await other.locator('.home').isVisible());
    await other.waitForSelector('.card img'); await other.locator('.card .menu-button').first().click(); await other.getByRole('menuitem', { name: 'Delete' }).click(); await other.getByRole('button', { name: 'Delete project' }).click();
    const cards = await other.locator('.card').count(); check('or delete it while it is open', cards === 4, `${cards} cards`); await other.close();

    await menu('Record my camera too'); await page.waitForSelector('select[aria-label=Camera]:visible'); check('camera is one click away', true);
    await page.getByRole('button', { name: 'Settings', exact: true }).click(); await shot('4-settings');
    check('settings start with the basics', (await page.locator('.settings .field:visible').count()) === 3);
    await page.getByText('All settings', { exact: true }).click(); check('all settings are one click away', (await page.locator('.settings .all > details:visible').count()) === 10);
    await page.getByRole('button', { name: 'Projects' }).click(); await view('home');
    await page.waitForFunction(() => document.querySelectorAll('.card').length === 4);
    const rename = page.locator('.card').nth(1); await rename.locator('.menu-button').click(); await page.getByRole('menuitem', { name: 'Rename' }).click();
    await page.locator('dialog input').fill('Lamp'); await page.keyboard.press('Enter'); await page.waitForFunction(() => document.querySelectorAll('.card b')[1].textContent === 'Lamp'); check('rename from the start screen', true);
    await rename.locator('.menu-button').click(); await page.getByRole('menuitem', { name: 'Delete' }).click(); await page.getByRole('button', { name: 'Delete project' }).click();
    await page.waitForFunction(() => document.querySelectorAll('.card').length === 3);
    const keys = await page.evaluate((id) => new Promise((ok) => { const r = indexedDB.open('voiceover-prompter'); r.onsuccess = () => { const q = r.result.transaction('kv').objectStore('kv').getAllKeys(); q.onsuccess = () => ok(q.result.filter((k) => k.includes(id) || k === 'prompter' || k === 'project')); }; }), address.split('#')[1]);
    check('delete leaves nothing behind', keys.length === 0, keys.join());
    await page.goto(address); await page.waitForSelector('.toast.error'); check('an old address leads home', await page.locator('.home').isVisible());

    // Both files dropped on the start screen at once.
    const files = [['demo.mp4', 'video/mp4'], ['demo.srt', '']].map(([n, type]) => ({ n, type, data: readFileSync(out + n).toString('base64') }));
    await page.evaluate((list) => { const d = new DataTransfer(); for (const f of list) d.items.add(new File([Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))], f.n, { type: f.type })); window.dispatchEvent(new DragEvent('drop', { dataTransfer: d, cancelable: true })); }, files);
    await page.waitForSelector('.slots img'); await page.waitForSelector('.peek'); check('dropping files starts a project', await page.getByRole('button', { name: 'Create project' }).isEnabled());
    await page.keyboard.press('Escape');
    // An earlier project with its video moves over whole, and gets its picture.
    await page.evaluate((f) => new Promise((ok) => { const r = indexedDB.open('voiceover-prompter'); r.onsuccess = () => { const tx = r.result.transaction('kv', 'readwrite'); tx.objectStore('kv').put(new File([Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))], 'older.mp4', { type: f.type }), 'video'); tx.oncomplete = ok; }; }), files[0]);
    await page.reload(); await ready(); const older = page.locator('.card', { hasText: 'older' }); await older.locator('img').waitFor(); await older.locator('.open').click(); await view('voiceover');
    check('an earlier video gets its length', (await page.evaluate(() => document.querySelectorAll('.badge').length)) === 2);
    await page.keyboard.press('Space'); await page.waitForFunction(() => document.querySelector('.frame > video').currentTime > 0.5);
    check('an earlier video moves over and plays', (await page.locator('.clock').textContent()).includes('/ 00:12') && (await page.locator('.frame > video').evaluate((v) => v.videoWidth)) === 1280, await page.locator('.clock').textContent());
    await page.goBack(); await view('home');
    await page.setViewportSize({ width: 420, height: 800 }); await shot('5-narrow');
    check('fits a narrow window', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  } else if (part === 'prompter') {
    const state = () => page.evaluate(() => { const s = document.querySelector('.tele-scroll'), r = s.getBoundingClientRect(), d = s.querySelector('span:not(.done)'); return { done: s.querySelectorAll('.done').length, top: s.scrollTop, at: d ? (d.getBoundingClientRect().top - r.top) / r.height : null, text: document.querySelector('output.tele-state').textContent }; });
    const hear = (t, final = false) => page.evaluate(([x, f]) => window.__hear(x, f), [t, final]);
    await page.evaluate(() => {
      // Stands in for Chrome's recogniser, so this part needs no download. tests/voice.mjs uses the real one.
      const P = SpeechRecognition.prototype, res = [];
      window.__local = [];
      P.start = function (t) { window.__local.push([this.processLocally, t?.kind]); window.__r = this; res.length = 0; };
      P.abort = function () { this.dispatchEvent(new Event('end')); };
      SpeechRecognition.install = async () => true;
      window.__hear = (x, f) => { if (res.length && !res.at(-1).isFinal) res.pop(); res.push({ isFinal: f, 0: { transcript: x } }); const e = new Event('result'); e.results = res; window.__r.dispatchEvent(e); };
    });
    await page.getByRole('button', { name: 'Projects' }).click(); await view('home');
    await page.getByRole('link', { name: 'Teleprompter' }).click(); await page.getByRole('button', { name: 'New script' }).click();
    const lines = Array.from({ length: 24 }, (_, i) => `This is part ${i} of the script, where the ${['lamp', 'cable', 'bulb', 'screw', 'table', 'window'][i % 6]} meets number ${i * 7 + 100} on the list.`);
    await page.locator('dialog textarea').fill('[smile]\n' + lines.join('\n'));
    await shot('1-script'); await page.getByRole('button', { name: 'Use this script' }).click(); await view('teleprompter');
    check('script shows', (await page.locator('.tele-text p').count()) === 25);
    await page.keyboard.press('Space');
    await page.getByRole('button', { name: 'Turn on' }).click();
    await page.waitForFunction(() => window.__local.length === 1);
    check('speech is recognised on this computer only', await page.evaluate(() => window.__local.every(([l, k]) => l === true && k === 'audio')));
    await hear('this is part'); await page.waitForTimeout(400);
    check('follows the words', (await state()).done === 3);
    await page.waitForTimeout(1200); check('waits in silence', (await state()).done === 3);
    await hear(lines.slice(0, 5).join(' '), true); await page.waitForTimeout(1800);
    let s = await state(); await shot('2-following');
    check('keeps up over several lines', s.done === 80, `${s.done} words`);
    check('reading line stays put', Math.abs(s.at - 0.3) < 0.12, s.at.toFixed(2));
    const before = s;
    await page.locator('.tele-scroll').hover(); await page.mouse.wheel(0, -260); await page.waitForTimeout(1500);
    s = await state(); check('mouse wheel goes back and stays', s.done < before.done - 10 && s.top < before.top - 150, `${before.done} to ${s.done}`);
    const line = s.done / 16;
    await hear(lines[line], true); await page.waitForTimeout(900);
    s = await state(); check('follows on from there', s.done === (line + 1) * 16, `${s.done}`);
    await hear(lines[0], true); await page.waitForTimeout(900);
    check('reading an earlier line again goes back to it', (await state()).done === 16);
    await page.locator('.tele-text span', { hasText: 'table' }).first().click(); await page.waitForTimeout(700);
    check('clicking a word moves there', (await state()).done === 4 * 16 + 9, `${(await state()).done}`);
    await page.keyboard.press('ArrowUp'); await page.waitForTimeout(300); check('arrow keys move a line', (await state()).done < 77);
    await page.keyboard.press('Space'); await hear(lines[9]); await page.waitForTimeout(300);
    check('pause stops following', (await state()).done < 77);

    await page.getByRole('button', { name: 'Back to top' }).click();
    await page.getByRole('button', { name: 'Options' }).click(); await page.locator('.tele select').first().selectOption('steady'); await page.locator('.tele input[type=range]').fill('240');
    await page.evaluate(() => document.activeElement.blur()); await page.keyboard.press('Space');
    await page.waitForFunction(() => document.querySelector('output.tele-state').textContent === 'Moving');
    const a = await state(), t0 = Date.now(); await page.waitForTimeout(3000); const b = await state(), rate = (b.done - a.done) / ((Date.now() - t0) / 60000);
    check('steady speed is right', Math.abs(rate - 240) < 30, `${rate.toFixed(0)} wpm`);
    await page.keyboard.press('Space');
    // The fake microphone carries the video's sound, which is silent here, then a tone.
    await page.locator('.tele select').first().selectOption('speaking'); await page.evaluate(() => document.activeElement.blur()); await page.keyboard.press('Space');
    await page.waitForFunction(() => document.querySelector('output.tele-state').textContent === 'Listening', null, { timeout: 8000 });
    const q = await state(); await page.waitForTimeout(1000); check('holds while nobody speaks', (await state()).done === q.done);
    await page.evaluate(() => { const o = (window.__tone = window.__ctx.createOscillator()); o.connect(window.__mic); o.start(); }); await page.waitForTimeout(3000);
    check('moves on sound', (await state()).done > q.done + 1); await page.evaluate(() => window.__tone.stop());
    await page.keyboard.press('Space');
    await page.keyboard.press('f'); await page.waitForTimeout(400); await shot('3-reading'); await page.keyboard.press('Escape');

    const [w] = await Promise.all([context.waitForEvent('page'), page.getByRole('button', { name: 'Float script' }).click()]);
    await page.waitForTimeout(600); await w.screenshot({ path: out + '4-float.png' }).catch(() => {});
    check('script floats', (await w.locator('.tele-text p').count()) === 25 && await w.getByRole('button', { name: 'Start' }).isVisible());
    check('its button never covers the script', await w.evaluate(() => { const a = document.querySelector('.tele-scroll').getBoundingClientRect(), b = document.querySelector('.tele-mini').getBoundingClientRect(); return a.height > 60 && b.height > 20 && a.bottom <= b.top + 0.5 && b.bottom <= innerHeight + 0.5; }));
    const look = () => w.evaluate(() => { const g = document.querySelector('.tele-guide').getBoundingClientRect(), all = [...document.querySelectorAll('.tele-text span')], mid = (s) => { const r = s.getBoundingClientRect(); return (r.top + r.bottom) / 2; }; return { size: parseFloat(getComputedStyle(document.querySelector('.tele-text')).fontSize), off: Math.min(...all.map((s) => Math.abs(mid(s) - g.top))), done: document.querySelectorAll('.tele-text .done').length }; });
    const usual = await look();
    for (let i = 0; i < 4; i++) await w.getByRole('button', { name: 'Larger text' }).click(); await page.waitForTimeout(900); const bigger = await look();
    await w.getByRole('button', { name: 'Smaller text' }).click(); await page.waitForTimeout(900); const smaller = await look();
    check('text size changes from the floating window, and the place is kept', bigger.size === usual.size + 8 && smaller.size === usual.size + 6 && smaller.done === usual.done && bigger.off < 40, JSON.stringify([usual, bigger, smaller]));
    const y0 = await w.evaluate(() => document.querySelector('.tele-scroll').scrollTop); await w.mouse.move(120, 120); await w.mouse.wheel(0, 200); await page.waitForTimeout(1200);
    check('wheel works in the floating window', (await w.evaluate(() => document.querySelector('.tele-scroll').scrollTop)) > y0 + 80, `from ${y0}`);
    await page.getByRole('button', { name: 'Bring it back' }).click(); await page.waitForTimeout(500);
    check('script comes back', (await page.locator('.tele-text p').count()) === 25);
    await page.getByRole('button', { name: 'Edit script' }).click(); await page.getByRole('button', { name: 'Use this script' }).click(); await page.keyboard.press('Space'); await page.waitForTimeout(200);
    check('Space starts after editing', (await page.locator('dialog[open]').count()) === 0 && await page.locator('.tele .transport .primary', { hasText: /Cancel|Pause/ }).isVisible());
    await page.getByRole('button', { name: 'Edit script' }).click(); await page.locator('dialog textarea').fill('A shorter script now.'); await page.getByRole('button', { name: 'Use this script' }).click();
    await page.getByRole('button', { name: 'Projects' }).click(); await view('home'); await page.waitForSelector('.words'); await shot('5-scripts');
    check('card shows the script', (await page.locator('.words').textContent()) === 'A shorter script now.' && (await page.locator('.card b').nth(1).textContent()) === 'A shorter script now.');
    await page.locator('.card .open').nth(1).click(); await view('teleprompter');
    check('script opens again', (await page.locator('.tele-text span').count()) === 4);
    await page.reload(); await ready(); check('and after a reload', (await page.locator('.tele-text span').count()) === 4);
  } else if (part === 'record') {
  await menu('Record my camera too');
  await page.waitForFunction(() => !document.querySelector('.bubble').hidden);
  await page.keyboard.press('r');
  await page.waitForSelector('body[data-mode=countdown]'); await page.waitForTimeout(300); await shot('2-countdown');
  await page.waitForSelector('body[data-mode=recording]'); await page.waitForTimeout(4800); await shot('3-recording');
  await page.waitForSelector('body[data-mode=edit]', { timeout: 20000 });
  await page.waitForFunction(() => document.querySelectorAll('.status.has').length === 4);
  check('full pass covers all lines', true);
  await shot('4-recorded');

  await page.waitForSelector('dialog[open]');
  check('export opens after a full recording', (await page.locator('dialog h2').textContent()).startsWith('Take 1 saved')); await shot('5-export');
  await moreFormats(); await page.locator('dialog input[type=range]').nth(1).fill('0');
  await save({ 'Voice (WAV)': 'pass.wav', 'Voice (M4A)': 'voice.m4a', 'Voice and original sound (WAV)': 'mix.wav', 'One WAV per line (ZIP)': 'lines.zip', 'Camera recordings': 'camera.mp4', 'Script (TXT)': 'script.txt' });
  compare('full pass is in sync', out + 'pass.wav', CLICKS, 45);
  compare('M4A is in sync', out + 'voice.m4a', CLICKS, 50);
  check('WAV is 24-bit 48 kHz', probe('pass.wav', 'stream=codec_name,sample_rate') === 'pcm_s24le,48000', probe('pass.wav', 'stream=codec_name,sample_rate'));
  const cam = probe('camera.mp4', 'stream=codec_name,codec_tag_string,duration').replace('\n', ' | ');
  check('camera file is a standard, full-length MP4', /h264,avc1,1[12]\./.test(cam) && /aac/.test(cam), cam);
  execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-i', out + 'camera.mp4', '-f', 'null', '-']);
  compare('camera file sound is intact', out + 'camera.mp4', CLICKS, 400);
  check('M4A is sound only', probe('voice.m4a', 'stream=codec_type') === 'audio');
  const names = execFileSync('unzip', ['-Z1', out + 'lines.zip']).toString().trim().split('\n');
  execFileSync('unzip', ['-tq', out + 'lines.zip']);
  check('ZIP holds one file per line', names.length === 4 && names[0] === '001-Welcome-back-Today-we-are-making-a-tiny.wav', names[0]);
  const takeKind = await page.evaluate(() => new Promise((ok) => { const r = indexedDB.open('voiceover-prompter'); r.onsuccess = () => { const q = r.result.transaction('kv').objectStore('kv').getAll(IDBKeyRange.bound('take:', 'take;')); q.onsuccess = () => { const p = q.result[0].pcm; ok([p.constructor.name, p.some((v) => v && !Number.isInteger(v * 32768))]); }; }; }));
  check('takes are kept in full 32-bit float', takeKind[0] === 'Float32Array' && takeKind[1]);
  await page.locator('dialog select').nth(0).selectOption('32f');
  await save({ 'Voice (WAV)': 'float.wav' });
  check('32-bit float WAV', probe('float.wav', 'stream=codec_name') === 'pcm_f32le');
  await page.getByRole('button', { name: 'Close', exact: true }).last().click();

  // Retake line 2 only; it must land in the same place and leave its neighbours alone.
  await page.locator('.lines li').nth(1).click();
  await page.locator('.selected').getByRole('button', { name: 'Record another take' }).click();
  await page.waitForSelector('body[data-mode=recording]'); await page.waitForSelector('body[data-mode=edit]', { timeout: 20000 });
  await page.waitForFunction(() => [...document.querySelectorAll('.status')].map((s) => s.textContent).join() === 'Take 1,Take 2,Take 1,Take 1');
  check('retake replaces only its own line', true);
  check('a retake does not open export', (await page.locator('dialog[open]').count()) === 0);
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await save({ 'Voice (WAV)': 'retake.wav', 'Captions (SRT)': 'out.srt', 'Video with voice only (MP4)': 'cam.mp4' });
  compare('retake is in sync', out + 'retake.wav', CLICKS, 45);
  compare('MP4 with camera is in sync', out + 'cam.mp4', CLICKS, 50);
  check('SRT export', readFileSync(out + 'out.srt', 'utf8').trim() === readFileSync(out + 'demo.srt', 'utf8').trim());
  await page.locator('.options input[type=checkbox]').uncheck();
  await save({ 'Video with voice only (MP4)': 'copy.mp4' });
  compare('MP4 without camera is in sync', out + 'copy.mp4', CLICKS, 50);
  await page.locator('dialog input[type=range]').nth(1).fill('100');
  await page.locator('dialog input[type=range]').nth(0).fill('0');
  await save({ 'Video with voiceover (MP4)': 'original.mp4', 'Voice and original sound (WAV)': 'originalmix.wav' });
  compare('original sound passes through', out + 'original.mp4', CLICKS, 25);
  compare('original sound is in the WAV mix', out + 'originalmix.wav', CLICKS, 25);
  await page.keyboard.press('Escape');
  for (const f of ['cam.mp4', 'copy.mp4']) console.log('    ', f, execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,width,height,nb_frames,duration', '-of', 'csv=p=0', out + f]).toString().trim().replace('\n', ' | '));
  const md5 = (f) => execFileSync('ffmpeg', ['-v', 'error', '-i', f, '-map', '0:v', '-f', 'md5', '-']).toString();
  check('picture is untouched without camera', md5(out + 'demo.mp4') === md5(out + 'copy.mp4'));
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', '5', '-i', out + 'cam.mp4', '-frames:v', '1', out + '6-exported-frame.png']);

  } else if (part === 'folder') {
  // The system windows cannot be driven by a test, so they hand back real file handles in private browser storage.
  await page.evaluate(() => {
    window.showDirectoryPicker = () => navigator.storage.getDirectory();
    window.showSaveFilePicker = async (o) => (await navigator.storage.getDirectory()).getFileHandle('single-' + o.suggestedName, { create: true });
  });
  await recordLine(0);
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const run = async () => { await page.locator('dialog .primary').click(); await page.waitForFunction(() => /files? saved|could not/.test(document.querySelector('dialog [role=status]').textContent), null, { timeout: 60000 }); };
  const files = () => page.evaluate(async () => { const r = {}; for await (const [n, f] of (await navigator.storage.getDirectory()).entries()) r[n] = (await f.getFile()).size; return r; });
  const fetchFile = async (n) => Buffer.from(await page.evaluate(async (n) => { const f = await (await (await navigator.storage.getDirectory()).getFileHandle(n)).getFile(); return new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.readAsDataURL(f); }); }, n), 'base64');
  await run();
  const once = await files();
  check('folder export writes both files', Object.keys(once).sort().join() === 'demo-voice.wav,demo-voiceover.mp4', Object.keys(once).join());
  writeFileSync(out + 'folder.mp4', await fetchFile('demo-voiceover.mp4'));
  check('MP4 written to a folder is complete', probe('folder.mp4', 'stream=nb_frames').startsWith('360'), probe('folder.mp4', 'stream=codec_name,nb_frames').replace('\n', ' | '));
  await run();
  const twice = await files();
  check('existing files are never overwritten', !!twice['demo-voice-2.wav'] && !!twice['demo-voiceover-2.mp4'] && twice['demo-voice.wav'] === once['demo-voice.wav'] && twice['demo-voice-2.wav'] === once['demo-voice.wav']);
  await page.locator('.usual label', { hasText: 'Voice (WAV)' }).locator('input').uncheck();
  await run();
  check('single file export works', (await files())['single-demo-voiceover.mp4'] === once['demo-voiceover.mp4']);
  } else if (part === 'takes') {
  await recordLine(1);
  const row = (n, where = '.lines') => page.locator(`${where} .take[aria-label="Take ${n}"]`);
  const names = (where) => page.locator(`${where} .take`).evaluateAll((r) => r.map((x) => x.getAttribute('aria-label')).join());
  // Copies the recorded take. Each copy is silent except for one tone, so it is clear which one is playing.
  const add = async (list, line) => {
    await page.waitForTimeout(700);
    await page.evaluate(([list, line]) => new Promise((ok) => {
      const r = indexedDB.open('voiceover-prompter');
      r.onsuccess = () => {
        const s = r.result.transaction('kv', 'readwrite').objectStore('kv'), range = IDBKeyRange.bound('take:', 'take;');
        s.getAll(range).onsuccess = (a) => { s.getAllKeys(range).onsuccess = (k) => {
          const old = a.target.result.find((t) => t.n === 1), key = k.target.result[0].split(':').slice(0, 2).join(':');
          for (const [n, at] of list) {
            const pcm = new Float32Array(old.pcm.length), from = Math.round((at - old.start) * old.rate);
            for (let i = 0; i < 4000; i++) pcm[from + i] = 0.5 * Math.sin(i / 5);
            s.put({ ...old, id: 'x' + n, n, pcm, lineId: line ? old.lineId : undefined }, `${key}:x${n}`);
          }
          s.transaction.oncomplete = ok;
        }; };
      };
    }), [list, line]);
    await page.reload(); await ready(); await page.locator('.lines li').nth(1).click();
  };
  const heard = async () => { await page.waitForFunction(() => document.querySelector('.frame > video').paused && !document.querySelector('.playing'), null, { timeout: 15000 }); return page.evaluate(() => { const h = window.__heard; window.__heard = []; return [...new Set(h.map((x) => Math.round(x * 20) / 20))]; }); }; // a sound can be scheduled again after a seek
  const near = (h, t) => h.length > 0 && h.every((x) => Math.abs(x - t) < 0.12);
  await add([[2, 4.6], [3, 5]], true);
  check('three takes are all shown', (await names('.lines')) === 'Take 1,Take 2,Take 3' && (await page.locator('.all-takes').count()) === 0);
  await page.evaluate(() => { window.__heard = []; });
  await row(2).getByRole('button', { name: 'Play take 2' }).click(); await page.waitForTimeout(900);
  check('playing marks the row and moves along', (await row(2).getAttribute('class')).includes('playing') && parseFloat(await row(2).locator('.wave').evaluate((w) => w.style.getPropertyValue('--played'))) > 5);
  await shot('1-playing');
  let h = await heard();
  check('only that take is heard', near(h, 4.6), h.map((x) => x.toFixed(2)).join());
  check('listening does not choose it', (await page.locator('.selected .status').textContent()) === 'Take 1' && await row(1).getByText('In use').isVisible());
  const stopped = await page.locator('.frame > video').evaluate((v) => v.currentTime); check('it stops at the end of the line', stopped > 6.8 && stopped < 7.4, stopped.toFixed(2));
  await row(3).getByRole('button', { name: 'Play take 3' }).click(); await page.waitForTimeout(400); await row(3).getByRole('button', { name: 'Stop take 3' }).click(); await heard();
  check('stop works', (await page.locator('.playing').count()) === 0);
  await row(2).getByRole('button', { name: 'Use take 2' }).click();
  check('Use chooses without playing', (await page.locator('.selected .status').textContent()) === 'Take 2' && await page.locator('.frame > video').evaluate((v) => v.paused));
  await page.getByRole('button', { name: 'Undo', exact: true }).first().click(); check('undo brings the choice back', (await page.locator('.selected .status').textContent()) === 'Take 1');

  await row(1).getByRole('button', { name: 'Delete take 1' }).click(); await shot('2-asking');
  check('delete asks first', (await page.locator('.asking').textContent()).includes('this line will be silent') && (await page.locator('.asking button').first().evaluate((b) => b === document.activeElement)));
  await page.keyboard.press('Escape'); check('Escape keeps it', (await names('.lines')) === 'Take 1,Take 2,Take 3');
  await row(3).getByRole('button', { name: 'Delete take 3' }).click(); await page.locator('.asking').getByRole('button', { name: 'Delete' }).click();
  check('delete removes only that take', (await names('.lines')) === 'Take 1,Take 2');

  // Fifty takes, one of which is a long recording that covers other lines too.
  await add(Array.from({ length: 48 }, (_, i) => [i + 3, 4 + (i % 5) / 4]), true); await add([[51, 5]], false);
  check('many takes still use three places', (await names('.lines')) === 'Take 1,Take 51' && (await page.locator('.all-takes').textContent()) === 'Show all 51 takes');
  await shot('3-many');
  await page.locator('.all-takes').click(); await page.waitForSelector('dialog[open]'); await shot('4-all');
  check('the pop-up lists them all, newest first', (await names('dialog')).startsWith('Take 51,Take 50,') && (await page.locator('dialog .take').count()) === 51);
  check('its buttons stay in view', await page.getByRole('button', { name: 'Done' }).isVisible() && await page.locator('dialog').evaluate((d) => d.scrollHeight <= d.clientHeight + 1));
  for (const n of [50, 48]) await row(n, 'dialog').getByRole('button', { name: `Star take ${n}` }).click();
  await page.getByRole('button', { name: 'Starred (2)' }).click(); check('starred ones can be shown alone', (await names('dialog')) === 'Take 50,Take 48');
  await page.evaluate(() => { window.__heard = []; });
  await page.getByRole('button', { name: 'Play all in turn' }).click(); await page.waitForFunction(() => document.querySelector('dialog .playing')?.getAttribute('aria-label') === 'Take 48', null, { timeout: 12000 });
  h = await heard(); check('plays them one after another', h.length === 2 && near(h.slice(0, 1), 4.5) && near(h.slice(1), 4), h.map((x) => x.toFixed(2)).join());
  await row(48, 'dialog').getByRole('button', { name: 'Use take 48' }).click(); check('choosing keeps the pop-up open', (await page.locator('dialog[open]').count()) === 1 && (await page.locator('.selected .status').textContent()) === 'Take 48');
  await page.getByRole('button', { name: 'Done' }).click();
  // Another line uses the long recording, so cleaning up here must not touch it.
  await page.locator('.lines li').nth(0).click(); await row(51).getByRole('button', { name: 'Use take 51' }).click();
  await page.locator('.lines li').nth(1).click(); await page.locator('.all-takes').click();
  await page.getByRole('button', { name: 'Delete the rest' }).click(); const last = page.locator('dialog').last(); await shot('5-rest');
  check('says how many go and what stays', (await last.textContent()).includes('Delete 48 takes?') && (await last.textContent()).includes('1 take that other lines use'));
  await last.getByRole('button', { name: 'Delete 48' }).click(); await page.waitForFunction(() => document.querySelectorAll('dialog .take').length === 3);
  check('keeps the used, starred and shared ones', (await names('dialog')) === 'Take 51,Take 50,Take 48');
  await page.keyboard.press('Escape'); await page.waitForTimeout(700); await page.reload(); await ready(); await page.locator('.lines li').nth(1).click();
  check('takes, choice and stars are saved', (await names('.lines')) === 'Take 48,Take 50,Take 51' && (await page.locator('.selected .status').textContent()) === 'Take 48');
  await page.getByRole('button', { name: 'Settings', exact: true }).click(); await page.getByRole('button', { name: 'Daylight' }).click(); await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await set({ uiSize: 24, panelWidth: 300 }); await page.reload(); await ready(); await page.locator('.lines li').nth(1).click(); await shot('6-large');
  check('rows fit a narrow panel with large text', await page.locator('.panel-body').first().evaluate((p) => p.scrollWidth <= p.clientWidth + 1));
  } else if (part === 'face') {
  await recordLine(0); await page.waitForTimeout(700);
  // Two camera clips in plain colours: red and white halves, then a squarer one that turns from green to blue after 1.5 s.
  const clip = (name, inputs, filter) => { execFileSync('ffmpeg', ['-v', 'error', '-y', ...inputs.flatMap((i) => ['-f', 'lavfi', '-i', i]), '-filter_complex', filter, '-r', '30', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', out + name]); return readFileSync(out + name).toString('base64'); };
  const one = clip('one.mp4', ['color=red:s=160x180:d=3.4:r=30', 'color=white:s=160x180:d=3.4:r=30'], '[0][1]hstack');
  const two = clip('two.mp4', ['color=green:s=240x180:d=1.5:r=30', 'color=blue:s=240x180:d=2.4:r=30'], '[0][1]concat');
  await page.evaluate(([one, two]) => new Promise((ok) => {
    const film = (b) => new Blob([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))], { type: 'video/mp4' });
    const r = indexedDB.open('voiceover-prompter');
    r.onsuccess = () => {
      const tx = r.result.transaction('kv', 'readwrite'), s = tx.objectStore('kv');
      s.getAllKeys(IDBKeyRange.bound('take:', 'take;')).onsuccess = (k) => {
        const [, project] = k.target.result[0].split(':'), key = `data:${project}`;
        s.delete(k.target.result[0]);
        s.get(key).onsuccess = (d) => {
          const data = d.target.result, ids = data.captions.map((c) => c.id);
          const put = (n, line, start, secs, at, more) => {
            const pcm = new Float32Array(secs * 48000);
            for (let i = 0; i < 4000; i++) pcm[(at - start) * 48000 + i] = 0.5 * Math.sin(i / 5);
            s.put({ id: 'f' + n, n, lineId: ids[line], start, rate: 48000, pcm, ...more }, `take:${project}:f${n}`);
          };
          put(1, 0, 0, 3.5, 1, { cam: film(one), camStart: 0.1 }); put(2, 1, 3, 4, 4, { cam: film(two), camStart: 3.1 }); put(3, 2, 7, 1.5, 8, {});
          s.put({ ...data, choices: { [ids[0]]: 'f1', [ids[1]]: 'f2', [ids[2]]: 'f3' } }, key);
        };
      };
      tx.oncomplete = ok;
    };
  }), [one, two]);
  await page.reload(); await ready();
  const colour = ([r, g, b]) => (r + g + b < 60 ? 'black' : Math.min(r, g, b) > 200 ? 'white' : r > 150 ? 'red' : b > 150 ? 'blue' : g > 80 ? 'green' : [r, g, b].join('/'));
  const picture = async (i) => {
    await page.locator('.lines li').nth(i).click({ position: { x: 4, y: 4 } }); await page.waitForSelector('.selected .face img[src]');
    return colour(await page.locator('.selected .face img').evaluate(async (m) => { await m.decode(); const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = m.naturalWidth; c.height = m.naturalHeight; g.drawImage(m, 0, 0); return [...g.getImageData(20, 20, 1, 1).data]; }));
  };
  const pictures = [await picture(0), await picture(1)];
  check('each take shows its own camera picture', pictures.join() === 'red,blue', pictures.join()); await shot('1-faces');
  await page.locator('.lines li').nth(2).click({ position: { x: 4, y: 4 } }); check('a voice-only take has none', (await page.locator('.selected .take').count()) === 1 && (await page.locator('.selected .face').count()) === 0);
  await page.getByRole('button', { name: 'Export', exact: true }).click(); await moreFormats(); await shot('2-export');
  await save({ 'Full-screen camera video (MP4)': 'face.mp4' });
  check('full-screen camera video is a standard MP4, as long as the video', probe('face.mp4', 'stream=codec_name,width,height,r_frame_rate,nb_frames').split('\n')[0] === 'h264,320,180,30/1,360' && Math.abs(Number(probe('face.mp4', 'format=duration')) - 12) < 0.1, probe('face.mp4', 'stream=codec_name,width,height,r_frame_rate,nb_frames:format=duration').replaceAll('\n', ' | '));
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', out + 'face.mp4', '-map', '0:v', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1e9 });
  const at = (t, x) => { const p = (Math.round(t * 30) * 180 * 320 + 90 * 320 + x) * 3; return colour([...raw.subarray(p, p + 3)]); };
  const seen = [at(1, 60), at(1, 260), at(4, 160), at(4, 10), at(4.5, 160), at(4.7, 160), at(7.7, 160), at(10, 160)].join();
  check('each line shows the clip in use, at the right moment', seen === 'white,red,green,black,green,blue,black,black', seen);
  compare('its sound is the voice in use', out + 'face.mp4', [1, 4, 8], 50);
  // The corner picture uses the same clips. Bottom right by default, over the main video.
  await save({ 'Video with voice only (MP4)': 'corner.mp4' });
  const corner = (t) => colour([...execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', out + 'corner.mp4', '-frames:v', '1', '-vf', 'crop=2:2:1085:530', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']).subarray(0, 3)]);
  check('the corner picture matches', [corner(4), corner(5.5)].join() === 'green,blue', [corner(4), corner(5.5)].join());
  } else if (part === 'camera') {
  await menu('Record my camera too');
  const button = page.getByTitle('Camera quality'), pick = (label, v) => page.locator('dialog').getByLabel(label).selectOption(v);
  const gives = (text) => page.waitForFunction((t) => document.querySelector('[title="Camera quality"]').textContent === t, text).then(() => true);
  check('starts at 1080p', await gives('1080p, 30 fps'));
  await button.click(); await pick('Size', '2160'); await pick('Frame rate', '60');
  check('4K at 60 is possible', await gives('4K, 60 fps')); await page.waitForTimeout(200); await shot('1-quality');
  const size = await page.locator('dialog [role=status]').textContent(); check('says what a minute takes up', size.includes('3840 × 2160, 60 fps') && size.includes('560 MB'), size);
  await pick('Detail', 'small'); check('less detail, smaller files', (await page.locator('dialog [role=status]').textContent()).includes('300 MB'));
  // Two quick changes in a row must leave one camera running, with the last choice.
  await pick('Frame rate', '24'); await pick('Frame rate', '30'); check('quick changes end on the last one', await gives('4K, 30 fps'));
  await page.getByRole('button', { name: 'Done' }).click();
  await recordLine(0);
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await save({ 'Full-screen camera video (MP4)': 'full.mp4', 'Camera recordings': 'clip.mp4' });
  const info = (f) => execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=codec_name,width,height,nb_frames', '-of', 'csv=p=0', out + f]).toString().trim();
  check('full-screen video keeps 4K', info('full.mp4') === 'h264,3840,2160,360', info('full.mp4')); check('separate recordings keep 4K', info('clip.mp4').startsWith('h264,3840,2160,'), info('clip.mp4'));
  // The same, written to disk piece by piece.
  await page.evaluate(() => { window.showDirectoryPicker = () => navigator.storage.getDirectory(); });
  await page.locator('dialog .primary').click(); await page.waitForFunction(() => /^2 files saved/.test(document.querySelector('dialog [role=status]').textContent), null, { timeout: 60000 });
  const saved = await page.evaluate(async () => { const r = []; for await (const [name, f] of (await navigator.storage.getDirectory()).entries()) { const d = new FileReader(), b = await f.getFile(); await new Promise((ok) => { d.onload = ok; d.readAsDataURL(b); }); r.push([name, d.result.split(',')[1]]); } return r; });
  for (const [name, data] of saved) { writeFileSync(out + 'disk-' + name, Buffer.from(data, 'base64')); execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-i', out + 'disk-' + name, '-map', '0:a', '-f', 'null', '-']); }
  check('files written to disk are complete', saved.length === 2 && saved.every(([n]) => /^h264,3840,2160,\d+$/.test(info('disk-' + n))), saved.map(([n]) => info('disk-' + n)).join(' '));
  await page.getByRole('button', { name: 'Close', exact: true }).last().click();
  // A plainer camera: 1080p at 30 is the most it has.
  await page.evaluate(() => {
    MediaStreamTrack.prototype.getCapabilities = () => ({ width: { max: 1920 }, height: { max: 1080 }, frameRate: { max: 30 } });
    const real = navigator.mediaDevices.getUserMedia; navigator.mediaDevices.getUserMedia = (c) => real(c.video ? { video: { ...c.video, width: 1920, height: 1080, frameRate: 30 } } : c);
  });
  await button.click(); await pick('Frame rate', '25'); await gives('1080p, 30 fps'); await shot('2-limits');
  check('what the camera cannot do is greyed out', (await page.locator('dialog option:disabled').allTextContents()).join() === '1440p (not on this camera),4K (not on this camera),50 fps (not on this camera),60 fps (not on this camera)');
  check('and it says so when it gives less', (await page.locator('dialog .fast').textContent()).startsWith('You asked for 4K, 25 fps.'));
  await page.getByRole('button', { name: 'Done' }).click(); await page.reload(); await ready();
  check('the choice is remembered', (await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('voiceover-prompter-settings')); return [s.camRes, s.camFps, s.camDetail].join(); })) === '2160,25,small');
  } else if (part === 'playback') {
  await recordLine(1);
  await page.evaluate(() => { window.__heard = []; });
  await page.locator('.selected').getByRole('button', { name: 'Play take 1' }).click();
  await page.waitForTimeout(300);
  await page.waitForFunction(() => document.querySelector('.frame > video').paused, null, { timeout: 15000 });
  const heard = await page.evaluate(() => window.__heard);
  const worst = Math.max(...[4.1, 5.3, 6.2].map((w) => Math.min(...heard.map((x) => Math.abs(x - w))))) * 1000;
  check('played-back voice is in sync', worst < 45, `worst ${worst.toFixed(1)} ms, ${heard.length} clicks`);
  } else {
  await recordLine(0);
  // Dragging, themes, undo, reload.
  const cap = await page.locator('.cap').boundingBox();
  await page.mouse.move(cap.x + cap.width / 2, cap.y + 10); await page.mouse.down(); await page.mouse.move(cap.x + 40, cap.y + 300, { steps: 5 }); await page.mouse.up();
  const moved = await page.locator('.cap').boundingBox();
  check('captions can be dragged', moved.y > cap.y + 100);
  await page.getByRole('button', { name: 'Settings', exact: true }).click(); await shot('7-settings');
  await page.getByRole('button', { name: 'Daylight' }).click(); await page.getByText('All settings', { exact: true }).click(); await page.getByText('Interface', { exact: true }).click(); await page.waitForTimeout(200); await shot('8-daylight');
  await page.locator('#s-accent').fill('#aa2288');
  check('one colour change makes a custom theme', (await page.getByRole('button', { name: 'Custom' }).getAttribute('aria-pressed')) === 'true');
  await page.reload(); await ready();
  check('work survives a reload', (await page.locator('.status.has').count()) === 1 && (await page.locator('.clock').textContent()).includes('/ 00:12'));
  check('settings survive a reload', (await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent'))) === '#aa2288');
  await page.locator('.lines li').nth(0).click();
  await menu('Delete line', 'More for line 1');
  const after = await page.locator('.lines li').count();
  await page.getByRole('button', { name: 'Undo', exact: true }).first().click();
  check('undo restores a deleted line', after === 3 && (await page.locator('.lines li').count()) === 4);

  // Script timing by tapping.
  await menu('Paste a script');
  await page.locator('dialog textarea').fill('First line. Second line. Third line.');
  await page.getByRole('button', { name: 'Time it myself' }).click();
  await page.waitForSelector('body[data-mode=timing]');
  for (const k of ['t', 'y', 't', 't', 't']) { await page.waitForTimeout(500); await page.keyboard.press(k); }
  await page.waitForSelector('body[data-mode=edit]');
  check('tapping times a script', (await page.locator('.lines li').count()) === 3);

  // Floating window.
  await page.locator('.lines li').nth(0).click({ position: { x: 4, y: 4 } }); await page.keyboard.press('ArrowUp'); await page.waitForTimeout(200);
  if (await page.evaluate(() => 'documentPictureInPicture' in window)) {
    await menu('Float captions'); await page.waitForTimeout(800);
    check('floating window shows captions', await page.evaluate(() => !!documentPictureInPicture.window?.document.querySelector('.cap-main')?.textContent));
  }
  }
  check('nothing leaves the page', external.length === 0, external.join(' '));
  check('no page errors', problems.length === 0, problems.join(' | '));
} catch (e) {
  failed++; console.log('FAIL', e.message, problems.join(' | ')); await shot('error');
} finally { await browser.close(); server.httpServer.close(); }
process.exit(failed ? 1 : 0);
