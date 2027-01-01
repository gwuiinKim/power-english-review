(() => {
  const date = new URLSearchParams(window.location.search).get('date');
  const heading = document.getElementById('shareHeading');
  const list = document.getElementById('shareItems');
  const button = document.getElementById('kakaoShare');
  const status = document.getElementById('shareStatus');
  if (!date || !/^20\d{2}-\d{2}-\d{2}$/.test(date) || !Object.hasOwn(window.POWER_ENGLISH_CATALOG, date)) {
    status.textContent = '해당 날짜의 수업을 찾을 수 없어요.';
    return;
  }

  const title = `${date} · 표현 5개`;
  const lessonUrl = new URL('share.html', window.location.href);
  lessonUrl.searchParams.set('date', date);
  heading.textContent = title;
  let renderVersion = 0;
  let messageText = '';

  function shareText(items) {
    const format = entries => `${title}\n\n${entries.map((entry, i) => `${i + 1}. ${entry}`).join('\n')}`;
    const bilingual = format(items.map(({en, ko}) => `${en} — ${ko}`));
    if (bilingual.length <= 200) return bilingual;
    const english = items.map(({en}) => en);
    const englishOnly = format(english);
    if (englishOnly.length <= 200) return englishOnly;
    const perLine = Math.floor((200 - format(english.map(() => '')).length) / english.length);
    return format(english.map(en => en.length <= perLine ? en : `${en.slice(0, perLine - 1).replace(/[\uD800-\uDBFF]$/, '')}…`));
  }

  async function render() {
    const version = ++renderVersion;
    messageText = '';
    button.disabled = true;
    button.hidden = true;
    list.hidden = true;
    list.replaceChildren();
    const lessonStatus = window.PE_LESSONS_STATUS;
    if (lessonStatus !== 'ready') {
      status.textContent = {
        signin: '표현을 보내려면 Power English에 Google 계정으로 로그인해 주세요.',
        denied: '이 계정에는 수업 자료 접근 권한이 없습니다.',
        error: '수업 자료를 불러오지 못했어요. 새로고침해 주세요.'
      }[lessonStatus] ?? '수업 자료를 불러오는 중이에요.';
      return;
    }

    try {
      const {items} = await window.PE_SYNC.loadLesson(date);
      if (version !== renderVersion) return;
      if (items.length !== 5 || items.some(({en, ko}) => !en?.trim() || !ko?.trim())) throw new Error('Invalid lesson expressions');
      const pairs = items.map(({en, ko}) => ({en: en.trim(), ko: ko.trim()}));
      for (const {en, ko} of pairs) {
        const item = document.createElement('li');
        item.textContent = `${en} — ${ko}`;
        list.append(item);
      }
      list.hidden = false;
      messageText = shareText(pairs);
      if (typeof window.Kakao?.init !== 'function') {
        status.textContent = '카카오톡 공유를 불러오지 못했어요. 새로고침해 주세요.';
        return;
      }
      if (!window.Kakao.isInitialized()) {
        window.Kakao.init(document.querySelector('meta[name="kakao-javascript-key"]').content);
      }
      status.textContent = '카카오톡 공유 화면에서 나에게를 선택하세요.';
      button.disabled = false;
      button.hidden = false;
    } catch (_) {
      if (version === renderVersion) status.textContent = '공유를 준비하지 못했어요. 새로고침해 주세요.';
    }
  }

  button.addEventListener('click', () => {
    if (!messageText || window.PE_LESSONS_STATUS !== 'ready') return;
    try {
      window.Kakao.Share.sendDefault({
        objectType: 'text',
        text: messageText,
        link: {mobileWebUrl: lessonUrl.href, webUrl: lessonUrl.href},
        buttonTitle: '표현 5개 다시 보기'
      });
    } catch (_) {
      status.textContent = '카카오톡 공유 창을 열지 못했어요. 다시 눌러 주세요.';
    }
  });
  window.addEventListener('pe-lessons-updated', render);
  render();
})();
