import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
const source = readFileSync(new URL('../userscript/v2ex-plus.user.js', import.meta.url), 'utf8');
const fn = source.slice(source.indexOf('  function initMobileLayout()'), source.indexOf('  function markPageStructure('));
test('channel selection prefers URL, then native selection, then homepage history', () => {
  const context = vm.createContext({
    URL, location: { origin: 'https://www.v2ex.com', pathname: '/' },
    LAST_TAB_STORAGE_KEY: 'last', localStorage: { getItem: () => 'apple' },
  });
  vm.runInContext(source.slice(source.indexOf('  function selectNavItem('), source.indexOf('  function buildTabIcon(')), context);
  const items = ['/?tab=tech', '/?tab=apple', '/planet'].map(href => ({ href, visible: true }));
  const select = (native, tab) => context.selectNavItem(items, native, tab);
  assert.equal(select('/?tab=tech', 'apple'), items[1]);
  assert.equal(select('/?tab=tech', null), items[0]);
  assert.equal(select('', null), items[1]);
  context.location.pathname = '/planet';
  assert.equal(select('', null), items[2]);
  items[2].visible = false;
  assert.equal(select('', null), undefined);
});

function mobileHead(viewport, loading = false) {
  const metas = [{ name: 'theme-color', content: '#fff' }];
  if (viewport) metas.push({ name: 'viewport', content: viewport });
  const head = {
    querySelector: selector => metas.find(m => selector.includes('"' + m.name + '"')),
    appendChild: m => metas.push(m),
    prepend(m) { metas.splice(metas.indexOf(m), 1); metas.unshift(m); },
  };
  const document = { head, readyState: loading ? 'loading' : 'interactive',
    querySelector: head.querySelector, createElement: () => ({}), getElementById: id => metas.find(m => m.id === id) };
  const ctx = vm.createContext({isIOS: true, document, THEME_META_ID: 'plus', THEME_META_COLORS: {light:'#f2f3f5',dark:'#1c2128'}});
  vm.runInContext(source.slice(source.indexOf('  function updateThemeColor('), source.indexOf('  function ensureToggle(')), ctx);
  return {ctx, metas, document};
}

test('iOS preserves zoom and applies cover only once when replacing a viewport fit', () => {
  const {ctx, metas} = mobileHead('width=device-width, maximum-scale=5.0, viewport-fit=contain');
  ctx.ensureViewportMeta(); ctx.ensureViewportMeta();
  assert.equal(metas[1].content, 'width=device-width, maximum-scale=5.0, viewport-fit=cover');
});

test('early injection waits for the native viewport and prioritizes the current theme', () => {
  const {ctx, metas, document} = mobileHead(null, true);
  ctx.ensureViewportMeta();
  assert.equal(metas.length, 1);
  document.readyState = 'interactive';
  ctx.ensureViewportMeta(); ctx.updateThemeColor('light');
  assert.equal(metas[0].content, '#f2f3f5');
  ctx.updateThemeColor('dark');
  assert.equal(metas[0].content, '#1c2128');
  assert.equal(metas.length, 3);
  assert.match(metas[2].content, /viewport-fit=cover/);
});

function fixture(mobile, existingId = '') {
  const classes = new Set();
  const content = { id: existingId, children: ['topic', 'replies'] };
  let icons = 0;
  const attrs = new Map();
  const menu = {
    querySelector: s => s === 'img.menu-guest' ? {} : icons ? {} : null,
    insertAdjacentHTML: () => icons++,
    hasAttribute: k => attrs.has(k), setAttribute: (k, v) => attrs.set(k, v),
  };
  const header = { querySelector: () => menu };
  const context = vm.createContext({
    docEl: { classList: { add: c => classes.add(c) } },
    document: {
      getElementById: id => id === 'site-header' ? mobile ? header : null : content.id === 'Main' ? content : null,
      querySelector: () => content,
    },
  });
  vm.runInContext(fn, context);
  return { run: () => context.initMobileLayout(), content, classes, icons: () => icons };
}
test('mobile initialization restores the shared root without moving children and is idempotent', () => {
  const f = fixture(true); const children = f.content.children;
  assert.equal(f.run(), true); f.run();
  assert.equal(f.content.id, 'Main'); assert.equal(f.content.children, children);
  assert.equal(f.icons(), 1); assert.ok(f.classes.has('v2p-mobile'));
});
test('desktop template is untouched and existing mobile root ids are preserved', () => {
  const desktop = fixture(false); assert.equal(desktop.run(), false);
  assert.equal(desktop.content.id, ''); assert.equal(desktop.classes.size, 0);
  const custom = fixture(true, 'custom'); custom.run(); assert.equal(custom.content.id, 'custom');
});
