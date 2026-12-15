// Administrator-only import utility. No lesson text is bundled with this page.
import {initializeApp} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import {getAuth, GoogleAuthProvider, signInWithPopup, onAuthStateChanged} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import {getFirestore, doc, writeBatch, getDocFromServer} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';
const app = initializeApp(window.PE_FIREBASE_CONFIG);
const auth = getAuth(app), db = getFirestore(app);
const status = document.getElementById('status'), login = document.getElementById('login');
const controls = document.getElementById('controls'), fileInput = document.getElementById('lessonFile');
const upload = document.getElementById('upload'), summary = document.getElementById('summary');
const owner = '2cwy6sBC1pNvgCIxAOqnXBAVDcl1';
let entries = null, busy = false, generation = 0;
const canonical = value => JSON.stringify(value, (_, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v);
login.onclick = () => signInWithPopup(auth, new GoogleAuthProvider()).catch(() => { status.textContent = '로그인하지 못했어요. 다시 시도하세요.'; });
onAuthStateChanged(auth, user => {
  generation++;
  entries = null; fileInput.value = ''; summary.textContent = ''; upload.disabled = true;
  login.hidden = !!user; controls.hidden = user?.uid !== owner;
  status.textContent = !user ? '로그인하세요.' : user.uid === owner ? '관리자 계정 확인됨' : '교재 쓰기 권한이 없는 계정입니다.';
});
fileInput.onchange = async () => {
  const currentGeneration = generation;
  entries = null; upload.disabled = true; summary.textContent = '';
  try {
    const file = fileInput.files[0];
    if (!file) return;
    const data = JSON.parse(await file.text());
    if (currentGeneration !== generation) return;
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
    upload.disabled = auth.currentUser?.uid !== owner;
    status.textContent = '파일 준비 완료. 교재 추가 및 검증을 누르세요.';
  } catch (error) { status.textContent = error.message; }
};
upload.onclick = async () => {
  if (busy || !entries || auth.currentUser?.uid !== owner) return;
  busy = true; upload.disabled = true; fileInput.disabled = true;
  const selected = entries, uid = auth.currentUser.uid, currentGeneration = generation;
  try {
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
    status.textContent = `완료: ${selected.length}일 저장 내용 일치 · 신규 ${added}일 · 복습 횟수·저장한 문장 변경 없음`;
  } catch (error) { status.textContent = `확인 필요: ${error.code || error.message}`; }
  finally { busy = false; fileInput.disabled = false; upload.disabled = !entries || auth.currentUser?.uid !== owner; }
};
