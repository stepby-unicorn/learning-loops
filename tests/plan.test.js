// node tests/plan.test.js — 학습 일정(state.plan) 밀림·앞섬, 일정 자동 채우기·초안 변환, 이번 주 학습량·연속 학습일, 다가오는 재점검 확인
const assert = require("node:assert");
const E = require("../assets/engine.js");
const P = require("../assets/plan.js");
// 2026-11-18(수) 9시
const now = new Date(2026, 10, 18, 9, 0).getTime();
const at = (m, d, h = 10) => new Date(2026, m - 1, d, h, 0).getTime();
const topic = {
  id: "t", title: "시험 주제",
  chapters: [
    { id: "T01", title: "T01 장 1", items: [{ id: "T01#a", title: "a" }, { id: "T01#b", title: "b" }], cards: [{ id: "T01-Q01", q: "q", a: "a" }] },
    { id: "T02", title: "장 2", items: [{ id: "T02#a", title: "a" }], cards: [{ id: "T02-Q01", q: "q", a: "a" }] },
    { id: "T03", title: "장 3", items: [{ id: "T03#a", title: "a" }], cards: [] },
    { id: "T04", title: "장 4", items: [{ id: "T04#a", title: "a" }], cards: [] },
  ],
};
// 일정은 진행 상태의 plan 에 있다 — 테스트용 상태 만들기
const planDays = [
  { date: "2026-11-16", chapters: ["T01"] },
  { date: "2026-11-18", chapters: ["T02", "T99"] },
  { date: "2026-11-20", chapters: ["T03"] },
];
const withPlan = (days = planDays, st = E.emptyState()) => { st.plan = { at: now, days }; return st; };
const cases = [];
cases.push(["일정 없는 주제는 null", () => {
  assert.strictEqual(P.scheduleStatus(topic, E.emptyState(), now), null);
  assert.strictEqual(P.scheduleStatus(topic, withPlan([]), now), null);
  // 목차에 없는 장만 있어도 일정 없음
  assert.strictEqual(P.scheduleStatus(topic, withPlan([{ date: "2026-11-18", chapters: ["T99"] }]), now), null);
}]);
cases.push(["어제 이전 장이 안 끝났으면 밀림, 오늘 장은 할 일(밀림 아님)", () => {
  const s = P.scheduleStatus(topic, withPlan(), now);
  assert.deepStrictEqual(s.pending.map((p) => [p.chapter.id, p.late]), [["T01", true], ["T02", false]]);
  assert.deepStrictEqual([s.behind, s.ahead, s.start, s.started], [1, 0, "2026-11-16", true]);
  assert.deepStrictEqual(P.scheduleLine(s), { text: "1장 밀림", late: true });
  assert.strictEqual(s.dateOf.has("T99"), false);
}]);
cases.push(["읽기만 하고 테스트 전이면 안 끝남, 문항 없는 장은 다 읽으면 끝남 → 앞섬", () => {
  const st = withPlan();
  st.read["T01#a"] = now; st.read["T01#b"] = now;
  assert.strictEqual(P.chapterDone(st, topic.chapters[0]), false);
  st.cards["T01-Q01"] = { box: 1, due: now + E.DAY };
  st.read["T02#a"] = now; st.cards["T02-Q01"] = { box: 1, due: now + E.DAY };
  st.read["T03#a"] = now;
  const s = P.scheduleStatus(topic, st, now);
  assert.deepStrictEqual([s.pending.length, s.behind, s.ahead], [0, 0, 1]);
  assert.strictEqual(P.scheduleLine(s).text, "1장 앞섬");
}]);
cases.push(["첫 날짜 전이면 「M/D 시작」, 다 맞으면 「일정대로」", () => {
  const early = new Date(2026, 10, 10, 9).getTime();
  assert.strictEqual(P.scheduleLine(P.scheduleStatus(topic, withPlan(), early)).text, "11/16 시작");
  const st = withPlan();
  st.read["T01#a"] = now; st.read["T01#b"] = now; st.cards["T01-Q01"] = { box: 1, due: now + E.DAY };
  assert.strictEqual(P.scheduleLine(P.scheduleStatus(topic, st, now)).text, "일정대로");
}]);
const ids = ["A", "B", "C", "D", "E", "F", "G"];
const MON_FRI = [1, 2, 3, 4, 5];
cases.push(["자동 채우기: 하루 N장씩 목차 순서로, 마지막 날은 남은 장만", () => {
  // 2026-11-16 = 월요일
  const days = P.fillPlan({ chapters: ids, start: "2026-11-16", perDay: 3, weekdays: MON_FRI });
  assert.deepStrictEqual(days, [
    { date: "2026-11-16", chapters: ["A", "B", "C"] },
    { date: "2026-11-17", chapters: ["D", "E", "F"] },
    { date: "2026-11-18", chapters: ["G"] },
  ]);
  // 장 객체도 받는다
  assert.deepStrictEqual(P.fillPlan({ chapters: topic.chapters, start: "2026-11-16", perDay: 2, weekdays: MON_FRI }).map((d) => d.chapters), [["T01", "T02"], ["T03", "T04"]]);
}]);
cases.push(["자동 채우기: 고른 요일에만 배정(주말 건너뜀), 시작일이 쉬는 요일이면 다음 고른 요일부터", () => {
  const fri = P.fillPlan({ chapters: ids, start: "2026-11-20", perDay: 2, weekdays: MON_FRI });
  assert.deepStrictEqual(fri.map((d) => d.date), ["2026-11-20", "2026-11-23", "2026-11-24", "2026-11-25"]);
  // 토요일 시작 → 월요일부터
  assert.strictEqual(P.fillPlan({ chapters: ids, start: "2026-11-21", perDay: 7, weekdays: MON_FRI })[0].date, "2026-11-23");
  // 화·목만
  assert.deepStrictEqual(P.fillPlan({ chapters: ids, start: "2026-11-16", perDay: 4, weekdays: [2, 4] }).map((d) => d.date), ["2026-11-17", "2026-11-19"]);
  // 일요일(0)도 고를 수 있다
  assert.strictEqual(P.fillPlan({ chapters: ids, start: "2026-11-21", perDay: 7, weekdays: [0] })[0].date, "2026-11-22");
}]);
cases.push(["자동 채우기: 끝난 장(doneIds)은 빼고 나머지를 채움, 다 끝났으면 빈 일정", () => {
  const days = P.fillPlan({ chapters: ids, doneIds: ["A", "C", "Z"], start: "2026-11-16", perDay: 2, weekdays: MON_FRI });
  assert.deepStrictEqual(days.map((d) => d.chapters), [["B", "D"], ["E", "F"], ["G"]]);
  assert.deepStrictEqual(P.fillPlan({ chapters: ids, doneIds: new Set(ids), start: "2026-11-16", perDay: 2, weekdays: MON_FRI }), []);
}]);
cases.push(["자동 채우기: 월 경계·해 경계를 넘어도 날짜가 맞음", () => {
  const days = P.fillPlan({ chapters: ids, start: "2026-12-30", perDay: 2, weekdays: [0, 1, 2, 3, 4, 5, 6] });
  assert.deepStrictEqual(days.map((d) => d.date), ["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
  // 2월 말(2028 은 윤년)
  assert.deepStrictEqual(P.fillPlan({ chapters: ["A", "B", "C"], start: "2028-02-28", perDay: 1, weekdays: [0, 1, 2, 3, 4, 5, 6] }).map((d) => d.date), ["2028-02-28", "2028-02-29", "2028-03-01"]);
}]);
cases.push(["자동 채우기: 요일 없음·시작일 꼴·하루 장 수가 틀리면 오류", () => {
  assert.throws(() => P.fillPlan({ chapters: ids, start: "2026-11-16", perDay: 2, weekdays: [] }), /요일을 하나 이상/);
  assert.throws(() => P.fillPlan({ chapters: ids, start: "2026-11-16", perDay: 2 }), /요일을 하나 이상/);
  assert.throws(() => P.fillPlan({ chapters: ids, start: "", perDay: 2, weekdays: MON_FRI }), /시작일/);
  assert.throws(() => P.fillPlan({ chapters: ids, start: "2026-02-30", perDay: 2, weekdays: MON_FRI }), /시작일/);
  assert.throws(() => P.fillPlan({ chapters: ids, start: "2026-11-16", perDay: 0, weekdays: MON_FRI }), /하루 장 수/);
}]);
cases.push(["초안 변환: days → { 장: 날짜 }(같은 장이 두 번이면 앞 날짜), 초안 → days(날짜별 묶음·목차 순서·날짜순, 빈 값·틀린 값·목차 밖 장은 뺌)", () => {
  assert.deepStrictEqual(P.daysToDraft([{ date: "2026-11-16", chapters: ["T01", "T02"] }, { date: "2026-11-17", chapters: ["T02", "T03"] }]), { T01: "2026-11-16", T02: "2026-11-16", T03: "2026-11-17" });
  assert.deepStrictEqual(P.daysToDraft(undefined), {});
  const draft = { T04: "2026-11-16", T01: "2026-11-20", T02: "2026-11-16", T03: "", T99: "2026-11-01" };
  assert.deepStrictEqual(P.draftToDays(topic.chapters, draft), [
    { date: "2026-11-16", chapters: ["T02", "T04"] },
    { date: "2026-11-20", chapters: ["T01"] },
  ]);
  assert.deepStrictEqual(P.draftToDays(topic.chapters, { T01: "11/16", T02: "2026-13-01" }), []);
  // 왕복: days → 초안 → days 는 같은 일정
  assert.deepStrictEqual(P.draftToDays(topic.chapters, P.daysToDraft(planDays.filter((d) => d.date !== "2026-11-18"))), planDays.filter((d) => d.date !== "2026-11-18"));
}]);
cases.push(["이번 주 월~일 학습량과 연속 학습일(장 1개 또는 문항 3개)", () => {
  const st = E.emptyState();
  // 11/16(월) T04 한 항목 + T03 한 항목 → 장 2개 끝 · 11/17(화) 문항 3개 · 11/18(수) 오늘은 T01 항목 1개만(장 안 끝남 — 아직 학습일 아님)
  st.read["T04#a"] = at(11, 16); st.read["T03#a"] = at(11, 16, 11);
  st.log.push({ id: "T01-Q01", t: at(11, 17), grade: 2 }, { id: "T01-Q01", t: at(11, 17, 11), grade: 0 }, { id: "T01-Q01", t: at(11, 17, 12), grade: 2 });
  st.read["T01#a"] = at(11, 18, 8);
  const w = P.weekActivity([{ topic, state: st }], now);
  assert.deepStrictEqual(w.days.map((d) => d.date), ["2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20", "2026-11-21", "2026-11-22"]);
  assert.deepStrictEqual(w.days.slice(0, 3).map((d) => [d.items, d.answers, d.today]), [[2, 0, false], [0, 3, false], [1, 0, true]]);
  assert.strictEqual(w.days[3].future, true);
  assert.deepStrictEqual([w.streak, w.studiedToday], [2, false]);
  // 오늘 문항 3개를 더 풀면 오늘부터 3일
  for (let i = 0; i < P.STREAK_MIN_ANSWERS; i++) st.log.push({ id: "T02-Q01", t: at(11, 18, 8 + i / 10), grade: 2 });
  assert.strictEqual(P.weekActivity([{ topic, state: st }], now).streak, 3);
}]);
cases.push(["다가오는 7일 재점검 = 내일부터, 다 읽은 장 문항만", () => {
  const st = E.emptyState();
  const t0 = E.todayStart(now);
  st.read["T01#a"] = now; st.read["T01#b"] = now;
  st.cards["T01-Q01"] = { box: 2, due: t0 + 3 * E.DAY };
  st.cards["T02-Q01"] = { box: 1, due: t0 + 1 * E.DAY }; // T02 는 안 읽음 → 빠짐
  const up = P.upcomingReviews([{ topic, state: st }], now);
  assert.deepStrictEqual([up.length, up[0].date, up[2].date, up[2].n, up.reduce((n, d) => n + d.n, 0)], [7, "2026-11-19", "2026-11-21", 1, 1]);
}]);
cases.push(["재점검 간격 안내는 엔진 값", () => {
  assert.strictEqual(P.intervalText(), E.SCHEDULE.intervals.filter(Boolean).join("·"));
}]);
let fail = 0;
for (const [name, fn] of cases) { try { fn(); console.log("ok  ", name); } catch (e) { fail++; console.log("FAIL", name, e.message); } }
console.log(`${cases.length - fail}/${cases.length} 통과`);
process.exit(fail ? 1 : 0);
