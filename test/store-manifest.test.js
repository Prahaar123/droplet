const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');

test("the Store manifest still has every placeholder of electron-builder's template", () => {
  const holes = (s) => [...new Set(s.match(/\$\{\w+\}/g))].filter((h) => h !== '${capabilities}').sort();
  assert.deepStrictEqual(holes(read('store', 'appxmanifest.xml')), holes(read('node_modules', 'app-builder-lib', 'templates', 'appx', 'appxmanifest.xml')));
});

test('the link has the same name in the app, the installer and the package', () => {
  const { SCHEME } = require('../link');
  assert.ok(read('store', 'extensions.xml').includes(`Name="${SCHEME}"`));
  assert.ok(read('build', 'installer.nsh').includes(`Classes\\${SCHEME}\\shell\\open\\command`));
});

test('the startup task the helper switches is the one in the package', () => {
  const id = /StartupTask TaskId="(\w+)"/.exec(read('store', 'extensions.xml'))[1];
  assert.ok(read('helper', 'ccd.cs').includes(`const string Id = "${id}";`));
});
