/*
 * Run in <head>, before the stylesheet paints, so a saved dark preference
 * does not briefly flash a light page. The saved value is a preference
 * (system/light/dark); data-theme is always the currently resolved palette.
 * Keep this separate from learning progress so JSON imports cannot change
 * appearance or clear checks. Restricted storage must not prevent switching.
 */
(() => {
  'use strict';
  const key = 'papi-os-roadmap-theme';
  const system = matchMedia('(prefers-color-scheme: dark)');
  const valid = value => ['system', 'light', 'dark'].includes(value) ? value : 'system';
  let preference = 'system';
  try { preference = valid(localStorage.getItem(key)); } catch { /* Use OS settings when storage is blocked. */ }
  function apply() {
    const theme = preference === 'system' ? (system.matches ? 'dark' : 'light') : preference;
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#101723' : '#f4f6fa');
    const select = document.getElementById('theme-select');
    if (select) select.value = preference;
  }
  apply();
  system.addEventListener('change', () => { if (preference === 'system') apply(); });
  addEventListener('storage', event => { if (event.key === key || event.key === null) { preference = valid(event.newValue); apply(); } });
  document.addEventListener('DOMContentLoaded', () => {
    apply();
    document.getElementById('theme-select').addEventListener('change', event => {
      preference = valid(event.target.value);
      try { localStorage.setItem(key, preference); } catch { /* The selection still works for this visit. */ }
      apply();
    });
  });
})();
