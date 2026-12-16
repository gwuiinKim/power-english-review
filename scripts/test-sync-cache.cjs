const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// Execute the production sync module with Firebase and browser boundaries mocked.
// No account credentials or production records are accessed.
async function setup({failImport = false, imported = false} = {}) {
  const values = new Map([
    ['pe:reviewDeviceId', 'device-1'], ['pe:reviewCount:2026-12-01', '3'],
    ['pe:savedOwnerUid', 'user-1'], ['pe:savedSentences', '["2026-12-01:base:1"]']
  ]);
  const stats = {transactions: 0, writes: [], listeners: []};
  let authCallback;
  const element = () => ({hidden: false, classList: {toggle() {}}, appendChild() {}, append() {}, addEventListener() {}});
  const firestoreApi = {
    persistentMultipleTabManager: () => 'multi-tab',
    persistentLocalCache: options => ({persistent: true, ...options}),
    initializeFirestore: (_, settings) => { stats.settings = settings; return {}; },
    doc: (_, ...path) => path.join('/'),
    onSnapshot: (ref, ...args) => { stats.listeners.push({ref, options: args[0], callback: args.find(arg => typeof arg === 'function')}); return () => {}; },
    runTransaction: async (_, callback) => {
      stats.transactions++;
      if (failImport) throw new Error('offline');
      await callback({
        get: async ref => ref.includes('/imports/') ? {exists: () => imported} : {data: () => ({'2026-12-01': 5, savedSentences: ['2026-12-01:base:1']})},
        set: (...args) => stats.writes.push(args)
      });
    },
    serverTimestamp: () => 'server-time',
    increment: delta => ({increment: delta}),
    setDoc: async (...args) => stats.writes.push(args),
    arrayUnion: (...ids) => ids
  };
  const authApi = {getAuth: () => ({}), onAuthStateChanged: (_, callback) => { authCallback = callback; }};
  const window = {PE_FIREBASE_CONFIG: {projectId: 'test-project'}, POWER_ENGLISH_LESSONS: {}, POWER_ENGLISH_CATALOG: {}, dispatchEvent() {}};
  const context = vm.createContext({window, document: {getElementById: element, createElement: element}, Event: class {}, crypto: {randomUUID: () => 'generated-device'},
    localStorage: {getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key), key: i => [...values.keys()][i], get length() { return values.size; }},
    mocks: {initializeApp: () => ({}), authApi, firestoreApi}});
  let source = fs.readFileSync(require('node:path').join(__dirname, '../firebase-sync.js'), 'utf8');
  const start = source.indexOf('  const [{initializeApp}, authApi, firestoreApi] = await Promise.all([');
  const end = source.indexOf('  const app = initializeApp(config);', start);
  source = source.slice(0, start) + '  const {initializeApp, authApi, firestoreApi} = mocks;\n' + source.slice(end);
  vm.runInContext(source, context);
  await vm.runInContext('initializeSync()', context);
  return {stats, values, window, login: uid => authCallback({uid})};
}
(async () => {
  const app = await setup();
  assert.equal(app.stats.settings.localCache.tabManager, 'multi-tab');
  await app.login('user-1');
  assert.equal(app.stats.transactions, 1);
  assert.equal(app.stats.writes.find(([ref]) => ref.endsWith('/reviews'))[1]['2026-12-01'], 5, 'migration keeps higher server count');
  assert.equal(app.values.get('pe:countsImported:v1:test-project:user-1:device-1'), 'done');
  assert.equal(app.stats.writes.length, 2, 'no redundant saved-sentence upload');
  const listener = app.stats.listeners.find(entry => entry.ref.endsWith('/reviews'));
  listener.callback({exists: () => false, metadata: {fromCache: true}});
  assert.equal(app.values.get('pe:savedSentences'), '["2026-12-01:base:1"]', 'empty cache must preserve saved sentences');
  listener.callback({exists: () => true, metadata: {fromCache: false}, data: () => ({'2026-12-01': 7, savedSentences: ['2026-12-01:base:1']})});
  assert.equal(app.values.get('pe:reviewCount:2026-12-01'), '7');
  const day = '2026-11-30';
  const progress = app.window.PE_SYNC;
  assert.equal(progress.listenCounts[day], undefined, 'older progress has no listen count');
  listener.callback({exists: () => true, metadata: {fromCache: false}, data: () => ({
    '2026-12-01': 7, savedSentences: ['2026-12-01:base:1'], listenCounts: {[day]: 2}
  })});
  assert.equal(progress.listenCounts[day], 2);
  await progress.recordListen(day, 1);
  await progress.recordListen(day, -1);
  for (const [index, delta] of [1, -1].entries()) {
    const [path, data, options] = app.stats.writes.slice(-2)[index];
    assert.equal(path, 'users/user-1/data/reviews');
    assert.equal(JSON.stringify(data), JSON.stringify({listenCounts: {[day]: {increment: delta}}}));
    assert.equal(options.merge, true);
  }
  await app.login('user-1');
  assert.equal(app.stats.transactions, 1, 'completed migration skips server check');
  await app.login('user-2');
  assert.equal(app.stats.transactions, 2, 'other account has its own completion marker');
  assert.equal(progress.listenCounts[day], undefined, 'previous account counts are cleared');
  await assert.rejects(() => progress.recordListen(day, 1), /학습 기록/);

  const previous = await setup({imported: true});
  await previous.login('user-1');
  assert.equal(previous.stats.writes.length, 0, 'existing server marker prevents duplicate migration');
  await previous.login('user-1');
  assert.equal(previous.stats.transactions, 1);

  const failure = await setup({failImport: true});
  await failure.login('user-1');
  assert.equal(failure.values.has('pe:countsImported:v1:test-project:user-1:device-1'), false);
  await failure.login('user-1');
  assert.equal(failure.stats.transactions, 2, 'failed migration is retried');
  assert.equal(failure.values.get('pe:reviewCount:2026-12-01'), '3');
  assert.equal(failure.values.get('pe:savedSentences'), '["2026-12-01:base:1"]');
  console.log('PASS: durable multi-tab cache configuration, migration idempotency/account isolation/retry, and record preservation.');
})().catch(error => { console.error(error); process.exitCode = 1; });
