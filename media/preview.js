'use strict';

const vscode = acquireVsCodeApi();
const nonce = document.currentScript.nonce;
const hostKey = document.currentScript.dataset.host;
const byId = id => document.getElementById(id);
const post = (type, extra) => vscode.postMessage({ type, ...extra });
const labels = { current: 'Current', incoming: 'Incoming', final: 'Final' };
const panes = {};

for (const [side, label] of Object.entries(labels)) {
  const pane = document.createElement('article');
  pane.className = 'pane';
  pane.dataset.side = side;
  const head = document.createElement('div');
  head.className = 'pane-head';
  const heading = document.createElement('h2');
  heading.textContent = label;
  const status = document.createElement('p');
  status.className = 'pane-status';
  status.setAttribute('role', 'status');
  const remaining = document.createElement('p');
  remaining.className = 'remaining';
  remaining.hidden = true;
  remaining.setAttribute('role', 'status');
  const unmapped = document.createElement('p');
  unmapped.className = 'unmapped';
  unmapped.hidden = true;
  const view = document.createElement('div');
  view.className = 'viewport';
  const error = document.createElement('pre');
  error.className = 'error';
  error.hidden = true;
  head.append(heading, remaining, status);
  let navigation;
  if (side === 'final') {
    const nav = document.createElement('div');
    nav.className = 'navigation';
    nav.setAttribute('aria-label', 'Unresolved conflicts');
    const previous = document.createElement('button');
    previous.textContent = 'Previous';
    previous.disabled = true;
    previous.onclick = () => post('navigate', { direction: -1 });
    const counter = document.createElement('span');
    counter.className = 'position-counter';
    counter.setAttribute('role', 'status');
    counter.textContent = '0 of 0';
    const next = document.createElement('button');
    next.textContent = 'Next';
    next.disabled = true;
    next.onclick = () => post('navigate', { direction: 1 });
    nav.append(previous, counter, next);
    head.append(nav);
    const jumpNotice = document.createElement('p');
    jumpNotice.className = 'unmapped';
    jumpNotice.hidden = true;
    jumpNotice.setAttribute('role', 'status');
    navigation = { previous, counter, next, jumpNotice };
  }
  pane.append(head);
  if (navigation) pane.append(navigation.jumpNotice);
  pane.append(unmapped, error, view);
  byId('panes').append(pane);
  const state = { label, heading, pane, status, view, error, remaining, unmapped, navigation };
  panes[side] = state;
  new ResizeObserver(() => fit(state)).observe(view);
}

byId('enable').onclick = () => {
  byId('enable').disabled = true;
  post('enable');
};
byId('refresh').onclick = () => post('refresh');

function bootstrap(payload, mountOverlay) {
  const nativeTimeout = setTimeout.bind(window);
  let failed = false;
  let ready = false;
  const send = (state, error) => parent.postMessage({
    visualmerge: payload.token, state, error
  }, '*');
  window.__visualmergeFail = error => {
    if (failed) return;
    failed = true;
    send('error', String(error?.message ?? error).slice(0, 3000));
  };
  window.__visualmergeReady = () => {
    if (failed || ready) return;
    ready = true;
    nativeTimeout(() => {
      if (!failed) send('ready');
    }, 240);
  };
  addEventListener('error', event => {
    if (event.error || event.message) window.__visualmergeFail(event.error ?? event.message);
  });
  addEventListener('unhandledrejection', event => window.__visualmergeFail(event.reason));

  let seed = 22041;
  Math.random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const NativeDate = Date;
  const time = NativeDate.UTC(2025, 0, 15, 12);
  window.Date = new Proxy(NativeDate, {
    apply: () => new NativeDate(time).toString(),
    construct: (target, args, receiver) => Reflect.construct(target, args.length ? args : [time], receiver),
    get: (target, key, receiver) => key === 'now' ? () => time : Reflect.get(target, key, receiver)
  });
  window.__visualmergeProps = payload.props;
  window.__visualmergeData = payload.data;
  window.fetch = async (request, options) => {
    const input = typeof request === 'string' || request instanceof URL ? String(request) : request.url;
    const method = String(options?.method ?? request?.method ?? 'GET').toUpperCase();
    const url = new URL(input, 'https://visualmerge.invalid/');
    const match = payload.mocks.find(mock => {
      const candidate = new URL(mock.path, 'https://visualmerge.invalid/');
      const absolute = /^[a-z][a-z\d+.-]*:|^\/\//i.test(mock.path);
      return (mock.method ?? 'GET').toUpperCase() === method
        && (!absolute || candidate.origin === url.origin) && candidate.pathname === url.pathname
        && (!candidate.search || candidate.search === url.search);
    });
    if (!match) throw new Error('No VisualMerge fetch mock for ' + method + ' ' + url.pathname + url.search);
    const status = match.status ?? 200;
    const body = [204, 205, 304].includes(status) || method === 'HEAD' ? null : JSON.stringify(match.body ?? null);
    return new Response(body, { status, headers: { 'Content-Type': 'application/json' } });
  };

  if (payload.native || payload.expoFonts) {
    const styleNonce = document.currentScript.nonce;
    const createElement = document.createElement.bind(document);
    document.createElement = function (tag, ...options) {
      const element = createElement(tag, ...options);
      if (String(tag).toLowerCase() === 'style') element.nonce = styleNonce;
      return element;
    };
  }
  const style = document.createElement('style');
  style.nonce = document.currentScript.nonce;
  style.textContent = 'body{margin:0}html{color-scheme:light}' + payload.css;
  document.head.append(style);
  const script = document.createElement('script');
  script.nonce = document.currentScript.nonce;
  script.textContent = payload.js;
  document.body.append(script);
  if (payload.final) mountOverlay(payload.token, script.nonce);
}

function remove(frame) {
  if (!frame) return;
  clearTimeout(frame.timeout);
  frame.slot.remove();
}

function showError(pane, error) {
  remove(pane.pending);
  pane.pending = null;
  pane.error.textContent = error;
  pane.error.hidden = false;
  pane.status.textContent = pane.current ? 'Showing the last working preview' : 'Preview unavailable';
}

function fit(pane) {
  if (!pane.view.clientWidth) return;
  for (const frame of [pane.current, pane.pending, pane.previous]) {
    if (!frame) continue;
    const width = Number(frame.node.width);
    const height = Number(frame.node.height);
    const scale = Math.min(1, pane.view.clientWidth / width);
    frame.slot.style.width = Math.round(width * scale) + 'px';
    frame.slot.style.height = Math.round(height * scale) + 'px';
    frame.node.style.transform = 'scale(' + scale + ')';
  }
}

function start(pane, output, screen) {
  remove(pane.pending);
  const frame = document.createElement('iframe');
  frame.title = pane.label + ' React preview';
  frame.setAttribute('sandbox', 'allow-scripts');
  const slot = document.createElement('div');
  slot.className = 'frame-slot pending';
  slot.append(frame);
  const viewport = screen.config.viewport ?? {};
  const size = (value, fallback, min, max) => Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
  frame.width = String(size(viewport.width, 720, 220, 1920));
  frame.height = String(size(viewport.height, 500, 160, 1600));
  const token = crypto.randomUUID();
  const payload = JSON.stringify({
    token, ...output, final: pane === panes.final, props: screen.props, data: screen.config.data,
    mocks: screen.config.mocks ?? []
  });
  const safe = JSON.stringify(payload).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  frame.srcdoc = '<!doctype html><html><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'nonce-' + nonce +
    '\'; style-src \'nonce-' + nonce + '\'; img-src data:; font-src data:; connect-src \'none\'; form-action \'none\'; base-uri \'none\'">' +
    '</head><body><div id="root"></div><script nonce="' + nonce + '">(' + bootstrap.toString() +
    ')(JSON.parse(' + safe + '), ' + mountConflictOverlays.toString() + ');</script></body></html>';
  pane.pending = { token, node: frame, slot, timeout: setTimeout(() => {
    if (pane.pending?.token === token) showError(pane, 'React did not finish rendering within eight seconds.');
  }, 8000) };
  pane.view.append(slot);
  fit(pane);
}

function clearPane(pane) {
  [pane.pending, pane.current, pane.previous].forEach(remove);
  pane.pending = pane.current = pane.previous = null;
  pane.error.hidden = true;
  pane.remaining.hidden = true;
  pane.unmapped.hidden = true;
  pane.status.textContent = '';
}

function sendJump(pane) {
  const frame = pane.current;
  if (frame && pane.anchor !== undefined) {
    frame.node.contentWindow?.postMessage({ visualmergeJump: frame.token, id: pane.anchor }, '*');
  }
}

function updateNavigation({ count, index, id }) {
  const { previous, counter, next, jumpNotice } = panes.final.navigation;
  counter.textContent = (count ? index + 1 : 0) + ' of ' + count;
  previous.disabled = !count || index <= 0;
  next.disabled = !count || index >= count - 1;
  jumpNotice.hidden = true;
  if (!count) panes.final.anchor = undefined;
  else if (panes.final.anchor !== undefined) panes.final.anchor = id;
}

let comparing = false;
byId('diff').onclick = () => post('diff');

function updateSelection({ text, selected, enabled, compare }) {
  comparing = compare;
  panes.current.heading.textContent = panes.current.label = compare ? 'Previous (HEAD)' : 'Current';
  panes.incoming.heading.textContent = panes.incoming.label = compare ? 'Current (Working File)' : 'Incoming';
  panes.final.pane.hidden = compare;
  byId('diff').hidden = true;
  for (const pane of Object.values(panes)) clearPane(pane);
  updateNavigation({ count: 0 });
  const status = byId('status');
  status.textContent = text;
  status.classList.remove('error');
  byId('consent').hidden = !selected || enabled;
  byId('enable').disabled = false;
  byId('workspace').hidden = !selected || !enabled;
  byId('refresh').hidden = !selected || !enabled;
}

function updateRemaining({ count, unmapped }) {
  panes.final.remaining.hidden = false;
  panes.final.remaining.textContent = count + (count === 1 ? ' conflict remaining' : ' conflicts remaining');
  panes.final.unmapped.hidden = !unmapped;
  panes.final.unmapped.textContent = unmapped + (unmapped === 1 ? ' conflict has' : ' conflicts have') +
    ' no directly associated JSX element.';
}

window.addEventListener('message', event => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;
  for (const pane of Object.values(panes)) {
    const pending = pane.pending;
    const current = pane.current;
    if (pending && event.source === pending.node.contentWindow && data.visualmerge === pending.token) {
      if (data.state === 'error') showError(pane, data.error);
      if (data.state === 'ready') {
        clearTimeout(pending.timeout);
        remove(pane.previous);
        pane.previous = current;
        current?.slot.classList.add('pending');
        pane.current = pending;
        pane.pending = null;
        pending.slot.classList.remove('pending');
        fit(pane);
        pane.error.hidden = true;
        pane.status.textContent = pending.node.width + ' × ' + pending.node.height;
        if (pane === panes.final) sendJump(pane);
      }
      return;
    }
    if (current && event.source === current.node.contentWindow && data.visualmerge === current.token) {
      if (data.state === 'jumped' && pane === panes.final && data.id === pane.anchor) {
        pane.navigation.jumpNotice.textContent = 'Conflict ' + data.id + ' has no visible element in this render.';
        pane.navigation.jumpNotice.hidden = data.found;
      }
      if (data.state === 'error') {
        remove(current);
        pane.current = pane.previous;
        pane.previous = null;
        pane.current?.slot.classList.remove('pending');
        fit(pane);
        pane.error.textContent = data.error;
        pane.error.hidden = false;
        pane.status.textContent = pane.current ? 'Showing the last working preview' : 'Preview unavailable';
      }
      return;
    }
    const previous = pane.previous;
    if (previous && event.source === previous.node.contentWindow && data.visualmerge === previous.token) {
      if (data.state === 'error') {
        remove(previous);
        pane.previous = null;
      }
      return;
    }
  }
  if (!hostKey || data.visualmergeHost !== hostKey) return;
  if (data.type === 'selection') updateSelection(data);
  if (data.type === 'status') {
    byId('status').textContent = data.error ?? data.text;
    byId('status').classList.toggle('error', Boolean(data.error));
  }
  if (data.type === 'baseline') byId('diff').hidden = !comparing || !data.available;
  if (data.type === 'remaining') updateRemaining(data);
  if (data.type === 'navigation') updateNavigation(data);
  if (data.type === 'jump') {
    panes.final.anchor = data.id;
    sendJump(panes.final);
  }
  const pane = Object.hasOwn(panes, data.side) ? panes[data.side] : undefined;
  if (!pane) return;
  if (data.type === 'building') {
    remove(pane.pending);
    pane.pending = null;
    pane.status.textContent = 'Rendering…';
  }
  if (data.type === 'result') {
    if (data.missing) {
      clearPane(pane);
      pane.status.textContent = comparing ? 'No committed version of this file in HEAD.' : 'This Git stage has no file.';
    } else if (data.error) {
      showError(pane, data.error);
    } else if (data.output) {
      start(pane, data.output, data.screen);
    }
  }
});

post('ready');
