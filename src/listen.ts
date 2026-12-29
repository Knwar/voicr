import { words } from './follow';

// Chrome's own speech recognition, always with processLocally on, so the voice is never sent to a server.
interface Result { isFinal: boolean; 0: { transcript: string } }
interface Recognition extends EventTarget {
  lang: string; continuous: boolean; interimResults: boolean; processLocally: boolean;
  start(track?: MediaStreamTrack): void; abort(): void;
}
interface RecognitionClass {
  new (): Recognition; prototype: Recognition;
  available?(o: { langs: string[]; processLocally: boolean }): Promise<'unavailable' | 'downloadable' | 'downloading' | 'available'>;
  install?(o: { langs: string[]; processLocally: boolean }): Promise<boolean>;
}
const Speech = (globalThis as unknown as { SpeechRecognition?: RecognitionClass }).SpeechRecognition;
export const canListen = !!Speech && 'processLocally' in Speech.prototype && !!Speech.available && !!Speech.install;

/** Tried in this order. The browser decides which ones it really offers. */
const LANGS = ['en-US', 'en-GB', 'en-IN', 'en-AU', 'en-CA', 'hi-IN', 'pa-IN', 'ur-PK', 'bn-IN', 'ta-IN', 'te-IN', 'mr-IN', 'gu-IN', 'es-ES', 'es-US', 'fr-FR', 'de-DE', 'it-IT', 'pt-BR',
  'nl-NL', 'pl-PL', 'ru-RU', 'uk-UA', 'tr-TR', 'ar-EG', 'id-ID', 'vi-VN', 'th-TH', 'ja-JP', 'ko-KR', 'cmn-Hans-CN', 'cmn-Hant-TW'];
let known: Promise<[string, string][]> | undefined;
export const languages = () => (known ??= (async () => {
  if (!canListen) return [];
  const name = new Intl.DisplayNames(['en'], { type: 'language' });
  const found = await Promise.all(LANGS.map((l) => Speech!.available!({ langs: [l], processLocally: true }).then((a) => a !== 'unavailable', () => false)));
  return LANGS.filter((_, i) => found[i]).map((l) => [l, name.of(l) ?? l] as [string, string]);
})());

/** Returns at once if the pack is already here. Downloading needs a click just before. */
export const installPack = (lang: string) => Speech!.install!({ langs: [lang], processLocally: true });

export class Listener {
  private rec?: Recognition;
  private done: string[] = [];
  private finals = 0;
  private skip = 0;
  private total = 0;
  private quick = 0;
  constructor(private track: () => MediaStreamTrack | undefined, private onwords: (heard: string[]) => void, private onstop: (why: string) => void) {}

  start(lang: string) {
    this.stop();
    const track = this.track();
    if (!track) return this.onstop('audio-capture');
    const r = (this.rec = new Speech!());
    r.lang = lang; r.continuous = true; r.interimResults = true; r.processLocally = true;
    this.done = []; this.finals = this.skip = this.total = 0;
    const began = performance.now();
    let failed = '';
    r.addEventListener('result', (e) => {
      if (this.rec !== r) return;
      this.quick = 0;
      const all = (e as unknown as { results: ArrayLike<Result> }).results;
      while (this.finals < all.length && all[this.finals].isFinal) this.done.push(...words(all[this.finals++][0].transcript).map((w) => w.text));
      const heard = [...this.done];
      for (let i = this.finals; i < all.length; i++) heard.push(...words(all[i][0].transcript).map((w) => w.text));
      this.total = heard.length;
      this.onwords(heard.slice(this.skip));
    });
    r.addEventListener('error', (e) => { failed = (e as unknown as { error: string }).error; });
    // Chrome ends a session now and then, for example after a long silence. Carry on unless it keeps failing.
    r.addEventListener('end', () => {
      if (this.rec !== r) return;
      this.rec = undefined;
      this.quick = performance.now() - began < 1500 ? this.quick + 1 : 0;
      if (/not-allowed|not-supported/.test(failed) || this.quick > 4) return this.onstop(failed || 'ended');
      const again = (this.rec = r);
      setTimeout(() => { if (this.rec === again) this.start(lang); }, 150);
    });
    try { r.start(track); } catch { this.rec = undefined; this.onstop('audio-capture'); }
  }
  /** Forgets what was said so far, after the reader has moved the script by hand. */
  forget() { this.skip = this.total; }
  stop() { const r = this.rec; this.rec = undefined; r?.abort(); }
}
