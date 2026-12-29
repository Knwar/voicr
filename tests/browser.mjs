// Drives the built app in real Chrome. The "microphone" is the video's own sound, so a correct
// recording has its clicks at exactly the same times as the video.
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

// The parts share nothing, so they run at the same time in separate browsers.
const part = process.argv[2];
if (!part) {
  const codes = await Promise.all(['record', 'interface', 'playback', 'folder', 'prompter'].map((p) => new Promise((ok) => {
    let text = '';
    const c = spawn(process.execPath, [new URL(import.meta.url).pathname, p]);
    c.stdout.on('data', (d) => (text += d)); c.stderr.on('data', (d) => (text += d));
    c.on('close', (code) => { console.log(`--- ${p}\n${text}`); ok(code); });
  })));
  process.exit(codes.some(Boolean) ? 1 : 0);
}
const port = { record: 4199, interface: 4198, playback: 4197, folder: 4196, prompter: 4195 }[part] - 10 * Number(process.env.COPY ?? 0);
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
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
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
    const d = ctx.createMediaStreamDestination();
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
const open = async (button, file) => { const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: button, exact: true }).first().click()]); await fc.setFiles(file); };
// Ticks exactly these outputs, exports them, and saves each download under the given name.
const save = async (wanted) => {
  const got = [];
  const take = (d) => got.push(d);
  page.on('download', take);
  for (const l of await page.locator('.exports label').all()) { const b = l.locator('input'); if (await b.isEnabled()) await b.setChecked(Object.keys(wanted).includes(await l.locator('span').evaluate((e) => e.firstChild.textContent))); }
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
const ready = () => page.waitForSelector('body[data-ready=yes]');

try {
  await page.goto('http://localhost:' + port + '/'); await ready(); await shot('1-empty');
  await set({ monitor: 100, countdown: 1 }); await page.reload(); await ready();
  await open('Open video', out + 'demo.mp4');
  await page.waitForFunction(() => document.querySelector('.clock').textContent.includes('/ 00:12'));
  await open('Open captions', out + 'demo.srt');
  await page.waitForFunction(() => document.querySelectorAll('.lines li').length === 4);
  check('captions load', (await page.locator('.lines li').count()) === 4);
  check('fast line is flagged', (await page.locator('.lines li.is-fast').count()) === 1);

  if (part === 'prompter') {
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
    await page.getByRole('button', { name: 'Teleprompter', exact: true }).click();
    const lines = Array.from({ length: 24 }, (_, i) => `This is part ${i} of the script, where the ${['lamp', 'cable', 'bulb', 'screw', 'table', 'window'][i % 6]} meets number ${i * 7 + 100} on the list.`);
    await page.locator('dialog textarea').fill('[smile]\n' + lines.join('\n'));
    await shot('1-script'); await page.getByRole('button', { name: 'Use this script' }).click();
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
    await page.locator('.tele select').first().selectOption('steady'); await page.locator('.tele input[type=range]').fill('240'); await page.locator('h1').click();
    await page.evaluate(() => document.activeElement.blur()); await page.keyboard.press('Space');
    await page.waitForFunction(() => document.querySelector('output.tele-state').textContent === 'Moving');
    const a = await state(), t0 = Date.now(); await page.waitForTimeout(3000); const b = await state(), rate = (b.done - a.done) / ((Date.now() - t0) / 60000);
    check('steady speed is right', Math.abs(rate - 240) < 30, `${rate.toFixed(0)} wpm`);
    await page.keyboard.press('Space');
    // The fake microphone carries the video's sound, which is silent here, then plays its clicks.
    await page.locator('.tele select').first().selectOption('speaking'); await page.evaluate(() => document.activeElement.blur()); await page.keyboard.press('Space');
    await page.waitForFunction(() => document.querySelector('output.tele-state').textContent === 'Listening', null, { timeout: 8000 });
    const q = await state(); await page.waitForTimeout(1000); check('holds while nobody speaks', (await state()).done === q.done);
    await page.evaluate(() => document.querySelector('.frame > video').play()); await page.waitForTimeout(3000);
    check('moves on sound', (await state()).done > q.done + 1); await page.evaluate(() => document.querySelector('.frame > video').pause());
    await page.keyboard.press('Space');
    await page.keyboard.press('f'); await page.waitForTimeout(400); await shot('3-reading'); await page.keyboard.press('Escape');

    const [w] = await Promise.all([context.waitForEvent('page'), page.getByRole('button', { name: 'Float script' }).click()]);
    await page.waitForTimeout(600); await w.screenshot({ path: out + '4-float.png' }).catch(() => {});
    check('script floats', (await w.locator('.tele-text p').count()) === 25 && await w.getByRole('button', { name: 'Start' }).isVisible());
    const y0 = await w.evaluate(() => document.querySelector('.tele-scroll').scrollTop); await w.mouse.move(120, 120); await w.mouse.wheel(0, 200); await page.waitForTimeout(1200);
    check('wheel works in the floating window', (await w.evaluate(() => document.querySelector('.tele-scroll').scrollTop)) > y0 + 80, `from ${y0}`);
    await page.getByRole('button', { name: 'Bring it back' }).click(); await page.waitForTimeout(500);
    check('script comes back', (await page.locator('.tele-text p').count()) === 25);
    await page.getByRole('button', { name: 'Edit script' }).click(); await page.getByRole('button', { name: 'Use this script' }).click(); await page.keyboard.press('Space'); await page.waitForTimeout(200);
    check('Space starts after editing', (await page.locator('dialog[open]').count()) === 0 && await page.locator('.tele .transport .primary', { hasText: /Cancel|Pause/ }).isVisible());
    await page.getByRole('button', { name: 'Close teleprompter' }).click(); await page.waitForTimeout(400);
    check('closing returns to the video and frees the mic', await page.locator('.stage').isVisible() && (await page.locator('.transport select[aria-label=Microphone]').first().inputValue()) === '');
    await page.reload(); await ready(); await page.getByRole('button', { name: 'Teleprompter', exact: true }).click(); await page.waitForTimeout(400);
    check('script is remembered', (await page.locator('.tele-text p').count()) === 25);
  } else if (part === 'record') {
  await page.locator('select[aria-label=Camera]').selectOption({ index: 1 });
  await page.waitForFunction(() => !document.querySelector('.bubble').hidden);
  await page.locator('h1').click();
  await page.keyboard.press('r');
  await page.waitForSelector('body[data-mode=countdown]'); await page.waitForTimeout(300); await shot('2-countdown');
  await page.waitForSelector('body[data-mode=recording]'); await page.waitForTimeout(4800); await shot('3-recording');
  await page.waitForSelector('body[data-mode=edit]', { timeout: 20000 });
  await page.waitForFunction(() => document.querySelectorAll('.status.has').length === 4);
  check('full pass covers all lines', true);
  await shot('4-recorded');

  await page.waitForSelector('dialog[open]');
  check('export opens after a full recording', (await page.locator('dialog h2').textContent()).startsWith('Take 1 saved')); await shot('5-export');
  await page.locator('dialog input[type=range]').nth(1).fill('0');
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
  await page.locator('.selected').getByRole('button', { name: 'Retake line' }).click();
  await page.waitForSelector('body[data-mode=recording]'); await page.waitForSelector('body[data-mode=edit]', { timeout: 20000 });
  await page.waitForFunction(() => [...document.querySelectorAll('.status')].map((s) => s.textContent).join() === 'Take 1,Take 2,Take 1,Take 1');
  check('retake replaces only its own line', true);
  check('a retake does not open export', (await page.locator('dialog[open]').count()) === 0);
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await save({ 'Video with voice only (MP4)': 'cam.mp4', 'Voice (WAV)': 'retake.wav', 'Captions (SRT)': 'out.srt' });
  compare('retake is in sync', out + 'retake.wav', CLICKS, 45);
  compare('MP4 with webcam is in sync', out + 'cam.mp4', CLICKS, 50);
  check('SRT export', readFileSync(out + 'out.srt', 'utf8').trim() === readFileSync(out + 'demo.srt', 'utf8').trim());
  await page.locator('.options input[type=checkbox]').uncheck();
  await save({ 'Video with voice only (MP4)': 'copy.mp4' });
  compare('MP4 without webcam is in sync', out + 'copy.mp4', CLICKS, 50);
  await page.locator('dialog input[type=range]').nth(1).fill('100');
  await page.locator('dialog input[type=range]').nth(0).fill('0');
  await save({ 'Video with voiceover (MP4)': 'original.mp4', 'Voice and original sound (WAV)': 'originalmix.wav' });
  compare('original sound passes through', out + 'original.mp4', CLICKS, 25);
  compare('original sound is in the WAV mix', out + 'originalmix.wav', CLICKS, 25);
  await page.keyboard.press('Escape');
  for (const f of ['cam.mp4', 'copy.mp4']) console.log('    ', f, execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,width,height,nb_frames,duration', '-of', 'csv=p=0', out + f]).toString().trim().replace('\n', ' | '));
  const md5 = (f) => execFileSync('ffmpeg', ['-v', 'error', '-i', f, '-map', '0:v', '-f', 'md5', '-']).toString();
  check('picture is untouched without webcam', md5(out + 'demo.mp4') === md5(out + 'copy.mp4'));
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
  await page.locator('.exports label', { hasText: 'Voice (WAV)' }).locator('input').uncheck();
  await run();
  check('single file export works', (await files())['single-demo-voiceover.mp4'] === once['demo-voiceover.mp4']);
  } else if (part === 'playback') {
  await recordLine(1);
  await page.evaluate(() => { window.__heard = []; });
  await page.locator('.selected').getByRole('button', { name: 'Play line' }).click();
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
  await page.getByRole('tab', { name: 'Settings' }).click(); await shot('7-settings');
  await page.getByRole('button', { name: 'Daylight' }).click(); await page.getByText('Interface', { exact: true }).click(); await page.waitForTimeout(200); await shot('8-daylight');
  await page.locator('#s-accent').fill('#aa2288');
  check('one colour change makes a custom theme', (await page.getByRole('button', { name: 'Custom' }).getAttribute('aria-pressed')) === 'true');
  await page.reload(); await ready();
  check('work survives a reload', (await page.locator('.status.has').count()) === 1 && (await page.locator('.clock').textContent()).includes('/ 00:12'));
  check('settings survive a reload', (await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent'))) === '#aa2288');
  await page.locator('.lines li').nth(0).click();
  await page.locator('.selected').getByRole('button', { name: 'Delete line' }).click();
  const after = await page.locator('.lines li').count();
  await page.getByRole('button', { name: 'Undo', exact: true }).first().click();
  check('undo restores a deleted line', after === 3 && (await page.locator('.lines li').count()) === 4);

  // Script timing by tapping.
  await page.getByRole('button', { name: 'Paste script' }).click();
  await page.locator('dialog textarea').fill('First line. Second line. Third line.');
  await page.getByRole('button', { name: 'Time it myself' }).click();
  await page.waitForSelector('body[data-mode=timing]');
  for (const k of ['t', 'y', 't', 't', 't']) { await page.waitForTimeout(500); await page.keyboard.press(k); }
  await page.waitForSelector('body[data-mode=edit]');
  check('tapping times a script', (await page.locator('.lines li').count()) === 3);

  // Floating window.
  await page.locator('.lines li').nth(0).click(); await page.keyboard.press('ArrowUp'); await page.waitForTimeout(200);
  if (await page.evaluate(() => 'documentPictureInPicture' in window)) {
    await page.getByRole('button', { name: 'Float captions' }).click(); await page.waitForTimeout(800);
    check('floating window shows captions', await page.evaluate(() => !!documentPictureInPicture.window?.document.querySelector('.cap-main')?.textContent));
  }
  }
  check('nothing leaves the page', external.length === 0, external.join(' '));
  check('no page errors', problems.length === 0, problems.join(' | '));
} catch (e) {
  failed++; console.log('FAIL', e.message, problems.join(' | ')); await shot('error');
} finally { await browser.close(); server.httpServer.close(); }
process.exit(failed ? 1 : 0);
