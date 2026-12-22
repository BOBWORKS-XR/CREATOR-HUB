'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { join, dirname, basename } = path;
const { createHash, randomUUID } = require('node:crypto');
const { seed, offer, verify } = require('./mixed.cjs');

const hash = data => createHash('sha256').update(data).digest('hex');
const read = file => fs.readFileSync(file, 'utf8');
function write(file, value) {
  fs.mkdirSync(dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
}
function sandbox(t) {
  const root = fs.mkdtempSync(join(__dirname, 'mixed-test-'));
  t.after(() => {
    assert.equal(dirname(fs.realpathSync.native(root)), fs.realpathSync.native(__dirname));
    assert.match(basename(root), /^mixed-test-[A-Za-z0-9]{6}$/);
    fs.rmSync(root, { force: true, recursive: true });
  });
  return { syntheticRoot: root };
}
function backup(file) {
  const bytes = read(file);
  const name = join(dirname(file), '.creator-hub-settings-backups', basename(file) + '.' + hash(bytes) + '.bak');
  write(name, bytes);
  return name;
}

// Model native output only in private test directories, never in the runner seed.
function keep(f) {
  for (const file of [f.batch, f.current, f.legacy]) backup(file);
  write(f.receipt, { policy: 1, active: true, batch_sha256: hash(read(f.batch)),
    store_sha256: [hash(read(f.current)), hash(read(f.legacy)), null, null] });
}
function publish(f, change = () => {}) {
  const before = read(f.current);
  const current = JSON.parse(before);
  const older = JSON.parse(read(f.legacy));
  current.channels.push({ ...older.channels[2], id: randomUUID() });
  change(current, older);
  const after = JSON.stringify(current, null, 2);
  const target = path.toNamespacedPath(fs.realpathSync.native(f.current));
  const entry = { client: 'MCP missing-project import', path: target,
    before_sha256: hash(before), after_sha256: hash(after) };
  const pending = { schema: 1, files: [entry] };
  const id = hash(JSON.stringify(pending));
  const dir = join(f.journal, id);
  const old = backup(f.current);
  backup(f.legacy);
  write(join(f.journal, 'hub.lock'), '');
  write(join(dir, 'pending.json'), pending);
  write(join(dir, '0.before.bin'), before);
  write(join(dir, '0.after.bin'), after);
  write(join(dir, '0.intent.json'), { schema: 1, before_sha256: hash(before), after_sha256: hash(after) });
  write(f.current, after);
  write(join(dirname(f.current), '.creator-hub-migration-' + id + '-0', 'retained.bin'), before);
  write(join(dir, '0.native.json'), { schema: 1, success: true, error: null });
  write(join(dir, '0.outcome.json'), { schema: 1, status: 'Applied', native_error: null });
  write(join(dir, 'outcome-' + hash('["Applied"]') + '.json'), ['Applied']);
  write(join(dir, 'completed.json'), pending);
  return { dir, old };
}

test('no implicit profile, fake runner, existing profile, escaped root or foreign handle', t => {
  assert.throws(() => seed());
  assert.throws(() => seed({ GITHUB_JOB: 'manual', RUNNER_OS: 'Windows', GITHUB_ACTIONS: 'true' }));
  assert.throws(() => seed({ syntheticRoot: __dirname }));
  const env = sandbox(t);
  const existing = join(env.syntheticRoot, 'Roaming/banter-mcp/launcher-config.json');
  write(existing, 'untouched');
  assert.throws(() => seed(env));
  assert.equal(read(existing), 'untouched');
  assert.deepEqual(fs.readdirSync(env.syntheticRoot), ['Roaming']);
  assert.throws(() => offer({}));
});

test('stopped connections only, no decision, no offer until native keep', t => {
  const f = seed(sandbox(t));
  assert.deepEqual(JSON.parse(read(f.batch)), { policy: 1, phase: 'connections', outcome: 'stopped',
    review_key: 'a'.repeat(64), retry_blocked: true });
  assert.equal(fs.existsSync(f.receipt), false);
  const first = verify(f, 'before');
  assert.deepEqual(first.currentIds, ['selected', 'removed']);
  assert.deepEqual(first.legacyIds, ['old']);
  assert.throws(() => offer(f));
  assert.throws(() => verify(f, 'unknown'));
  assert.deepEqual(verify(f, 'before'), first);
  keep(f);
  const kept = verify(f, 'kept');
  assert.equal(kept.backups.length, 3);
  assert.equal(kept.currentSha256, first.currentSha256);
  write(f.receipt, { ...JSON.parse(read(f.receipt)), active: false });
  assert.throws(() => offer(f));
  assert.equal(hash(read(f.current)), first.currentSha256);
});

test('mixed alias, removal, duplicate collision, import and repeat verification', t => {
  const f = seed(sandbox(t));
  keep(f);
  const offered = offer(f);
  assert.deepEqual(verify(f, 'offered'), offered);
  assert.throws(() => offer(f));
  assert.throws(() => verify(f, 'imported'));
  const [alias, removed, late, duplicate] = JSON.parse(read(f.legacy)).channels;
  assert.equal(alias.unity_project_path, f.projects[2] + path.sep + '.');
  assert.equal(removed.unity_project_path, f.projects[1]);
  assert.deepEqual(late, duplicate);
  assert.equal(late.id, offered.selectedId);
  const { dir, old } = publish(f);
  const result = verify(f, 'imported');
  assert.deepEqual(result.currentIds, ['selected', result.importedId]);
  assert.equal(result.legacySha256, offered.legacySha256);
  assert.equal(result.receiptSha256, offered.receiptSha256);
  assert.equal(result.backups.length, 5);
  assert.equal(result.transaction.status, 'Applied');
  assert.equal(result.releaseReady, false);
  assert.deepEqual(verify(f, 'imported'), result);
  for (const file of [old, f.legacy, f.batch, f.receipt, join(f.projects[0], 'Assets/Retained.txt'),
    join(dir, 'completed.json'), join(dir, '0.native.json'), join(dir, '0.after.bin'), join(dir, '0.outcome.json')]) {
    const bytes = read(file);
    write(file, bytes + ' ');
    assert.throws(() => verify(f, 'imported'));
    write(file, bytes);
  }
  write(join(f.projects[3], 'Assets/Unexpected.cs'), '');
  assert.throws(() => verify(f, 'imported'));
});

test('Applied journal cannot excuse a bulk merge, reused id or preference change', t => {
  for (const change of [(c, l) => c.channels.push(...l.channels), c => { c.channels[1].id = 'selected'; },
    c => { c.futurePreference.unchanged = 8; }, c => { c.active_channel_id = c.channels[1].id; }]) {
    const f = seed(sandbox(t));
    keep(f);
    offer(f);
    publish(f, change);
    assert.throws(() => verify(f, 'imported'));
  }
});
