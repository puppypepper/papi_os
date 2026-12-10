/*
 * Renders the bilingual glossary on the top page from glossary-data.js.
 * Search matches English, Japanese and both descriptions, case-insensitive.
 * Category buttons filter by area. Everything is built with textContent,
 * so glossary text can never inject markup.
 */
(() => {
  'use strict';
  // PRs that have an explainer page; other PR tags link to the PR roadmap.
  const PAGES = {
    'PR-01': 'pr-01-nic-mmio.html',
    'PR-02': 'pr-02-dma-memory.html',
    'PR-03': 'pr-03-tx.html',
    'PR-04': 'pr-04-rx.html',
    'PR-05': 'pr-05-nic-irq.html',
  };

  document.addEventListener('DOMContentLoaded', () => {
    const root = document.getElementById('glossary');
    if (!root || !window.GLOSSARY) return;
    const list = root.querySelector('.glossary-list');
    const input = root.querySelector('input[type=search]');
    const filters = root.querySelector('.filters');
    const count = root.querySelector('.glossary-count');
    const cats = window.GLOSSARY_CATEGORIES;
    const terms = [...window.GLOSSARY].sort((a, b) => a[0].localeCompare(b[0], 'en', { sensitivity: 'base' }));
    let category = 'all';

    const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };

    // Category filter buttons (with per-category counts).
    const addFilter = (key, label) => {
      const b = make('button', '', label);
      b.type = 'button';
      b.dataset.cat = key;
      b.setAttribute('aria-pressed', key === category ? 'true' : 'false');
      b.addEventListener('click', () => {
        category = key;
        filters.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x.dataset.cat === key ? 'true' : 'false'));
        render();
      });
      filters.appendChild(b);
    };
    addFilter('all', `すべて ${terms.length}`);
    for (const [key, label] of Object.entries(cats)) addFilter(key, `${label} ${terms.filter(t => t[2] === key).length}`);

    // Build every card once; filtering only toggles `hidden`.
    const cards = terms.map(([en, ja, cat, dJa, dEn, pr]) => {
      const card = make('article', 'term');
      const head = make('div', 'head');
      const names = make('div');
      names.append(make('div', 'en', en), make('div', 'ja', ja));
      head.append(names, make('span', 'cat', cats[cat] || cat));
      card.append(head, make('p', '', dJa), make('p', 'en-desc', dEn));
      if (pr) {
        const a = make('a', 'pr', `${pr} で登場 →`);
        a.href = PAGES[pr] || 'pr-roadmap.html';
        card.appendChild(a);
      }
      list.appendChild(card);
      return { card, cat, text: [en, ja, dJa, dEn].join(' ').toLowerCase() };
    });

    function render() {
      const q = input.value.trim().toLowerCase();
      let shown = 0;
      for (const c of cards) {
        const ok = (category === 'all' || c.cat === category) && (!q || c.text.includes(q));
        c.card.hidden = !ok;
        if (ok) shown++;
      }
      count.textContent = `${shown} / ${terms.length} 語`;
    }
    input.addEventListener('input', render);
    render();
  });
})();
