// Optional check with Chrome's real offline speech recognition. macOS only: `say` reads a script aloud,
// with a slip and a repeated line, and the teleprompter has to follow. The first run downloads Chrome's speech pack.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const out = new URL('./out/voice/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const SCRIPT = `Welcome back to the channel. Today we are making a tiny desk lamp.
Start with the base, and keep the cable clear of the screws. [show the base]
Next, take the arm and slide it into the base until it clicks.
Now fit the bulb, and keep your fingers off the glass.
That is the whole build. Tell me what you want to see next week.`;
const [one, two, three, four, five] = SCRIPT.split('\n').map((l) => l.replace(/\[.*?\]/, ''));
const say = `${one} ${two} Um, sorry, let me say that again. ${two} [[slnc 1500]] ${three} ${four} ${five}`;
execFileSync('say', ['-v', 'Samantha', '-r', '170', '-o', out + 'say.aiff', say]);
execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', out + 'say.aiff', '-ar', '48000', out + 'say.wav']);

const server = await preview({ preview: { port: 4194, strictPort: true } });
// Playwright's usual switches keep the recogniser from returning any text, so Chrome starts with only these.
const context = await chromium.launchPersistentContext(out + 'profile', { channel: 'chrome', headless: true, ignoreDefaultArgs: true, viewport: { width: 1280, height: 800 },
  args: ['--headless=new', '--remote-debugging-pipe', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${out}profile`, '--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', 'about:blank'] });
let code = 0;
try {
  const page = await context.newPage();
  const wav = readFileSync(out + 'say.wav').toString('base64');
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const c = (window.__c = new AudioContext()), d = c.createMediaStreamDestination();
      window.__play = async (b64) => { const n = c.createBufferSource(); n.buffer = await c.decodeAudioData(Uint8Array.from(atob(b64), (x) => x.charCodeAt(0)).buffer); n.connect(d); n.start(); return n.buffer.duration; };
      return d.stream;
    };
  });
  await page.goto('http://localhost:4194/'); await page.waitForSelector('body[data-ready=yes]');
  await page.getByRole('button', { name: 'Teleprompter', exact: true }).click();
  await page.waitForTimeout(400);
  if (!(await page.locator('dialog[open]').count())) await page.getByRole('button', { name: 'Edit script' }).click();
  await page.locator('dialog textarea').fill(SCRIPT); await page.getByRole('button', { name: 'Use this script' }).click();
  await page.keyboard.press('Space');
  const yes = page.getByRole('button', { name: 'Turn on' });
  if (await yes.waitFor({ timeout: 1000 }).then(() => true, () => false)) await yes.click();
  await page.waitForFunction(() => document.querySelector('output.tele-state').textContent === 'Listening', null, { timeout: 60000 });
  await page.waitForTimeout(500);
  const seconds = await page.evaluate((b) => window.__play(b), wav);
  const path = [];
  const t0 = Date.now();
  while (Date.now() - t0 < (seconds + 2) * 1000) {
    const n = await page.evaluate(() => document.querySelectorAll('.tele-text .done').length);
    if (n !== path.at(-1)?.[1]) path.push([((Date.now() - t0) / 1000).toFixed(1), n]);
    if (path.length === 8) await page.screenshot({ path: out + 'following.png' });
    await page.waitForTimeout(60);
  }
  const total = await page.locator('.tele-text span').count(), places = path.map((p) => p[1]);
  console.log(path.map((p) => p.join('s:')).join('  '));
  const back = places.findIndex((p, i) => i && p < places[i - 1]);
  const ok = (name, x) => { console.log(`${x ? 'ok  ' : 'FAIL'} ${name}`); if (!x) code = 1; };
  ok(`reaches the end (${places.at(-1)} of ${total})`, places.at(-1) >= total - 1);
  ok('goes back when a line is repeated', back > 0 && places[back] >= 12 && places[back] <= 22);
  ok('never jumps more than 8 words', places.every((p, i) => !i || p - places[i - 1] <= 8));
} finally { await context.close(); await server.close(); }
process.exit(code);
