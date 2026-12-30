export type Value = string | number | boolean;
export type Settings = Record<string, Value>;

interface Base { key: string; label: string; def: Value; css?: string; hint?: string }
export type Field = Base & (
  | { type: 'color' | 'toggle' | 'font' | 'key' }
  | { type: 'range'; min: number; max: number; step: number; unit?: string; cssUnit?: string; scale?: number }
  | { type: 'select'; options: [string, string][] });
export interface Group { title: string; fields: Field[] }

const color = (key: string, label: string, css: string): Field => ({ type: 'color', key, label, css, def: '#000000' });
const range = (key: string, label: string, def: number, min: number, max: number, step: number, unit = '', o: Partial<Base> & { cssUnit?: string; scale?: number } = {}): Field =>
  ({ type: 'range', key, label, def, min, max, step, unit, ...o });
const toggle = (key: string, label: string, def: boolean, hint?: string): Field => ({ type: 'toggle', key, label, def, hint });
const select = (key: string, label: string, def: string, options: [string, string][], css?: string, hint?: string): Field => ({ type: 'select', key, label, def, options, css, hint });
const key = (k: string, label: string, def: string): Field => ({ type: 'key', key: k, label, def });

export const FONTS: [string, string][] = [
  ['"Avenir Next", "Segoe UI Variable", "Segoe UI", system-ui, sans-serif', 'Avenir Next'],
  ['system-ui, sans-serif', 'System'],
  ['"Helvetica Neue", Arial, sans-serif', 'Helvetica'],
  ['Verdana, sans-serif', 'Verdana'],
  ['ui-rounded, "Arial Rounded MT Bold", sans-serif', 'Rounded'],
  ['Charter, Georgia, serif', 'Charter'],
  ['Georgia, serif', 'Georgia'],
  ['"Gurmukhi MN", "Noto Sans Gurmukhi", Raavi, sans-serif', 'Gurmukhi MN'],
  ['ui-monospace, Menlo, Consolas, monospace', 'Monospace'],
];

const WEIGHTS: [string, string][] = [['400', 'Regular'], ['500', 'Medium'], ['600', 'Semibold'], ['700', 'Bold'], ['800', 'Heavy']];

export const TELE_MODES: [string, string][] = [['voice', 'Follow my words'], ['speaking', 'Move while I speak'], ['steady', 'Steady speed']];

export const GROUPS: Group[] = [
  { title: 'Caption text', fields: [
    { type: 'font', key: 'capFont', label: 'Font', def: FONTS[0][0], css: '--cap-font' },
    range('capSize', 'Size', 40, 14, 140, 1, 'px', { css: '--cap-size', cssUnit: 'px' }),
    select('capWeight', 'Weight', '600', WEIGHTS, '--cap-weight'),
    range('capLine', 'Line height', 1.25, 0.9, 2.2, 0.05, '', { css: '--cap-line' }),
    range('capSpacing', 'Letter spacing', 0, -2, 12, 0.5, 'px', { css: '--cap-spacing', cssUnit: 'px' }),
    range('capWordSpacing', 'Word spacing', 0, 0, 30, 1, 'px', { css: '--cap-word', cssUnit: 'px' }),
    select('capAlign', 'Alignment', 'center', [['start', 'Start'], ['center', 'Centre'], ['end', 'End']], '--cap-align'),
    select('capCase', 'Letter case', 'none', [['none', 'As written'], ['uppercase', 'Capitals']], '--cap-case'),
    color('capColor', 'Text', '--cap-color'),
    range('capOpacity', 'Text opacity', 100, 20, 100, 1, '%', { css: '--cap-opacity', scale: 0.01 }),
    range('capShadow', 'Shadow', 2, 0, 12, 1, 'px', { css: '--cap-shadow', cssUnit: 'px' }),
  ] },
  { title: 'Caption box and position', fields: [
    range('capX', 'Across', 50, 0, 100, 0.5, '%'),
    range('capY', 'Down', 0, 0, 100, 0.5, '%'),
    range('capWidth', 'Width', 56, 15, 100, 1, '%', { css: '--cap-width', cssUnit: '%' }),
    color('capBg', 'Background', '--cap-bg'),
    range('capBgOpacity', 'Background opacity', 72, 0, 100, 1, '%', { css: '--cap-bg-opacity', cssUnit: '%' }),
    range('capPad', 'Padding', 14, 0, 60, 1, 'px', { css: '--cap-pad', cssUnit: 'px' }),
    range('capRadius', 'Corner radius', 8, 0, 50, 1, 'px', { css: '--cap-radius', cssUnit: 'px' }),
    toggle('mirrorX', 'Mirror left to right', false, 'For teleprompter glass'),
    toggle('mirrorY', 'Flip upside down', false),
  ] },
  { title: 'Reading cues', fields: [
    range('nextCount', 'Upcoming lines shown', 1, 0, 4, 1),
    range('nextOpacity', 'Upcoming line opacity', 50, 10, 100, 1, '%', { css: '--next-opacity', scale: 0.01 }),
    range('nextSize', 'Upcoming line size', 70, 40, 100, 1, '%', { css: '--next-size', scale: 0.01 }),
    select('progress', 'Line progress', 'both', [['both', 'Bar and words'], ['bar', 'Bar'], ['words', 'Words'], ['none', 'Off']]),
    color('capDone', 'Words already due', '--cap-done'),
    color('cue', 'Progress and cue bar', '--cue'),
    range('barHeight', 'Bar height', 5, 1, 20, 1, 'px', { css: '--bar-height', cssUnit: 'px' }),
    range('maxRate', 'Warn above', 21, 8, 40, 1, ' char/s', { hint: 'Lines faster than this are marked as hard to read in time' }),
  ] },
  { title: 'Interface', fields: [
    { type: 'font', key: 'uiFont', label: 'Font', def: FONTS[0][0], css: '--ui-font' },
    range('uiSize', 'Text size', 14, 11, 24, 0.5, 'px', { css: '--ui-size', cssUnit: 'px' }),
    range('density', 'Spacing', 100, 60, 180, 5, '%', { css: '--density', scale: 0.01 }),
    range('radius', 'Corner radius', 5, 0, 24, 1, 'px', { css: '--radius', cssUnit: 'px' }),
    range('border', 'Line thickness', 1, 0, 4, 0.5, 'px', { css: '--border-w', cssUnit: 'px' }),
    range('cardSize', 'Project card size', 250, 150, 480, 10, 'px', { css: '--card', cssUnit: 'px' }),
    range('panelWidth', 'Side panel width', 400, 300, 720, 10, 'px', { css: '--panel-w', cssUnit: 'px' }),
    select('panelSide', 'Side panel', 'right', [['right', 'Right'], ['left', 'Left']]),
    range('timelineHeight', 'Timeline height', 96, 50, 260, 2, 'px', { css: '--timeline-h', cssUnit: 'px' }),
    range('zoom', 'Timeline zoom', 60, 8, 300, 2, ' px/s'),
    color('bg', 'Background', '--bg'), color('surface', 'Panels', '--surface'), color('text', 'Text', '--text'),
    color('muted', 'Secondary text', '--muted'), color('line', 'Lines', '--line'), color('accent', 'Accent', '--accent'),
    color('onAccent', 'Text on accent', '--on-accent'), color('record', 'Recording', '--record'),
    color('warn', 'Warning', '--warn'), color('stage', 'Behind the video', '--stage'),
  ] },
  { title: 'Recording', fields: [
    range('countdown', 'Countdown', 3, 0, 10, 1, ' s'),
    range('preroll', 'Lead-in for a retake', 2, 0, 8, 0.5, ' s'),
    range('postroll', 'Run-on after a retake', 0.4, 0, 3, 0.1, ' s'),
    toggle('beep', 'Countdown beeps', false),
    toggle('focusOnRecord', 'Hide everything else while recording', true),
    toggle('fullscreen', 'Use full screen while recording', false),
    range('videoScale', 'Video size while recording', 80, 15, 100, 1, '%'),
    select('videoPos', 'Video position while recording', 'end', [['start', 'Top'], ['center', 'Middle'], ['end', 'Bottom']], '--video-pos'),
    range('monitor', 'Original sound while recording', 0, 0, 100, 1, '%', { hint: 'Wear headphones if this is above 0' }),
    range('sync', 'Voice sync', 0, -500, 500, 5, ' ms', { hint: 'Moves all takes. Negative makes your voice earlier' }),
    toggle('echo', 'Echo cancellation', false), toggle('noise', 'Noise reduction', false), toggle('agc', 'Automatic mic level', false),
  ] },
  { title: 'Camera', fields: [
    select('camRes', 'Size', '1080', [['720', '720p'], ['1080', '1080p'], ['1440', '1440p'], ['2160', '4K']], undefined, 'Up to what your camera can do'),
    select('camFps', 'Frame rate', '30', [['24', '24 fps'], ['25', '25 fps'], ['30', '30 fps'], ['50', '50 fps'], ['60', '60 fps']]),
    select('camDetail', 'Detail', 'high', [['small', 'Smaller files'], ['high', 'High'], ['best', 'Best, large files']]),
    toggle('camWhileRecording', 'Show my camera while recording', false),
    select('camShape', 'Corner picture shape', 'circle', [['circle', 'Circle'], ['rounded', 'Rounded'], ['square', 'Square']]),
    range('camSize', 'Corner picture size', 24, 8, 60, 1, '%'),
    range('camX', 'Across', 97, 0, 100, 0.5, '%'), range('camY', 'Down', 95, 0, 100, 0.5, '%'),
    toggle('camMirror', 'Mirror camera', true),
    range('camBorder', 'Border', 0, 0, 3, 0.1, '%'), color('camBorderColor', 'Border colour', '--cam-border'),
  ] },
  { title: 'Sound levels', fields: [
    range('voiceGain', 'Voice', 100, 0, 300, 5, '%'),
    range('originalGain', 'Original sound', 20, 0, 100, 1, '%', { hint: 'For playback and the finished video' }),
  ] },
  { title: 'Export', fields: [
    select('afterRecord', 'Open export after recording', 'full', [['full', 'When every line is recorded'], ['always', 'After every recording'], ['never', 'Never']]),
    select('wavDepth', 'WAV quality', '24', [['16', '16-bit'], ['24', '24-bit'], ['32f', '32-bit float']]),
    select('aacKbps', 'M4A and MP4 sound', '192', [['128', '128 kbps'], ['192', '192 kbps'], ['256', '256 kbps'], ['320', '320 kbps']]),
  ] },
  { title: 'Teleprompter', fields: [
    select('teleMode', 'How the script moves', 'voice', TELE_MODES),
    range('teleSpeed', 'Speed', 140, 40, 320, 5, ' wpm', { hint: 'For the two modes that do not follow your words' }),
    range('teleGuide', 'Reading line', 30, 5, 80, 1, '%', { css: '--tele-guide', cssUnit: '%', hint: 'How far down the current line sits. Lower numbers keep your eyes nearer the camera' }),
    range('teleWidth', 'Text width', 80, 25, 100, 1, '%', { css: '--tele-width', cssUnit: '%' }),
    range('teleGap', 'Space between paragraphs', 0.6, 0, 3, 0.1, '', { css: '--tele-gap', cssUnit: 'em' }),
    range('telePast', 'Words already read', 45, 5, 100, 1, '%', { css: '--tele-past', scale: 0.01, hint: 'How visible they stay' }),
    toggle('teleMark', 'Show the reading line marker', true),
    toggle('teleGlide', 'Glide smoothly', true, 'Off moves one line at a time'),
    range('teleEase', 'Softness of movement', 300, 20, 1500, 10, ' ms'),
    range('teleCount', 'Countdown', 3, 0, 10, 1, ' s', { hint: 'Not used when following your words' }),
  ] },
  { title: 'Keyboard', fields: [
    key('kPlay', 'Play or pause', 'Space'), key('kRecord', 'Record or stop', 'KeyR'), key('kRetake', 'Retake selected line', 'KeyE'),
    key('kPrev', 'Previous line', 'ArrowUp'), key('kNext', 'Next line', 'ArrowDown'), key('kFocus', 'Reading view', 'KeyF'),
    key('kFloat', 'Floating captions', 'KeyP'), key('kBigger', 'Larger captions', 'Equal'), key('kSmaller', 'Smaller captions', 'Minus'),
    key('kSlower', 'Teleprompter: slower', 'BracketLeft'), key('kFaster', 'Teleprompter: faster', 'BracketRight'),
    key('kTap', 'Timing: start next line', 'KeyT'), key('kTapEnd', 'Timing: end this line', 'KeyY'),
  ] },
];

/** The few settings most people want on each screen. Everything else is under All settings. */
export const BASICS: Record<'home' | 'voiceover' | 'teleprompter', [key: string, label: string][]> = {
  home: [['uiSize', 'Text size'], ['cardSize', 'Card size']],
  voiceover: [['capSize', 'Caption size'], ['capWidth', 'Caption width'], ['countdown', 'Countdown']],
  teleprompter: [['capSize', 'Text size'], ['teleWidth', 'Text width'], ['teleGuide', 'Reading line'], ['mirrorX', 'Mirror text']],
};

/** Kept with the settings, but chosen in the teleprompter bar because the list comes from the browser. */
const HIDDEN: Field[] = [{ type: 'font', key: 'teleLang', label: 'Language', def: 'en-US' }];
export const FIELDS = [...GROUPS.flatMap((g) => g.fields), ...HIDDEN];
const COLOR_KEYS = FIELDS.filter((f) => f.type === 'color').map((f) => f.key);

const palette = (list: string): Settings => Object.fromEntries(list.trim().split(/\s+/).map((p) => p.split(':') as [string, string]));

export const THEMES: Record<string, { label: string; colors: Settings }> = {
  booth: { label: 'Booth', colors: palette('bg:#14201f surface:#1c2b2a text:#e6efec muted:#9db3ae line:#38504c accent:#f0b84a onAccent:#1d1604 record:#ff6a55 warn:#ffb27a stage:#0b1312 capColor:#ffffff capBg:#0b1312 capDone:#f0b84a cue:#f0b84a camBorderColor:#ffffff') },
  daylight: { label: 'Daylight', colors: palette('bg:#e9eeed surface:#fafcfb text:#152422 muted:#526661 line:#c0ccc9 accent:#0c6b60 onAccent:#ffffff record:#c4321f warn:#9a4b00 stage:#cfd8d6 capColor:#ffffff capBg:#10201e capDone:#7fdccb cue:#7fdccb camBorderColor:#ffffff') },
  amber: { label: 'Night amber', colors: palette('bg:#17100a surface:#21180f text:#f3d3a2 muted:#bd9966 line:#4b3822 accent:#e8953a onAccent:#1c0f02 record:#ff7350 warn:#ffc063 stage:#0c0804 capColor:#ffd79a capBg:#0c0804 capDone:#e8953a cue:#e8953a camBorderColor:#f3d3a2') },
  slate: { label: 'Slate blue', colors: palette('bg:#1c2233 surface:#262e43 text:#e8ebf5 muted:#a7b1cb line:#434e6b accent:#8fb4ff onAccent:#0d1630 record:#ff7a85 warn:#ffc07a stage:#121726 capColor:#ffffff capBg:#121726 capDone:#8fb4ff cue:#8fb4ff camBorderColor:#ffffff') },
  contrast: { label: 'High contrast', colors: palette('bg:#000000 surface:#000000 text:#ffffff muted:#e0e0e0 line:#ffffff accent:#ffee00 onAccent:#000000 record:#ff8070 warn:#ffb900 stage:#000000 capColor:#ffffff capBg:#000000 capDone:#ffee00 cue:#ffee00 camBorderColor:#ffffff') },
};

export const DEFAULTS: Settings = { theme: 'auto', ...Object.fromEntries(FIELDS.map((f) => [f.key, f.def])), ...THEMES.booth.colors };

const prefersDark = () => typeof matchMedia === 'undefined' || matchMedia('(prefers-color-scheme: dark)').matches;

/** Fills in the colours of the active theme. A 'custom' theme uses the stored colours. */
export function resolve(s: Settings): Settings {
  const name = s.theme === 'auto' ? (prefersDark() ? 'booth' : 'daylight') : String(s.theme);
  return { ...s, ...THEMES[name]?.colors };
}

/** Changing one colour turns the current theme into a custom one, keeping its other colours. */
export function withValue(s: Settings, k: string, v: Value): Settings {
  return COLOR_KEYS.includes(k) ? { ...resolve(s), theme: 'custom', [k]: v } : { ...s, [k]: v };
}

/** Keeps only known, valid values, so a damaged or hand-edited file cannot break the page. */
export function sanitize(input: unknown): Settings {
  const out = { ...DEFAULTS };
  if (!input || typeof input !== 'object') return out;
  const src = input as Record<string, unknown>;
  if (typeof src.theme === 'string' && (src.theme === 'auto' || src.theme === 'custom' || Object.hasOwn(THEMES, src.theme))) out.theme = src.theme;
  for (const f of FIELDS) {
    const v = src[f.key];
    if (f.type === 'range') { if (typeof v === 'number' && Number.isFinite(v)) out[f.key] = Math.min(f.max, Math.max(f.min, v)); }
    else if (f.type === 'toggle') { if (typeof v === 'boolean') out[f.key] = v; }
    else if (f.type === 'color') { if (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)) out[f.key] = v; }
    else if (f.type === 'select') { if (f.options.some(([o]) => o === v)) out[f.key] = v as string; }
    else if (typeof v === 'string' && v.length < 200 && !/[;{}<>]/.test(v)) out[f.key] = v;
  }
  return out;
}

export function cssVars(s: Settings): [string, string][] {
  const r = resolve(s);
  return FIELDS.filter((f) => f.css).map((f) => {
    const v = r[f.key];
    return [f.css!, f.type === 'range' ? `${+(Number(v) * (f.scale ?? 1)).toFixed(4)}${f.cssUnit ?? ''}` : String(v)];
  });
}

export function contrast(a: string, b: string): number {
  const lum = (h: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}
