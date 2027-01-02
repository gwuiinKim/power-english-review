(() => {
  const lessons = window.POWER_ENGLISH_LESSONS || {};
  const home = document.getElementById('home');
  const game = document.getElementById('game');
  const todayLabel = document.getElementById('todayLabel');
  const tabs = [...document.querySelectorAll('.tab')];
  const seoulParts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const part = key => seoulParts.find(p => p.type === key).value;
  const today = `${part('year')}-${part('month')}-${part('day')}`;
  const tomorrowDate = new Date(`${today}T00:00:00Z`);
  tomorrowDate.setUTCDate(tomorrowDate.getUTCDate() + 1);
  const tomorrow = tomorrowDate.toISOString().slice(0, 10);
  const recentHistoryMonths = [0, 1, 2].map(offset => {
    const date = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
    date.setUTCMonth(date.getUTCMonth() - offset);
    return date.toISOString().slice(0, 7);
  });
  const formatDate = key => { const [y, m, d] = key.split('-'); return `${Number(m)}월 ${Number(d)}일`; };
  const escape = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function episodeId(date) {
    const id = window.POWER_ENGLISH_EBS_EPISODES?.[date];
    return /^\d+$/.test(id || '') ? id : null;
  }
  function episodeAction(date) {
    const id = episodeId(date);
    if (id) return `<a class="episode-action" href="https://5dang.ebs.co.kr/auschool/sub/replay?prodId=191&amp;lectId=${id}" target="_blank" rel="noopener noreferrer" aria-label="EBS 방송 듣기, 새 창에서 열기"><span aria-hidden="true">🎧</span> EBS 방송 듣기 <span class="episode-arrow" aria-hidden="true">↗</span></a>${listenControl(date)}`;
    if (date > today) return '<div class="episode-pending"><span aria-hidden="true">🎧</span> 방송 공개 전</div>';
    return '<a class="episode-action" href="https://5dang.ebs.co.kr/auschool/sub/replay?prodId=191" target="_blank" rel="noopener noreferrer" aria-label="EBS에서 방송 찾기, 새 창에서 열기"><span aria-hidden="true">🎧</span> EBS에서 방송 찾기 <span class="episode-arrow" aria-hidden="true">↗</span></a>';
  }
  function lessonBroadcast(date, {showListenCount = false, allowManualLink = false} = {}) {
    return `<div class="daily-broadcast">${episodeAction(date)}${showListenCount && !episodeId(date)
      ? `<span class="broadcast-count" data-listen-count="${date}">청취 ${listenCount(date)}회</span>` : ''}${allowManualLink ? manualEpisodeControl(date) : ''}</div>`;
  }
  function manualEpisodeControl(date) {
    if (date !== today || episodeId(date)) return '';
    return `<details class="episode-manual"><summary>🎧 EBS 방송 링크 가져오기</summary><form id="manualEpisodeForm"><label for="manualEpisodeUrl">오늘 방송의 EBS 링크</label><input id="manualEpisodeUrl" type="url" inputmode="url" placeholder="https://5dang.ebs.co.kr/..." required><p>EBS에서 오늘 방송을 찾아 주소를 복사해 붙여 넣어 주세요. 모든 기기에서 사용할 수 있도록 저장됩니다.</p><button class="btn alt" type="submit">링크 저장</button><p id="manualEpisodeError" role="alert" hidden></p></form></details>`;
  }
  function parseEpisodeUrl(value) {
    try {
      const url = new URL(value.trim());
      if (url.protocol !== 'https:' || url.hostname !== '5dang.ebs.co.kr' || url.pathname !== '/auschool/sub/replay' || url.searchParams.get('prodId') !== '191' || url.searchParams.getAll('lectId').length !== 1) return null;
      const id = url.searchParams.get('lectId');
      return /^\d+$/.test(id || '') ? id : null;
    } catch (_) { return null; }
  }
  async function saveManualEpisode(event) {
    event.preventDefault();
    const id = parseEpisodeUrl(document.getElementById('manualEpisodeUrl').value);
    const error = document.getElementById('manualEpisodeError');
    if (!id) { error.textContent = 'Power English 방송 회차의 EBS 링크를 입력해 주세요.'; error.hidden = false; return; }
    const button = event.currentTarget.querySelector('button[type="submit"]');
    button.disabled = true; button.textContent = '저장 중';
    try {
      await window.PE_SYNC.setSharedEpisode(today, id);
      // The shared snapshot is authoritative, even if another device added it first.
      window.POWER_ENGLISH_EBS_EPISODES = {...window.POWER_ENGLISH_EBS_EPISODES, [today]: id};
      if (!state && activeTab === 'review') renderHome();
    } catch (e) {
      if (!error.isConnected) return;
      error.textContent = e?.code === 'permission-denied' ? '링크를 저장할 수 없어요. 오늘 날짜인지 확인하고 다시 시도해 주세요.' : e?.message || '방송 링크를 저장하지 못했어요. 다시 시도해 주세요.';
      error.hidden = false; button.disabled = false; button.textContent = '링크 저장';
    }
  }
  const viewStorageKey = 'pe:lastView';
  function readView(key) {
    try { return JSON.parse(localStorage.getItem(key)); }
    catch (_) { return null; }
  }
  function writeView(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) {}
  }
  const savedTab = readView(viewStorageKey);
  const linkParams = new URLSearchParams(window.location.search);
  const linkedTab = linkParams.get('tab');
  const linkedDate = linkParams.get('date');
  const hasLinkedLesson = tabs.some(button => button.dataset.tab === linkedTab) && Object.hasOwn(lessons, linkedDate);
  const datedTab = hasLinkedLesson && linkedDate <= tomorrow
    ? linkedDate < today ? 'history' : linkedDate === today ? 'review' : 'preview'
    : null;
  const preferredTab = datedTab ?? (linkedTab === 'preview' && linkedDate === today ? 'review' : linkedTab) ?? savedTab;
  let activeTab = tabs.some(button => button.dataset.tab === preferredTab) ? preferredTab : 'review';
  let linkedHistoryDate = datedTab === 'history' ? linkedDate : null;
  let historyOwner = null;
  let restoreRandom = null;
  let historyMonth = recentHistoryMonths[0];
  let historyDate = null;
  let historyDetailPool = 'month';
  let historyListPosition = null;
  let state = null;
  let ticker = null;
  let readTicker = null;
  let readingStart = null;
  let readingElapsed = 0;
  let readingCompleted = false;
  const isSundayToday = new Date(`${today}T00:00:00Z`).getUTCDay() === 0;

  todayLabel.textContent = `${formatDate(today)} · 오늘`;
  document.getElementById('refreshButton').addEventListener('click', () => {
    const url = new URL(window.location.href);
    url.searchParams.set('refresh', String(Date.now()));
    window.location.replace(url.href);
  });

  function clearTimers() {
    clearInterval(ticker);
    clearInterval(readTicker); readTicker = null; readingStart = null;
    ticker = null;
  }
  function showHome() {
    clearTimers();
    state = null;
    game.classList.add('hidden');
    home.classList.remove('hidden');
    renderHome();
    window.scrollTo(0, 0);
  }
  function showHistoryList() {
    const position = historyListPosition;
    historyDate = null;
    historyDetailPool = 'month';
    historyListPosition = null;
    restoreRandom = null;
    showHome();
    if (!position) return;
    home.querySelector(`[data-date="${position.date}"]`)?.focus({preventScroll: true});
    window.scrollTo(0, position.y);
  }
  function updateActiveTab() {
    tabs.forEach(button => {
      const selected = button.dataset.tab === activeTab;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-pressed', String(selected));
    });
  }
  function switchTab(tab) {
    activeTab = tab;
    updateActiveTab();
    writeView(viewStorageKey, activeTab);
    showHome();
  }
  tabs.forEach(button => button.addEventListener('click', () => switchTab(button.dataset.tab)));
  updateActiveTab();

  function restoreHistoryView(uid) {
    if (uid === historyOwner) return;
    historyOwner = uid;
    if (linkedHistoryDate) {
      historyMonth = linkedHistoryDate.slice(0, 7);
      historyDate = linkedHistoryDate;
      linkedHistoryDate = null;
      return;
    }
    const saved = readView(`${viewStorageKey}:${uid}`);
    const legacyMonth = saved?.scope === 'previous' ? saved.month : recentHistoryMonths[saved?.scope === 'last' ? 1 : 0];
    const month = saved?.selectedMonth ?? legacyMonth;
    historyMonth = /^\d{4}-(0[1-9]|1[0-2])$/.test(month || '') ? month : recentHistoryMonths[0];
    historyDate = Object.hasOwn(lessons, saved?.date) && saved.date < today ? saved.date : null;
    historyDetailPool = saved?.detailPool === 'listened' ? 'listened' : 'month';
    const position = saved?.listPosition;
    historyListPosition = position && position.date === historyDate && Number.isFinite(position.y) && position.y >= 0 ? position : null;
    const randomDate = saved?.randomDate ?? saved?.drawn?.[0];
    const randomPool = (saved?.randomPool ?? saved?.filter) === 'listened' ? 'listened' : 'month';
    if (typeof randomDate === 'string' && Object.hasOwn(lessons, randomDate) && randomDate < today) {
      if (saved?.filter === 'new') historyMonth = randomDate.slice(0, 7);
      restoreRandom = {date: randomDate, pool: randomPool};
    } else {
      restoreRandom = null;
    }
  }
  function saveHistoryView(randomDate = null, randomPool = null) {
    if (!historyOwner || window.PE_SYNC?.user?.uid !== historyOwner) return;
    writeView(`${viewStorageKey}:${historyOwner}`, {
      selectedMonth: historyMonth, date: historyDate, listPosition: historyListPosition, randomDate, randomPool, detailPool: historyDetailPool
    });
  }

  function renderHome() {
    document.body.classList.remove('is-playing');
    if (window.PE_LESSONS_STATUS !== "ready") {
      const message = window.PE_LESSONS_STATUS === "signin" ? "교재 자료를 보려면 Google 계정으로 로그인하세요." : window.PE_LESSONS_STATUS === "denied" ? "이 계정에는 교재 자료 접근 권한이 없습니다." : window.PE_LESSONS_STATUS === "error" ? "교재 자료를 불러오지 못했어요. 새로고침해 주세요." : "학습 화면을 준비하고 있어요.";
      home.innerHTML = `<div class="lesson-card"><p class="lesson-desc">${message}</p></div>`;
      return;
    }
    clearInterval(readTicker); readTicker = null; readingStart = null; readingElapsed = 0; readingCompleted = false;
    if (activeTab === 'history') {
      if (!window.PE_SYNC?.user) { home.innerHTML = '<div class="lesson-card"><h2>지난 수업</h2><p class="lesson-desc">지난 수업을 보려면 로그인해 주세요.</p></div>'; return; }
      restoreHistoryView(window.PE_SYNC.user.uid);
      if (restoreRandom && window.PE_SYNC.ready) {
        const {date, pool} = restoreRandom;
        restoreRandom = null;
        if (selectedHistoryDates(pool).includes(date)) showRandomSelection(date, pool);
        else renderHistory();
      } else if (historyDate && !restoreRandom) {
        renderHistoryLesson(historyDate);
      } else {
        renderHistory();
      }
      return;
    }
    const date = activeTab === 'review' ? today : tomorrow;
    const lesson = lessons[date];
    const isReview = activeTab === 'review';
    if (lesson && !Array.isArray(lesson.items)) {
      const requestedTab = activeTab;
      home.innerHTML = '<div class="lesson-card"><p class="lesson-desc">학습 화면을 준비하고 있어요.</p></div>';
      window.PE_SYNC.loadLesson(date).then(() => {
        if (!state && activeTab === requestedTab && window.PE_LESSONS_STATUS === 'ready') renderHome();
      }).catch(() => {
        if (state || activeTab !== requestedTab || window.PE_LESSONS_STATUS !== 'ready') return;
        home.innerHTML = '<div class="lesson-card"><p class="lesson-desc">교재를 불러오지 못했어요. 로그인 계정과 네트워크를 확인해 주세요.</p><button class="btn solo-action" id="retryLesson">다시 시도</button></div>';
        document.getElementById('retryLesson').addEventListener('click', renderHome);
      });
      return;
    }
    home.innerHTML = lessonCard(date, lesson, activeTab);
    bindLessonActions(date);
    document.getElementById('manualEpisodeForm')?.addEventListener('submit', saveManualEpisode);
    document.getElementById('weeklyReviewButton')?.addEventListener('click', () => {
      if (window.PE_SYNC?.user) restoreHistoryView(window.PE_SYNC.user.uid);
      historyMonth = recentHistoryMonths[0];
      historyDate = null;
      historyListPosition = null;
      restoreRandom = null;
      switchTab('history');
    });
    const readingButton = document.getElementById('readingButton');
    if (readingButton) readingButton.addEventListener('click', toggleReading);
    document.getElementById('readingReset')?.addEventListener('click', resetReading);
    document.getElementById('readingFinish')?.addEventListener('click', finishReading);
    document.getElementById('readingNext')?.addEventListener('click', advanceReading);
    document.getElementById('translationToggle')?.addEventListener('click', toggleTranslation);
  }

  function lessonCard(date, lesson, mode) {
    const isHistory = mode === 'history';
    const isReview = mode !== 'preview';
    const modeLabel = isHistory ? '지난 수업' : isReview ? '오늘 복습' : '내일 예습';
    const sundayPreview = !isReview && new Date(`${date}T00:00:00Z`).getUTCDay() === 0;
    const missingTitle = sundayPreview ? '일요일에는 수업이 없어요.' : '아직 준비된 자료가 없어요';
    const showCounts = lesson && isReview && window.PE_SYNC?.user;
    const dateLine = lessonDateLine(date, showCounts);
    return `<section class="lesson-card daily-lesson${isHistory ? ' history-lesson-page' : ''}">
      ${isHistory ? `<div class="game-top">${dateLine}<button class="text-button random-back" type="button" id="historyLessonBack"><span aria-hidden="true">←</span> 목록으로</button></div>` : dateLine}
      <h2 ${lesson ? 'lang="en"' : ''} ${isHistory ? 'tabindex="-1"' : ''}>${lesson ? escape(lesson.topic) : missingTitle}</h2>
      ${lesson ? `<h3>${escape(lesson.topicKo)}</h3>
        ${lessonBroadcast(date, {showListenCount: isHistory, allowManualLink: mode === 'review'})}
        <div class="review-actions daily-actions">
          <button class="btn solo-action" data-action="${isReview ? 'reviewJourney' : 'flash'}">${isReview ? '표현 복습 시작' : '표현 학습 시작'}</button>
          ${isReview ? `<button class="btn alt solo-action review-skim" data-action="skim">표현 훑어보기 · 각 5초</button>` : ''}
          <div class="lesson-quick-actions">
            <button class="btn lesson-outline" data-action="details">표현 자세히 보기</button>
            <button class="btn lesson-outline" data-action="dialogOnly">대화문 보기</button>
          </div>
          <button class="btn lesson-outline solo-action" type="button" data-action="practice">문장 완성하기</button>
          ${typeof navigator.share === 'function' ? '<button class="btn lesson-outline daily-copy" type="button" id="shareExpressions">공유하기</button>' : ''}
          <button class="btn lesson-outline daily-copy" type="button" id="copyExpressions">표현 5개와 뜻 복사하기</button>
          ${isHistory ? `<button class="btn lesson-outline solo-action" type="button" id="historyLessonRedraw" ${window.PE_SYNC?.ready && randomLessonDates(historyDetailPool).some(candidate => candidate !== date) ? '' : 'disabled'}>다시 뽑기</button>` : ''}
        </div>` : isReview && isSundayToday ? '<p class="lesson-desc">일요일에는 새 수업이 없어요.</p><button class="btn weekly-cta" id="weeklyReviewButton">지난 수업 보기</button>'
          : sundayPreview ? '' : `<p class="lesson-desc">${modeLabel} 자료가 아직 올라오지 않았어요.</p>`}
    </section>`;
  }

  function bindLessonActions(date) {
    home.querySelectorAll('[data-action]').forEach(button => button.addEventListener('click', () => start(button.dataset.action, date, activeTab === 'history' ? historyDetailPool : 'month')));
    const copyButton = document.getElementById('copyExpressions');
    if (!copyButton) return;
    const shareButton = document.getElementById('shareExpressions');
    const buttons = [copyButton, shareButton].filter(Boolean);
    const labels = buttons.map(button => button.textContent);
    const prepare = async () => {
      buttons.forEach(button => {
        button.disabled = true;
        button.textContent = '표현을 불러오는 중…';
      });
      let loaded = false;
      try {
        await window.PE_SYNC.loadLesson(date);
        loaded = true;
      } catch (_) {}
      buttons.forEach((button, index) => {
        if (!button.isConnected) return;
        button.disabled = false;
        button.textContent = loaded ? labels[index] : '표현 불러오기 다시 시도';
      });
    };
    copyButton.addEventListener('click', () => {
      if (Array.isArray(lessons[date]?.items)) copyExpressions(lessons[date]);
      else prepare();
    });
    shareButton?.addEventListener('click', () => {
      if (Array.isArray(lessons[date]?.items)) shareExpressions(lessons[date]);
      else prepare();
    });
    if (!Array.isArray(lessons[date]?.items)) prepare();
  }

  function expressionText(lesson) {
    return lesson.items.map((item, index) => `${index + 1}. ${item.en} — ${item.ko}`).join('\n');
  }

  function lessonToast(message) {
    document.getElementById('copyToast')?.remove();
    const toast = document.createElement('div');
    toast.id = 'copyToast'; toast.className = 'copy-toast'; toast.setAttribute('role', 'status');
    toast.textContent = message;
    document.body.appendChild(toast);
    setTimeout(() => toast.remove(), 2200);
  }

  async function shareExpressions(lesson) {
    const payload = {text: expressionText(lesson)};
    try {
      if (navigator.canShare?.(payload) === false) {
        lessonToast('이 브라우저에서는 복사 버튼을 이용해 주세요.');
        return;
      }
      await navigator.share(payload);
    } catch (error) {
      if (error.name !== 'AbortError') lessonToast('공유할 수 없어요. 복사 버튼을 이용해 주세요.');
    }
  }

  async function copyExpressions(lesson) {
    const content = expressionText(lesson);
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(content); copied = true; }
    } catch (_) {}
    if (!copied) {
      const field = document.createElement('textarea');
      field.value = content;
      field.setAttribute('readonly', '');
      field.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0';
      document.body.appendChild(field);
      field.focus(); field.select(); field.setSelectionRange(0, content.length);
      try { copied = document.execCommand('copy'); } catch (_) {}
      field.remove();
    }
    lessonToast(copied ? '복사되었습니다' : '복사할 수 없어요. 브라우저 권한을 확인해 주세요.');
  }

  function reviewCount(date) {
    return Number(window.PE_SYNC?.reviewCounts?.[date]) || 0;
  }
  function listenCount(date) {
    return Math.max(0, Number(window.PE_SYNC?.listenCounts?.[date]) || 0);
  }
  function lessonDateLine(date, showCount) {
    return `<p class="kicker lesson-date-line"><time datetime="${date}">${escape(formatDate(date))}</time>${showCount
      ? `<span class="lesson-review-badge" data-review-count="${date}">복습 ${reviewCount(date)}회</span>` : ''}</p>`;
  }
  function lessonStartLabel(date) {
    return listenCount(date) || reviewCount(date) ? '복습 시작' : '학습 시작';
  }
  const listenFeedback = document.getElementById('listenFeedback');
  let listenWrite = false;
  let feedbackTimer;
  function listenControl(date) {
    if (!window.PE_SYNC?.user || date > today) return '';
    const disabled = !window.PE_SYNC.ready || listenWrite;
    return `<div class="listen-control"><span data-listen-count="${date}">청취 ${listenCount(date)}회</span><button type="button" class="btn alt" data-record-listen="${date}" ${disabled ? 'disabled' : ''}>청취 기록 +1</button></div>`;
  }
  function showListenFeedback(message, undo) {
    clearInterval(feedbackTimer);
    listenFeedback.hidden = false;
    const text = document.createElement('span');
    text.textContent = message;
    listenFeedback.replaceChildren(text);
    if (undo) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn alt';
      button.textContent = '실행 취소';
      button.addEventListener('click', undo);
      listenFeedback.append(button);
    }
    if (listenWrite) return;

    const countdown = document.createElement('small');
    countdown.setAttribute('aria-hidden', 'true');
    text.append(' ', countdown);
    const seconds = 5;
    const deadline = performance.now() + seconds * 1000;
    countdown.textContent = `${seconds}초 후 닫혀요.`;
    feedbackTimer = setInterval(() => {
      const remaining = Math.ceil((deadline - performance.now()) / 1000);
      if (remaining > 0) {
        countdown.textContent = `${remaining}초 후 닫혀요.`;
        return;
      }
      clearInterval(feedbackTimer);
      listenFeedback.hidden = true;
    }, 1000);
  }
  async function recordListen(date, delta, uid) {
    const sync = window.PE_SYNC;
    if (!uid || sync?.user?.uid !== uid || !sync.ready || listenWrite) return;
    listenWrite = true;
    refreshListenControls();
    showListenFeedback('청취 기록 저장 중…');
    let feedback;
    let undo;
    try {
      await sync.recordListen(date, delta);
      if (sync.user?.uid !== uid) return;
      feedback = delta === 1 ? `${formatDate(date)} 청취 1회를 기록했어요.` : `${formatDate(date)} 청취 기록을 취소했어요.`;
      if (delta === 1) undo = () => recordListen(date, -1, uid);
    } catch (_) {
      if (sync.user?.uid !== uid) return;
      feedback = '청취 기록을 저장하지 못했어요. 다시 시도해 주세요.';
      if (delta === -1) undo = () => recordListen(date, -1, uid);
    } finally {
      listenWrite = false;
      refreshListenControls();
      if (feedback) showListenFeedback(feedback, undo);
      else listenFeedback.hidden = true;
    }
  }
  function refreshListenControls() {
    document.querySelectorAll('[data-listen-count]').forEach(label => {
      label.textContent = `청취 ${listenCount(label.dataset.listenCount)}회`;
    });
    document.querySelectorAll('[data-review-count]').forEach(label => {
      label.textContent = `복습 ${reviewCount(label.dataset.reviewCount)}회`;
    });
    document.querySelectorAll('[data-random-start]').forEach(button => {
      button.textContent = lessonStartLabel(button.dataset.randomStart);
    });
    const redraw = document.getElementById('randomRedraw');
    if (redraw && state?.mode === 'randomSelection') {
      redraw.classList.toggle('hidden', !randomLessonDates(state.randomPool).some(date => date !== state.date));
    }
    document.querySelectorAll('[data-record-listen]').forEach(button => {
      button.disabled = listenWrite || !window.PE_SYNC?.user || !window.PE_SYNC.ready;
    });
  }
  document.addEventListener('click', event => {
    const uid = window.PE_SYNC?.user?.uid;
    if (!uid) return;
    const button = event.target.closest('[data-record-listen]');
    if (button) recordListen(button.dataset.recordListen, 1, uid);
  });
  function resumePage() {
    if (document.visibilityState === 'hidden') return;
    refreshListenControls();
    const visiblePanel = state ? game : home;
    if (visiblePanel.classList.contains('hidden') || !visiblePanel.firstElementChild) showHome();
  }
  window.addEventListener('pageshow', resumePage);
  document.addEventListener('visibilitychange', resumePage);
  function savedIds() {
    return window.PE_SYNC?.user ? window.PE_SYNC.savedSentences || [] : [];
  }
  function savedEntries() {
    return savedIds().map(id => {
      const date = id.slice(0, 10);
      const item = lessons[date]?.practiceItems?.find(entry => entry.id === id);
      return item ? {date, ...item} : null;
    }).filter(Boolean).sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  }
  async function toggleSaved(id) {
    const shouldSave = !savedIds().includes(id);
    try {
      await window.PE_SYNC.setSaved(id, shouldSave);
      return shouldSave;
    } catch (_) {
      alert('문장을 저장하지 못했어요. 네트워크를 확인해 주세요.');
      return savedIds().includes(id);
    }
  }
  function historyLessonRows(dates) {
    return dates.map(date => {
      const selected = historyDate === date;
      const [year, month, day] = date.split('-');
      const lesson = lessons[date];
      const needsReview = listenCount(date) > 0 && reviewCount(date) === 0;
      return `<button class="history-lesson-row" type="button" data-date="${date}" aria-pressed="${selected}">
        <time datetime="${date}" aria-label="${year}년 ${formatDate(date)}">${Number(month)}.${day}</time>
        <span class="history-lesson-text">
          <strong lang="en">${escape(lesson.topic)}</strong>
          <span>${escape(lesson.topicKo)}</span>
          <span class="history-lesson-counts${needsReview ? ' needs-review' : ''}">청취 ${listenCount(date)}회 · 복습 ${reviewCount(date)}회</span>
        </span>
        <span class="history-lesson-arrow" aria-hidden="true">›</span>
      </button>`;
    }).join('');
  }
  function selectedHistoryDates(pool = 'month') {
    const allDates = Object.keys(lessons).filter(date => date < today).sort();
    if (pool === 'listened') return allDates.filter(date => listenCount(date) > 0 && reviewCount(date) === 0);
    return allDates.filter(date => date.startsWith(historyMonth));
  }
  function mondayOf(date) {
    const day = new Date(`${date}T00:00:00Z`);
    day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 6) % 7);
    return day.toISOString().slice(0, 10);
  }
  function randomLessonDates(pool, dates = selectedHistoryDates(pool)) {
    if (pool === 'listened') return dates;
    const unheard = dates.filter(date => listenCount(date) === 0);
    if (!unheard.length) return [];
    const firstWeek = mondayOf(unheard[0]);
    return unheard.filter(date => mondayOf(date) === firstWeek);
  }
  function historyMonthLabel(month) {
    return `${Number(month.slice(5))}월`;
  }
  function restartRandomAfterReview() {
    const completedDate = state?.date;
    if (!window.PE_SYNC?.user) { switchTab('history'); return; }
    restoreHistoryView(window.PE_SYNC.user.uid);
    restoreRandom = null;
    if (state?.origin === 'review') historyMonth = recentHistoryMonths[0];
    const pool = state?.randomPool || 'month';
    if (!randomLessonDates(pool).some(date => date !== completedDate)) { switchTab('history'); return; }
    activeTab = 'history';
    updateActiveTab();
    writeView(viewStorageKey, activeTab);
    drawRandomLesson(pool, completedDate);
  }
  function renderHistory() {
    const allDates = Object.keys(lessons).filter(date => date < today).sort();
    const olderMonths = [...new Set(allDates.map(date => date.slice(0, 7)))]
      .filter(month => month < recentHistoryMonths[2]).sort().reverse();
    if (!recentHistoryMonths.includes(historyMonth) && !olderMonths.includes(historyMonth)) {
      historyMonth = recentHistoryMonths[0];
    }
    const dates = selectedHistoryDates();
    const recordsReady = window.PE_SYNC.ready;
    const listened = selectedHistoryDates('listened');
    const canDrawMonth = recordsReady && randomLessonDates('month', dates).length > 0;
    const monthLabel = historyMonthLabel(historyMonth);
    if (!restoreRandom) saveHistoryView();
    home.innerHTML = `<div class="history-card">
      <section class="lesson-card history-overview">
        <div class="history-title-row">
          <h2>지난 수업</h2>
          <button class="history-saved" type="button" id="savedSentencesButton"><span class="history-bookmark" aria-hidden="true"></span>저장한 문장 ${new Set(savedIds()).size}개</button>
        </div>
        <div class="history-review-card">
          <div>
            <h3>들은 수업 복습</h3><span class="history-range">전체 기간${recordsReady ? ` · ${listened.length}개` : ''}</span>
            <p>${recordsReady && !listened.length ? '듣고 나서 복습할 수업이 없어요.' : '방송을 듣고 아직 복습하지 않은 수업을 골라요.'}</p>
          </div>
          <button class="btn" type="button" id="listenedReview" ${recordsReady && listened.length ? '' : 'disabled'}>들은 수업 뽑기 <span aria-hidden="true">→</span></button>
        </div>
      </section>
      <section class="lesson-card history-dates">
        <div class="history-browse-row"><h3>날짜별 수업</h3></div>
        <div class="history-month-bar">
          <div class="history-period-tabs" role="group" aria-label="수업 기간">
            ${recentHistoryMonths.map(month => `<button type="button" data-month="${month}" aria-label="${month.slice(0, 4)}년 ${historyMonthLabel(month)}" aria-pressed="${historyMonth === month}">${historyMonthLabel(month)}</button>`).join('')}
          </div>
          ${olderMonths.length ? `<select class="history-month-select" id="historyMonth" aria-label="다른 달">
            <option value="" disabled ${olderMonths.includes(historyMonth) ? '' : 'selected'}>다른 달</option>
            ${olderMonths.map(month => `<option value="${month}" ${historyMonth === month ? 'selected' : ''}>${month.slice(0, 4)}년 ${historyMonthLabel(month)}</option>`).join('')}
          </select>` : ''}
        </div>
        <div class="history-review-card history-review-card-month">
          <h4>${recordsReady && dates.length && !canDrawMonth ? '이 달의 방송을 모두 들었어요.' : `${monthLabel} 안 들은 수업`}</h4>
          <button class="btn" type="button" id="randomReview" ${canDrawMonth ? '' : 'disabled'}>${monthLabel} 수업 뽑기 <span aria-hidden="true">→</span></button>
        </div>
        ${dates.length ? `<div class="history-lesson-list">${historyLessonRows(dates)}</div>` : '<div class="empty history-list-empty">이 달에 수업 자료가 없어요.</div>'}
      </section>
    </div>`;
    home.querySelectorAll('[data-month]').forEach(button => button.addEventListener('click', () => {
      historyMonth = button.dataset.month;
      historyDate = null;
      historyListPosition = null;
      restoreRandom = null;
      renderHome();
      home.querySelector(`[data-month="${historyMonth}"]`)?.focus({preventScroll: true});
    }));
    document.getElementById('historyMonth')?.addEventListener('change', event => {
      historyMonth = event.currentTarget.value;
      historyDate = null;
      historyListPosition = null;
      restoreRandom = null;
      renderHome();
      document.getElementById('historyMonth')?.focus({preventScroll: true});
    });
    document.getElementById('randomReview').addEventListener('click', () => drawRandomLesson('month'));
    document.getElementById('listenedReview').addEventListener('click', () => drawRandomLesson('listened'));
    document.getElementById('savedSentencesButton')?.addEventListener('click', showSavedSentences);
    home.querySelectorAll('[data-date]').forEach(button => button.addEventListener('click', () => {
      historyDetailPool = 'month';
      historyDate = button.dataset.date;
      historyListPosition = {date: historyDate, y: window.scrollY};
      renderHistoryLesson(historyDate);
      window.scrollTo(0, 0);
      home.querySelector('.history-lesson-page h2')?.focus({preventScroll: true});
    }));
  }
  function renderHistoryLesson(date) {
    const lesson = lessons[date];
    document.body.classList.add('is-playing');
    saveHistoryView();
    home.innerHTML = lessonCard(date, lesson, 'history');
    document.getElementById('historyLessonBack').addEventListener('click', showHistoryList);
    document.getElementById('historyLessonRedraw')?.addEventListener('click', () => drawRandomLesson(historyDetailPool, date));
    bindLessonActions(date);
  }
  function showSavedSentences() {
    clearTimers();
    state = {mode: 'savedList', origin: 'saved', openDate: null, loading: null, failed: null};
    document.body.classList.add('is-playing');
    home.classList.add('hidden');
    game.classList.remove('hidden');
    renderSavedSentences();
    window.scrollTo(0, 0);
  }
  function renderSavedSentences() {
    const list = state;
    const ids = savedIds();
    const groups = new Map();
    for (const id of ids) {
      const date = id.slice(0, 10);
      groups.set(date, (groups.get(date) || 0) + 1);
    }
    const dates = [...groups.keys()].sort((a, b) => b.localeCompare(a));
    const entries = savedEntries();
    const openEntries = entries.filter(entry => entry.date === list.openDate);
    game.innerHTML = `<section class="game-card saved-list">
      <div class="game-top"><h2>저장한 문장 · ${ids.length}개</h2><button class="text-button random-back" id="savedBackButton">지난 수업으로</button></div>
      ${dates.length ? `<button class="btn solo-action" id="reviewSavedButton" ${list.loading ? 'disabled' : ''}>저장한 문장 전체 연습하기</button>` : '<div class="empty">아직 저장한 문장이 없어요.</div>'}
      ${list.loading === 'all' ? '<p role="status">전체 연습을 준비하고 있어요.</p>' : ''}
      ${list.failed === 'all' ? '<p role="alert">일부 수업을 불러오지 못했어요. 다시 시도하거나 날짜별로 확인해 주세요.</p>' : ''}
      <div class="saved-items">${dates.map(date => `<section class="saved-item">
        <button class="saved-date-toggle" type="button" data-saved-date="${date}" aria-expanded="${list.openDate === date}">
          <span><strong>${escape(formatDate(date))}</strong><span lang="en">${escape(lessons[date]?.topic || '')}</span></span><span>${groups.get(date)}개</span>
        </button>
        ${list.openDate === date ? `<div class="saved-date-content">
          ${list.loading === date ? '<p role="status">문장을 불러오는 중이에요.</p>' : ''}
          ${list.failed === date ? '<p role="alert">이날 문장을 불러오지 못했어요.</p><button class="btn alt" id="retrySavedDate">다시 시도</button>' : ''}
          ${openEntries.map(entry => `<div class="saved-entry"><p class="saved-ko">${escape(entry.contextKo)}</p><p class="saved-en" lang="en">${escape(entry.sentence.replace('___', entry.answer))}</p><button class="text-button" data-unsave="${escape(entry.id)}">저장 해제</button></div>`).join('')}
        </div>` : ''}
      </section>`).join('')}</div>
    </section>`;
    document.getElementById('savedBackButton').addEventListener('click', showHome);
    document.getElementById('reviewSavedButton')?.addEventListener('click', () => loadSavedDates(list, dates, 'all'));
    document.getElementById('retrySavedDate')?.addEventListener('click', () => loadSavedDates(list, [list.openDate], list.openDate));
    game.querySelectorAll('[data-saved-date]').forEach(button => button.addEventListener('click', () => {
      if (list.loading === 'all') return;
      const date = button.dataset.savedDate;
      list.openDate = list.openDate === date ? null : date;
      list.failed = null;
      if (list.openDate && !Array.isArray(lessons[date]?.practiceItems)) loadSavedDates(list, [date], date);
      else renderSavedSentences();
      game.querySelector(`[data-saved-date="${date}"]`)?.focus({preventScroll: true});
    }));
    game.querySelectorAll('[data-unsave]').forEach(button => button.addEventListener('click', async () => {
      button.disabled = true;
      await toggleSaved(button.dataset.unsave);
      if (state === list) renderSavedSentences();
    }));
  }
  async function loadSavedDates(list, dates, target) {
    const request = {};
    list.request = request;
    list.loading = target;
    list.failed = null;
    renderSavedSentences();
    const results = await Promise.allSettled(dates.map(date => window.PE_SYNC.loadLesson(date)));
    if (state !== list || list.request !== request) return;
    list.loading = null;
    if (results.some(result => result.status === 'rejected')) {
      list.failed = target;
    } else if (target === 'all' && savedEntries().length) {
      startSavedReview();
      return;
    }
    renderSavedSentences();
  }
  function startSavedReview() {
    const entries = savedEntries();
    if (!entries.length) return showSavedSentences();
    clearTimers();
    state = {mode: 'practice', origin: 'saved', date: entries[0].date, index: 0, score: 0, locked: false, seconds: 10, practicePhase: 'compose', practiceItems: entries, guidedReview: false};
    renderGame();
    window.scrollTo(0, 0);
  }
  function drawRandomLesson(pool, previousDate) {
    const candidates = randomLessonDates(pool).filter(date => date !== previousDate);
    if (!candidates.length) return;
    showRandomSelection(candidates[Math.floor(Math.random() * candidates.length)], pool);
  }
  function showRandomSelection(date, pool) {
    const lesson = lessons[date];
    saveHistoryView(date, pool);
    clearTimers();
    const selection = {mode: 'randomSelection', origin: 'history', date, randomPool: pool};
    state = selection;
    const ready = Array.isArray(lesson.items) && Array.isArray(lesson.practiceItems);
    document.body.classList.add('is-playing');
    home.classList.add('hidden');
    game.classList.remove('hidden');
    game.innerHTML = `<div class="game-card random-selection">
      <div class="game-top">
        <h2>랜덤 학습</h2>
        <button class="text-button random-back" type="button" id="randomBack"><span aria-hidden="true">←</span> 목록으로</button>
      </div>
      <div class="random-lessons"><article class="random-lesson">
        ${lessonDateLine(date, true)}
        <h3 lang="en">${escape(lesson.topic)}</h3><p>${escape(lesson.topicKo)}</p>
        ${lessonBroadcast(date, {showListenCount: true})}
        <div class="random-lesson-actions" aria-busy="${!ready}">
          <button class="btn solo-action" type="button" data-random-start="${date}" ${ready ? '' : 'disabled'}>${lessonStartLabel(date)}</button>
          <button class="btn alt solo-action" type="button" id="randomSkim" ${ready ? '' : 'disabled'}>표현 훑어보기 · 각 5초</button>
          <button class="btn lesson-outline solo-action" type="button" id="randomPractice" ${ready ? '' : 'disabled'}>문장 완성하기</button>
        </div>
        <p class="random-load-status ${ready ? 'hidden' : ''}" id="randomLoadStatus" role="status">${ready ? '' : '수업 자료를 준비하고 있어요.'}</p>
        <button class="text-button hidden" type="button" id="randomLoadRetry">다시 불러오기</button>
      </article></div>
      <button class="btn alt solo-action${randomLessonDates(pool).some(candidate => candidate !== date) ? '' : ' hidden'}" id="randomRedraw">다시 뽑기</button>
    </div>`;
    const startButton = game.querySelector('[data-random-start]');
    const skimButton = document.getElementById('randomSkim');
    const practiceButton = document.getElementById('randomPractice');
    startButton.addEventListener('click', () => start('reviewJourney', date, pool));
    skimButton.addEventListener('click', () => start('skim', date, pool));
    practiceButton.addEventListener('click', () => start('practice', date, pool));
    if (!ready) {
      const actions = game.querySelector('.random-lesson-actions');
      const status = document.getElementById('randomLoadStatus');
      const retry = document.getElementById('randomLoadRetry');
      async function prepareLesson() {
        retry.classList.add('hidden');
        actions.setAttribute('aria-busy', 'true');
        status.textContent = '수업 자료를 준비하고 있어요.';
        try {
          await window.PE_SYNC.loadLesson(date);
          if (state !== selection) return;
          startButton.disabled = false;
          skimButton.disabled = false;
          practiceButton.disabled = false;
          status.classList.add('hidden');
        } catch (_) {
          if (state !== selection) return;
          status.textContent = '수업 자료를 불러오지 못했어요.';
          retry.classList.remove('hidden');
        } finally {
          if (state === selection) actions.setAttribute('aria-busy', 'false');
        }
      }
      retry.addEventListener('click', prepareLesson);
      prepareLesson();
    }
    document.getElementById('randomRedraw')?.addEventListener('click', () => drawRandomLesson(pool, date));
    document.getElementById('randomBack').addEventListener('click', () => {
      showHistoryList();
      const returnButton = document.getElementById(pool === 'listened' ? 'listenedReview' : 'randomReview');
      const focusTarget = returnButton && !returnButton.disabled ? returnButton : home.querySelector('[data-month][aria-pressed="true"], #historyMonth');
      focusTarget?.focus({preventScroll: true});
    });
    window.scrollTo(0, 0);
  }

  function renderDialog(lesson) {
    const englishText = lesson.dialogEn.replace(/^Article:\s*\n/i, '');
    const englishTurns = englishText.split(/\n\s*\n/);
    const koreanTurns = lesson.dialogKo.split(/\n\s*\n/);
    const isArticle = !englishText.includes('\n');
    const spokenText = englishTurns.map(turn => turn.includes('\n') ? turn.slice(turn.indexOf('\n') + 1) : turn).join(' ');
    const words = (spokenText.match(/[A-Za-z]+(?:[’'-][A-Za-z]+)*/g) || []).length;
    const target = Math.ceil(words * 60 / 150);
    const fastTarget = Math.ceil(words * 60 / 200);
    const fastMarker = target ? Math.max(0, Math.min(100, (1 - fastTarget / target) * 100)) : 0;
    const kind = isArticle ? '글' : '대화문';
    const highlight = line => {
      const matches = (lesson.dialogMarks || []).map(mark => ({ ...mark, at: line.indexOf(mark.text) })).filter(mark => mark.at >= 0).sort((a, b) => a.at - b.at);
      let html = '';
      let cursor = 0;
      for (const mark of matches) {
        if (mark.at < cursor) continue;
        html += escape(line.slice(cursor, mark.at));
        html += `<span class="mark mark-${mark.kind}">${escape(mark.text)}</span>`;
        cursor = mark.at + mark.text.length;
      }
      return html + escape(line.slice(cursor));
    };
    const turns = englishTurns.map((turn, index) => {
      const split = turn.indexOf('\n');
      const korean = koreanTurns[index] || '';
      if (isArticle) return `<div class="dialog-turn article"><p>${highlight(turn)}</p><div class="turn-translation hidden" lang="ko"><p>${escape(korean)}</p></div></div>`;
      const koreanSplit = korean.indexOf('\n');
      return `<div class="dialog-turn"><strong>${escape(turn.slice(0, split))}</strong><p>${highlight(turn.slice(split + 1))}</p><div class="turn-translation hidden" lang="ko"><span>${escape(korean.slice(0, koreanSplit))}</span><p>${escape(korean.slice(koreanSplit + 1))}</p></div></div>`;
    }).join('');
    return `<div class="reading-card" data-target="${target}" data-fast-target="${fastTarget}" data-words="${words}" data-kind="${kind}">
      <div class="reading-head"><div><p class="kicker">QUICK READ · ${words} WORDS</p><h3>${kind} 빠르게 읽기</h3></div></div>
      <p class="reading-note">${readingNote(target, kind)}</p>
      <div class="reading-sticky"><div class="reading-actions"><button class="btn" id="readingButton">읽기 시작</button><button class="btn alt" id="readingReset">다시 측정</button></div><div class="reading-summary"><span>목표 150 WPM · ${target}초</span><span>비교 200 WPM · ${fastTarget}초</span><span id="readingStatus" class="reading-summary-status">준비</span></div><div class="reading-gauge" id="readingGauge" role="progressbar" aria-label="150 WPM 목표 시간 남은 비율" aria-valuemin="0" aria-valuemax="100" aria-valuenow="100" aria-valuetext="목표 시간 ${target}초 남음"><span id="readingGaugeFill"></span><i class="reading-gauge-marker" style="left:${fastMarker}%" aria-hidden="true"></i></div><div class="reading-gauge-legend" style="--fast-marker:${fastMarker}%"><span>200 WPM</span></div></div>
      <div class="mark-legend"><span><b class="legend-bold">Aa</b> Power Expression</span><span><b class="legend-pattern">Aa</b> Power Pattern</span><span><b class="legend-vocab">Aa</b> Power Vocab</span></div>
      <div class="dialog-body" lang="en">${turns}</div>
      <button class="btn reading-finish" id="readingFinish">읽기 완료</button>
      <p class="reading-result hidden" id="readingResult" role="status" tabindex="-1"></p>
      <button class="translation-toggle" id="translationToggle" aria-expanded="false">한국어 해석 보기</button>
      <button class="btn reading-finish hidden" id="readingNext">${state.mode === 'previewRead' && state.origin === 'preview' ? '예습 마치기' : '문장 완성으로 →'}</button>
    </div>`;
  }
  function readingNote(target, kind) {
    return `${target}초 이내에 영어 ${kind}을 끝까지 읽어 보세요. ${kind === '글' ? '' : '화자 이름을 제외한 '}영어 단어 수를 기준으로 150 WPM 목표와 200 WPM 비교 시간을 계산했어요.`;
  }
  function toggleTranslation() {
    const button = document.getElementById('translationToggle');
    const expanded = button.getAttribute('aria-expanded') === 'true';
    button.setAttribute('aria-expanded', String(!expanded));
    button.textContent = expanded ? '한국어 해석 보기' : '한국어 해석 접기';
    document.querySelectorAll('.turn-translation').forEach(turn => turn.classList.toggle('hidden', expanded));
  }
  function updateReading() {
    if (readingStart !== null) readingElapsed = (performance.now() - readingStart) / 1000;
    const status = document.getElementById('readingStatus');
    if (!status) return;
    const target = Number(document.querySelector('.reading-card')?.dataset.target || 0);
    const fastTarget = Number(document.querySelector('.reading-card')?.dataset.fastTarget || 0);
    const nativeProgress = target ? readingElapsed / target : 0;
    const remaining = target ? Math.max(0, Math.min(100, (1 - nativeProgress) * 100)) : 0;
    const gauge = document.getElementById('readingGauge');
    const fill = document.getElementById('readingGaugeFill');
    if (gauge && fill) {
      fill.style.width = `${remaining}%`;
      gauge.classList.toggle('near-target', remaining <= 25 && remaining > 10);
      gauge.classList.toggle('urgent', remaining <= 10);
      gauge.setAttribute('aria-valuenow', String(Math.round(remaining)));
      gauge.setAttribute('aria-valuetext', `목표 시간 ${Math.max(0, Math.ceil(target - readingElapsed))}초 남음`);
    }
    status.textContent = readingCompleted ? readingElapsed === 0 ? '시간 미측정' : readingElapsed <= fastTarget ? '200 WPM 달성!' : readingElapsed <= target ? '150 WPM 목표 달성!' : '목표 시간 초과' : readingStart !== null ? readingElapsed <= target ? '읽는 중' : '목표 시간 지남' : readingElapsed === 0 ? '준비' : '일시정지';
    if (readingCompleted && readingElapsed > 0) status.textContent += ` · ${Math.ceil(readingElapsed)}초`;
    status.classList.toggle('over', readingElapsed > target);
  }
  function toggleReading() {
    if (readingCompleted) return;
    const button = document.getElementById('readingButton');
    if (readingStart === null) {
      readingStart = performance.now() - readingElapsed * 1000;
      readTicker = setInterval(updateReading, 100);
      button.textContent = '일시정지';
    } else {
      updateReading(); clearInterval(readTicker); readTicker = null; readingStart = null;
      button.textContent = '이어 읽기'; updateReading();
    }
  }
  function resetReading() {
    clearInterval(readTicker); readTicker = null; readingStart = null; readingElapsed = 0; readingCompleted = false;
    document.getElementById('readingButton').textContent = '읽기 시작';
    document.getElementById('readingButton').disabled = false;
    document.getElementById('readingFinish').classList.remove('hidden');
    document.getElementById('readingResult').classList.add('hidden');
    document.getElementById('readingNext')?.classList.add('hidden');
    updateReading();
  }
  function finishReading() {
    if (readingCompleted) return;
    if (readingStart !== null) updateReading();
    clearInterval(readTicker);
    readTicker = null;
    readingStart = null;
    readingCompleted = true;
    document.getElementById('readingButton').disabled = true;
    document.getElementById('readingFinish').classList.add('hidden');
    updateReading();
    const result = document.getElementById('readingResult');
    result.textContent = `읽기 완료 · ${document.getElementById('readingStatus').textContent}`;
    result.classList.remove('hidden');
    document.getElementById('readingNext')?.classList.remove('hidden');
    result.focus({preventScroll: true});
  }

  function advanceReading() {
    if (!readingCompleted || !['previewRead', 'dialogOnly'].includes(state?.mode)) return;
    if (state.mode === 'previewRead' && state.origin === 'preview') {
      state.mode = 'previewDone';
    } else {
      state.mode = 'practice';
      state.practicePhase = 'compose';
    }
    state.index = 0;
    renderGame();
    game.scrollIntoView({block: 'start'});
  }

  async function start(mode, date, randomPool = 'month') {
    if (!lessons[date]) return;
    const origin = activeTab;
    const reviewUid = window.PE_SYNC?.user?.uid || null;
    if (origin === 'history') {
      if (historyDate !== date) historyListPosition = null;
      historyDate = date;
      historyDetailPool = randomPool;
      saveHistoryView();
    }
    if (!Array.isArray(lessons[date].items)) {
      clearTimers();
      const loading = {mode: 'loadingLesson', origin, date};
      state = loading;
      document.body.classList.add('is-playing');
      home.classList.add('hidden'); game.classList.remove('hidden');
      game.innerHTML = '<div class="game-card"><p class="hint">학습 화면을 준비하고 있어요.</p><button class="btn alt solo-action" id="backButton">나가기</button></div>';
      document.getElementById('backButton').addEventListener('click', showHome);
      try {
        await window.PE_SYNC.loadLesson(date);
        if (state !== loading) return;
      } catch (_) {
        if (state !== loading) return;
        game.innerHTML = '<div class="game-card"><p class="hint">교재를 불러오지 못했어요. 로그인 계정과 네트워크를 확인해 주세요.</p><button class="btn solo-action" id="retryLesson">다시 시도</button><button class="btn alt solo-action" id="backButton">나가기</button></div>';
        document.getElementById('retryLesson').addEventListener('click', () => start(mode, date, randomPool));
        document.getElementById('backButton').addEventListener('click', showHome);
        return;
      }
    }
    clearTimers();
    state = { mode: mode === 'skim' ? 'flash' : mode === 'historyQuiz' || mode === 'reviewJourney' && activeTab === 'history' ? 'previewQuiz' : mode === 'reviewJourney' ? 'recall' : mode, origin: activeTab, date, index: 0, score: 0, locked: false, seconds: 10, quizAnswers: [], reviewSeconds: 30, practicePhase: 'compose', quizPhase: 'think', flashOnly: mode === 'skim', detailsFromQuiz: false, guidedReview: mode === 'reviewJourney', randomPool, reviewUid, quizOptions: [] };
    document.body.classList.add('is-playing');
    home.classList.add('hidden'); game.classList.remove('hidden');
    renderGame();
    window.scrollTo(0, 0);
  }
  function shuffledOptions(items) {
    const options = [...new Set(items.map(item => item.en))];
    for (let i = options.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [options[i], options[j]] = [options[j], options[i]];
    }
    return options;
  }
  function header(label, count, total = 5) {
    return `<div class="game-top"><span class="game-label">${label} · ${count} / ${total}</span><button class="text-button" id="backButton">나가기</button></div><div class="progress"><span style="width:${count * 100 / total}%"></span></div>`;
  }
  function countdownGauge(label, seconds, {sticky = false, compact = false} = {}) {
    return `<div class="countdown-panel ${sticky ? 'countdown-sticky' : ''} ${compact ? 'countdown-compact' : ''}"><div class="countdown-label"><span>${label}</span><strong><span id="countdownSeconds">${seconds}</span>초</strong></div><div class="countdown-gauge" id="countdownGauge" role="progressbar" aria-label="${label} 남은 시간" aria-valuemin="0" aria-valuemax="${seconds}" aria-valuenow="${seconds}" aria-valuetext="${seconds}초 남음"><span id="countdownFill"></span></div></div>`;
  }
  function renderGame() {
    if (!state) return;
    clearTimers();
    const { mode, date, index } = state;
    const lesson = lessons[date];
    if (mode === 'flash' && index >= 5) { state.mode = state.flashOnly ? 'skimDone' : 'previewQuiz'; state.index = 0; return renderGame(); }
    if (mode === 'skimDone') return renderSkimDone();
    if (mode === 'previewQuiz' && index >= 5) { state.mode = 'quizReview'; state.index = 0; return renderGame(); }
    if (mode === 'quizReview') return renderQuizReview(lesson);
    if (mode === 'previewDone') return renderPreviewDone();
    if (mode === 'previewRead') {
      game.innerHTML = `<div class="game-card"><div class="game-top"><span class="game-label">${state.origin === 'history' ? '지난 수업' : state.origin === 'review' ? '오늘 복습' : '예습'} · 대화문 읽기</span><button class="text-button" id="backButton">나가기</button></div><p class="hint">익힌 표현이 대화문에서 어떻게 쓰이는지 찾아보세요.</p>${renderDialog(lesson)}</div>`;
      document.getElementById('backButton').addEventListener('click', showHome);
      document.getElementById('readingButton').addEventListener('click', toggleReading);
      document.getElementById('readingReset').addEventListener('click', resetReading);
      document.getElementById('readingFinish').addEventListener('click', finishReading);
      document.getElementById('readingNext')?.addEventListener('click', advanceReading);
      document.getElementById('translationToggle').addEventListener('click', toggleTranslation);
      game.scrollIntoView({ block: 'start' });
      return;
    }
    if (mode === 'dialogOnly') {
      game.innerHTML = `<div class="game-card"><div class="game-top"><span class="game-label">${escape(formatDate(date))} · 대화문</span><button class="text-button" id="backButton">나가기</button></div>${renderDialog(lesson)}</div>`;
      document.getElementById('backButton').addEventListener('click', showHome);
      document.getElementById('readingButton').addEventListener('click', toggleReading);
      document.getElementById('readingReset').addEventListener('click', resetReading);
      document.getElementById('readingFinish').addEventListener('click', finishReading);
      document.getElementById('readingNext')?.addEventListener('click', advanceReading);
      document.getElementById('translationToggle').addEventListener('click', toggleTranslation);
      game.scrollIntoView({ block: 'start' });
      return;
    }
    if (mode === 'details') return renderDetails(lesson);
    if (mode === 'practice') return renderPractice(lesson);
    if (index >= 5) return renderResult();
    const item = lesson.items[index];
    if (mode === 'flash') {
      const duration = state.flashOnly ? 5 : 10;
      game.innerHTML = `<div class="game-card">${header(state.flashOnly ? '표현 빠르게 훑어보기' : '표현 익히기', index + 1)}<p class="study-intro">영어 표현과 뜻을 기억해 보세요.</p><div class="flash-word"><strong>${escape(item.en)}</strong><span>${escape(item.ko)}</span></div>${countdownGauge(index === 4 ? '표현 학습 마무리까지' : '다음 표현까지', duration)}<button class="btn alt" id="skipFlash">${index === 4 ? state.flashOnly ? '훑어보기 마치기' : '복습 퀴즈로' : '다음 표현'}</button></div>`;
      document.getElementById('backButton').addEventListener('click', showHome);
      document.getElementById('skipFlash').addEventListener('click', next);
      startTimer(next, duration);
      return;
    }
    const correct = item.en;
    const options = state.quizOptions[index] ??= shuffledOptions(lesson.items);
    const label = mode === 'previewQuiz' ? state.origin === 'history' ? '지난 수업 퀴즈' : '예습 확인' : '표현 퀴즈';
    const thinking = state.quizPhase === 'think';
    game.innerHTML = `<div class="game-card">${header(label, index + 1)}${countdownGauge(thinking ? '영어 표현 떠올리기' : '선택 시간', 5, {sticky: true})}<div class="question">이 뜻에 맞는 영어 표현은?</div><div class="meaning-prompt">${escape(item.ko)}</div>
      ${thinking ? '<p class="quiz-think-note">선택지를 보기 전에 영어 표현을 머릿속으로 떠올려 보세요.</p><button class="btn alt quiz-show-options" id="showOptions">선지 보기</button>' : `<div class="options">${options.map((option, n) => `<button class="option" data-value="${escape(option)}"><span class="muted">${n + 1}. </span>${escape(option)}</button>`).join('')}</div><p class="quick-quiz-note">선택하면 바로 다음 문제로 넘어갑니다. 정답은 다섯 문제를 마친 뒤 확인하세요.</p>`}</div>`;
    document.getElementById('backButton').addEventListener('click', showHome);
    document.getElementById('showOptions')?.addEventListener('click', () => { state.quizPhase = 'choose'; renderGame(); });
    game.querySelectorAll('.option').forEach(button => button.addEventListener('click', () => answer(button, correct)));
    if (thinking) startTimer(() => { state.quizPhase = 'choose'; renderGame(); }, 5);
    else startTimer(() => answer(null, correct), 5);
  }
  function renderSkimDone() {
    game.innerHTML = `<div class="game-card"><p class="kicker">EXPRESSIONS COMPLETE</p><h2>표현 5개를 훑어봤어요</h2><p class="hint">이제 영어 표현이 떠오르는지 퀴즈로 확인해 보세요.</p><button class="btn solo-action" id="startQuiz">표현 퀴즈 풀기</button><button class="btn alt solo-action" id="homeButton">복습 화면으로</button></div>`;
    document.getElementById('startQuiz').addEventListener('click', () => start(state.origin === 'history' ? 'historyQuiz' : 'recall', state.date));
    document.getElementById('homeButton').addEventListener('click', showHome);
  }
  function renderDetailLines(text, reorderExamples = false) {
    let lines = text.split(/\n+/).map(line => line.trim()).filter(Boolean);
    lines = lines.reduce((result, line) => {
      if (result.length && /^[A-Z]\s*[:：]$/.test(result[result.length - 1])) result[result.length - 1] += ` ${line}`;
      else result.push(line);
      return result;
    }, []);
    if (reorderExamples) {
      lines = lines.flatMap(line => {
        const mixed = line.match(/^(.+?[가-힣][^A-Za-z]*?)\s+([A-Za-z][\s\S]*)$/);
        return mixed ? [mixed[1], mixed[2]] : [line];
      });
      const groups = [];
      for (const line of lines) {
        const content = line.replace(/^예문\s*\d+\s*:\s*/, '');
        const language = /[가-힣]/.test(content) ? 'ko' : 'en';
        const last = groups[groups.length - 1];
        const startsNewDialogue = /^A\s*[:：]/i.test(line) && last?.lines.some(entry => /^A\s*[:：]/i.test(entry));
        if (last?.language === language && !startsNewDialogue) last.lines.push(line);
        else groups.push({language, lines: [line]});
      }
      lines = [];
      for (let i = 0; i < groups.length; i += 1) {
        if (groups[i + 1] && groups[i].language !== groups[i + 1].language) {
          const english = groups[i].language === 'en' ? groups[i] : groups[i + 1];
          const korean = groups[i].language === 'ko' ? groups[i] : groups[i + 1];
          lines.push(...english.lines, ...korean.lines);
          i += 1;
        } else lines.push(...groups[i].lines);
      }
    }
    return `<div class="detail-lines">${lines.map(line => {
      const value = line.replace(/^(?:예문\s*\d+|문맥 예문|문맥 해석):\s*/, '').trim();
      if (!value) return '';
      const language = /[가-힣]/.test(value) ? 'korean' : 'english';
      return `<p class="detail-line ${language}">${escape(value)}</p>`;
    }).join('')}</div>`;
  }
  function vocabExplanation(detail) {
    let text = detail.explanation.replace(/^뜻:[ \t]*[^\n]*/gm, '').trim();
    if (detail.ko && text.startsWith(detail.ko)) text = text.slice(detail.ko.length).trimStart();
    text = text.replace(/([.!?][”’"']?)[ \t]+(?=(?:[가-힣]|[A-Za-z]+[가-힣]))/g, '$1\n');
    const lines = text.split('\n');
    for (let index = 1; index < lines.length; index++) {
      const previous = lines[index - 1];
      const word = detail.en;
      if (word && previous.endsWith(' ' + word) && /^[가-힣]/.test(lines[index].trimStart())) {
        lines[index - 1] = previous.slice(0, -word.length).trimEnd();
        lines[index] = word + lines[index].trimStart();
      }
    }
    return lines.join('\n').trim();
  }
  function renderDetails(lesson) {
    const details = lesson.details || [];
    if (state.index >= details.length) {
      game.innerHTML = `<div class="game-card"><p class="kicker">DETAILS COMPLETE</p><h2>표현 5개를 살펴봤어요</h2><p class="hint">이제 익힌 표현이 대화문에서 어떻게 쓰이는지 읽어 보세요.</p><button class="btn solo-action" id="detailsDialogButton">대화문으로 가기</button><button class="btn alt solo-action" id="againDetails">다시 보기</button><button class="btn alt solo-action" id="homeButton">학습 선택으로</button></div>`;
      document.getElementById('detailsDialogButton').addEventListener('click', () => {
        state.mode = state.detailsFromQuiz ? 'previewRead' : 'dialogOnly';
        readingElapsed = 0; readingCompleted = false; renderGame();
      });
      document.getElementById('againDetails').addEventListener('click', () => { state.index = 0; renderGame(); });
      document.getElementById('homeButton').addEventListener('click', showHome);
      return;
    }
    const detail = details[state.index];
    const isLastDetail = state.index === details.length - 1;
    const typeName = {expression:'POWER EXPRESSION', pattern:'POWER PATTERN', vocab:'POWER VOCAB'}[detail.type];
    const body = detail.type === 'vocab' ? vocabExplanation(detail) : detail.explanation.replace(/^뜻:\s*.*$/m, '').trim();
    game.innerHTML = `<div class="game-card detail-card">${header('표현 자세히 보기', state.index + 1)}
      <div class="detail-timer-sticky"><div class="detail-timer-label"><span>자세히 읽기 · 남은 시간</span><strong><span id="timer">40</span>초</strong></div><div class="detail-gauge" id="detailGauge" role="progressbar" aria-label="자세히 읽기 남은 시간" aria-valuemin="0" aria-valuemax="40" aria-valuenow="40" aria-valuetext="40초 남음"><span id="detailGaugeFill"></span><i aria-hidden="true"></i><i aria-hidden="true"></i><i aria-hidden="true"></i></div><div class="detail-gauge-scale" aria-hidden="true"><span>0초</span><span>10초</span><span>20초</span><span>30초</span><span>40초</span></div></div>
      <p class="detail-type">${typeName}</p><h2>${escape(detail.en)}</h2><p class="detail-meaning">${escape(detail.ko)}</p>
      ${body ? `<div class="detail-block"><h3>뜻과 사용법</h3>${renderDetailLines(body)}</div>` : ''}
      ${detail.examples ? `<div class="detail-block"><h3>예문</h3>${renderDetailLines(detail.examples, detail.type === 'pattern')}</div>` : ''}
      ${isLastDetail && state.origin === 'history' ? '<p class="hint hidden" id="detailTimeoutNote">시간이 끝났어요. 아래 버튼을 눌러 대화문으로 넘어가세요.</p>' : ''}
      <button class="btn detail-next" id="nextDetail">${isLastDetail ? state.guidedReview || state.origin === 'history' ? '대화문으로 가기' : '자세히 보기 마치기' : '다음 표현'}</button>
      <div class="detail-picker"><h3>다른 표현 선택</h3><div class="detail-options">${details.map((entry, index) => `<button class="detail-choice ${index === state.index ? 'active' : ''}" data-detail-index="${index}" aria-current="${index === state.index ? 'true' : 'false'}"><span>${index + 1}</span>${escape(entry.en)}</button>`).join('')}</div></div>
    </div>`;
    document.getElementById('backButton').addEventListener('click', showHome);
    const advance = () => {
      if (isLastDetail && state.origin === 'history') {
        state.mode = state.guidedReview ? 'previewRead' : 'dialogOnly';
        readingElapsed = 0; readingCompleted = false;
      } else {
        state.index += 1;
        if (state.guidedReview && state.index >= details.length) { state.mode = 'previewRead'; readingElapsed = 0; readingCompleted = false; }
      }
      renderGame(); game.scrollIntoView({block:'start'});
    };
    document.getElementById('nextDetail').addEventListener('click', advance);
    game.querySelectorAll('[data-detail-index]').forEach(button => button.addEventListener('click', () => {
      state.index = Number(button.dataset.detailIndex); renderGame(); game.scrollIntoView({block:'start'});
    }));
    startDetailTimer(() => {
      if (isLastDetail && state.origin === 'history') document.getElementById('detailTimeoutNote')?.classList.remove('hidden');
      else advance();
    }, 40);
  }
  function practiceNoteMarkup(id) {
    if (!window.PE_SYNC?.user || !id) return '';
    const value = window.PE_SYNC.sentenceNotes?.[id] || '';
    return `<details class="practice-note"${value ? ' open' : ''}>
      <summary>내 메모</summary>
      <form id="practiceNoteForm">
        <textarea id="practiceNoteInput" aria-label="이 문장의 메모" rows="3" maxlength="300" placeholder="헷갈린 표현이나 기억할 점을 적어 보세요.">${escape(value)}</textarea>
        <div class="practice-note-actions">
          <span role="status" id="practiceNoteStatus"></span>
          <button class="btn alt" type="submit" disabled>메모 저장</button>
        </div>
      </form>
    </details>`;
  }

  function bindPracticeNote(id) {
    const form = document.getElementById('practiceNoteForm');
    if (!form) return null;
    const input = form.querySelector('textarea');
    const saveButton = form.querySelector('button');
    const status = form.querySelector('[role="status"]');
    const uid = window.PE_SYNC.user.uid;
    let storedNote = input.value;
    let pendingSave = null;

    function refresh(fromSnapshot = false) {
      const sync = window.PE_SYNC;
      const ready = sync?.user?.uid === uid && sync.ready;
      if (ready && !pendingSave && fromSnapshot) {
        const incoming = sync.sentenceNotes?.[id] || '';
        if (input.value === storedNote) input.value = incoming;
        storedNote = incoming;
      }
      input.readOnly = !ready || !!pendingSave;
      saveButton.disabled = input.readOnly || input.value.trim() === storedNote;
    }

    function save() {
      if (pendingSave) return pendingSave;
      const value = input.value.trim();
      if (value === storedNote) return Promise.resolve(true);
      if (input.readOnly) return Promise.resolve(false);
      status.textContent = '저장 중…';
      pendingSave = (async () => {
        try {
          await window.PE_SYNC.setSentenceNote(id, value, uid);
          input.value = storedNote = value;
          status.textContent = value ? '메모를 저장했어요.' : '메모를 지웠어요.';
          return true;
        } catch (_) {
          form.closest('details').open = true;
          status.textContent = '메모를 저장하지 못했어요. 다시 시도해 주세요.';
          return false;
        } finally {
          pendingSave = null;
          if (form.isConnected) refresh();
        }
      })();
      refresh();
      return pendingSave;
    }

    input.addEventListener('input', () => { status.textContent = ''; refresh(); });
    form.addEventListener('submit', event => { event.preventDefault(); save(); });
    form.addEventListener('pe-note-sync', () => refresh(true));
    refresh();
    return save;
  }

  function renderPractice(lesson) {
    const items = state.practiceItems || lesson.practiceItems || lesson.items;
    if (state.index >= items.length) return renderPracticeDone();
    const item = items[state.index];
    const phase = state.practicePhase;
    const isCompose = phase === 'compose';
    const model = item.sentence.replace('___', item.answer);
    const isSaved = !!window.PE_SYNC?.user && savedIds().includes(item.id);
    game.innerHTML = `<div class="game-card">${header(state.origin === 'saved' ? '저장한 문장 복습' : '문장 완성', state.index + 1, items.length)}
      ${isCompose ? countdownGauge('문장 만들기', 10, {sticky: true}) : ''}
      <p class="practice-source">${state.origin === 'saved' ? `${escape(formatDate(item.date))} · ` : ''}${escape(item.group || '표현 예문')}</p>
      <p class="sentence-translation-label">문장 해석</p><div class="sentence-meaning">${escape(item.contextKo)}</div>
      ${phase === 'answer' ? `<div class="practice-expression"><span>사용한 표현</span><strong>${escape(item.en)}</strong></div>` : ''}
      ${isCompose ? '<p class="practice-instruction">해석을 보고 영어 문장을 소리 내어 만들어 보세요. 영어 문장과 표현은 모범답안에서 확인할 수 있어요.</p><button class="btn alt practice-action" id="showModel">모범답안 보기</button>' : ''}
      ${phase === 'answer' ? `<div class="practice-model"><span>모범답안</span><p>${escape(model)}</p></div>${window.PE_SYNC?.user ? `<button class="btn alt practice-save ${isSaved ? 'is-saved' : ''}" id="saveSentence" aria-pressed="${isSaved}">${isSaved ? '저장됨 · 저장 해제' : '복습할 문장으로 저장'}</button>` : '<p class="hint">문장을 저장하려면 로그인해 주세요.</p>'}${practiceNoteMarkup(item.id)}<p class="practice-instruction">내가 만든 문장과 비교해 보세요.</p><button class="btn practice-action" id="nextPractice">${state.index === items.length - 1 ? '연습 마치기' : '다음 문장'}</button>` : ''}
    </div>`;
    document.getElementById('backButton').addEventListener('click', showHome);
    document.getElementById('showModel')?.addEventListener('click', () => { state.practicePhase = 'answer'; renderGame(); });
    document.getElementById('saveSentence')?.addEventListener('click', async event => {
      const button = event.currentTarget;
      button.disabled = true;
      const saved = await toggleSaved(item.id);
      button.classList.toggle('is-saved', saved);
      button.setAttribute('aria-pressed', String(saved));
      button.textContent = saved ? '저장됨 · 저장 해제' : '복습할 문장으로 저장';
      button.disabled = false;
    });
    const saveNote = bindPracticeNote(item.id);
    const practice = state;
    document.getElementById('nextPractice')?.addEventListener('click', async event => {
      const button = event.currentTarget;
      button.disabled = true;
      const canContinue = !saveNote || await saveNote();
      if (state !== practice || !button.isConnected) return;
      if (!canContinue) {
        button.disabled = false;
        return;
      }
      state.index += 1;
      state.practicePhase = 'compose';
      renderGame();
    });
    if (isCompose) startTimer(() => { state.practicePhase = 'answer'; renderGame(); }, 10);
  }
  function updateReviewSaveStatus(completed) {
    if (state !== completed) return;
    const status = document.getElementById('reviewSaveStatus');
    if (!status) return;
    status.textContent = completed.reviewSave === 'saved' ? `저장됨 · 복습 ${reviewCount(completed.date)}회`
      : completed.reviewSave === 'failed' ? '복습 기록을 저장하지 못했어요.'
      : '복습 기록 저장 중…';
    document.getElementById('retryReviewSave').classList.toggle('hidden', completed.reviewSave !== 'failed');
  }
  async function saveCompletedReview(completed) {
    if (!completed.reviewUid || ['saving', 'saved'].includes(completed.reviewSave)) return;
    completed.reviewSave = 'saving';
    updateReviewSaveStatus(completed);
    try {
      await window.PE_SYNC.record(completed.date, completed.reviewUid);
      completed.reviewSave = 'saved';
    } catch (_) {
      completed.reviewSave = 'failed';
    }
    updateReviewSaveStatus(completed);
  }
  function renderPracticeDone() {
    const completed = state;
    const total = completed.practiceItems?.length || lessons[completed.date].practiceItems?.length || lessons[completed.date].items.length;
    const showReviewSave = completed.guidedReview && completed.reviewUid;
    game.innerHTML = `<div class="game-card"><p class="kicker">${completed.origin === 'saved' ? '저장한 문장' : escape(formatDate(completed.date))}</p>
      <h2>문장 ${total}개 완성!</h2><p class="hint">해석만 보고 영어 문장을 만들어 봤어요.</p>
      ${showReviewSave ? '<p class="review-save-status" role="status" id="reviewSaveStatus"></p><button class="btn alt hidden" id="retryReviewSave">기록 다시 저장</button>' : ''}
      ${completed.guidedReview && window.PE_SYNC?.user ? '<button class="btn solo-action completion-random" id="completionRandom">다시 랜덤 학습</button>' : ''}
      <div class="actions"><button class="btn" id="retry">다시 연습하기</button><button class="btn alt" id="homeButton">학습 선택으로</button></div>
    </div>`;
    if (showReviewSave) {
      document.getElementById('retryReviewSave').addEventListener('click', () => saveCompletedReview(completed));
      updateReviewSaveStatus(completed);
      if (!completed.reviewSave) saveCompletedReview(completed);
    }
    document.getElementById('completionRandom')?.addEventListener('click', restartRandomAfterReview);
    document.getElementById('retry').addEventListener('click', () => completed.origin === 'saved' ? startSavedReview() : start('practice', completed.date));
    document.getElementById('homeButton').addEventListener('click', showHome);
  }
  function renderAnswerRows(lesson) {
    return lesson.items.map((item, index) => {
      const chosen = state.quizAnswers[index]?.chosen;
      const right = chosen === item.en;
      return `<div class="review-row ${right ? 'is-right' : 'is-wrong'}"><div class="review-row-top"><span>${index + 1}. ${escape(item.ko)}</span><strong>${right ? '정답' : '오답'}</strong></div><p>내 선택: ${escape(chosen || '시간 초과')}</p><p>정답: <b>${escape(item.en)}</b></p></div>`;
    }).join('');
  }
  function renderScoreSummary() {
    return `<div class="review-summary"><strong>${state.score} / 5</strong><span>정답 ${state.score}개 · 오답 ${5 - state.score}개</span></div>`;
  }
  function renderQuizReview(lesson) {
    try { const key = `pe:${state.date}:${state.origin === 'history' ? 'historyQuiz' : 'previewQuiz'}`; localStorage.setItem(key, String(Math.max(Number(localStorage.getItem(key) || 0), state.score))); } catch (_) {}
    game.innerHTML = `<div class="game-card"><div class="game-top"><span class="game-label">표현 퀴즈 결과</span><button class="text-button" id="backButton">나가기</button></div>${renderScoreSummary()}${countdownGauge('표현 자세히 보기로 자동 이동', state.reviewSeconds, {sticky: true, compact: true})}<div class="review-list">${renderAnswerRows(lesson)}</div><button class="btn review-next" id="quizNextButton">표현 자세히 보기</button>${state.origin === 'history' ? '<button class="btn alt solo-action" id="quizDialogButton">대화문으로 가기</button>' : ''}</div>`;
    document.getElementById('backButton').addEventListener('click', showHome);
    document.getElementById('quizNextButton').addEventListener('click', openAfterQuiz);
    document.getElementById('quizDialogButton')?.addEventListener('click', openQuizDialog);
    startTimer(openAfterQuiz, state.reviewSeconds, 'reviewSeconds');
    game.scrollIntoView({ block: 'start' });
  }
  function openAfterQuiz() {
    if (!state || state.mode !== 'quizReview' && !(state.mode === 'recall' && state.index >= 5)) return;
    state.mode = 'details'; state.index = 0; state.detailsFromQuiz = true;
    renderGame(); game.scrollIntoView({block:'start'});
  }
  function openQuizDialog() {
    if (!state || state.mode !== 'quizReview' && !(state.mode === 'recall' && state.index >= 5)) return;
    state.mode = 'previewRead'; state.index = 0; readingElapsed = 0; readingCompleted = false;
    renderGame(); game.scrollIntoView({block:'start'});
  }
  function renderPreviewDone() {
    const isHistory = state.origin === 'history';
    game.innerHTML = `<div class="game-card"><p class="kicker">${isHistory ? 'REVIEW' : 'PREVIEW'} COMPLETE</p><h2>${isHistory ? `${escape(formatDate(state.date))} 복습 완료!` : '내일 예습 완료!'}</h2><p class="score">${state.score}<small> / 5</small></p><p class="hint">표현 퀴즈와 표현 상세 보기, 대화문 읽기를 마쳤어요.</p><div class="actions"><button class="btn" id="retry">${isHistory ? '다시 복습하기' : '다시 예습하기'}</button><button class="btn alt" id="homeButton">학습 선택으로</button>${isHistory ? '<button class="btn alt" id="practiceButton">문장 완성 연습</button>' : ''}</div></div>`;
    document.getElementById('retry').addEventListener('click', () => start(isHistory ? 'skim' : 'flash', state.date));
    document.getElementById('homeButton').addEventListener('click', showHome);
    document.getElementById('practiceButton')?.addEventListener('click', () => start('practice', state.date));
  }
  function startDetailTimer(onEnd, seconds = 40) {
    const timerState = state;
    const deadline = performance.now() + seconds * 1000;
    state.seconds = seconds;
    ticker = setInterval(() => {
      if (state !== timerState) return;
      const remaining = Math.max(0, (deadline - performance.now()) / 1000);
      state.seconds = Math.ceil(remaining);
      const timer = document.getElementById('timer');
      const gauge = document.getElementById('detailGauge');
      const fill = document.getElementById('detailGaugeFill');
      if (timer) timer.textContent = String(state.seconds);
      if (gauge && fill) {
        fill.style.width = `${remaining / seconds * 100}%`;
        gauge.setAttribute('aria-valuenow', String(state.seconds));
        gauge.setAttribute('aria-valuetext', `${state.seconds}초 남음`);
        gauge.classList.toggle('urgent', remaining <= 10);
      }
      if (remaining <= 0) { clearInterval(ticker); ticker = null; onEnd(); }
    }, 50);
  }
  function startTimer(onEnd, seconds = 10, stateKey = 'seconds') {
    const timerState = state;
    const deadline = performance.now() + seconds * 1000;
    timerState[stateKey] = seconds;
    ticker = setInterval(() => {
      if (state !== timerState || timerState.locked) return;
      const remaining = Math.max(0, (deadline - performance.now()) / 1000);
      const wholeSeconds = Math.ceil(remaining);
      timerState[stateKey] = wholeSeconds;
      const timer = document.getElementById('countdownSeconds');
      const gauge = document.getElementById('countdownGauge');
      const fill = document.getElementById('countdownFill');
      if (timer) timer.textContent = String(wholeSeconds);
      if (gauge && fill) {
        fill.style.width = `${remaining / seconds * 100}%`;
        gauge.setAttribute('aria-valuenow', String(wholeSeconds));
        gauge.setAttribute('aria-valuetext', `${wholeSeconds}초 남음`);
        gauge.classList.toggle('urgent', remaining <= Math.min(2, seconds * .2));
      }
      if (remaining <= 0) { clearInterval(ticker); ticker = null; onEnd(); }
    }, 50);
  }
  function answer(button, correct) {
    if (!state || state.locked) return;
    state.locked = true; clearInterval(ticker); ticker = null;
    const chosen = button?.dataset.value;
    const right = chosen === correct;
    if (right) state.score += 1;
    state.quizAnswers.push({ chosen: chosen || null, correct });
    state.index += 1; state.quizPhase = 'think'; state.locked = false; renderGame();
  }
  function next() {
    if (!state) return;
    clearTimers();
    state.index += 1; state.locked = false; renderGame();
  }
  function renderResult() {
    clearTimers();
    const { score, mode, date } = state;
    const label = mode === 'previewQuiz' ? '내일 예습' : '표현 퀴즈';
    const key = `pe:${date}:${mode}`;
    try { const best = Number(localStorage.getItem(key) || 0); localStorage.setItem(key, String(Math.max(best, score))); } catch (_) {}
    game.innerHTML = `<div class="game-card"><p class="kicker">COMPLETED · ${escape(formatDate(date))}</p><h2>${escape(label)} 완료!</h2>${renderScoreSummary()}${mode === 'recall' ? `${countdownGauge('표현 자세히 보기로 자동 이동', state.reviewSeconds, {sticky: true, compact: true})}` : ''}<div class="review-list">${renderAnswerRows(lessons[date])}</div>${mode === 'recall' ? '<button class="btn review-next" id="detailsButton">표현 자세히 보기</button><button class="btn alt solo-action" id="quizDialogButton">대화문으로 가기</button>' : ''}<div class="actions"><button class="btn" id="retry">다시 풀기</button><button class="btn alt" id="homeButton">학습 선택으로</button>${mode === 'recall' ? '<button class="btn alt" id="practiceButton">문장 완성하기</button>' : ''}</div></div>`;
    document.getElementById('detailsButton')?.addEventListener('click', openAfterQuiz);
    document.getElementById('quizDialogButton')?.addEventListener('click', openQuizDialog);
    if (mode === 'recall') startTimer(openAfterQuiz, state.reviewSeconds, 'reviewSeconds');
    document.getElementById('retry').addEventListener('click', () => start(mode === 'previewQuiz' ? 'flash' : mode, date));
    document.getElementById('homeButton').addEventListener('click', showHome);
    document.getElementById('practiceButton')?.addEventListener('click', () => start('practice', date));
  }
  window.addEventListener('pe-sync-updated', () => {
    refreshListenControls();
    document.getElementById('practiceNoteForm')?.dispatchEvent(new Event('pe-note-sync'));
    if (!state) renderHome();
    else if (state.mode === 'savedList') renderSavedSentences();
    else if (state.mode === 'practice' && state.reviewSave) updateReviewSaveStatus(state);
  });
  window.addEventListener('pe-lessons-updated', () => {
    if (window.PE_LESSONS_STATUS === 'signin') historyOwner = null;
    if (window.PE_LESSONS_STATUS !== 'ready' && state) { clearTimers(); state = null; document.body.classList.remove('is-playing'); game.classList.add('hidden'); home.classList.remove('hidden'); }
    refreshListenControls();
    if (!state) renderHome();
  });
  window.addEventListener('pe-episodes-updated', () => { if (!state) renderHome(); });
  renderHome();
})();
