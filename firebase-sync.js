const config = window.PE_FIREBASE_CONFIG;
const panel = document.getElementById('syncPanel');
const sentenceIdPattern = /^\d{4}-\d{2}-\d{2}:(?:base:[1-5]|sheet:[1-3])$/;
const sentenceNoteMaxLength = 300;

function localCount(date) {
  try { return Math.max(0, Math.floor(Number(localStorage.getItem(`pe:reviewCount:${date}`)) || 0)); }
  catch (_) { return 0; }
}

function localCounts() {
  const counts = {};
  try {
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (!/^pe:reviewCount:\d{4}-\d{2}-\d{2}$/.test(key)) continue;
      const date = key.slice('pe:reviewCount:'.length);
      const count = localCount(date);
      if (count > 0) counts[date] = count;
    }
  } catch (_) {}
  return counts;
}
function showPanel(message, buttonLabel, onClick) {
  const panelBody = panel.querySelector('.account-panel-body');
  panel.hidden = false;
  const summary = panel.querySelector('summary');
  const label = buttonLabel === '로그아웃' ? '로그아웃' : '로그인';
  if (summary.textContent !== label) panel.open = false;
  summary.textContent = label;
  panelBody.replaceChildren();
  const description = document.createElement('span');
  description.textContent = message;
  panelBody.appendChild(description);
  if (buttonLabel) {
    const button = document.createElement('button');
    button.type = 'button';
    if (buttonLabel === 'Google로 로그인') {
      button.className = 'google-signin';
      const logo = document.createElement('img');
      logo.src = 'google-g.png';
      logo.alt = '';
      logo.width = 18;
      logo.height = 18;
      button.append(logo, document.createTextNode(buttonLabel));
    } else {
      button.className = 'btn alt';
      button.textContent = buttonLabel;
    }
    button.addEventListener('click', onClick);
    panelBody.appendChild(button);
  }
}

if (config?.apiKey && config?.authDomain && config?.projectId && config?.appId) {
  initializeSync().catch(() => { setLessonStatus('error'); showPanel('기록 동기화를 시작하지 못했어요. 새로고침해 주세요.'); });
}

function setLessonStatus(status) {
  window.PE_LESSONS_STATUS = status;
  window.dispatchEvent(new Event('pe-lessons-updated'));
}

function clearLessons() {
  const lessons = window.POWER_ENGLISH_LESSONS;
  for (const key of Object.keys(lessons)) delete lessons[key];
  for (const [date, info] of Object.entries(window.POWER_ENGLISH_CATALOG)) lessons[date] = {...info};
}

const lessonCachePrefix = 'pe:lessonCache:';
const lessonCacheLimit = 30;
function lessonCacheKey(uid, date) { return `${lessonCachePrefix}${uid}:${date}`; }
function readCachedLesson(uid, date, version) {
  if (!version) return null;
  try {
    const key = lessonCacheKey(uid, date);
    const entry = JSON.parse(localStorage.getItem(key) || 'null');
    if (entry?.version !== version || !Array.isArray(entry.lesson?.items) || !Array.isArray(entry.lesson?.practiceItems)) return null;
    entry.usedAt = Date.now();
    try { localStorage.setItem(key, JSON.stringify(entry)); } catch (_) {}
    return entry.lesson;
  } catch (_) { return null; }
}
function cacheLesson(uid, date, version, lesson) {
  if (!version) return;
  try {
    const prefix = `${lessonCachePrefix}${uid}:`;
    const key = lessonCacheKey(uid, date);
    const entries = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const existing = localStorage.key(i);
      if (!existing?.startsWith(prefix) || existing === key) continue;
      let usedAt = 0;
      try { usedAt = Number(JSON.parse(localStorage.getItem(existing))?.usedAt) || 0; } catch (_) {}
      entries.push({key: existing, usedAt});
    }
    entries.sort((a, b) => b.usedAt - a.usedAt);
    entries.slice(lessonCacheLimit - 1).forEach(entry => localStorage.removeItem(entry.key));
    localStorage.setItem(key, JSON.stringify({version, usedAt: Date.now(), lesson}));
  } catch (_) { /* Storage may be unavailable or full; continue without persistent cache. */ }
}
function clearCachedLessons(uid) {
  if (!uid) return;
  try {
    const prefix = `${lessonCachePrefix}${uid}:`;
    for (let i = localStorage.length - 1; i >= 0; i -= 1) {
      const key = localStorage.key(i);
      if (key?.startsWith(prefix)) localStorage.removeItem(key);
    }
  } catch (_) {}
}

async function initializeSync() {
  const version = '13.4.0';
  const [{initializeApp}, authApi, firestoreApi] = await Promise.all([
    import(`https://www.gstatic.com/firebasejs/${version}/firebase-app.js`),
    import(`https://www.gstatic.com/firebasejs/${version}/firebase-auth.js`),
    import(`https://www.gstatic.com/firebasejs/${version}/firebase-firestore.js`)
  ]);
  const app = initializeApp(config);
  const auth = authApi.getAuth(app);
  // Share the durable SDK cache across tabs; unsupported browsers fall back
  // to the SDK's memory cache without changing the stored server documents.
  const database = firestoreApi.initializeFirestore(app, {
    localCache: firestoreApi.persistentLocalCache({
      tabManager: firestoreApi.persistentMultipleTabManager()
    })
  });
  let stopListening = null;
  let authGeneration = 0;
  const pendingLessons = new Map();

  // Episode IDs are public; keep the bundled index if Firestore is unavailable.
  firestoreApi.onSnapshot(firestoreApi.doc(database, 'public', 'ebsEpisodes'), snapshot => {
    const entries = snapshot.data()?.episodes;
    if (!entries || typeof entries !== 'object' || Array.isArray(entries)) return;
    const checked = Object.fromEntries(Object.entries(entries).filter(([date, id]) => /^\d{4}-\d{2}-\d{2}$/.test(date) && typeof id === 'string' && /^\d+$/.test(id)));
    if (!Object.keys(checked).length) return;
    window.POWER_ENGLISH_EBS_EPISODES = {...window.POWER_ENGLISH_EBS_EPISODES, ...checked};
    window.dispatchEvent(new Event('pe-episodes-updated'));
  }, () => {});

  const sync = {
    user: null,
    ready: false,
    savedSentences: [],
    sentenceNotes: {},
    listenCounts: {},
    reviewCounts: {},
    async loadLesson(date) {
      if (!window.POWER_ENGLISH_CATALOG[date]) throw new Error('교재를 불러올 수 없어요.');
      const isGuest = !sync.user;
      const seoulDate = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Seoul', year:'numeric', month:'2-digit', day:'2-digit'}).format(new Date());
      const next = new Date(`${seoulDate}T00:00:00Z`); next.setUTCDate(next.getUTCDate() + 1);
      if (isGuest && date !== seoulDate && date !== next.toISOString().slice(0, 10)) throw new Error('과거 자료는 로그인이 필요해요.');
      const existing = window.POWER_ENGLISH_LESSONS[date];
      if (Array.isArray(existing?.items) && Array.isArray(existing?.practiceItems)) return existing;
      if (pendingLessons.has(date)) return pendingLessons.get(date);
      const cached = isGuest ? null : readCachedLesson(sync.user.uid, date, window.POWER_ENGLISH_CATALOG[date].version);
      if (cached) {
        window.POWER_ENGLISH_LESSONS[date] = {...cached, ...window.POWER_ENGLISH_CATALOG[date]};
        return window.POWER_ENGLISH_LESSONS[date];
      }
      const generation = authGeneration;
      const uid = sync.user?.uid || null;
      const promise = (async () => {
        const ref = firestoreApi.doc(database, 'lessons', date);
        const snapshot = isGuest ? await firestoreApi.getDocFromServer(ref) : await firestoreApi.getDoc(ref);
        if (generation !== authGeneration) throw new Error('로그인 상태가 변경되었어요.');
        const lesson = snapshot.data();
        if (!snapshot.exists() || !Array.isArray(lesson.items) || !Array.isArray(lesson.practiceItems)) throw new Error('교재 자료가 없거나 올바르지 않아요.');
        if (!isGuest) cacheLesson(uid, date, window.POWER_ENGLISH_CATALOG[date].version, lesson);
        window.POWER_ENGLISH_LESSONS[date] = {...lesson, ...window.POWER_ENGLISH_CATALOG[date]};
        return window.POWER_ENGLISH_LESSONS[date];
      })();
      pendingLessons.set(date, promise);
      try { return await promise; }
      finally { if (pendingLessons.get(date) === promise) pendingLessons.delete(date); }
    },
    async setSharedEpisode(date, id) {
      if (!/^20\d{2}-\d{2}-\d{2}$/.test(date) || !/^\d+$/.test(id)) throw new Error('올바른 방송 링크가 아닙니다.');
      const ref = firestoreApi.doc(database, 'public', 'ebsEpisodes');
      await firestoreApi.runTransaction(database, async transaction => {
        const snapshot = await transaction.get(ref);
        const existing = snapshot.data()?.episodes?.[date];
        if (existing) {
          if (existing !== id) throw new Error('이미 다른 방송 링크가 등록되어 있어요. 새로고침 후 확인해 주세요.');
          return;
        }
        transaction.update(ref, new firestoreApi.FieldPath('episodes', date), id);
      });
    },
    async recordListen(date, delta) {
      if (!sync.user || !sync.ready) throw new Error('학습 기록을 불러오는 중이에요.');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || ![1, -1].includes(delta)) throw new Error('올바른 청취 기록이 아니에요.');
      const progress = firestoreApi.doc(database, 'users', sync.user.uid, 'data', 'reviews');
      await firestoreApi.setDoc(progress, {listenCounts: {[date]: firestoreApi.increment(delta)}}, {merge: true});
    },
    async setSaved(id, saved) {
      if (!sync.user) throw new Error('로그인이 필요해요.');
      const progress = firestoreApi.doc(database, 'users', sync.user.uid, 'data', 'reviews');
      await firestoreApi.setDoc(progress, {savedSentences: saved ? firestoreApi.arrayUnion(id) : firestoreApi.arrayRemove(id)}, {merge: true});
    },
    async setSentenceNote(id, note, uid) {
      if (!uid || sync.user?.uid !== uid || !sync.ready) throw new Error('학습 기록을 불러오는 중이에요.');
      if (typeof id !== 'string' || !sentenceIdPattern.test(id) || typeof note !== 'string' || note.length > sentenceNoteMaxLength) {
        throw new Error('올바른 문장 메모가 아니에요.');
      }
      const progress = firestoreApi.doc(database, 'users', uid, 'data', 'reviews');
      const value = note.trim() || firestoreApi.deleteField();
      await firestoreApi.setDoc(progress, {sentenceNotes: {[id]: value}}, {
        mergeFields: [new firestoreApi.FieldPath('sentenceNotes', id)]
      });
    },
    async record(date, uid) {
      if (!uid || sync.user?.uid !== uid) throw new Error('학습을 시작한 계정으로 다시 로그인해 주세요.');
      const progress = firestoreApi.doc(database, 'users', uid, 'data', 'reviews');
      await firestoreApi.setDoc(progress, {[date]: firestoreApi.increment(1)}, {merge: true});
    }

  };
  window.PE_SYNC = sync;

  async function signIn() {
    try {
      await authApi.signInWithPopup(auth, new authApi.GoogleAuthProvider());
    } catch (_) {
      showPanel('Google 로그인 창을 열지 못했어요. 팝업 허용을 확인해 주세요.', '다시 시도', signIn);
    }
  }

  async function importLocalCounts(user) {
    // Import only the older browser mirror whose account can be verified.
    let owner;
    try { owner = localStorage.getItem('pe:savedOwnerUid'); } catch (_) { return; }
    if (owner !== user.uid) return;
    const values = localCounts();
    if (!Object.keys(values).length) return;
    let deviceId;
    try {
      deviceId = localStorage.getItem('pe:reviewDeviceId');
      if (!deviceId) {
        deviceId = crypto.randomUUID();
        localStorage.setItem('pe:reviewDeviceId', deviceId);
      }
    } catch (_) { deviceId = crypto.randomUUID(); }
    // Set only after the server transaction succeeds (including an existing
    // server import marker). Scope by project, account and device.
    const completionKey = `pe:countsImported:v1:${config.projectId}:${user.uid}:${deviceId}`;
    try { if (localStorage.getItem(completionKey) === 'done') return; } catch (_) {}
    const importRef = firestoreApi.doc(database, 'users', user.uid, 'imports', deviceId);
    const progressRef = firestoreApi.doc(database, 'users', user.uid, 'data', 'reviews');
    await firestoreApi.runTransaction(database, async transaction => {
      const imported = await transaction.get(importRef);
      if (imported.exists()) return;
      const progress = await transaction.get(progressRef);
      const existing = progress.data() || {};
      if (sync.user?.uid !== user.uid) throw new Error('로그인 상태가 변경됐어요.');
      const merged = Object.fromEntries(Object.entries(values).filter(([date, count]) => count > (Number(existing[date]) || 0)));
      if (Object.keys(merged).length) transaction.set(progressRef, merged, {merge: true});
      transaction.set(importRef, {importedAt: firestoreApi.serverTimestamp()});
    });
    try { localStorage.setItem(completionKey, 'done'); } catch (_) {}
  }

  authApi.onAuthStateChanged(auth, async user => {
    const generation = ++authGeneration;
    if (sync.user && sync.user.uid !== user?.uid) clearCachedLessons(sync.user.uid);
    pendingLessons.clear();
    clearLessons();
    setLessonStatus(user ? 'loading' : 'signin');
    if (stopListening) { stopListening(); stopListening = null; }
    sync.user = user;
    sync.ready = false;
    sync.listenCounts = {};
    sync.reviewCounts = {};
    sync.savedSentences = [];
    sync.sentenceNotes = {};
    if (!user) {
      setLessonStatus('ready');
      showPanel('학습 기록을 저장하고 지난 수업을 보려면 로그인하세요.', 'Google로 로그인', signIn);
      return;
    }

    const progressRef = firestoreApi.doc(database, 'users', user.uid, 'data', 'reviews');
    showPanel('학습 기록을 불러오는 중이에요.', '로그아웃', () => authApi.signOut(auth));
    stopListening = firestoreApi.onSnapshot(progressRef, {includeMetadataChanges: true}, snapshot => {
      if (generation !== authGeneration || (!snapshot.exists() && snapshot.metadata.fromCache)) return;
      const data = snapshot.data() || {};
      sync.listenCounts = data.listenCounts || {};
      sync.reviewCounts = data;
      sync.savedSentences = Array.isArray(data.savedSentences)
        ? [...new Set(data.savedSentences.filter(id => typeof id === 'string' && sentenceIdPattern.test(id)))]
        : [];
      sync.sentenceNotes = Object.fromEntries(Object.entries(data.sentenceNotes || {}).filter(([id, note]) =>
        sentenceIdPattern.test(id) && typeof note === 'string' && note.length <= sentenceNoteMaxLength
      ));
      sync.ready = true;
      showPanel(snapshot.metadata.fromCache ? '저장된 학습 기록을 보고 있어요.' : '학습 기록 동기화됨', '로그아웃', () => authApi.signOut(auth));
      window.dispatchEvent(new Event('pe-sync-updated'));
    }, () => {
      if (generation !== authGeneration) return;
      showPanel('학습 기록을 불러오지 못했어요. 새로고침해 주세요.', '로그아웃', () => authApi.signOut(auth));
    });
    setLessonStatus('ready');
    await importLocalCounts(user).catch(() => {
      // A failed legacy import must not block the current account's snapshot.
    });

  });
}
