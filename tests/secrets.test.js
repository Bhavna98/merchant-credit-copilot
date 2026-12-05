/*
 * Guards against publishing secrets. Fails if any project file contains a Supabase secret or
 * service_role key, or a database connection string with a password.
 * The publishable / anon key in js/config.js is allowed: it is designed to be public.
 *   npm test
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SKIP = new Set(['node_modules', '.git', 'vendor']);
function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (SKIP.has(e.name)) return [];
    const p = path.join(dir, e.name);
    return e.isDirectory() ? files(p) : /\.(js|json|html|css|sql|md|csv|txt|py|sh|env|local)$/i.test(e.name) || e.name.startsWith('.env') ? [p] : [];
  });
}
function jwtRole(token) {
  try { return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).role; } catch (e) { return null; }
}

test('no secret keys or database passwords in the project', () => {
  const found = [];
  files(ROOT).forEach((f) => {
    if (f.endsWith(path.join('tests', 'secrets.test.js'))) return;
    const text = fs.readFileSync(f, 'utf8');
    const rel = path.relative(ROOT, f);
    if (/sb_secret_[A-Za-z0-9_-]{8,}/.test(text)) found.push(rel + ': Supabase secret key');
    (text.match(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g) || []).forEach((t) => {
      if (jwtRole(t) === 'service_role') found.push(rel + ': service_role key');
    });
    if (/postgres(?:ql)?:\/\/[^:\s/]+:[^@\s]+@/.test(text)) found.push(rel + ': database connection string with a password');
  });
  assert.deepEqual(found, [], 'Remove these before publishing:\n' + found.join('\n'));
});

test('config.js holds only a public (publishable or anon) key, if any', () => {
  const cfg = fs.readFileSync(path.join(ROOT, 'js', 'config.js'), 'utf8');
  const key = (cfg.match(/supabaseAnonKey:\s*'([^']*)'/) || [])[1] || '';
  if (!key) return;
  assert.ok(key.startsWith('sb_publishable_') || jwtRole(key) === 'anon', 'supabaseAnonKey must be the publishable or anon key');
});
