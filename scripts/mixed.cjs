'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { join, dirname, basename } = path;
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');

const fixtures = new WeakMap();
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const json = JSON.stringify;
const backupDir = '.creator-hub-settings-backups';
const batch = json({ policy: 1, phase: 'connections', outcome: 'stopped',
  review_key: 'a'.repeat(64), retry_blocked: true });

// Inspect parents first, including dangling links. Never follow a redirected fixture.
function stat(file) {
  const parent = dirname(file);
  if (parent !== file) {
    const dir = stat(parent);
    if (!dir) return;
    assert.ok(dir.isDirectory(), 'Expected a directory');
  }
  const s = fs.lstatSync(file, { throwIfNoEntry: false });
  assert.ok(!s?.isSymbolicLink(), 'Refusing linked fixture');
  return s;
}
function absent(file) {
  assert.ok(!stat(file), 'Unexpected existing ' + basename(file));
}
function read(file) {
  const s = stat(file);
  assert.ok(s?.isFile() && s.nlink === 1 && s.size <= 65536, 'Missing or unsafe ' + basename(file));
  return fs.readFileSync(file);
}
function exact(file, expected) {
  const bytes = read(file);
  assert.ok(bytes.equals(Buffer.from(expected)), 'Changed ' + basename(file));
  return hash(bytes);
}
function listing(dir, names) {
  assert.ok(stat(dir)?.isDirectory());
  assert.deepEqual(fs.readdirSync(dir).sort(), [...names].sort(), 'Unexpected contents of ' + basename(dir));
}
function create(file, data) {
  absent(file);
  fs.mkdirSync(dirname(file), { recursive: true });
  fs.writeFileSync(file, data, { flag: 'wx' });
}

function roots(env) {
  if (env !== process.env) {
    assert.deepEqual(Object.keys(env || {}), ['syntheticRoot'], 'Explicit syntheticRoot required');
    const root = env.syntheticRoot;
    assert.ok(dirname(root) === __dirname && /^mixed-test-[A-Za-z0-9]{6}$/.test(basename(root)));
    listing(root, []);
    return { roaming: join(root, 'Roaming'), local: join(root, 'Local'), temp: root };
  }
  assert.equal(process.platform, 'win32');
  for (const [k, v] of Object.entries({ GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted',
    RUNNER_OS: 'Windows', GITHUB_JOB: 'manual' })) assert.equal(env[k], v, 'Refused runner: ' + k);
  assert.match(env.GITHUB_RUN_ID || '', /^[1-9]\d*$/);
  const { APPDATA: roaming, LOCALAPPDATA: local, RUNNER_TEMP: temp, USERPROFILE: home } = env;
  for (const dir of [home, roaming, local, temp]) {
    assert.match(dir, /^[A-Za-z]:\\/);
    assert.equal(path.resolve(dir), dir);
    assert.ok(stat(dir)?.isDirectory());
  }
  assert.equal(roaming.toLowerCase(), join(home, 'AppData/Roaming').toLowerCase());
  assert.equal(local.toLowerCase(), join(home, 'AppData/Local').toLowerCase());
  return { roaming, local, temp };
}
function closed() {
  const result = execFileSync(join(process.env.SystemRoot, 'System32/tasklist.exe'),
    ['/FI', 'IMAGENAME eq creator-hub.exe', '/NH', '/FO', 'CSV'],
    { windowsHide: true, timeout: 10000, encoding: 'utf8' });
  assert.match(result.trim(), /^INFO: No tasks are running which match the specified criteria\.$/i,
    'Cannot establish that Hub is closed');
}

function lists(projects) {
  const [selected, removed, skipped, late] = projects.map((folder, i) => ({
    id: ['selected', 'removed', 'old', 'selected'][i], name: 'Same project name',
    unity_project_path: folder, scene_path: null, enabled: false, futureChannelOption: { keep: true }
  }));
  const config = (channels, active_channel_id = null, futurePreference = { keep: true }) =>
    json({ channels, active_channel_id, auto_start: false, allow_all_tests: false,
      automatic_update_checks: false, futurePreference });
  // Keep the literal trailing dot; path.join would normalize the alias away.
  const alias = { ...skipped, id: 'other-id', unity_project_path: skipped.unity_project_path + path.sep + '.' };
  return { original: config([selected, removed], 'selected'), earlier: config([skipped]),
    current: config([selected], 'selected', { unchanged: 7 }), mixed: config([alias, removed, late, late]) };
}

function seed(env) {
  const { roaming, local, temp } = roots(env);
  const real = env === process.env;
  const current = join(roaming, 'creator-works-mcp/launcher-config.json');
  const legacy = join(roaming, 'banter-mcp/launcher-config.json');
  const hub = join(local, 'CreatorHub');
  const dir = join(hub, 'convergence');
  const projectRoot = join(temp, 'hub020-mixed');
  for (const item of [dirname(current), dirname(legacy), hub, projectRoot,
    ...['Creator Hub', 'CreatorProjectSetup', 'Creator Works MCP', 'Creator Project Setup', 'creator-hub']
      .map(name => join(local, name))]) absent(item);
  if (real) closed();
  const projects = Object.freeze(['Selected', 'Removed', 'Skipped', 'New'].map(n => join(projectRoot, n)));
  const f = Object.freeze({ current, legacy, projects, batch: join(dir, 'move-v1.json'),
    receipt: join(dir, 'kept-setup-v1.json'), journal: join(dirname(current), '.creator-hub-product-settings') });
  const data = lists(projects);
  const files = { 'Assets/Retained.txt': 'Synthetic content\n', 'Packages/manifest.json': '{"dependencies":{}}\n',
    'ProjectSettings/ProjectVersion.txt': 'm_EditorVersion: 6000.3.21f1\n' };
  fixtures.set(f, { real, data, files, setup: join(local, 'CreatorProjectSetup/editor-roots.json') });
  for (const folder of projects) for (const [name, content] of Object.entries(files)) create(join(folder, name), content);
  create(current, data.original);
  create(legacy, data.earlier);
  create(f.batch, batch);
  verify(f, 'before');
  return f;
}

function offer(f) {
  verify(f, 'kept');
  const { real, data } = fixtures.get(f);
  if (real) closed();
  for (const [file, before, after] of [[f.current, data.original, data.current], [f.legacy, data.earlier, data.mixed]]) {
    exact(file, before);
    fs.writeFileSync(file, after, { flag: 'r+' });
    fs.truncateSync(file, Buffer.byteLength(after));
  }
  return verify(f, 'offered');
}

// migration_recovery.rs: a status or a matching target alone is not proof of publication.
function transaction(f, before, after) {
  const before_sha256 = hash(before), after_sha256 = hash(after);
  const target = path.toNamespacedPath(fs.realpathSync.native(f.current));
  const pending = json({ schema: 1, files: [{ client: 'MCP missing-project import',
    path: target, before_sha256, after_sha256 }] });
  const id = hash(pending);
  const dir = join(f.journal, id);
  const capture = join(dirname(f.current), '.creator-hub-migration-' + id + '-0');
  const statuses = json(['Applied']);
  const records = {
    'pending.json': pending, 'completed.json': pending, '0.before.bin': before, '0.after.bin': after,
    '0.intent.json': json({ schema: 1, before_sha256, after_sha256 }),
    '0.native.json': json({ schema: 1, success: true, error: null }),
    '0.outcome.json': json({ schema: 1, status: 'Applied', native_error: null }),
    ['outcome-' + hash(statuses) + '.json']: statuses
  };
  listing(f.journal, ['hub.lock', id]);
  listing(dir, Object.keys(records));
  for (const [name, bytes] of Object.entries(records)) exact(join(dir, name), bytes);
  listing(capture, ['retained.bin']);
  exact(join(capture, 'retained.bin'), before);
  return { id, status: 'Applied', completed: true, before_sha256, after_sha256 };
}

function verify(f, phase) {
  const state = fixtures.get(f);
  assert.ok(state && ['before', 'kept', 'offered', 'imported'].includes(phase), 'Unknown fixture or phase');
  const { data, files, setup } = state;
  const kept = phase !== 'before', imported = phase === 'imported', advanced = imported || phase === 'offered';
  const evidence = { phase, synthetic: !state.real, releaseReady: false, backups: [], projects: {},
    batchSha256: exact(f.batch, batch), receiptSha256: null, importedId: null, transaction: null };
  absent(setup);
  absent(join(dirname(f.current), 'hosted-operation-outcomes.json'));
  listing(dirname(f.batch), kept ? ['move-v1.json', 'kept-setup-v1.json', backupDir] : ['move-v1.json']);
  if (kept) {
    evidence.receiptSha256 = exact(f.receipt, json({ policy: 1, active: true, batch_sha256: hash(batch),
      store_sha256: [hash(data.original), hash(data.earlier), null, null] }));
  }
  for (const [file, images] of [[f.batch, [batch]], [f.current, [data.original, data.current]],
    [f.legacy, [data.earlier, data.mixed]]]) {
    const dir = join(dirname(file), backupDir);
    if (!kept) { absent(dir); continue; }
    const names = images.slice(0, imported ? 2 : 1).map(bytes => {
      const name = basename(file) + '.' + hash(bytes) + '.bak';
      evidence.backups.push({ store: basename(dirname(file)), sha256: exact(join(dir, name), bytes) });
      return name;
    });
    listing(dir, names);
  }
  listing(dirname(f.projects[0]), f.projects.map(p => basename(p)));
  for (const folder of f.projects) {
    listing(folder, ['Assets', 'Packages', 'ProjectSettings']);
    const results = evidence.projects[basename(folder)] = {};
    for (const [name, content] of Object.entries(files)) {
      const file = join(folder, name);
      listing(dirname(file), [basename(file)]);
      results[name] = exact(file, content);
    }
  }
  evidence.legacySha256 = exact(f.legacy, advanced ? data.mixed : data.earlier);
  const current = read(f.current);
  const config = JSON.parse(current);
  if (imported) {
    const id = config.channels[1]?.id;
    assert.match(id, /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);
    const expected = JSON.parse(data.current);
    expected.channels.push({ ...JSON.parse(data.mixed).channels[2], id });
    assert.deepEqual(config, expected);
    exact(f.current, json(config, null, 2));
    evidence.transaction = transaction(f, data.current, current);
    evidence.importedId = id;
    if (state.importedHash) assert.equal(hash(current), state.importedHash);
    state.importedHash = hash(current);
  } else {
    exact(f.current, advanced ? data.current : data.original);
    absent(f.journal);
  }
  return { ...evidence, currentSha256: hash(current), selectedId: config.active_channel_id,
    currentIds: config.channels.map(c => c.id), legacyIds: JSON.parse(advanced ? data.mixed : data.earlier).channels.map(c => c.id),
    skipped: kept ? ['Skipped'] : [], removed: advanced ? ['Removed'] : [], verified: true };
}

module.exports = { seed, offer, verify };
