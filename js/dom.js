// Tiny DOM helpers. Keeps the views readable without pulling in a framework.

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') {
      node.addEventListener(k.slice(2).toLowerCase(), v);
    } else if (v === true) node.setAttribute(k, '');
    else node.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

export const clear = (node) => { while (node.firstChild) node.firstChild.remove(); };

const focusKey = (n) => `${n.tagName}|${n.getAttribute('aria-label') ?? n.textContent}`;
const sameKey = (root, key) =>
  [...root.querySelectorAll('a,button,input,select,textarea')].filter((n) => focusKey(n) === key);

/** Replaces the contents. A redraw that rebuilds the focused control puts focus back on it. */
export function mount(node, ...children) {
  const held = node.contains(document.activeElement) ? document.activeElement : null;
  const key = held && focusKey(held);
  const nth = held ? sameKey(node, key).indexOf(held) : -1;
  clear(node);
  for (const c of children.flat()) if (c) node.append(c);
  if (nth >= 0 && !held.isConnected) sameKey(node, key)[nth]?.focus({ preventScroll: true });
  return node;
}

/** Opens a dialog element as a modal. Focus trap, Esc and focus return come from the platform. */
function openModal(node) {
  node.addEventListener('close', () => {
    // A toast shown over the dialog outlives it.
    const note = node.querySelector('#toast');
    if (note) document.body.append(note);
    node.remove();
  });
  document.body.append(node);
  node.showModal();
}

/** Small modal dialog for a short message or a single field. */
export function dialog(title, bodyNodes, footerNodes, opts = {}) {
  const inner = el('div', { class: 'dlgInner' },
    el('div', { class: 'dlgHead' },
      opts.icon ? el('span', { class: 'dlgIcon' }, opts.icon) : null,
      el('h2', { class: 'dlgTitle', text: title })),
    el('div', { class: 'dlgBody' }, bodyNodes),
    footerNodes ? el('div', { class: 'dlgFoot' }, footerNodes) : null);
  // Clicks land on the dialog itself only when they miss the panel, so that is the backdrop.
  const node = el('dialog', { class: 'dlg', 'aria-label': title, onClick: (e) => { if (e.target === node) close(); } },
    inner);
  const close = () => { if (node.open) node.close(); };
  openModal(node);
  const first = inner.querySelector('input,select,textarea');
  if (first) first.focus();
  return close;
}

let toastTimer = null;
export function toast(message, kind = 'ok') {
  let node = document.getElementById('toast');
  if (!node) {
    node = el('div', { id: 'toast', class: 'toast', role: 'status', 'aria-live': 'polite' });
  }
  // An open modal covers the page and makes it inert, so the toast has to live inside it.
  const host = [...document.querySelectorAll('dialog[open]')].pop() ?? document.body;
  if (node.parentElement !== host) host.append(node);
  node.textContent = message;
  node.className = `toast show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { node.className = 'toast'; }, 3200);
}
