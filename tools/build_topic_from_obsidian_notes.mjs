#!/usr/bin/env node
// 옵시디언 학습 노트(입구 노트 + 장 노트) → 사이트 데이터(topics/<slug>/index.json + 장마다 <장 ID>.json) 변환기.
// 원본은 옵시디언 노트이고 사이트는 보기용이다 — 사이트 쪽 JSON 은 손으로 고치지 않고 이 변환기로 다시 만든다.
//
// 쓰는 법:
//   node tools/build_topic_from_obsidian_notes.mjs <입구 노트.md> [--slug account-auth] [--key AUT]
//        [--title 제목] [--summary 한 줄] [--exclude "절 이름,절 이름"] [--exclude-cards "LIT01-Q07,…"] [--rename "옛 절=보일 제목,…"]
//        [--replace "옛 말=보일 말,…"] [--deny-file 금지어.txt] [--allow-example-ip 1] [--out topics] [--date YYYY-MM-DDTHH:MM] [--dry-run]
//
// 읽는 규칙(학습 노트 스킬 「항목 단위」):
//   - 입구 노트 앞머리 learning_key·learning_slug(없으면 --key·--slug), pages_exclude(빼고 올릴 장 절 이름 목록),
//     pages_rename(`옛 절=보일 제목` 목록 — 항목 ID 는 옛 절 이름 그대로, 화면 제목만 바꿈),
//     pages_replace(`옛 말=보일 말` 목록 — 입구·장 노트 원문 전체(제목·항목 ID·본문·문항)에서 바꾸고,
//     옛 말은 금지어에 더해 남으면 쓰지 않음. 항목 ID 가 바뀌면 그 항목 진행은 처음부터)
//   - 공개 제외 표시(Obsidian 에서 `%%…%%` 주석이라 읽기 보기에 안 보임 — 원본 노트를 지저분하게 하지 않고 사이트용 결과만 바꾼다. 입구·장 노트 모두):
//       `%%pages:exclude%%` … `%%/pages%%`(옛 꼴 `%%/pages:exclude%%` 도 됨)  사이이(여러 줄이면 표시 줄 포함 통째로)를 뺀다
//       `줄 끝 %%pages:exclude-line%%`               그 줄 한 줄을 뺀다(표 행은 마지막 `|` 앞에)
//       `%%pages:public 대체 문장%%`                  사이트에서만 그 문장으로 보인다(한 줄). 여러 줄은 `%%pages:public` 줄 + 내용 줄 + `%%` 줄
//     짝이 안 맞거나 `%%pages:` 가 남으면 exit 1. 표시 없는 노트는 그대로. 표시는 pages_replace 보다 먼저 적용한다
//   - 앞머리 pages_exclude_cards(문항 ID 목록 `[LIT01-Q07, …]`, --exclude-cards)의 문항은 장 테스트에서 뺀다. pages_summary 는 사이트 요약(없으면 learning_summary)
//   - 입구 `## 목차` 의 `[[<KEY>## …]]`(링크 없이 `- <KEY>## 제목` 도 됨)으로 시작하는 목록 줄 순서 = 장 순서, 그 위 `### ` 머리 = 부(part)
//   - 장 노트 `## ` 절 = 읽음 항목(ID `<장>#<절 제목>`). `검수`·`출처`·`이해 확인 질문` 과 제외 절은 항목이 아니다
//   - 문항 = `## 이해 확인 질문` 안 `> [!question]- <장>-Q03 질문` callout, 답 = 정답 → `이유:` → `단서:`.
//     옛 꼴 `> [!question]- 1. 질문` 은 순서대로 <장>-Q01 로 읽는다
//   - 선택지 문항 = callout 안 `선택지: 보기 | **정답 보기** | 보기` 줄 — 굵게 한 보기 하나가 정답이고 사이트가 자동 채점한다.
//     굵은 보기가 하나가 아니면 exit 1
//   - 입구 `## 학습 일정` 의 날짜 목록 줄(`- [ ] 11/19(목) — AUT01 · AUT02`, `- 2026-11-19 — AUT01` 도 됨) → index.json `schedule: [{ date, chapters }]`.
//     절이 없거나 날짜 줄이 없으면 schedule 을 넣지 않는다. 연도 없는 날짜는 앞 줄 해 ±1 안에서 요일이 맞는 해(요일이 없으면 앞 줄 해, 달이 줄면 다음 해)
//   - 항목 업데이트 표시: 이전 빌드의 topics/<slug>/<장>.json 과 같은 항목 id 의 html 을 공백 정규화 해시로 비교해
//     바뀌었으면(그 장에 새로 생긴 항목 포함) 항목에 updated: "YYYY-MM-DDTHH:MM"(빌드 시각 로컬, --date 로 바꿈 — 같은 날 질문 뒤 보완도 가리려고 분까지), 같으면 이전 updated 를 그대로 둔다.
//     이전 장 파일이 없으면(첫 빌드·새 장) updated 를 넣지 않는다. index.json 항목에도 같은 값을 싣는다(목차·오늘 화면이 본문 없이 판정)
//   - 출력에 비밀값 꼴(SECRET_PATTERNS — 키·토큰·개인 키·IP·AWS 계정 번호·내부 URL)이나
//     금지어 파일(줄마다 한 단어, # 은 설명)의 말이 있으면 쓰지 않고 exit 1
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { markdownToHtml, setWikiResolver } from "./markdown_to_html.mjs";

const NOT_ITEM = ["검수", "출처", "이해 확인 질문"];
const QUESTION_SECTION = "이해 확인 질문";

// 다음 인자가 `--` 로 시작하면 값 없음("")으로 본다 — `--allow-example-ip --dry-run` 의 --dry-run 을 값으로 먹지 않게
export function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dry-run") args.dryRun = true;
    else if (a.startsWith("--")) args[a.slice(2)] = i + 1 < argv.length && !argv[i + 1].startsWith("--") ? argv[++i] : "";
    else args._.push(a);
  }
  return args;
}

export function splitFrontmatter(md) {
  const m = md.match(/^---\n([\s\S]*?)\n---\n?/);
  if (!m) return { fm: {}, body: md };
  const fm = {};
  for (const line of m[1].split("\n")) {
    const kv = line.match(/^([\w-]+):\s*(.*)$/);
    if (!kv) continue;
    let v = kv[2].trim();
    if (/^\[.*\]$/.test(v)) v = v.slice(1, -1).split(",").map((x) => x.trim().replace(/^["']|["']$/g, "")).filter(Boolean);
    else v = v.replace(/^["']|["']$/g, "");
    fm[kv[1]] = v;
  }
  return { fm, body: md.slice(m[0].length) };
}

// `## ` 로 나눈다 — 코드 블록 안 `## ` 는 머리가 아니다
export function splitSections(body) {
  const lines = body.split("\n");
  const sections = [];
  let cur = { title: null, lines: [] };
  let fence = null;
  for (const line of lines) {
    const f = line.match(/^\s*(```|~~~)/);
    if (f) fence = fence ? (line.trim().startsWith(fence) ? null : fence) : f[1];
    const h = !fence && line.match(/^## (.+?)\s*$/);
    if (h) { sections.push(cur); cur = { title: h[1].trim(), lines: [] }; }
    else cur.lines.push(line);
  }
  sections.push(cur);
  return sections;
}

// 입구 노트 `## 목차` → [{ id, file, part }]
export function parseToc(body, key) {
  const sec = splitSections(body).find((s) => s.title === "목차");
  if (!sec) throw new Error("입구 노트에 `## 목차` 가 없습니다");
  const out = [];
  let part = "";
  const re = new RegExp(`^\\s*[-*]\\s+\\[\\[(${key}\\d{2})([^\\]|#]*)(?:\\|[^\\]]*)?\\]\\]`);
  const plainRe = new RegExp(`^\\s*[-*]\\s+(${key}\\d{2})(\\s[^\\n]*)?$`); // 링크 없는 목록 줄
  for (const line of sec.lines) {
    const h = line.match(/^###\s+(.+?)\s*$/);
    if (h) { part = h[1]; continue; }
    const m = line.match(re) || line.match(plainRe);
    if (m && !out.some((c) => c.id === m[1])) out.push({ id: m[1], file: (m[1] + (m[2] || "")).trim(), part });
  }
  return out;
}

// 입구 `## 학습 일정` → [{ date: "YYYY-MM-DD", chapters: [장 ID…] }]. 줄 = 목록 줄 하나에 날짜 하나 + 장 ID 여럿(목차에 있는 장만).
// 체크 상자(완료 표시)는 읽지 않는다 — 사이트는 자기 진행 상태로 밀림을 센다. ref = 연도 없는 날짜의 기준 시각
const WEEKDAY = "일월화수목금토";
export function parseSchedule(body, key, chapterIds = null, ref = new Date()) {
  const sec = splitSections(body).find((s) => s.title === "학습 일정");
  if (!sec) return [];
  const out = [];
  const idRe = new RegExp(`(?<![A-Za-z])${key}\\d{2}(?!\\d)`, "g");
  const p2 = (n) => String(n).padStart(2, "0");
  let year = ref.getFullYear();
  let prev = null;
  for (const line of sec.lines) {
    const m = line.match(/^\s*[-*]\s+(?:\[[ xX]\]\s+)?(?:(\d{4})-(\d{1,2})-(\d{1,2})|(\d{1,2})\/(\d{1,2}))(?:\s*\(([일월화수목금토])\))?(.*)$/);
    if (!m) continue;
    const month = Number(m[2] || m[4]);
    const day = Number(m[3] || m[5]);
    if (month < 1 || month > 12 || day < 1 || day > 31) throw new Error(`학습 일정 날짜가 잘못됐습니다: ${line.trim()}`);
    let y = Number(m[1]);
    if (!y) {
      if (prev) y = month < prev.month || (month === prev.month && day < prev.day) ? year + 1 : year;
      // 첫 줄에 요일이 있으면 기준 시각에 가장 가까운 해 — 해가 바뀐 뒤 다시 빌드해도 같은 해가 나온다
      else if (m[6]) y = [year - 1, year, year + 1].reduce((a, c) => (Math.abs(new Date(c, month - 1, day) - ref) < Math.abs(new Date(a, month - 1, day) - ref) ? c : a));
      else y = year;
      // 요일이 계산한 해와 안 맞으면 다른 해로 옮기지 않고 멈춘다(요일 오타가 1년 밀림으로 보이지 않게)
      if (m[6] && new Date(y, month - 1, day).getDay() !== WEEKDAY.indexOf(m[6])) {
        throw new Error(`학습 일정 요일이 맞는 해가 없습니다(${y}-${p2(month)}-${p2(day)} 은 ${WEEKDAY[new Date(y, month - 1, day).getDay()]}요일): ${line.trim()}`);
      }
    }
    if (new Date(y, month - 1, day).getDate() !== day) throw new Error(`학습 일정 날짜가 없는 날입니다: ${line.trim()}`);
    const chapters = [...new Set(m[7].match(idRe) || [])].filter((id) => !chapterIds || chapterIds.has(id));
    year = y;
    prev = { month, day };
    if (chapters.length) out.push({ date: `${y}-${p2(month)}-${p2(day)}`, chapters });
  }
  return out;
}

// --allow-example-ip 1·true 만 켠다(0·false·값 없음은 끔). 입구 노트 앞머리 pages_allow_example_ip: true 도 켠다
const ON = new Set(["1", "true", "yes", "on"]);
export function exampleIpEnabled(fm, args) {
  return String(fm.pages_allow_example_ip).toLowerCase() === "true" || ON.has(String(args["allow-example-ip"] ?? "").trim().toLowerCase());
}

// 문항 callout 하나의 답 → { a, why, hint }
function splitAnswer(lines) {
  const text = lines.join("\n").trim();
  const pick = (label) => {
    const m = text.match(new RegExp(`(?:^|\\n)\\s*(?:\\*\\*)?${label}(?:\\*\\*)?\\s*[:：]\\s*([\\s\\S]*?)(?=\\n\\s*(?:\\*\\*)?(?:이유|단서)(?:\\*\\*)?\\s*[:：]|$)`));
    return m ? m[1].trim() : "";
  };
  const first = text.split(/\n\s*(?:\*\*)?(?:이유|단서)(?:\*\*)?\s*[:：]/)[0].trim();
  return { a: first.replace(/^(?:\*\*)?정답(?:\*\*)?\s*[:：]\s*/, ""), why: pick("이유"), hint: pick("단서") };
}

const plain = (s) => s.replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g, (_, n, a) => a || n).replace(/\*\*([^*]+)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1");

// `선택지: 보기 | **정답** | 보기` → { list, answerIndex }
export function parseChoices(line, id) {
  const list = line.replace(/^\s*(?:\*\*)?선택지(?:\*\*)?\s*[:：]\s*/, "").split(/\s+\|\s+/).map((x) => x.trim()).filter(Boolean);
  const marked = list.map((x, i) => (/^\*\*[\s\S]+\*\*$/.test(x) ? i : -1)).filter((i) => i >= 0);
  if (list.length < 2 || marked.length !== 1) throw new Error(`${id} 선택지: 보기 2개 이상, 굵게 한 정답 1개가 필요합니다 (보기 ${list.length} · 굵게 ${marked.length})`);
  return { list: list.map((x) => plain(x.replace(/^\*\*([\s\S]+)\*\*$/, "$1"))), answerIndex: marked[0] };
}

export function parseQuestions(lines, chapterId) {
  const cards = [];
  let cur = null;
  let seq = 0;
  for (const raw of lines) {
    const q = raw.match(/^>\s*\[!question\][-+]?\s*(.*)$/);
    if (q) {
      if (cur) cards.push(cur);
      seq++;
      const withId = q[1].match(new RegExp(`^(${chapterId}-Q\\d{2,})\\s+(.*)$`));
      const old = q[1].match(/^\d+[.)]\s*(.*)$/);
      cur = {
        id: withId ? withId[1] : `${chapterId}-Q${String(seq).padStart(2, "0")}`,
        q: withId ? withId[2] : old ? old[1] : q[1],
        body: [],
      };
      continue;
    }
    if (cur && raw.startsWith(">")) cur.body.push(raw.replace(/^>\s?/, ""));
    else if (cur && !raw.trim()) { cards.push(cur); cur = null; }
  }
  if (cur) cards.push(cur);
  return cards
    .filter((c) => !/^~~/.test(c.q))
    .map((c) => {
      const choiceLine = c.body.findIndex((l) => /^\s*(?:\*\*)?선택지(?:\*\*)?\s*[:：]/.test(l));
      const choices = choiceLine < 0 ? null : parseChoices(c.body.splice(choiceLine, 1)[0], c.id);
      const { a, why, hint } = splitAnswer(c.body);
      const card = { id: c.id, q: plain(c.q), a: plain(a) };
      if (choices) { card.choices = choices.list; card.answerIndex = choices.answerIndex; }
      if (why) card.why = plain(why);
      if (hint) card.hint = plain(hint);
      return card;
    });
}

// 볼트 세션·결정 번호(S294·S1000043-D1 등)는 사이트 독자가 따라갈 수 없으니 걷어 낸다.
// 해시 방식 이름 S256·S384·S512(PKCE·x5t#S256)는 그대로 둔다
const VAULT_CODE = String.raw`(?<![\w#])S(?:\d{3}|\d{7})(?:-[A-Z]\d+)?(?!\w)`;
const KEEP_CODES = new Set(["S256", "S384", "S512"]);
export function dropVaultCodes(text) {
  const keep = (m, out) => (KEEP_CODES.has(m.trim()) ? m : out);
  return text
    .replace(new RegExp(String.raw`결정\s+(${VAULT_CODE})`, "g"), (m, c) => keep(c, "내부 결정"))
    .replace(new RegExp(String.raw`\s?\((${VAULT_CODE})\)`, "g"), (m, c) => keep(c, ""))
    .replace(new RegExp(String.raw`(${VAULT_CODE}) (?=[^\s,.;:)\]}])`, "g"), (m, c) => (KEEP_CODES.has(c) ? m : ""))
    .replace(new RegExp(VAULT_CODE, "g"), (c) => keep(c, /-D\d/.test(c) ? "내부 결정" : "내부 기록"));
}

// 공개 제외 표시 — 옵시디언 `%%…%%` 주석(읽기 보기에 안 보임). 사이트 변환 때만 읽는다. 상세는 파일 머리 주석
export function applyPublicMarks(text, label = "노트") {
  const P = String.raw`[ \t>]*`; // 인용(callout)·들여쓰기 접두
  let out = text
    // 줄 단위 제외 블록: 표시 줄 둘과 그 사이 줄을 통째로
    .replace(new RegExp(String.raw`^${P}%%pages:exclude%%[ \t]*\n[\s\S]*?^${P}%%/pages(?::exclude)?%%[ \t]*(?:\n|$)`, "gm"), "")
    // 줄 끝 표시: 그 줄 통째로(표 행은 마지막 `|` 앞에 둬도 됨 — 옵시디언 표가 열을 더 만들지 않게)
    .replace(/^[^\n]*%%pages:exclude-line%%[ \t]*\|?[ \t]*(?:\n|$)/gm, "")
    // 여러 줄 대체 문장: 표시 줄 사이 내용 줄을 그대로 둔다
    .replace(new RegExp(String.raw`^${P}%%pages:public[ \t]*\n([\s\S]*?)\n${P}%%[ \t]*$`, "gm"), "$1")
    // 줄 안 제외·대체
    .replace(/%%pages:exclude%%[\s\S]*?%%\/pages(?::exclude)?%%/g, "")
    .replace(/%%pages:public ([^\n]*?)%%/g, "$1");
  const left = out.match(/%%(?:\/pages|pages:)[^\n]*/);
  if (left) throw new Error(`${label}: 공개 제외 표시 짝이 안 맞습니다 — ${left[0].slice(0, 60)}`);
  return out;
}

export function buildChapter(md, chapterId, exclude, rename = {}, excludeCards = []) {
  const { body } = splitFrontmatter(md);
  const sections = splitSections(body);
  const head = sections[0].lines.join("\n");
  const title = (head.match(/^# (.+)$/m)?.[1] || chapterId).trim();
  const summary = plain((head.match(/> \[!summary\][^\n]*\n((?:>.*\n?)*)/)?.[1] || "").replace(/^>\s?/gm, " ").replace(/\s+/g, " ").trim());
  const items = [];
  let cards = [];
  for (const s of sections.slice(1)) {
    if (s.title === QUESTION_SECTION) { cards = parseQuestions(s.lines.map(dropVaultCodes), chapterId).filter((c) => !excludeCards.includes(c.id)); continue; }
    if (NOT_ITEM.includes(s.title) || exclude.includes(s.title)) continue;
    const text = dropVaultCodes(s.lines.join("\n")).trim();
    if (!text) continue;
    items.push({ id: `${chapterId}#${s.title}`, title: rename[s.title] || s.title, html: markdownToHtml(text) });
  }
  return { id: chapterId, title, summary, items, cards };
}

// 태그 사이 공백·연속 공백만 다른 html 은 같은 내용으로 본다(변환기 줄바꿈 차이로 업데이트 표시가 뜨지 않게)
export function htmlHash(html) {
  const norm = String(html || "").replace(/>\s+</g, "><").replace(/\s+/g, " ").trim();
  return crypto.createHash("sha256").update(norm).digest("hex");
}

// items 에 updated 를 붙인다(items 를 고침). prevItems = 이전 빌드 장 파일의 items, null 이면 첫 빌드라 붙이지 않는다
export function stampUpdated(items, prevItems, date) {
  if (!prevItems) return items;
  const prev = new Map(prevItems.map((p) => [p.id, p]));
  for (const it of items) {
    const old = prev.get(it.id);
    if (!old || htmlHash(old.html) !== htmlHash(it.html)) it.updated = date;
    else if (old.updated) it.updated = old.updated;
  }
  return items;
}

function readPrevChapter(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")).items || null; } catch { return null; }
}

function localMinute(d = new Date()) {
  const p2 = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

function readDeny(file) {
  if (!file) return [];
  return fs.readFileSync(file, "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
}

export function findDenied(text, words) {
  const lower = text.toLowerCase();
  return words.filter((w) => lower.includes(w.toLowerCase()));
}

// 공개 사이트에 올리면 안 되는 값의 꼴. 회사 맥락 문장은 막지 않고 값만 막는다.
const DOC_IP = /^(127\.|0\.0\.0\.0$|192\.0\.2\.|198\.51\.100\.|203\.0\.113\.)/; // loopback·문서용 예시 대역
// 입구 노트 pages_allow_example_ip: true 인 주제(네트워크 교재)만 — 사설(RFC 1918)·CGNAT·link-local·IETF 예약·벤치마크·멀티캐스트·예약 대역,
// 넷마스크, 공용 DNS resolver, Azure 고정 주소 168.63.129.16. URL 은 예시 호스트(한 단어 placeholder·*.example.internal·host.docker.internal)도 통과
const EXAMPLE_IP = /^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|169\.254\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|192\.0\.0\.|198\.1[89]\.|2(2[4-9]|3\d|4\d|5[0-5])\.|8\.8\.8\.8$|8\.8\.4\.4$|1\.1\.1\.1$|1\.0\.0\.1$|168\.63\.129\.16$)/;
const EXAMPLE_HOST = /^(app|api|svc|alb|backend|host|proxy|web|db|sample-app)$|\.example\.internal$|^host\.docker\.internal$/;
const INTERNAL_HOST = /(^|\.)(internal|local|corp|intra|lan)$|^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./;
// 공개 명세에 실린 예시 값 — OpenID Connect Core 1.0 의 ID token 예시 `sub`
const PUBLIC_EXAMPLE_VALUES = new Set(["248289761001"]);
export const SECRET_PATTERNS = [
  ["개인 키", /-----BEGIN [A-Z ]*PRIVATE KEY-----/g],
  ["AWS access key", /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g],
  ["토큰", /\b(?:ghp|gho|ghs|github_pat|glpat|xox[abps])[-_][A-Za-z0-9_-]{16,}|\bsk-[A-Za-z0-9_-]{20,}/g],
  ["AWS 계정 번호", /(?<![\d.\-:])\d{12}(?![\d.\-:])/g],
  // `§3.1.1.2`·`V3.1.1.2`·`#section-6.1.3.2` 같은 명세 절 번호는 IP 가 아니다
  ["IP", /(?<![\d.§A-Za-z-])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?![\d.])/g, (m, _h, o) => !DOC_IP.test(m) && !(o.exampleIp && EXAMPLE_IP.test(m))],
  ["내부 URL", /https?:\/\/([A-Za-z0-9.-]+)/g, (m, host, o) => host !== "localhost" && !(o.exampleIp && (EXAMPLE_HOST.test(host.toLowerCase()) || EXAMPLE_IP.test(host))) && (!host.includes(".") || INTERNAL_HOST.test(host.toLowerCase()))],
];

export function findSecrets(text, opts = {}) {
  const hits = [];
  for (const [kind, re, keep] of SECRET_PATTERNS) {
    for (const m of text.matchAll(re)) if (!PUBLIC_EXAMPLE_VALUES.has(m[0]) && (!keep || keep(m[0], m[1], opts))) hits.push(`${kind} ${m[0]}`);
  }
  return hits;
}

// 긴 말부터 한 번에 바꾼다 — 바꾼 결과를 다시 바꾸지 않는다
export function applyReplace(text, pairs) {
  const olds = Object.keys(pairs).sort((a, b) => b.length - a.length);
  if (!olds.length) return text;
  const re = new RegExp(olds.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "g");
  return text.replace(re, (m) => pairs[m]);
}

function parseRename(list) {
  const rename = {};
  for (const pair of list) {
    const at = String(pair).indexOf("=");
    if (at > 0) rename[String(pair).slice(0, at).trim()] = String(pair).slice(at + 1).trim();
  }
  return rename;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const entry = args._[0];
  if (!entry) { console.error("입구 노트 경로가 필요합니다"); process.exit(2); }
  const { fm, body: rawBody } = splitFrontmatter(fs.readFileSync(entry, "utf8"));
  const asList = (v) => (Array.isArray(v) ? v : v ? [v] : []);
  const replace = parseRename([...asList(fm.pages_replace), ...(args.replace ? args.replace.split(",") : [])]);
  const body = applyReplace(applyPublicMarks(rawBody, path.basename(entry)), replace);
  const key = args.key || fm.learning_key;
  const slug = args.slug || fm.learning_slug;
  if (!key || !slug) { console.error("learning_key·learning_slug(또는 --key·--slug)가 필요합니다"); process.exit(2); }
  const exclude = [...(Array.isArray(fm.pages_exclude) ? fm.pages_exclude : fm.pages_exclude ? [fm.pages_exclude] : []), ...(args.exclude ? args.exclude.split(",").map((s) => s.trim()) : [])];
  const excludeCards = [...asList(fm.pages_exclude_cards), ...(args["exclude-cards"] ? args["exclude-cards"].split(",").map((x) => x.trim()) : [])];
  const rename = parseRename([...asList(fm.pages_rename), ...(args.rename ? args.rename.split(",") : [])]);
  const toc = parseToc(body, key);
  if (!toc.length) { console.error(`목차에 [[${key}## …]] 줄이 없습니다`); process.exit(2); }

  // 장 노트 찾기: 입구 노트 폴더 아래에서 파일 이름이 <장 ID> 로 시작하는 md
  const root = path.dirname(entry);
  const files = [];
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith(".md") && files.push(path.join(d, e.name))));
  walk(root);
  const chapterIds = new Set(toc.map((c) => c.id));
  setWikiResolver((name) => {
    const id = name.match(new RegExp(`^(${key}\\d{2})\\b`))?.[1];
    return id && chapterIds.has(id) ? `#/t/${slug}/c/${id}` : null;
  });

  const title = args.title || (body.match(/^# (.+)$/m)?.[1] || slug).trim();
  const summary = args.summary || fm.pages_summary || fm.learning_summary || "";
  const index = { id: slug, key, title, summary, chapters: [] };
  const schedule = parseSchedule(body, key, chapterIds);
  if (schedule.length) index.schedule = schedule;
  const bodies = [];
  const missing = [];
  const outDir = path.join(args.out || "topics", slug);
  const buildDate = args.date || localMinute();
  if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(buildDate)) { console.error(`--date 는 YYYY-MM-DD 또는 YYYY-MM-DDTHH:MM 입니다: ${buildDate}`); process.exit(2); }
  for (const c of toc) {
    const file = files.find((f) => path.basename(f).startsWith(c.id + " ") || path.basename(f) === `${c.id}.md`);
    if (!file) { missing.push(c.id); continue; }
    const ch = buildChapter(applyReplace(applyPublicMarks(fs.readFileSync(file, "utf8"), path.basename(file)), replace), c.id, exclude, rename, excludeCards);
    stampUpdated(ch.items, readPrevChapter(path.join(outDir, `${ch.id}.json`)), buildDate);
    index.chapters.push({ id: ch.id, title: ch.title, part: c.part, summary: ch.summary, items: ch.items.map(({ id, title, updated }) => (updated ? { id, title, updated } : { id, title })), cards: ch.cards });
    bodies.push({ id: ch.id, title: ch.title, items: ch.items });
  }

  const outputs = [[path.join(outDir, "index.json"), JSON.stringify(index, null, 1)], ...bodies.map((b) => [path.join(outDir, `${b.id}.json`), JSON.stringify(b)])];
  const denied = [...readDeny(args["deny-file"]), ...Object.keys(replace)];
  const exampleIp = exampleIpEnabled(fm, args);
  const hits = [];
  for (const [file, text] of outputs) {
    for (const w of findDenied(text, denied)) hits.push(`${path.basename(file)}: 금지어 ${w}`);
    for (const s of findSecrets(text, { exampleIp })) hits.push(`${path.basename(file)}: ${s}`);
  }

  const report = {
    slug, key, chapters: index.chapters.length, missing,
    items: index.chapters.reduce((n, c) => n + c.items.length, 0),
    cards: index.chapters.reduce((n, c) => n + c.cards.length, 0),
    noCards: index.chapters.filter((c) => !c.cards.length).map((c) => c.id),
    schedule: schedule.length,
    updated: bodies.reduce((n, b) => n + b.items.filter((it) => it.updated === buildDate).length, 0),
    excluded: exclude, excludedCards: excludeCards, renamed: rename, replaced: replace, denied: hits.length,
  };
  if (hits.length) {
    console.error(`금지어 ${hits.length}건 — 쓰지 않음:\n${hits.slice(0, 30).join("\n")}`);
    console.log(JSON.stringify(report));
    process.exit(1);
  }
  if (missing.length && !args.dryRun) {
    console.error(`장 노트 ${missing.length}개 없음 — 쓰지 않음: ${missing.join(", ")}`);
    console.log(JSON.stringify(report));
    process.exit(1);
  }
  if (!args.dryRun) {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.mkdirSync(outDir, { recursive: true });
    for (const [file, text] of outputs) fs.writeFileSync(file, text + "\n");
    // 주제 목록 갱신(같은 id 는 바꾸고 새 id 는 뒤에)
    const listFile = path.join(args.out || "topics", "topics.json");
    const list = fs.existsSync(listFile) ? JSON.parse(fs.readFileSync(listFile, "utf8")) : { topics: [] };
    const entryRow = { id: slug, key, title, summary, chapters: report.chapters, items: report.items, cards: report.cards };
    const at = list.topics.findIndex((t) => t.id === slug);
    if (at >= 0) list.topics[at] = entryRow; else list.topics.push(entryRow);
    fs.writeFileSync(listFile, JSON.stringify(list, null, 2) + "\n");
  }
  console.log(JSON.stringify(report));
  if (missing.length) process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
