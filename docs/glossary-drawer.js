/*
 * Glossary side drawer for every docs page (needs glossary-data.js first).
 *
 * 1. A tab on the right edge opens a drawer with the whole glossary,
 *    searchable and filterable by category. The open/closed state is kept
 *    in localStorage, so on a wide screen the glossary stays beside the text
 *    while moving between PR pages.
 * 2. Glossary terms in the page text are highlighted. Clicking one opens
 *    the drawer, expands that entry and scrolls the list to it.
 *
 * Highlighting rules (kept conservative so the pages stay readable):
 *   - only the first occurrence of each term per <section> (or per stepper
 *     detail panel) is marked;
 *   - code, headings, links, buttons, <summary>, form controls, SVG, the
 *     terminal blocks and the top-page glossary are left alone;
 *   - ASCII names must stand on word boundaries, and names with two or more
 *     capitals (MAC, IPv4, CR3) match case-sensitively;
 *   - a katakana name must not be part of a longer katakana word
 *     (ページ inside ページング is not a match).
 * Glossary text is always inserted with textContent, never as markup.
 */
(() => {
  'use strict';
  const DATA = window.GLOSSARY;
  if (!DATA) return;
  const CATS = window.GLOSSARY_CATEGORIES || {};
  const PAGES = window.GLOSSARY_PAGES || {};
  const STORE = 'papi-glossary-open';
  // Wide enough to show the drawer beside the text instead of over it.
  const WIDE = window.matchMedia('(min-width: 1100px)');
  // Names too generic to highlight: "ページ" is also a web page here.
  const NO_HIGHLIGHT = new Set(['ページ', 'page', '例外', 'exception']);
  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'CODE', 'PRE', 'KBD', 'SAMP', 'A', 'BUTTON',
    'INPUT', 'TEXTAREA', 'SELECT', 'OPTION', 'LABEL', 'SUMMARY', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6']);
  const SKIP_AREAS = '.glossary, .gl-drawer, .terminal, .destination, .step-list, .chips, .eyebrow, nav, header, footer, [data-no-glossary]';

  const make = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };

  const entries = DATA.map(([en, ja, cat, dJa, dEn, pr], i) => ({ i, en, ja, cat, dJa, dEn, pr }));

  // ---------------------------------------------------------------- names
  // "MMIO (Memory-Mapped I/O)" -> MMIO, Memory-Mapped I/O
  // "Ring 0 / Ring 3"          -> Ring 0, Ring 3  (only " / " with spaces
  //                               splits, so "I/O" and "TCP/IP" stay whole)
  function namesOf(label) {
    const m = label.match(/^(.*?)\s*[（(]([^）)]*)[）)]\s*$/);
    const parts = m ? [m[1], m[2]] : [label];
    return parts.flatMap(p => p.split(/\s+\/\s+/)).map(s => s.trim())
      .filter(s => s.length >= 2 && !/^[\d\s.]+$/.test(s) && !NO_HIGHLIGHT.has(s.toLowerCase()));
  }
  const byName = new Map(); // lower-cased name -> [{ entry, name, exact }]
  for (const e of entries) {
    for (const name of new Set([...namesOf(e.en), ...namesOf(e.ja)])) {
      const key = name.toLowerCase();
      if (!byName.has(key)) byName.set(key, []);
      byName.get(key).push({ entry: e, name, exact: /[A-Z].*[A-Z]/.test(name) });
    }
  }
  const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Longest first, so "Page fault" wins over "Page" at the same position.
  const pattern = new RegExp([...byName.values()].map(c => c[0].name)
    .sort((a, b) => b.length - a.length).map(escape).join('|'), 'gi');

  const isWord = c => /[A-Za-z0-9_]/.test(c);
  const isKata = c => /[゠-ヿ]/.test(c);
  function standsAlone(text, start, end) {
    const first = text[start], last = text[end - 1];
    const prev = text[start - 1] || '', next = text[end] || '';
    if (isWord(first) && isWord(prev)) return false;
    if (isWord(last) && isWord(next)) return false;
    if (isKata(first) && isKata(prev)) return false;
    if (isKata(last) && isKata(next)) return false;
    return true;
  }
  function lookup(found) {
    const list = byName.get(found.toLowerCase()) || [];
    const hit = list.find(c => !c.exact || c.name === found);
    return hit && hit.entry;
  }

  // ----------------------------------------------------------- highlight
  // Each scope remembers which entries it has already marked.
  const seen = new WeakMap();
  const scopeOf = el => el.closest('.step-detail, section') || document.body;
  function seenIn(scope) {
    if (!seen.has(scope)) seen.set(scope, new Set());
    return seen.get(scope);
  }
  function skipped(el) {
    for (let p = el; p && p !== document.body; p = p.parentElement) {
      if (SKIP_TAGS.has(p.tagName) || p instanceof SVGElement) return true;
    }
    return !!el.closest(SKIP_AREAS);
  }
  function termButton(text, e) {
    const b = make('button', 'gl-term', text);
    b.type = 'button';
    b.dataset.gl = e.i;
    b.title = `${e.ja} / ${e.en}`;
    b.setAttribute('aria-controls', 'gl-drawer');
    return b;
  }
  function markText(node) {
    const text = node.nodeValue;
    const marked = seenIn(scopeOf(node.parentElement));
    let frag = null, last = 0, m;
    pattern.lastIndex = 0;
    while ((m = pattern.exec(text))) {
      const start = m.index, end = start + m[0].length;
      const e = lookup(m[0]);
      if (!e || marked.has(e.i) || !standsAlone(text, start, end)) continue;
      marked.add(e.i);
      frag = frag || document.createDocumentFragment();
      frag.append(text.slice(last, start), termButton(m[0], e));
      last = end;
    }
    if (frag) {
      frag.append(text.slice(last));
      node.replaceWith(frag);
    }
  }
  function markIn(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: n => (n.nodeValue.trim() && !skipped(n.parentElement)) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT,
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(markText); // collect first: markText replaces nodes
  }

  // --------------------------------------------------------------- drawer
  function buildDrawer() {
    const drawer = make('aside', 'gl-drawer');
    drawer.id = 'gl-drawer';
    drawer.setAttribute('aria-label', '用語集');
    const head = make('div', 'gl-head');
    const title = make('div', 'gl-title');
    title.append(make('strong', '', '用語集'), make('span', 'gl-sub', 'GLOSSARY'));
    const count = make('span', 'gl-count');
    count.setAttribute('aria-live', 'polite');
    const close = make('button', 'gl-close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', '用語集を閉じる');
    head.append(title, count, close);

    const tools = make('div', 'gl-tools');
    const search = make('input');
    search.type = 'search';
    search.id = search.name = 'gl-search';
    search.placeholder = '検索: CR3, descriptor, 輻輳 …';
    search.setAttribute('aria-label', '用語を検索');
    search.autocomplete = 'off';
    const select = make('select');
    select.id = select.name = 'gl-category';
    select.setAttribute('aria-label', '分野で絞り込む');
    select.append(new Option(`すべての分野（${entries.length}）`, 'all'));
    for (const [key, label] of Object.entries(CATS)) {
      select.append(new Option(`${label}（${entries.filter(e => e.cat === key).length}）`, key));
    }
    tools.append(search, select);

    const list = make('div', 'gl-list');
    const items = new Map();
    const sorted = [...entries].sort((a, b) => a.en.localeCompare(b.en, 'en', { sensitivity: 'base' }));
    for (const e of sorted) {
      const item = make('details', 'gl-item');
      item.id = `gl-item-${e.i}`;
      const sum = make('summary');
      const names = make('span', 'gl-names');
      names.append(make('span', 'gl-en', e.en), make('span', 'gl-ja', e.ja));
      sum.append(names, make('span', 'gl-cat', CATS[e.cat] || e.cat));
      item.append(sum, make('p', 'gl-desc', e.dJa), make('p', 'gl-desc-en', e.dEn));
      if (e.pr) {
        const a = make('a', 'gl-pr', `${e.pr} で登場 →`);
        a.href = PAGES[e.pr] || 'pr-roadmap.html';
        item.append(a);
      }
      list.append(item);
      items.set(e.i, { item, e, text: [e.en, e.ja, e.dJa, e.dEn].join(' ').toLowerCase() });
    }
    const empty = make('p', 'gl-empty', '該当する用語はありません。');
    list.append(empty);
    drawer.append(head, tools, list);

    const tab = make('button', 'gl-tab', '用語集');
    tab.type = 'button';
    tab.setAttribute('aria-controls', 'gl-drawer');
    document.body.append(tab, drawer);
    return { drawer, tab, close, search, select, list, items, count, empty };
  }

  document.addEventListener('DOMContentLoaded', () => {
    const ui = buildDrawer();
    const root = document.documentElement;

    function render() {
      const q = ui.search.value.trim().toLowerCase();
      const cat = ui.select.value;
      let shown = 0;
      for (const { item, e, text } of ui.items.values()) {
        const ok = (cat === 'all' || e.cat === cat) && (!q || text.includes(q));
        item.hidden = !ok;
        if (ok) shown++;
      }
      ui.empty.hidden = shown > 0;
      ui.count.textContent = `${shown} / ${entries.length} 語`;
    }

    function setOpen(open, remember = true) {
      root.classList.toggle('gl-open', open);
      ui.drawer.inert = !open; // closed drawer is skipped by Tab and screen readers
      ui.tab.setAttribute('aria-expanded', String(open));
      if (remember) {
        try { localStorage.setItem(STORE, open ? '1' : '0'); } catch { /* private mode */ }
      }
    }

    let revealed = null;
    function reveal(i) {
      const found = ui.items.get(i);
      if (!found) return;
      setOpen(true);
      // Clear filters that would hide the entry.
      if (found.item.hidden) { ui.search.value = ''; ui.select.value = 'all'; render(); }
      if (revealed && revealed !== found.item) revealed.open = false;
      found.item.open = true;
      revealed = found.item;
      ui.list.scrollTop = found.item.offsetTop - ui.list.offsetTop - 8;
      found.item.classList.remove('gl-flash');
      void found.item.offsetWidth; // restart the flash animation
      found.item.classList.add('gl-flash');
      found.item.querySelector('summary').focus({ preventScroll: true });
    }

    ui.tab.addEventListener('click', () => { setOpen(true); ui.search.focus(); });
    ui.close.addEventListener('click', () => { setOpen(false); ui.tab.focus(); });
    ui.search.addEventListener('input', render);
    ui.select.addEventListener('change', render);
    document.addEventListener('click', ev => {
      const term = ev.target.closest && ev.target.closest('.gl-term');
      if (term) reveal(Number(term.dataset.gl));
    });
    document.addEventListener('keydown', ev => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
      if (ev.key === 'Escape' && root.classList.contains('gl-open')) {
        if (document.activeElement === ui.search && ui.search.value) { ui.search.value = ''; render(); return; }
        setOpen(false);
        ui.tab.focus();
      } else if (ev.key === '/' && !typing && !ev.metaKey && !ev.ctrlKey) {
        // "/" opens the drawer and focuses its search box.
        ev.preventDefault();
        setOpen(true);
        ui.search.focus();
      }
    });

    render();
    let stored = null;
    try { stored = localStorage.getItem(STORE); } catch { /* private mode */ }
    // Reopen only where the drawer fits beside the text; on a phone it
    // would cover the page on every navigation.
    setOpen(stored === '1' && WIDE.matches, false);

    markIn(document.querySelector('main') || document.body);

    // Stepper panels re-render their text from data-detail on every step.
    // Re-mark them, pausing the observer so our own edits are not re-seen.
    const observer = new MutationObserver(records => {
      const panels = new Set(records.map(r => r.target.closest?.('.step-detail') || r.target));
      observer.disconnect();
      for (const p of panels) { seen.delete(p); markIn(p); }
      watch();
    });
    const panels = document.querySelectorAll('.step-detail');
    const watch = () => panels.forEach(p => observer.observe(p, { childList: true, subtree: true }));
    watch();
  });
})();
