import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../userscript/v2ex-plus.user.js', import.meta.url), 'utf8');
function section(start, end) {
  const a = source.indexOf('  function ' + start + '(');
  const b = source.indexOf('  function ' + end + '(', a);
  assert.ok(a >= 0 && b > a, start);
  return source.slice(a, b);
}

test('native reply ordering, parent IDs and pagination stay under site control', () => {
  assert.doesNotMatch(source, /initNestedReplies|flattenNestedReplies|bindReplyFloorReference|v2p-indent|v2p_nested_replies/);
  assert.doesNotMatch(readFileSync(new URL('../chrome/popup.html', import.meta.url), 'utf8'), /nested-replies/);
});

test('grouped replies share the group background and use compact avatars', () => {
  const css = source.slice(source.indexOf('#Main .reply-threads .reply-group {'), source.indexOf('/* V2EX owns parentage'));
  assert.match(css, /\.reply-group > \.reply-group-item\.cell[^{}]*\{\s*background-color: transparent;/);
  assert.match(css, /\+ \.reply-group-item \{\s*border-top: 1px solid/);
  assert.match(css, /\.avatar \{\s*width: 24px !important/);
});

test('native joins use the same avatar gap on both axes and adapt to wrapping', () => {
  assert.match(source, /--v2p-reply-avatar-gap: 8px/);
  assert.match(source, /--v2p-reply-line-width: 2px/);
  assert.match(source, /--tree-stroke: var\(--v2p-reply-line-width\)/);
  assert.match(source, /--tree-curve: var\(--v2p-reply-branch-radius\)/);
  assert.ok(source.includes('top: calc(var(--tree-top) + var(--tree-size) + var(--v2p-reply-avatar-gap))'));
  assert.ok(source.includes('width: calc(var(--tree-reach) - var(--v2p-reply-avatar-gap) + var(--tree-stroke) / 2)'));
});

test('flex header decorates native controls once and keeps their click targets', () => {
  const make = () => ({dataset: {}, classList: {add() {}}, setAttribute() {}, onclick: () => true});
  const hide = make(), thank = make(), reply = make();
  const actions = {classList: {add() {}}, querySelector: s =>
    s.includes('ignoreReply') ? hide : s.includes('thankReply') ? thank : s.includes('replyOne') ? reply : null};
  const header = {querySelector: s => s === '.no' ? {parentElement: actions} : null};
  const context = vm.createContext({
    window: {location: {pathname: '/t/42'}},
    buildSvgIcon: p => '<svg>' + p + '</svg>',
  });
  const replies = [{contentCell: {querySelector: s => s.includes('.flex-one-row') ? header : null}}];
  vm.runInContext(section('initReplyActionIcons', 'initReplySubmitShortcut'), context);
  assert.equal(context.initReplyActionIcons(replies), true);
  assert.equal(context.initReplyActionIcons(replies), false);
  assert.deepEqual([hide.title, thank.title, reply.title], ['隐藏回复','感谢回复','回复']);
  for (const control of [hide, thank, reply]) {
    assert.match(control.innerHTML, /^<svg>/);
    assert.ok(control.onclick());
  }
});

test('a frame measures all replies before folding and batches late image loads', () => {
  const frames = [], log = [], loads = [];
  const context = vm.createContext({
    pendingReplyMeasurements: new Set(), LONG_REPLY_THRESHOLD: 550,
    requestAnimationFrame: callback => frames.push(callback),
    foldLongReplyContent: content => { log.push('fold ' + content.id); content.folded = true; },
  });
  vm.runInContext(section('initLongReplyFolding', 'foldLongReplyContent'), context);
  const replies = [550, 549, 800, 900].map((height, id) => ({ content: {
    id, height, isConnected: true, dataset: {}, closest() { return this.folded; },
    get scrollHeight() { log.push('read ' + id); return this.height; },
    querySelectorAll: () => [{complete: false, addEventListener: (_, fn) => loads.push(fn)}],
  }}));
  context.initLongReplyFolding(replies);
  context.initLongReplyFolding(replies);
  replies[3].content.isConnected = false;
  assert.equal(loads.length, 4);
  assert.equal(frames.length, 1);
  frames.shift()();
  assert.deepEqual(log, ['read 0', 'read 1', 'read 2', 'fold 0', 'fold 2']);
  log.length = 0;
  replies[1].content.height = 650;
  loads.forEach(load => load());
  loads[1]();
  assert.equal(frames.length, 1);
  frames.shift()();
  assert.deepEqual(log, ['read 1', 'fold 1']);
});

test('reply updates only process the outer added subtree, even when folding is off', async () => {
  let receive;
  const seen = [], decorated = [];
  const context = vm.createContext({
    document: {querySelector: () => ({parentElement: {}})},
    window: {MutationObserver: true}, SVGElement: class {},
    MutationObserver: class { constructor(fn) { receive = fn; } observe() {} },
    collectReplies(root) { seen.push(root); return [root]; },
    initReplyActionIcons(rows) { decorated.push(...rows); },
    initLongReplyFolding() { assert.fail('folding was disabled'); },
  });
  vm.runInContext(section('addedRoots','findStructureMatches') + section('observeReplyUpdates','initLongReplyFolding'), context);
  context.observeReplyUpdates(Promise.resolve(false));
  const group = {nodeType: 1, isConnected: true, firstElementChild: {}, matches: () => false, closest: () => true};
  const child = {...group, parentElement: group};
  receive([{addedNodes: [child, {...group, isConnected: false}]}, {addedNodes: [group, child]}]);
  await Promise.resolve();
  assert.deepEqual(seen, [group]);
  assert.deepEqual(decorated, [group]);
});

test('official write and preview controls suppress the duplicate tab bar', () => {
  const document = {getElementById: id => ['reply-tab-write','reply-tab-preview','reply-preview-pane'].includes(id)};
  assert.equal(vm.runInNewContext(section('initReplyPreview','createReplyPreviewTab') + 'initReplyPreview()', {document}), false);
});

test('theme switch drives native stylesheets without an account mutation', () => {
  const docEl = {dataset: {}, hasAttribute: key => key === 'data-site-theme'};
  const links = ['light','dark'].map(themeScheme => ({dataset: {themeScheme}, setAttribute(k,v) { this[k] = v; }}));
  const context = vm.createContext({docEl, document: {querySelectorAll: () => links}});
  vm.runInContext(section('syncCodeHighlight','updateThemeColor') + section('syncNativeNight','applyThemeClassState'), context);
  for (const mode of ['dark','light']) {
    context.syncCodeHighlight(mode);
    context.syncNativeNight(mode);
    assert.equal(docEl.dataset.siteTheme, mode);
    assert.deepEqual(links.map(l => l.media), mode === 'dark' ? ['not all','all'] : ['all','not all']);
  }
});

for (const type of ['paste','drop']) {
  test(type + ' claims only images before the native paid uploader', () => {
    const context = vm.createContext({});
    vm.runInContext(section('bindImageTransfers','addImageUploadPreview') + section('isImageFile','insertTextToTextarea'), context);
    const handlers = {}, uploads = [];
    const zone = {classList: {remove() {}}, addEventListener(name, fn, capture) {
      assert.equal(capture, true);
      handlers[name] = fn;
    }};
    const editor = {contains: target => target === editor};
    context.bindImageTransfers({closest: () => zone}, editor, f => uploads.push(f));
    function fire(file) {
      const data = {files: [file], items: [{type: file.type, getAsFile: () => file}]};
      let stopped = false, prevented = false;
      handlers[type]({target: editor, clipboardData: data, dataTransfer: data,
        preventDefault() { prevented = true; }, stopImmediatePropagation() { stopped = true; }});
      return [stopped, prevented];
    }
    const image = {type:'image/png'};
    assert.deepEqual(fire(image), [true,true]);
    assert.deepEqual(fire({type:'text/plain'}), [false,false]);
    assert.deepEqual(uploads, [image]);
  });
}
