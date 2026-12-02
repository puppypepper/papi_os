/*
 * A buildless, browser-only viewer. Curriculum stays in roadmap-data.js;
 * this file owns selection, accessibility, and private learning progress.
 * No requests are sent when checking a task or writing a note. Storage can
 * be unavailable in private/restricted browsers, so in-memory operation and
 * JSON export must continue even when localStorage throws.
 */
(() => {
  'use strict';
  const data = window.PAPI_ROADMAP;
  const storageKey = 'papi-os-learning-roadmap-v1';
  const ns = 'http://www.w3.org/2000/svg';
  const byId = new Map(data.milestones.map(m => [m.id, m]));
  const tracks = new Map(data.tracks.map(t => [t.id, t]));
  // Resolve track colors through CSS variables so switching themes recolors
  // SVG nodes, dependency lines, filters, and details without rebuilding them.
  const trackColor = id => `var(--track-${id}, ${tracks.get(id).color})`;
  const $ = id => document.getElementById(id);
  const escape = value => String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
  const keyFor = (m, kind, i) => `${m.id}:${kind}:${i}`;
  const keysFor = m => [...m.tasks.map((_, i) => keyFor(m, 'task', i)), ...m.checks.map((_, i) => keyFor(m, 'verify', i))];
  const allowedChecks = new Set(data.milestones.flatMap(keysFor));
  const emptyState = () => ({ version: 1, checks: {}, completed: {}, notes: {} });
  let progress = emptyState();
  let filter = 'all';
  let view = 'map';
  let selected = byId.has(location.hash.slice(1)) ? location.hash.slice(1) : 'nic-discovery';
  let storageWarning = false;
  const evidenceNames = { source: 'ソースに実装あり', partial: '一部あり・要確認', planned: 'これから作る' };

  /*
   * Both imported files and localStorage are untrusted inputs. Only known
   * milestone/task ids and bounded string notes are copied into fresh maps.
   * Completion is never accepted unless all implementation AND verification
   * checks for that milestone are true. This also handles older snapshots
   * when new verification items have been added to the curriculum.
   */
  function validateState(raw) {
    if (!raw || raw.version !== 1 || !raw.checks || typeof raw.checks !== 'object' || Array.isArray(raw.checks)) throw new Error('対応する進捗データではありません。');
    const clean = emptyState();
    for (const key of allowedChecks) if (raw.checks[key] === true) clean.checks[key] = true;
    for (const m of data.milestones) {
      if (raw.completed?.[m.id] === true && keysFor(m).every(key => clean.checks[key])) clean.completed[m.id] = true;
      if (typeof raw.notes?.[m.id] === 'string') clean.notes[m.id] = raw.notes[m.id].slice(0, 10000);
    }
    return clean;
  }
  try {
    const raw = localStorage.getItem(storageKey);
    if (raw) progress = validateState(JSON.parse(raw));
  } catch {
    storageWarning = true;
  }
  function feedback(message) { $('feedback').textContent = message; }
  function save() {
    try { localStorage.setItem(storageKey, JSON.stringify(progress)); }
    catch { storageWarning = true; feedback('ブラウザへの保存ができません。ページを閉じる前に「進捗を書き出す」を使ってください。'); }
  }
  function count(m) { return keysFor(m).filter(key => progress.checks[key]).length; }
  function ready(m) { return m.deps.every(id => progress.completed[id]); }

  // Coordinates only describe the curriculum. This is deliberately not an
  // animated kernel simulation: every runtime visualization is a future task.
  const positions = {
    baseline: [22, 65], 'boot-check': [22, 150], 'nic-discovery': [22, 235],
    dma: [22, 325], nic: [22, 410], arp: [22, 495], ipv4: [22, 580], udp: [22, 665],
    runtime: [286, 665], 'tcp-connect': [286, 750], 'tcp-reliable': [286, 835], http: [286, 920],
    dns: [286, 1005], elf: [286, 1090], 'user-mode': [286, 1175],
    'trace-contract': [550, 750], 'trace-stream': [550, 1005], 'learning-os': [550, 1175],
  };
  function svgElement(name, attrs = {}, text = '') {
    const el = document.createElementNS(ns, name);
    for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
    if (text) el.textContent = text;
    return el;
  }
  function renderMap() {
    const svg = $('roadmap');
    svg.replaceChildren();
    svg.setAttribute('viewBox', '0 0 800 1280');
    const defs = svgElement('defs');
    const marker = svgElement('marker', { id: 'dependency-arrow', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 5, markerHeight: 5, orient: 'auto-start-reverse' });
    marker.append(svgElement('path', { d: 'M 1 1 L 9 5 L 1 9', fill: 'none', stroke: '#8a95a7', 'stroke-width': 1.5 }));
    defs.append(marker); svg.append(defs);
    const headings = [[22, 'KERNEL / NETWORK', 'network'], [286, 'RUST / HTTP', 'program'], [550, 'OBSERVABILITY', 'visual']];
    for (const [x, title, track] of headings) svg.append(svgElement('text', { x, y: 30, class: 'lane-label', style: `--track:${trackColor(track)}` }, title));
    for (const m of data.milestones) {
      const [x, y] = positions[m.id];
      for (const dep of m.deps) {
        const [dx, dy] = positions[dep];
        let d;
        if (x === dx) {
          // Long same-lane dependencies use an outside gutter so they never
          // obscure intermediate node labels (e.g. runtime → ELF loader).
          d = y - dy > 110
            ? `M ${dx + 225} ${dy + 32} C ${dx + 248} ${dy + 32},${dx + 248} ${dy + 32},${dx + 248} ${dy + 65} L ${dx + 248} ${y + 5} Q ${dx + 248} ${y + 32},${x + 225} ${y + 32}`
            : `M ${dx + 14} ${dy + 64} L ${x + 14} ${y}`;
        } else {
          const startX = dx + 225;
          const mid = (startX + x) / 2;
          d = `M ${startX} ${dy + 32} C ${mid} ${dy + 32},${mid} ${y + 32},${x} ${y + 32}`;
        }
        const related = m.id === selected || dep === selected;
        const faded = filter !== 'all' && m.track !== filter && byId.get(dep).track !== filter;
        svg.append(svgElement('path', { d, class: `route-line${related ? ' related' : ''}${faded ? ' faded' : ''}`, style: `--track:${trackColor(m.track)}`, 'marker-end': 'url(#dependency-arrow)', 'aria-hidden': 'true' }));
      }
    }
    for (const m of data.milestones) {
      const [x, y] = positions[m.id];
      const faded = filter !== 'all' && m.track !== filter;
      const g = svgElement('g', { class: `map-node${selected === m.id ? ' selected' : ''}${faded ? ' faded' : ''}`, transform: `translate(${x} ${y})`, role: 'button', tabindex: faded ? -1 : 0, 'aria-label': `${m.code} ${m.title}、${evidenceNames[m.evidence]}${progress.completed[m.id] ? '、学習完了' : ''}`, 'aria-pressed': selected === m.id, style: `--track:${trackColor(m.track)}`, 'data-milestone': m.id });
      g.append(svgElement('rect', { class: 'node-bg', width: 225, height: 64, rx: 7 }));
      g.append(svgElement('circle', { class: `station ${progress.completed[m.id] ? 'complete' : m.evidence}`, cx: 14, cy: 16, r: 5 }));
      if (progress.completed[m.id]) g.append(svgElement('text', { class: 'station-text', x: 10.5, y: 20 }, '✓'));
      g.append(svgElement('text', { class: 'node-code', x: 27, y: 20 }, m.code));
      if (m.optional) g.append(svgElement('text', { class: 'node-option', x: 177, y: 19 }, m.support ? '補助' : '発展'));
      g.append(svgElement('text', { class: 'node-title', x: 13, y: 39 }, m.title));
      g.append(svgElement('text', { class: 'node-sub', x: 13, y: 54 }, m.subtitle));
      g.addEventListener('click', () => select(m.id, { focus: matchMedia('(max-width: 840px)').matches, fromMap: true }));
      g.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); select(m.id, { focus: matchMedia('(max-width: 840px)').matches, fromMap: true }); }
      });
      svg.append(g);
    }
  }
  function renderList() {
    const items = data.milestones.filter(m => filter === 'all' || m.track === filter);
    $('milestone-list').innerHTML = items.map(m => `<button class="list-item${selected === m.id ? ' selected' : ''}" style="--track:${trackColor(m.track)}" data-select="${m.id}" aria-pressed="${selected === m.id}"><span class="list-code">${m.code}</span><span><strong>${escape(m.title)}</strong><small>${escape(m.subtitle)}${m.optional && !m.support ? ' · 発展' : ''}</small></span><span class="list-check" aria-label="${progress.completed[m.id] ? '学習完了' : '未完了'}">${progress.completed[m.id] ? '✓' : ''}</span></button>`).join('');
    $('no-results').hidden = items.length > 0;
    $('milestone-list').querySelectorAll('[data-select]').forEach(button => button.addEventListener('click', () => select(button.dataset.select, { focus: matchMedia('(max-width: 840px)').matches })));
  }
  function checklist(m, kind, items) {
    return `<ul class="task-list">${items.map((item, i) => {
      const key = keyFor(m, kind, i);
      return `<li><label><input type="checkbox" data-check="${key}" ${progress.checks[key] ? 'checked' : ''}><span>${escape(item)}</span></label></li>`;
    }).join('')}</ul>`;
  }
  function promptFor(m) {
    return `papi_osの${m.code}「${m.title}」に取り組みたい。\n今回の到達点：${m.goal}\nまず最初の小課題だけに絞り、必要な知識、処理の流れ、触るファイル、成功条件、一次資料の読む箇所を教えて。実装は自分で書きます。ヒント→疑似コード→詳しいコメント付き最小例の順に助けてください。書いた後は正しさと理解が曖昧な点をレビューしてください。`;
  }
  function renderDetail() {
    const m = byId.get(selected);
    // Support exercises are available by direct selection, but ordinary
    // previous/next navigation follows the concrete implementation path.
    const navigation = data.milestones.filter(item => !item.support || item.id === m.id);
    const index = navigation.indexOf(m);
    const dependencies = m.deps.map(id => `<button data-dependency="${id}">${byId.get(id).code} ${escape(byId.get(id).title)}${progress.completed[id] ? ' ✓' : ''}</button>`).join('');
    const references = m.refs.map(id => {
      const [name, url, section] = data.references[id];
      return `<div class="reference"><a href="${escape(url)}" target="_blank" rel="noopener noreferrer">${escape(name)}</a><p>${escape(section)}</p></div>`;
    }).join('');
    const allChecked = keysFor(m).every(key => progress.checks[key]);
    $('detail').style.setProperty('--track', trackColor(m.track));
    $('detail').innerHTML = `
      <div class="detail-meta"><span class="milestone-code">${m.code} / ${tracks.get(m.track).short}</span><span class="evidence-badge">${evidenceNames[m.evidence]}</span></div>
      <h2 id="detail-title">${escape(m.title)}</h2><p class="detail-subtitle">${escape(m.subtitle)} · 目安 ${escape(m.size)}</p>
      ${m.support ? '<p class="boundary"><strong>補助課題・後でOK</strong>いまは飛ばしてNICや通信の実装へ進めます。必要な項目だけ後から参照してください。</p>' : ''}<p class="detail-goal">${escape(m.goal)}</p>
      <div class="prerequisites">前提：${dependencies || 'ここから始められます'}${m.deps.length && !ready(m) ? '<br>前提のチェックが未完了でも、内容は先に読めます。' : ''}</div>
      <section class="detail-section"><h3><span class="section-label">LEARN</span>先に知っておくこと</h3><div class="concepts">${m.concepts.map(s => `<span>${escape(s)}</span>`).join('')}</div></section>
      <section class="detail-section"><h3><span class="section-label">BUILD</span>手で書く・確かめる小課題</h3>${checklist(m, 'task', m.tasks)}</section>
      <section class="detail-section"><h3><span class="section-label">VERIFY</span>できたと言える条件</h3>${checklist(m, 'verify', m.checks)}<div class="explain-box"><strong>自分の言葉で説明してみる</strong><p>${escape(m.question)}</p></div></section>
      <div class="milestone-complete"><label><input type="checkbox" id="complete-milestone" ${progress.completed[m.id] ? 'checked' : ''} ${allChecked ? '' : 'disabled'}><span>動作を確認し、仕組みを説明できた${allChecked ? '' : '（上の項目を確認すると選べます）'}</span></label></div>
      <section class="detail-section"><p class="boundary"><strong>今回の範囲</strong>${escape(m.boundary)}</p><div class="visual-note"><strong>見えるOSへの種まき</strong>${escape(m.visual)}</div></section>
      <section class="detail-section"><h3><span class="section-label">READ</span>資料と読む場所</h3>${references}</section>
      <section class="detail-section"><h3><span class="section-label">SOURCE</span>コードとの接点</h3><div class="file-links">${m.files.map(file => `<a href="https://github.com/puppypepper/papi_os/blob/${data.source}/${encodeURI(file)}" target="_blank" rel="noopener noreferrer">${escape(file)}</a>`).join('')}</div>${m.proposed ? `<p class="proposed">${escape(m.proposed)}。配置は実装時に決める候補です。</p>` : ''}</section>
      <section class="detail-section"><h3><span class="section-label">WITH AI</span>最初の相談を、そのまま</h3><div class="prompt-box"><p id="ai-prompt">${escape(promptFor(m))}</p><button class="secondary" id="copy-prompt">学習プロンプトをコピー</button><span id="copy-status" role="status" class="saved-note"></span></div></section>
      <section class="detail-section"><label class="note-label" for="milestone-note">学習メモ</label><textarea class="note-input" id="milestone-note" maxlength="10000" placeholder="わかったこと、まだ曖昧なこと、確認したログ…">${escape(progress.notes[m.id] || '')}</textarea><p class="saved-note" id="note-status">${storageWarning ? '保存できない場合は進捗を書き出してください。' : 'このブラウザだけに自動保存します。'}</p></section>
      <div class="detail-nav"><button class="secondary" id="previous" ${index === 0 ? 'disabled' : ''}>前の課題</button><span class="saved-note">${index + 1} / ${navigation.length}</span><button class="secondary" id="next" ${index === navigation.length - 1 ? 'disabled' : ''}>次の課題</button></div>`;
    $('detail').querySelectorAll('[data-dependency]').forEach(button => button.addEventListener('click', () => select(button.dataset.dependency, { focus: true })));
    $('detail').querySelectorAll('[data-check]').forEach(input => input.addEventListener('change', () => {
      const focusKey = input.dataset.check;
      if (input.checked) progress.checks[focusKey] = true; else delete progress.checks[focusKey];
      if (!keysFor(m).every(key => progress.checks[key])) delete progress.completed[m.id];
      save(); renderDetail(); renderProgress(); renderMap(); renderList();
      // Rebuilding the detail must not discard keyboard focus after checking.
      $('detail').querySelector(`[data-check="${focusKey}"]`)?.focus({ preventScroll: true });
    }));
    $('complete-milestone').addEventListener('change', event => {
      if (event.target.checked) progress.completed[m.id] = true; else delete progress.completed[m.id];
      save(); renderProgress(); renderMap(); renderList();
    });
    $('milestone-note').addEventListener('input', event => {
      progress.notes[m.id] = event.target.value; save();
      $('note-status').textContent = storageWarning ? '自動保存できません。進捗を書き出してください。' : '保存しました。このブラウザだけに保存されます。';
    });
    $('copy-prompt').addEventListener('click', async () => {
      const status = $('copy-status');
      try { await navigator.clipboard.writeText(promptFor(m)); status.textContent = ' コピーしました'; }
      catch {
        // Some HTTP/private browser contexts deny clipboard access. Selecting
        // the visible prompt preserves a useful manual copy path.
        const range = document.createRange(); range.selectNodeContents($('ai-prompt'));
        const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
        status.textContent = ' 選択した文章を手動でコピーしてください';
      }
    });
    $('previous').addEventListener('click', () => select(navigation[index - 1].id, { focus: true }));
    $('next').addEventListener('click', () => select(navigation[index + 1].id, { focus: true }));
  }
  function renderProgress() {
    const total = allowedChecks.size;
    const checked = [...allowedChecks].filter(key => progress.checks[key]).length;
    const completed = data.milestones.filter(m => progress.completed[m.id]).length;
    $('progress-label').textContent = `学習チェック ${checked} / ${total} · 完了 ${completed}/${data.milestones.length}`;
    $('overall-progress').max = total;
    $('overall-progress').value = checked;
  }
  function select(id, { focus = false, fromMap = false } = {}) {
    if (!byId.has(id)) return;
    selected = id;
    if (filter !== 'all' && byId.get(id).track !== filter) setFilter('all', false);
    history.replaceState(null, '', `#${id}`);
    renderDetail(); renderMap(); renderList();
    if (focus) { $('detail').focus({ preventScroll: true }); $('detail').scrollIntoView({ block: 'start' }); }
    else if (fromMap) $('roadmap').querySelector(`[data-milestone="${id}"]`)?.focus({ preventScroll: true });
    else if (view === 'list') $('milestone-list').querySelector(`[data-select="${id}"]`)?.focus({ preventScroll: true });
  }
  function setFilter(id, render = true) {
    filter = id;
    document.querySelectorAll('[data-filter]').forEach(button => {
      const active = button.dataset.filter === id;
      button.classList.toggle('active', active); button.setAttribute('aria-pressed', String(active));
    });
    if (render) { renderMap(); renderList(); }
  }
  $('track-filters').innerHTML = data.tracks.map(t => `<button class="filter" data-filter="${t.id}" aria-pressed="false"><span class="filter-mark" style="--track:${trackColor(t.id)}" aria-hidden="true"></span>${escape(t.name)}</button>`).join('');
  document.querySelectorAll('[data-filter]').forEach(button => button.addEventListener('click', () => setFilter(button.dataset.filter)));
  function setView(nextView) {
    view = nextView;
    $('map-panel').hidden = view !== 'map'; $('list-panel').hidden = view !== 'list';
    for (const item of ['map', 'list']) { $(`${item}-view`).classList.toggle('active', view === item); $(`${item}-view`).setAttribute('aria-pressed', String(view === item)); }
  }
  $('map-view').addEventListener('click', () => setView('map'));
  $('list-view').addEventListener('click', () => setView('list'));
  $('continue').addEventListener('click', () => {
    const next = data.milestones.find(m => !m.optional && !progress.completed[m.id] && ready(m));
    select((next || data.milestones.find(m => !m.support && !progress.completed[m.id] && ready(m)) || data.milestones.find(m => !m.support && !progress.completed[m.id]) || data.milestones[0]).id, { focus: true });
  });
  addEventListener('hashchange', () => { if (byId.has(location.hash.slice(1))) select(location.hash.slice(1), { focus: true }); });
  $('export-progress').addEventListener('click', () => {
    const exported = { format: 'papi-os-learning-roadmap', exportedAt: new Date().toISOString(), revision: data.revision, progress };
    const url = URL.createObjectURL(new Blob([JSON.stringify(exported, null, 2)], { type: 'application/json' }));
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = `papi-os-progress-${new Date().toISOString().slice(0, 10)}.json`; anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    feedback('進捗とメモをJSONに書き出しました。メモの内容も含まれます。');
  });
  $('import-progress').addEventListener('change', async event => {
    const file = event.target.files[0]; if (!file) return;
    try {
      if (file.size > 500000) throw new Error('ファイルが大きすぎます。500 KB以下の進捗JSONを選んでください。');
      const raw = JSON.parse(await file.text());
      if (raw.format !== 'papi-os-learning-roadmap') throw new Error('papi_osから書き出した進捗JSONを選んでください。');
      const imported = validateState(raw.progress);
      // Merge checked items instead of replacing current work. Existing notes
      // are kept if they differ; append the imported note to avoid data loss.
      Object.assign(progress.checks, imported.checks);
      Object.assign(progress.completed, imported.completed);
      for (const [id, note] of Object.entries(imported.notes)) {
        const current = progress.notes[id];
        progress.notes[id] = current && current !== note ? `${current}\n\n[読み込んだメモ]\n${note}`.slice(0, 10000) : note;
      }
      save(); renderDetail(); renderProgress(); renderMap(); renderList(); feedback('進捗を統合しました。このブラウザでのチェックとメモも残しています。');
    } catch (error) { feedback(`読み込めませんでした：${error.message}`); }
    event.target.value = '';
  });
  // The file label must be keyboard-operable even though the native input is
  // hidden. A label alone is not included in the default Tab order.
  const importLabel = document.querySelector('label[for="import-progress"]');
  importLabel.tabIndex = 0; importLabel.setAttribute('role', 'button');
  importLabel.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); $('import-progress').click(); } });
  renderMap(); renderList(); renderDetail(); renderProgress();
  if (storageWarning) feedback('保存データを読み込めないか、ブラウザの保存機能が使えません。必要に応じて進捗を書き出してください。');
})();
