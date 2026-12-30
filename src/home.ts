import { type Caption, formatTime, parseCaptions } from './captions';
import { confirmBox, dialog, h, menuButton, pickFile, toast } from './dom';
import { CAPTION_TYPES, cannotPlay, isCaptions, isVideo, plainName, snapshot, VIDEO_TYPES } from './media';
import { addThumb, createProject, deleteProject, type Kind, listProjects, patchProject, type Project, scriptName } from './project';
import { scriptEditor } from './teleprompter';

const WORDS: Record<Kind, { title: string; make: string; none: string }> = {
  voiceover: { title: 'Voiceover projects', make: 'New voiceover', none: 'Add your voice to a video. The lines show up on screen while you record.' },
  teleprompter: { title: 'Teleprompter scripts', make: 'New script', none: 'Read a script while you film. It moves along as you speak.' },
};

function ago(t: number): string {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'just now';
  const [n, unit] = s < 3600 ? [s / 60, 'minute' as const] : s < 86400 ? [s / 3600, 'hour' as const] : [s / 86400, 'day' as const];
  return n > 30 && unit === 'day' ? new Date(t).toLocaleDateString() : new Intl.RelativeTimeFormat('en', { numeric: 'auto' }).format(-Math.floor(n), unit);
}

export function home(open: (id: string) => void) {
  let kind: Kind = 'voiceover';
  let urls: string[] = [];
  const title = h('h2');
  const grid = h('ul', { className: 'grid' });
  const none = h('p', { className: 'muted' });
  const el = h('section', { className: 'home', 'aria-label': 'Projects' }, title, none, grid);

  function picture(p: Project): HTMLElement {
    if (p.kind === 'teleprompter') return h('span', { className: 'thumb words', dir: 'auto' }, p.opening);
    if (!p.thumb) return h('span', { className: 'thumb blank' });
    const url = URL.createObjectURL(p.thumb);
    urls.push(url);
    return h('span', { className: 'thumb' }, h('img', { src: url, alt: '' }));
  }
  const progress = (p: Project) => (p.kind === 'voiceover' && p.lines ? `, ${p.recorded} of ${p.lines} lines recorded` : '');
  function card(p: Project) {
    const pic = picture(p);
    if (p.duration) pic.append(h('span', { className: 'badge' }, formatTime(p.duration).slice(0, -4)));
    return h('li', { className: 'card' },
      h('button', { className: 'open', onclick: () => open(p.id) }, pic, h('b', { dir: 'auto' }, p.name), h('small', {}, `Edited ${ago(p.updated)}${progress(p)}`)),
      menuButton('⋯', () => [['Rename', () => rename(p)], ['Delete', () => void remove(p)]], `Options for ${p.name}`));
  }
  function rename(p: Project) {
    const name = h('input', { type: 'text', value: p.name, maxLength: 80, 'aria-label': 'Project name' });
    const d = dialog('Rename project', [h('form', { onsubmit: async (e: Event) => {
      e.preventDefault(); d.close();
      if (name.value.trim()) await patchProject(p.id, { name: name.value.trim(), named: true });
      await render();
    } }, name, h('div', { className: 'row end' }, h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'), h('button', { className: 'primary' }, 'Rename')))]);
    name.select();
  }
  async function remove(p: Project) {
    const text = p.kind === 'voiceover' ? 'Its recordings and Voicr’s copy of the video are removed for good. Your original files stay where they are.' : 'The script is removed for good.';
    if (!(await confirmBox(`Delete ${p.name}?`, text, 'Delete project'))) return;
    if (!(await deleteProject(p.id))) toast('This project is open in another tab. Close it there first.', 'error');
    await render();
  }
  async function render() {
    const now = kind;
    let list: Project[] = [];
    try { list = await listProjects(now); } catch { toast('This browser is not letting the page store anything, so projects cannot be kept.', 'error'); }
    if (now !== kind) return; // the other tab was chosen meanwhile
    const w = WORDS[kind];
    urls.forEach((u) => URL.revokeObjectURL(u)); urls = [];
    title.textContent = w.title;
    none.textContent = list.length ? '' : `${w.none} Everything stays on this computer.`;
    grid.replaceChildren(h('li', { className: 'card' }, h('button', { className: 'open new', onclick: () => make() }, h('span', { className: 'thumb plus', 'aria-hidden': 'true' }, '+'), h('b', {}, w.make))), ...list.map(card));
    const bare = list.find((p) => p.kind === 'voiceover' && p.thumb === undefined);
    if (bare) { await addThumb(bare.id).catch(() => { bare.thumb = null; }); if (bare.thumb === undefined && !el.hidden) await render(); }
  }

  // ---------- Starting a project ----------
  let receive: ((files: File[]) => void) | null = null;
  function make(files: File[] = []) {
    if (kind === 'voiceover') return newVoiceover(files);
    scriptEditor('New script', '', async (script) => open(await createProject({ kind: 'teleprompter', name: scriptName(script) }, { script })));
  }
  function newVoiceover(files: File[]) {
    let video: { file: File; thumb: Blob | null; duration: number } | null = null;
    let captions: { name: string; list: Caption[] } | null = null;
    const slot = (label: string, hint: string, types: string) => {
      const pic = h('span', { className: 'thumb plus' }, '+'), name = h('b', {}, label), note = h('small', {}, hint);
      const b = h('button', { className: 'open new', onclick: async () => { const f = await pickFile(types); if (f) await take([f]); } }, pic, name, note);
      return { b, fill(n: string, info: string, inside: Node | string) { pic.replaceChildren(inside); pic.classList.add('filled'); name.textContent = n; note.textContent = info; } };
    };
    const vid = slot('Choose a video', 'MP4, MOV or WebM', VIDEO_TYPES), cap = slot('Choose captions', 'Optional. SRT or VTT', CAPTION_TYPES);
    const go = h('button', { className: 'primary', disabled: true }, 'Create project');
    let busy = 0, shown = '';
    const refresh = () => { go.disabled = busy > 0 || !(video || captions); };
    async function take(list: File[]) {
      busy++; refresh();
      for (const f of list) {
        if (isCaptions(f)) {
          const found = parseCaptions(await f.text());
          if (!found.length) { toast(`No timed captions were found in ${f.name}.`, 'error'); continue; }
          captions = { name: plainName(f), list: found };
          cap.fill(f.name, `${found.length} ${found.length === 1 ? 'line' : 'lines'}`, h('span', { className: 'peek', dir: 'auto' }, found.slice(0, 3).map((c) => c.text).join('\n')));
        } else if (isVideo(f)) {
          vid.b.setAttribute('aria-busy', 'true');
          const s = await snapshot(f).catch(() => null);
          vid.b.removeAttribute('aria-busy');
          if (!s) { toast(cannotPlay(f), 'error'); continue; }
          video = { file: f, ...s };
          URL.revokeObjectURL(shown);
          shown = s.thumb ? URL.createObjectURL(s.thumb) : '';
          vid.fill(f.name, formatTime(s.duration).slice(0, -4), shown ? h('img', { src: shown, alt: '' }) : '');
        } else toast(`${f.name} is not a video or a caption file.`, 'error');
      }
      busy--; refresh();
    }
    go.onclick = async () => {
      busy++; refresh();
      const id = await createProject({ kind: 'voiceover', name: video ? plainName(video.file) : captions!.name, thumb: video?.thumb ?? null, duration: video?.duration }, { video: video?.file, captions: captions?.list });
      d.close(); open(id);
    };
    const d = dialog('New voiceover', [h('div', { className: 'slots' }, vid.b, cap.b),
      h('p', { className: 'muted' }, 'You can drop both files here together. No captions? Paste a script in the next step.'),
      h('div', { className: 'row end' }, h('button', { onclick: () => d.close() }, 'Cancel'), go)], () => { receive = null; URL.revokeObjectURL(shown); });
    receive = (l) => void take(l);
    if (files.length) receive(files);
  }

  return {
    el, render,
    show(k: Kind) { kind = k; return render(); },
    drop(files: File[]) { if (receive) receive(files); else if (kind === 'voiceover' && !document.querySelector('dialog[open]')) make(files); },
  };
}
