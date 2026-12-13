/*
 * Shared behavior for the per-PR explainer pages.
 *
 * 1. Steppers: a [data-stepper] element contains
 *      <ol class="step-list"><li data-title="…" data-detail="…">label</li>…</ol>
 *    and an SVG whose elements carry data-on="1 2 5" (the steps in which
 *    they are emphasized). The script turns the <li>s into buttons, and on
 *    each step adds .is-on to matching elements and .is-off to the rest.
 *    Arrow keys work while focus is inside the step list.
 *
 * 2. window.PR helpers used by page-specific inline scripts:
 *      PR.parseHex(text)  -> BigInt or null (accepts 0x, _ separators)
 *      PR.hex(big, width) -> "0x0000_1234" style string
 *      PR.bits(big, hi, lo) -> BigInt of bits hi..lo (inclusive)
 *      PR.bitRow(el, fields) renders a register as labeled bit fields.
 *    BigInt is used everywhere because 64-bit addresses do not fit in a
 *    JavaScript Number without losing the low bits.
 */
(() => {
  'use strict';

  const PR = {
    parseHex(text) {
      const t = String(text).trim().replace(/_/g, '').toLowerCase();
      if (!/^(0x)?[0-9a-f]{1,16}$/.test(t)) return null;
      return BigInt(t.startsWith('0x') ? t : '0x' + t);
    },
    hex(value, width = 16) {
      const raw = BigInt.asUintN(64, BigInt(value)).toString(16).padStart(width, '0');
      // Group by 4 hex digits from the right, like Rust's `0x0000_1234` style.
      const groups = [];
      for (let i = raw.length; i > 0; i -= 4) groups.unshift(raw.slice(Math.max(0, i - 4), i));
      return '0x' + groups.join('_');
    },
    bits(value, hi, lo) {
      const width = BigInt(hi - lo + 1);
      return (BigInt(value) >> BigInt(lo)) & ((1n << width) - 1n);
    },
    bin(value, width) {
      return BigInt(value).toString(2).padStart(width, '0');
    },
    /*
     * fields: [{ hi, lo, name, cls?, show?: 'bin'|'hex'|'dec' }], most
     * significant first. Each field is drawn as a cell whose width grows
     * with the number of bits, so a 9-bit table index looks wider than a
     * single flag bit.
     */
    bitRow(el, value, fields) {
      el.textContent = '';
      for (const f of fields) {
        const n = f.hi - f.lo + 1;
        const v = PR.bits(value, f.hi, f.lo);
        const cell = document.createElement('div');
        cell.className = 'bitfield ' + (f.cls || '') + (n === 1 && v === 1n ? ' on' : '');
        cell.style.flexGrow = String(Math.max(1, Math.min(n, 16)));
        const shown = f.show === 'hex' ? PR.hex(v, Math.ceil(n / 4)).replace(/^0x/, '')
          : f.show === 'dec' ? v.toString()
          : PR.bin(v, n);
        cell.innerHTML = `<div class="bits"></div><div class="name"></div><div class="range"></div>`;
        cell.children[0].textContent = shown;
        cell.children[1].textContent = f.name;
        cell.children[2].textContent = n === 1 ? `bit ${f.lo}` : `${f.hi}..${f.lo}`;
        cell.title = `${f.name}: ${f.hi === f.lo ? 'bit ' + f.lo : 'bits ' + f.hi + '..' + f.lo} = ${v} (0x${v.toString(16)})`;
        el.appendChild(cell);
      }
    },
    /*
     * Draws a descriptor ring as a row of slots (used by PR-03/PR-04).
     *   state.slots:    [{ owner: 'cpu'|'nic'|'done'|'empty', text, sub }]
     *   state.pointers: [{ at, label, side: 'top'|'bottom', cls }]
     * The ring is drawn unrolled; a dashed return arrow shows that index
     * N-1 wraps to 0. Owner colors match the legend on the pages.
     */
    ring(svg, state) {
      const n = state.slots.length;
      const w = 78, gap = 8, x0 = 30, y = 70, h = 64;
      const ns = 'http://www.w3.org/2000/svg';
      const el = (tag, attrs, text) => {
        const e = document.createElementNS(ns, tag);
        for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
        if (text !== undefined) e.textContent = text;
        svg.appendChild(e);
        return e;
      };
      svg.textContent = '';
      const width = x0 * 2 + n * (w + gap);
      svg.setAttribute('viewBox', `0 0 ${width} 220`);
      const color = { cpu: 'var(--cpu-own)', nic: 'var(--nic-own)', done: 'var(--green)', empty: 'var(--line)' };
      state.slots.forEach((s, i) => {
        const x = x0 + i * (w + gap);
        el('rect', { x, y, width: w, height: h, rx: 6, fill: color[s.owner] || 'var(--line)', 'fill-opacity': s.owner === 'empty' ? 0.25 : 0.18, stroke: color[s.owner] || 'var(--line)', 'stroke-width': 1.5 });
        el('text', { x: x + 8, y: y + 18, class: 'svg-small' }, `#${i}`);
        el('text', { x: x + 8, y: y + 38, class: 'svg-label', style: 'font-size:11.5px' }, s.text || '');
        if (s.sub) el('text', { x: x + 8, y: y + 54, class: 'svg-small' }, s.sub);
      });
      // wrap-around arrow from the last slot back to slot 0
      const last = x0 + (n - 1) * (w + gap) + w;
      el('path', { d: `M${last} ${y + h / 2} h14 v${h / 2 + 46} H${x0 - 14} v-${h / 2 + 46} h12`, fill: 'none', stroke: 'var(--muted)', 'stroke-dasharray': '4 4', 'marker-end': 'url(#ring-ah)' });
      const defs = el('defs', {});
      defs.innerHTML = '<marker id="ring-ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="var(--muted)"/></marker>';
      const used = {};
      for (const p of state.pointers || []) {
        const key = p.side + p.at;
        const stack = used[key] = (used[key] || 0) + 1;
        const cx = x0 + p.at * (w + gap) + w / 2;
        const c = p.cls === 'nic' ? 'var(--nic-own)' : p.cls === 'cpu' ? 'var(--cpu-own)' : 'var(--ink)';
        if (p.side === 'top') {
          const ty = y - 12 - (stack - 1) * 18;
          el('path', { d: `M${cx} ${ty + 2} v8`, stroke: c, 'stroke-width': 2 });
          el('text', { x: cx, y: ty - 2, 'text-anchor': 'middle', style: `fill:${c};font-size:12px;font-weight:700` }, p.label);
        } else {
          const ty = y + h + 22 + (stack - 1) * 18;
          el('path', { d: `M${cx} ${y + h + 2} v8`, stroke: c, 'stroke-width': 2 });
          el('text', { x: cx, y: ty, 'text-anchor': 'middle', style: `fill:${c};font-size:12px;font-weight:700` }, p.label);
        }
      }
    },
  };
  window.PR = PR;

  function initStepper(root) {
    const list = root.querySelector('.step-list');
    const items = [...list.children];
    const detail = root.querySelector('.step-detail');
    const parts = [...root.querySelectorAll('[data-on]')];
    let current = 1;

    items.forEach((li, i) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.innerHTML = `<span class="n">${String(i + 1).padStart(2, '0')}</span><span></span>`;
      button.lastChild.textContent = li.textContent.trim();
      button.addEventListener('click', () => go(i + 1));
      li.dataset.label = li.textContent.trim();
      li.textContent = '';
      li.appendChild(button);
    });

    function go(step) {
      current = Math.min(Math.max(step, 1), items.length);
      items.forEach((li, i) => {
        const b = li.firstChild;
        if (i + 1 === current) b.setAttribute('aria-current', 'step');
        else b.removeAttribute('aria-current');
      });
      for (const p of parts) {
        // data-on lists step numbers; "*" means visible in every step.
        const steps = p.dataset.on.split(/[\s,]+/);
        const on = steps.includes('*') || steps.includes(String(current));
        p.classList.toggle('is-on', on);
        p.classList.toggle('is-off', !on);
      }
      const li = items[current - 1];
      if (detail) {
        detail.innerHTML = '<strong class="t"></strong><div></div>';
        detail.firstChild.textContent = `${current}. ${li.dataset.title || li.dataset.label}`;
        // data-detail is author-written markup in this repository, not user input.
        detail.lastChild.innerHTML = li.dataset.detail || '';
      }
      root.dispatchEvent(new CustomEvent('stepchange', { detail: current }));
    }

    root.querySelector('[data-prev]')?.addEventListener('click', () => go(current - 1));
    root.querySelector('[data-next]')?.addEventListener('click', () => go(current + 1));
    list.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { e.preventDefault(); go(current + 1); list.querySelector('[aria-current]')?.focus(); }
      if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { e.preventDefault(); go(current - 1); list.querySelector('[aria-current]')?.focus(); }
    });
    go(1);
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('[data-stepper]').forEach(initStepper);
  });
})();
