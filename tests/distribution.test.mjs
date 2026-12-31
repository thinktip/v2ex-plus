import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
const read = name => readFile(new URL('../' + name, import.meta.url), 'utf8');
const source = await read('userscript/v2ex-plus.user.js');
const settingsSource = source.slice(source.indexOf('  async function loadSettingsSnapshot('), source.indexOf('  async function readR2UploadToken('));
test('userscript defaults ignore legacy GM credentials and preferences', async () => {
  const context = vm.createContext({ isExtensionRuntime: () => false, GM_getValue: () => { throw Error('unexpected old setting'); } });
  vm.runInContext("let settingsSnapshot = null, settingsLoad = null, settingsRevision = 0;\n" + settingsSource, context);
  for (const value of ['imgur', '', 'standard', '18', '1.6', 'false', '82']) assert.equal(await context.readUploadSetting('key', value), value);
  for (const value of [true, false]) assert.equal(await context.readBooleanSetting('key', value), value);
});
test('native extension still reads configured preferences', async () => {
  const chrome = { runtime: {}, storage: { local: { get: (key, callback) => callback({ show: false, spacing: 'compact' }) } } };
  const context = vm.createContext({ isExtensionRuntime: () => true, chrome });
  vm.runInContext("let settingsSnapshot = null, settingsLoad = null, settingsRevision = 0;\n" + settingsSource, context);
  assert.equal(await context.readUploadSetting('spacing', 'standard'), 'compact');
  assert.equal(await context.readBooleanSetting('show', true), false);
});
test('R2 rejects missing or insecure destinations before reading a token', async () => {
  const code = source.slice(source.indexOf('  async function uploadImageToR2('), source.indexOf('  async function uploadImageToImgur('));
  const context = vm.createContext({URL, R2_UPLOAD_ENDPOINT_KEY: 'endpoint', createImageUploadError: message => new Error(message)});
  vm.runInContext(code, context);
  for (const endpoint of [undefined, '', 'http://example.com/upload', '/upload']) {
    await assert.rejects(context.uploadImageToR2({}, {endpoint}), /invalid R2 endpoint/);
  }
});

test('Safari separates its toolbar glyph from its full extension icon', async () => {
  const bytes = name => readFile(new URL('../' + name, import.meta.url));
  for (const directory of ['safari/web-extension', 'safari/xcode/V2EX Plus/V2EX Plus Extension/Resources']) {
    const manifest = JSON.parse(await read(directory + '/manifest.json'));
    assert.notEqual(manifest.icons[128], manifest.action.default_icon[128]);
    assert.deepEqual(await bytes(directory + '/' + manifest.icons[128]), await bytes('chrome/icon128.png'));
    for (const [size, file] of Object.entries(manifest.action.default_icon)) {
      const icon = await bytes(directory + '/' + file);
      assert.deepEqual(icon, await bytes('safari/assets/toolbar-icon' + size + '.png'));
      assert.equal(icon.readUInt32BE(16), Number(size));
      assert.equal(icon.readUInt32BE(20), Number(size));
    }
  }
});

test('runtime, CSS and versions agree across all extension outputs', async () => {
  const version = source.match(/^\/\/ @version\s+(\S+)/m)[1];
  const directories = ['chrome', 'safari/web-extension', 'safari/xcode/V2EX Plus/V2EX Plus Extension/Resources'];
  for (const directory of directories) {
    assert.equal(JSON.parse(await read(directory + '/manifest.json')).version, version);
    for (const file of ['lite.js','lite.css','page-bridge.js','preflight.js','popup.js','popup.html','popup.css']) {
      assert.equal(await read(directory + '/' + file), await read('chrome/' + file));
    }
  }
  assert.match(source, /@grant\s+none/);
  assert.ok(source.includes(await read('chrome/page-bridge.js').then(s => s.split('\n').filter(Boolean).map(s=>s.trim()).find(s=>s.includes('v2pWriteEditorBridge')))));
  new vm.Script(source);
});
