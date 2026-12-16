// Administrator-only import utility. No lesson text is bundled with this page.
import {episodeCoverage} from './episode-coverage.js?v=20261215-73';
import {initializeApp} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import {getAuth, GoogleAuthProvider, signInWithPopup, onAuthStateChanged} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import {getFirestore, doc, writeBatch, getDocFromServer, runTransaction} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';
const app = initializeApp(window.PE_FIREBASE_CONFIG);
const auth = getAuth(app), db = getFirestore(app);
const status = document.getElementById('status'), login = document.getElementById('login');
const controls = document.getElementById('controls'), fileInput = document.getElementById('lessonFile');
const upload = document.getElementById('upload'), summary = document.getElementById('summary');
const listenCorrection = document.getElementById('listenCorrection');
const correctListenCounts = document.getElementById('setReviewedListenCounts');
const listenCorrectionStatus = document.getElementById('listenCorrectionStatus');
const owner = '2cwy6sBC1pNvgCIxAOqnXBAVDcl1';
let entries = null, busy = false, generation = 0, selectionId = 0;
const episodeReport = document.getElementById('episodeReport');
const recheckEpisodes = document.getElementById('recheckEpisodes');
const seoulToday = () => {
  const parts = new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit'}).formatToParts(new Date());
  return ['year', 'month', 'day'].map(key => parts.find(part => part.type === key).value).join('-');
};
async function checkEpisodes(selected, authVersion, fileVersion) {
  upload.disabled = true; recheckEpisodes.disabled = true;
  episodeReport.textContent = 'EBS 날짜별 방송 링크 확인 중';
  const snapshot = await getDocFromServer(doc(db, 'public', 'ebsEpisodes'));
  if (generation !== authVersion || selectionId !== fileVersion) return null;
  const episodes = {...window.POWER_ENGLISH_EBS_EPISODES};
  for (const [date, id] of Object.entries(snapshot.data()?.episodes || {})) {
    if (typeof id === 'string' && /^\d+$/.test(id)) episodes[date] = id;
  }
  const coverage = episodeCoverage(selected.map(([date]) => date), episodes, seoulToday());
  episodeReport.textContent = `방송 링크 ${coverage.linked.length}/${selected.length}일 확인`;
  for (const {date, id} of coverage.linked) {
    const link = document.createElement('a');
    link.href = `https://5dang.ebs.co.kr/auschool/sub/replay?prodId=191&lectId=${id}`;
    link.target = '_blank'; link.rel = 'noopener noreferrer';
    link.textContent = `🎧 ${date}`; link.style.cssText = 'display:inline-block;margin:6px 12px 6px 0';
    episodeReport.appendChild(link);
  }
  if (coverage.missing.length) {
    const note = document.createElement('p');
    note.textContent = `지난 날짜의 방송 링크 누락: ${coverage.missing.join(', ')}. 해당 월의 EBS 링크를 보충한 뒤 다시 확인하세요. 교재 추가는 아직 실행되지 않았어요.`;
    episodeReport.appendChild(note);
  }
  if (coverage.pending.length) {
    const note = document.createElement('p');
    note.textContent = `오늘·미래 날짜 (링크 미등록, 추후 확인): ${coverage.pending.join(', ')}`;
    episodeReport.appendChild(note);
  }
  recheckEpisodes.disabled = false;
  upload.disabled = busy || auth.currentUser?.uid !== owner || coverage.missing.length > 0;
  return coverage;
}
recheckEpisodes.onclick = async () => {
  if (!entries || busy) return;
  try { await checkEpisodes(entries, generation, selectionId); }
  catch (_) { episodeReport.textContent = '방송 링크를 확인하지 못했어요. 다시 확인하세요.'; recheckEpisodes.disabled = false; }
};
const canonical = value => JSON.stringify(value, (_, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v);
login.onclick = () => signInWithPopup(auth, new GoogleAuthProvider()).catch(() => { status.textContent = '로그인하지 못했어요. 다시 시도하세요.'; });
onAuthStateChanged(auth, user => {
  generation++; selectionId++;
  entries = null; fileInput.value = ''; summary.textContent = ''; upload.disabled = true;
  episodeReport.textContent = ''; recheckEpisodes.disabled = true;
  login.hidden = !!user; controls.hidden = user?.uid !== owner;
  listenCorrection.hidden = user?.uid !== owner;
  if (listenCorrection.hidden) listenCorrectionStatus.textContent = '';
  status.textContent = !user ? '로그인하세요.' : user.uid === owner ? '관리자 계정 확인됨' : '교재 쓰기 권한이 없는 계정입니다.';
});
fileInput.onchange = async () => {
  const currentGeneration = generation, currentSelection = ++selectionId;
  entries = null;
  episodeReport.textContent = ''; recheckEpisodes.disabled = true; upload.disabled = true; summary.textContent = '';
  try {
    const file = fileInput.files[0];
    if (!file) return;
    const data = JSON.parse(await file.text());
    if (currentGeneration !== generation || currentSelection !== selectionId) return;
    if (!data || Array.isArray(data) || typeof data !== 'object') throw Error('날짜별 교재 문서가 필요합니다.');
    const candidates = Object.entries(data).sort(([a], [b]) => a.localeCompare(b));
    if (!candidates.length || candidates.length > 31) throw Error('한 달 자료만 선택하세요.');
    const month = candidates[0][0].slice(0, 7);
    for (const [date, lesson] of candidates) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !date.startsWith(month + '-') || new Date(date + 'T00:00:00Z').toISOString().slice(0, 10) !== date) throw Error('날짜 형식이 올바르지 않습니다.');
      if (lesson.items?.length !== 5 || lesson.details?.length !== 5 || lesson.practiceItems?.length !== 8 || !lesson.topic || !lesson.dialogEn || !lesson.dialogKo) throw Error(`${date}: 교재 필수 항목을 확인하세요.`);
      lesson.practiceItems.forEach((item, index) => {
        if (item.id !== `${date}:${index < 5 ? 'base' : 'sheet'}:${index < 5 ? index + 1 : index - 4}` || !item.sentence || !item.contextKo) throw Error(`${date}: 문장 ID와 본문을 확인하세요.`);
      });
    }
    entries = candidates;
    summary.textContent = `${month} · ${entries.length}일 · ${entries[0][0]} ~ ${entries.at(-1)[0]}`;
    const coverage = await checkEpisodes(entries, currentGeneration, currentSelection);
    if (!coverage) return;
    status.textContent = coverage.missing.length ? '방송 링크 누락을 먼저 해결하세요.' : '교재와 방송 링크 준비 완료. 교재 추가 및 검증을 누르세요.';
  } catch (error) { if (currentGeneration !== generation || currentSelection !== selectionId) return; status.textContent = error.message; recheckEpisodes.disabled = !entries; }
};
upload.onclick = async () => {
  if (busy || !entries || auth.currentUser?.uid !== owner) return;
  busy = true; upload.disabled = true; fileInput.disabled = true;
  const selected = entries, uid = auth.currentUser.uid, currentGeneration = generation, currentSelection = selectionId;
  let linksReady = false;
  try {
    const coverage = await checkEpisodes(selected, currentGeneration, currentSelection);
    if (!coverage || coverage.missing.length) throw Error('방송 링크 확인을 마친 뒤 교재를 추가하세요.');
    linksReady = true;
    const progressRef = doc(db, 'users', uid, 'data', 'reviews');
    const before = await getDocFromServer(progressRef);
    status.textContent = '기존 교재 확인 중';
    const existing = await Promise.all(selected.map(([date]) => getDocFromServer(doc(db, 'lessons', date))));
    const batch = writeBatch(db);
    let added = 0;
    selected.forEach(([date, lesson], index) => {
      if (existing[index].exists()) {
        if (canonical(existing[index].data()) !== canonical(lesson)) throw Error(`${date}: 기존 교재와 다릅니다. 덮어쓰지 않았어요.`);
      } else { batch.set(doc(db, 'lessons', date), lesson); added++; }
    });
    if (generation !== currentGeneration || auth.currentUser?.uid !== uid) throw Error('로그인 상태가 변경됐어요.');
    status.textContent = '비공개 Firebase에 교재 추가 중';
    if (added) await batch.commit();
    status.textContent = '저장 결과와 학습 기록 확인 중';
    const written = await Promise.all(selected.map(([date]) => getDocFromServer(doc(db, 'lessons', date))));
    selected.forEach(([date, lesson], index) => { if (canonical(written[index].data()) !== canonical(lesson)) throw Error(`${date}: 저장 결과가 다릅니다.`); });
    const after = await getDocFromServer(progressRef);
    if (canonical(before.data()) !== canonical(after.data())) throw Error('교재는 저장됐지만 확인 중 학습 기록이 변경됐어요. 동시 학습 여부를 확인하세요.');
    status.textContent = `완료: ${selected.length}일 저장 내용 일치 · 신규 ${added}일 · 방송 링크 ${coverage.linked.length}일 확인${coverage.pending.length ? ` · 공개 대기 ${coverage.pending.length}일` : ''} · 복습 횟수·저장한 문장 변경 없음`;
  } catch (error) { status.textContent = `확인 필요: ${error.code || error.message}`; }
  finally { busy = false; fileInput.disabled = false; recheckEpisodes.disabled = !entries; upload.disabled = !linksReady || !entries || auth.currentUser?.uid !== owner; }
};

correctListenCounts.onclick = async () => {
  const uid = auth.currentUser?.uid;
  if (uid !== owner) return;
  const currentGeneration = generation;
  const progress = doc(db, 'users', uid, 'data', 'reviews');
  correctListenCounts.disabled = true;
  listenCorrectionStatus.textContent = '청취 기록 확인 중…';
  try {
    const result = await runTransaction(db, async transaction => {
      const data = (await transaction.get(progress)).data() || {};
      if (generation !== currentGeneration || auth.currentUser?.uid !== uid) throw Error('로그인 상태가 변경됐어요.');
      const dates = Object.keys(data).filter(date => /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isInteger(data[date]) && data[date] > 0);
      const changed = dates.filter(date => data.listenCounts?.[date] !== 1);
      if (changed.length) {
        const listenCounts = Object.fromEntries(changed.map(date => [date, 1]));
        transaction.set(progress, {listenCounts}, {merge: true});
      }
      return {dates, changed: changed.length};
    });
    const verified = (await getDocFromServer(progress)).data() || {};
    if (generation !== currentGeneration) return;
    const allMatched = result.dates.every(date => verified.listenCounts?.[date] === 1);
    listenCorrectionStatus.textContent = allMatched
      ? `복습한 날짜 ${result.dates.length}개 모두 청취 1회 확인 · ${result.changed}개 변경`
      : '저장 확인 중 청취 기록이 다시 변경됐어요. 현재 계정 기록을 확인해 주세요.';
  } catch (_) {
    if (generation === currentGeneration) listenCorrectionStatus.textContent = '청취 기록을 확인하거나 보정하지 못했어요. 다시 시도해 주세요.';
  } finally {
    correctListenCounts.disabled = false;
  }
};
