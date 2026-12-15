const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.join(__dirname, '..');
(async () => {
  const helper = fs.readFileSync(path.join(root, 'episode-coverage.js'), 'utf8');
  const {episodeCoverage} = await import('data:text/javascript;base64,' + Buffer.from(helper).toString('base64'));
  assert.deepEqual(episodeCoverage(['2020-08-01', '2020-08-03', '2999-08-04'], {'2020-08-01': '123', '2020-08-03': 'bad'}, '2026-12-15'), {
    linked: [{date: '2020-08-01', id: '123'}], missing: ['2020-08-03'], pending: ['2999-08-04']
  });
  const elements = new Map();
  const el = () => ({textContent: '', disabled: false, style: {}, appendChild() {}});
  const document = {getElementById: id => {if (!elements.has(id)) elements.set(id, el()); return elements.get(id);}, createElement: el};
  let episodes = {}, writes = 0, commits = 0, authCallback, failRead = false;
  const auth = {currentUser: {uid: '2cwy6sBC1pNvgCIxAOqnXBAVDcl1'}};
  const context = vm.createContext({console, Intl, Date, document, window: {PE_FIREBASE_CONFIG: {}, POWER_ENGLISH_EBS_EPISODES: {}},
    episodeCoverage, initializeApp: () => ({}), getAuth: () => auth, getFirestore: () => ({}),
    onAuthStateChanged: (_, fn) => {authCallback = fn;}, GoogleAuthProvider: class {}, signInWithPopup() {},
    doc: (_, ...parts) => parts.join('/'),
    writeBatch: () => ({set() {writes++;}, async commit() {commits++;}}),
    getDocFromServer: async ref => {
      if (ref === 'public/ebsEpisodes') {if (failRead) throw Error('offline'); return {data: () => ({episodes})};}
      if (ref.includes('/reviews')) return {data: () => ({'2020-08-01': 3, savedSentences: ['2020-08-01:base:1']})};
      return {exists: () => false, data: () => undefined};
    }
  });
  const source = fs.readFileSync(path.join(root, 'admin-import.js'), 'utf8').replace(/^import .*;\n/gm, '');
  vm.runInContext(source, context);
  authCallback(auth.currentUser);
  const lesson = {topic: 'Test', dialogEn: 'Test.', dialogKo: '테스트.', items: Array(5).fill({}), details: Array(5).fill({}), practiceItems: Array.from({length: 8}, (_, i) => ({id: `2020-08-01:${i < 5 ? 'base' : 'sheet'}:${i < 5 ? i + 1 : i - 4}`, sentence: 'Test.', contextKo: '테스트.'}))};
  const file = elements.get('lessonFile');
  file.files = [{text: async () => JSON.stringify({'2020-08-01': lesson})}];
  await file.onchange();
  assert.equal(elements.get('upload').disabled, true, 'missing past broadcast blocks upload');
  await elements.get('upload').onclick();
  assert.equal(writes, 0, 'missing broadcast must be checked before any lesson write');
  episodes = {'2020-08-01': '123'};
  await elements.get('recheckEpisodes').onclick();
  assert.equal(elements.get('upload').disabled, false, 'rechecking finds the newly published link');
  failRead = true;
  await elements.get('upload').onclick();
  assert.equal(writes, 0, 'failed fresh check must block writes even after a successful earlier check');
  assert.equal(commits, 0);
  console.log('PASS: link classification, missing-link blocking, server recheck, and no writes on failure.');
})().catch(error => {console.error(error); process.exitCode = 1;});
