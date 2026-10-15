import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../userscript/v2ex-plus.user.js', import.meta.url), 'utf8');
const runtime = source.slice(source.indexOf('  function initNestedReplies()'), source.indexOf('  function getCommentCells()'));

class Cell {
  constructor(id, comment = null) {
    this.id = id;
    this.comment = comment;
    this.children = [];
    this.dataset = {};
    this.parentElement = null;
    const properties = new Map();
    this.style = {
      getPropertyValue: name => properties.get(name) || '',
      setProperty: (name, value) => properties.set(name, value),
      removeProperty: name => properties.delete(name),
    };
    const classes = new Set();
    this.classList = {
      add: name => classes.add(name),
      remove: (...names) => names.forEach(name => classes.delete(name)),
      contains: name => classes.has(name),
      toggle: (name, enabled) => enabled ? classes.add(name) : classes.delete(name),
    };
  }
  get isConnected() { return !!this.parentElement; }
  get parentNode() { return this.parentElement; }
  addEventListener() {}
  removeEventListener() {}
  get nextElementSibling() {
    return this.parentElement?.children[this.parentElement.children.indexOf(this) + 1] || null;
  }
  get nextSibling() { return this.nextElementSibling; }
  matches() { return !!this.comment; }
  querySelector() {
    return this.children.find(child => child.comment || child.querySelector()) || null;
  }
  appendChild(child) {
    if (child.parentElement) {
      child.parentElement.children.splice(child.parentElement.children.indexOf(child), 1);
    }
    this.children.push(child);
    child.parentElement = this;
  }
  insertBefore(child, anchor) {
    this.appendChild(child);
    this.children.pop();
    this.children.splice(this.children.indexOf(anchor), 0, child);
  }
}

function harness(comments) {
  const root = new Cell('replies');
  const cells = comments.map((comment, index) => new Cell(`r_${index + 1}`, {
    memberName: comment.member,
    floor: String(index + 1),
    refMemberNames: comment.refs || [],
    refFloors: comment.floors || [],
  }));
  cells.forEach(cell => root.appendChild(cell));
  const footer = new Cell('footer');
  root.appendChild(footer);
  const context = vm.createContext({
    window: { location: { pathname: '/t/1' }, addEventListener() {}, removeEventListener() {} },
    document: { querySelectorAll: () => [] },
    getCommentCells: () => cells,
    getCommentData: (cell, index) => ({ ...cell.comment, index }),
    hideSingleMemberRef() {},
    requestAnimationFrame: () => 1,
    cancelAnimationFrame() {},
  });
  vm.runInContext('let nestedReplyApplied = false, nestedReplyRoot = null, nestedReplyAnchor = null, nestedReplyOrder = [], nestedReplyGeometryObserver = null, nestedReplyGeometryFrame = null;\n' + runtime, context);
  return { root, cells, footer, context, nest: () => context.initNestedReplies(), flatten: () => context.flattenNestedReplies() };
}

test('branches retain parent context and distinguish a last sibling with descendants', () => {
  const h = harness([
    { member: 'Alice' },
    { member: 'Bob', refs: ['Alice'] },
    { member: 'Carol', refs: ['Bob'] },
    { member: 'Dave', refs: ['Alice'] },
    { member: 'Eve', refs: ['Dave'] },
    { member: 'Frank' },
  ]);
  h.nest();
  assert.deepEqual(h.cells.map(cell => cell.dataset.v2pReplyDepth), ['0', '1', '2', '1', '2', '0']);
  assert.equal(h.cells[1].parentElement, h.cells[0]);
  assert.equal(h.cells[3].parentElement, h.cells[0]);
  assert.equal(h.cells[1].classList.contains('v2p-reply-last'), false);
  assert.equal(h.cells[3].classList.contains('v2p-reply-last'), true);
  assert.equal(h.cells[3].classList.contains('v2p-reply-leaf'), false);
  assert.equal(h.cells[4].classList.contains('v2p-reply-leaf'), true);
});

test('an explicit older floor wins over the same member latest reply', () => {
  const h = harness([
    { member: 'Alice' },
    { member: 'Alice' },
    { member: 'Bob', refs: ['Alice'], floors: ['1'] },
    { member: 'Carol', refs: ['Nobody'] },
  ]);
  h.nest();
  assert.equal(h.cells[2].parentElement, h.cells[0]);
  assert.equal(h.cells[3].parentElement, h.root);
  assert.equal(h.cells[3].dataset.v2pReplyDepth, '0');
});

test('flattening restores chronological floors and removes all tree metadata before re-enabling', () => {
  const h = harness([
    { member: 'Alice' },
    { member: 'Bob', refs: ['Alice'] },
    { member: 'Carol' },
    { member: 'Dave', refs: ['Bob'] },
  ]);
  h.nest();
  h.nest();
  h.cells[1].style.setProperty('--v2p-reply-rail-start', '-120px');
  h.cells[1].style.setProperty('color', 'red');
  h.flatten();
  assert.deepEqual(h.root.children, [...h.cells, h.footer]);
  for (const cell of h.cells) {
    assert.equal(cell.dataset.v2pReplyDepth, undefined);
    for (const name of ['v2p-indent', 'v2p-reply-leaf', 'v2p-reply-last']) {
      assert.equal(cell.classList.contains(name), false);
    }
  }
  assert.equal(h.cells[1].style.getPropertyValue('--v2p-reply-rail-start'), '');
  assert.equal(h.cells[1].style.getPropertyValue('color'), 'red');
  h.nest();
  assert.equal(h.cells[3].parentElement, h.cells[1]);
  assert.equal(h.cells[3].dataset.v2pReplyDepth, '2');
});

test('deep conversations retain actual depth for responsive indentation limits', () => {
  const h = harness(Array.from({ length: 10 }, (_, index) => ({
    member: `Member${index}`,
    refs: index ? [`Member${index - 1}`] : [],
  })));
  h.nest();
  assert.deepEqual(h.cells.map(cell => cell.dataset.v2pReplyDepth), Array.from({ length: 10 }, (_, index) => String(index)));
  h.cells.slice(1).forEach((cell, index) => assert.equal(cell.parentElement, h.cells[index]));
});

test('the first rail stays 8px below its parent avatar as multiline content moves the reply', () => {
  const { context } = harness([]);
  const parent = { left: 20, width: 40, bottom: 100 };
  for (const top of [100, 140, 360, 900]) {
    const cell = { left: 50, top };
    const avatar = { left: 62, top: top + 17, height: 28 };
    const result = context.calculateNestedReplyConnector(cell, parent, avatar, true, 8, 2);
    assert.equal(cell.top + result.start - parent.bottom, 8);
    assert.equal(avatar.left - (cell.left + result.offset + result.span), 8);
    assert.equal(cell.left + result.offset + 1, parent.left + parent.width / 2);
    assert.equal(cell.top + result.branchY, avatar.top + avatar.height / 2);
  }
});

test('later sibling rails continue at their cell boundary instead of restarting beside the parent', () => {
  const { context } = harness([]);
  const result = context.calculateNestedReplyConnector(
    { left: 50, top: 700 }, { left: 20, width: 40, bottom: 100 },
    { left: 62, top: 717, height: 28 }, false, 8, 2,
  );
  assert.equal(result.start, 0);
  assert.equal(result.offset, -11);
  assert.equal(result.span, 15);
});

test('the observed layout handles mobile avatar sizes and fractional positions', () => {
  const { context } = harness([]);
  const cell = { left: 46.25, top: 250.5 };
  const parent = { left: 26.25, width: 28, bottom: 150.5 };
  const avatar = { left: 54.25, top: 267.5, height: 24 };
  const result = context.calculateNestedReplyConnector(cell, parent, avatar, true, 8, 2);
  assert.equal(cell.top + result.start - parent.bottom, 8);
  assert.equal(avatar.left - (cell.left + result.offset + result.span), 8);
  assert.equal(cell.top + result.branchY, avatar.top + avatar.height / 2);
});

test('geometry observations coalesce into one frame and flattening cancels pending work', () => {
  const h = harness([{ member: 'Alice' }, { member: 'Bob', refs: ['Alice'] }]);
  let frames = 0;
  let cancelled = 0;
  let disconnected = 0;
  const observed = [];
  let callback;
  h.context.requestAnimationFrame = () => ++frames;
  h.context.cancelAnimationFrame = () => cancelled++;
  h.context.getDirectTable = cell => ({ cell });
  h.context.ResizeObserver = class {
    constructor(fn) { callback = fn; }
    observe(target) { observed.push(target); }
    disconnect() { disconnected++; }
  };
  h.nest();
  callback();
  callback();
  assert.equal(frames, 1);
  assert.equal(observed.length, 3);
  h.flatten();
  assert.equal(cancelled, 1);
  assert.equal(disconnected, 1);
  callback();
  assert.equal(frames, 1);
});
