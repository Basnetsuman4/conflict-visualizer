'use strict';

// This function is serialized into the sandboxed Final iframe.
function mountConflictOverlays(token, nonce) {
  const expansion = 6;
  const labelHeight = 17;
  const ns = 'http://www.w3.org/2000/svg';
  const selector = '[data-visualmerge-unresolved]';
  const host = document.createElement('visualmerge-conflicts');
  host.setAttribute('aria-hidden', 'true');
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.nonce = nonce;
  style.textContent = [
    ':host{all:initial!important;position:fixed!important;inset:0!important;width:auto!important;height:auto!important;',
    'margin:0!important;padding:0!important;border:0!important;background:transparent!important;overflow:hidden!important;',
    'z-index:2147483647!important;pointer-events:none!important;box-sizing:border-box!important}',
    ':host::backdrop{background:transparent;pointer-events:none}',
    'svg,.badges{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}',
    '.badge{position:absolute;box-sizing:border-box;height:17px;padding:0 5px;border:1px solid #e99aa2;',
    'border-radius:4px;background:#fff5f6;color:#a32136;font:700 11px/15px system-ui,sans-serif;',
    'white-space:nowrap;pointer-events:none;box-shadow:0 1px 2px #68213026}'
  ].join('');
  const svg = document.createElementNS(ns, 'svg');
  const tints = document.createElementNS(ns, 'g');
  tints.setAttribute('fill', '#dc263a');
  tints.setAttribute('opacity', '0.25');
  svg.append(tints);
  const badges = document.createElement('div');
  badges.className = 'badges';
  shadow.append(style, svg, badges);
  document.body.append(host);
  if (typeof host.showPopover === 'function') {
    host.setAttribute('popover', 'manual');
    try { host.showPopover(); } catch { host.removeAttribute('popover'); }
  }

  const numberList = element => (element.getAttribute('data-visualmerge-unresolved') ?? '')
    .split(/\s+/).filter(Boolean).map(Number).filter(Number.isSafeInteger);
  const observed = new Set();
  const observer = new ResizeObserver(() => schedule());
  observer.observe(document.documentElement);
  let queued = false;
  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      paint();
    });
  }

  function clipping(element, width, height) {
    const bounds = { left: 0, top: 0, right: width, bottom: height };
    for (let parent = element.parentElement; parent && parent !== document.documentElement; parent = parent.parentElement) {
      if (parent === document.body) continue;
      const css = getComputedStyle(parent);
      const clipX = /^(auto|scroll|hidden|clip|overlay)$/.test(css.overflowX);
      const clipY = /^(auto|scroll|hidden|clip|overlay)$/.test(css.overflowY);
      if (!clipX && !clipY) continue;
      const rect = parent.getBoundingClientRect();
      const left = rect.left + parent.clientLeft;
      const top = rect.top + parent.clientTop;
      if (clipX) {
        bounds.left = Math.max(bounds.left, left);
        bounds.right = Math.min(bounds.right, left + parent.clientWidth);
      }
      if (clipY) {
        bounds.top = Math.max(bounds.top, top);
        bounds.bottom = Math.min(bounds.bottom, top + parent.clientHeight);
      }
    }
    return bounds;
  }

  function labelPosition(rect, width, height, placed, occupied) {
    const clampX = value => Math.max(1, Math.min(value, document.documentElement.clientWidth - width - 1));
    const clampY = value => Math.max(1, Math.min(value, document.documentElement.clientHeight - height - 1));
    const overlap = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    const candidates = [
      [rect.right - width, rect.top - height - 1], [rect.right + 1, rect.top],
      [rect.right - width, rect.bottom + 1], [rect.left - width - 1, rect.top],
      [rect.right - width, rect.top - 5], [rect.left, rect.bottom - height]
    ].map(([x, y]) => {
      const left = clampX(x);
      const top = clampY(y);
      return { left, top, right: left + width, bottom: top + height };
    });
    return candidates.find(candidate => !placed.some(other => overlap(candidate, other))
      && !occupied.some(other => overlap(candidate, other)))
      ?? candidates.find(candidate => !placed.some(other => overlap(candidate, other))) ?? candidates[0];
  }

  function paint() {
    const width = document.documentElement.clientWidth;
    const height = document.documentElement.clientHeight;
    const elements = new Set(document.querySelectorAll(selector));
    for (const element of observed) {
      if (!elements.has(element)) { observer.unobserve(element); observed.delete(element); }
    }
    const boxes = document.createDocumentFragment();
    const labels = new Map();
    const occupied = [];
    for (const element of elements) {
      if (!observed.has(element)) { observer.observe(element); observed.add(element); }
      if (getComputedStyle(element).visibility !== 'visible') continue;
      const ids = numberList(element);
      const clip = clipping(element, width, height);
      for (const rect of element.getClientRects()) {
        if (!rect.width || !rect.height || rect.left >= clip.right || rect.right <= clip.left
            || rect.top >= clip.bottom || rect.bottom <= clip.top) continue;
        const left = Math.max(clip.left, rect.left - expansion);
        const top = Math.max(clip.top, rect.top - expansion);
        const right = Math.min(clip.right, rect.right + expansion);
        const bottom = Math.min(clip.bottom, rect.bottom + expansion);
        const block = document.createElementNS(ns, 'rect');
        for (const [name, value] of Object.entries({
          x: left, y: top, width: right - left, height: bottom - top, rx: 5
        })) block.setAttribute(name, String(value));
        block.dataset.conflicts = ids.join(' ');
        boxes.append(block);
        const covered = { left, top, right, bottom };
        occupied.push(covered);
        for (const id of ids) if (!labels.has(id)) labels.set(id, covered);
      }
    }
    tints.replaceChildren(boxes);
    badges.replaceChildren();
    const placed = [];
    for (const [id, rect] of [...labels.entries()].sort(([left], [right]) => left - right)) {
      const label = document.createElement('span');
      label.className = 'badge';
      label.dataset.conflict = String(id);
      label.textContent = 'Conflict ' + id;
      badges.append(label);
      const location = labelPosition(rect, label.offsetWidth, labelHeight, placed, occupied);
      label.style.left = location.left + 'px';
      label.style.top = location.top + 'px';
      placed.push(location);
    }
  }

  addEventListener('scroll', schedule, { capture: true, passive: true });
  addEventListener('resize', schedule);
  document.addEventListener('load', schedule, true);
  document.fonts?.ready.then(schedule);
  new MutationObserver(records => {
    if (records.some(record => record.target !== host)) schedule();
  }).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
  addEventListener('message', event => {
    if (event.source !== parent || event.data?.visualmergeJump !== token) return;
    const id = event.data.id;
    const element = [...document.querySelectorAll(selector)].find(candidate =>
      numberList(candidate).includes(id) && candidate.getClientRects().length
      && getComputedStyle(candidate).visibility === 'visible');
    if (element) {
      element.scrollIntoView({ block: 'center', inline: 'nearest' });
      schedule();
    }
    parent.postMessage({ visualmerge: token, state: 'jumped', id, found: Boolean(element) }, '*');
  });
  schedule();
}


