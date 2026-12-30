type Child = Node | string | null | undefined | false;
type Props = Record<string, unknown>;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v as EventListener);
    else if (k in el && k !== 'list' && k !== 'role') (el as unknown as Props)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  el.append(...kids.filter((c): c is Node | string => !!c));
  return el;
}

const tray = h('div', { className: 'toasts', role: 'status', popover: 'manual' });
export const toastTray = tray;
export function toast(text: string, kind: 'info' | 'error' = 'info', action?: [string, () => void]) {
  const el = h('div', { className: `toast ${kind}` }, h('span', {}, text));
  const close = () => el.remove();
  if (action) el.append(h('button', { onclick: () => { action[1](); close(); } }, action[0]));
  el.append(h('button', { className: 'plain', onclick: close, 'aria-label': 'Dismiss' }, 'Close'));
  tray.append(el);
  tray.hidePopover(); tray.showPopover(); // above any open dialog
  while (tray.children.length > 3) tray.firstChild!.remove();
  setTimeout(close, kind === 'error' ? 14000 : 6000);
}

export function dialog(title: string, body: Child[], onclose?: () => void): HTMLDialogElement {
  const id = 'd' + Math.random().toString(36).slice(2);
  const d = h('dialog', { 'aria-labelledby': id }, h('h2', { id }, title), ...body);
  d.addEventListener('close', () => { d.remove(); onclose?.(); });
  document.body.append(d);
  d.showModal();
  return d;
}

export const confirmBox = (title: string, text: string, yes: string, look = 'danger') => new Promise<boolean>((ok) => {
  let answer = false;
  const d = dialog(title, [h('p', {}, text), h('div', { className: 'row end' },
    h('button', { onclick: () => d.close() }, 'Cancel'),
    h('button', { className: look, onclick: () => { answer = true; d.close(); } }, yes))], () => ok(answer));
});

export type MenuItem = [string, () => void] | false | null | undefined;
/** A button that opens a small menu. The items are worked out each time it opens. */
export function menuButton(label: string, items: () => MenuItem[], name?: string): HTMLButtonElement {
  let menu: HTMLElement | null = null, wasOpen = false;
  const b = h('button', { className: 'menu-button', 'aria-haspopup': 'menu', 'aria-label': name, title: name,
    // A press outside closes the menu first, so pressing its own button must not open it again.
    onpointerdown: () => { wasOpen = !!menu; },
    onclick: () => {
      if (wasOpen) { wasOpen = false; return; }
      const m = h('div', { className: 'menu', role: 'menu', popover: 'auto' }, ...items().filter((x) => !!x).map(([text, act]) => h('button', { role: 'menuitem', onclick: () => { m.hidePopover(); act(); } }, text)));
      m.addEventListener('toggle', (e) => { if ((e as ToggleEvent).newState === 'closed') { m.remove(); if (menu === m) menu = null; } });
      m.addEventListener('keydown', (e) => {
        const d = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
        e.stopPropagation();
        if (!d) return;
        e.preventDefault();
        const all = [...m.children] as HTMLElement[];
        all.at((all.indexOf(document.activeElement as HTMLElement) + d) % all.length)?.focus();
      });
      menu = m;
      document.body.append(m); m.showPopover();
      const r = b.getBoundingClientRect(), w = m.offsetWidth, t = m.offsetHeight;
      m.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
      m.style.top = (r.bottom + 4 + t > innerHeight ? Math.max(8, r.top - t - 4) : r.bottom + 4) + 'px';
      (m.firstElementChild as HTMLElement | null)?.focus({ focusVisible: false } as FocusOptions);
    } }, label);
  return b;
}

export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export function pickFile(accept: string): Promise<File | null> {
  return new Promise((ok) => {
    const i = h('input', { type: 'file', accept });
    i.onchange = () => ok(i.files?.[0] ?? null);
    i.oncancel = () => ok(null);
    i.click();
  });
}
