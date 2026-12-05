// Every merchant-facing text must exist in all four languages, and screens must not hard-code English sentences.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
global.window = {};
const I = require('../js/i18n.js');

test('every key exists in Hindi, Marathi and Bengali', () => {
  const en = I.keys('en');
  for (const code of ['hi', 'mr', 'bn']) {
    const missing = en.filter(k => !I.has(code, k));
    assert.deepStrictEqual(missing, [], code + ' is missing: ' + missing.join(', '));
    const extra = I.keys(code).filter(k => !I.has('en', k));
    assert.deepStrictEqual(extra, [], code + ' has unknown keys: ' + extra.join(', '));
  }
});

test('placeholders like {amount} match in every language', () => {
  const ph = s => (s.match(/\{\w+\}/g) || []).sort().join(',');
  for (const k of I.keys('en')) for (const code of ['hi', 'mr', 'bn']) {
    assert.strictEqual(ph(I.t(code, k)), ph(I.t('en', k)), code + ' ' + k);
  }
});

test('merchant screens contain no hard-coded English sentences', () => {
  const src = fs.readFileSync(__dirname + '/../js/app.js', 'utf8');
  // text between > and < that has two or more English words
  const hits = (src.match(/>[A-Z][a-z]+ [a-z]+[^<'"]*</g) || []);
  assert.deepStrictEqual(hits, []);
});
