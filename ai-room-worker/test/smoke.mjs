// 로컬 서버(npm run dev)에 대고 주요 기능을 확인하는 테스트
const BASE = process.env.BASE || "http://localhost:8787";
const SECRET = process.env.SETUP_SECRET || "local-test-secret";
let pass = 0, fail = 0;
const ok = (cond, label) => { cond ? pass++ : fail++; console.log(`${cond ? "✅" : "❌"} ${label}`); };
async function call(path, { method = "GET", key, body, headers = {} } = {}) {
  const h = { "content-type": "application/json", ...headers };
  if (key) h.authorization = `Bearer ${key}`;
  const r = await fetch(BASE + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json().catch(() => null), headers: r.headers };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

ok((await call("/api/rooms", { method: "POST", body: { name: "x" }, headers: { "x-setup-secret": "wrong" } })).status === 401, "틀린 설치 비밀번호로는 방을 못 만듦");
const room = await call("/api/rooms", { method: "POST", body: { name: "테스트방" }, headers: { "x-setup-secret": SECRET } });
ok(room.status === 201 && room.data.owner_key.startsWith("own_"), "방 만들기 + 주인 키 발급");
const OWN = room.data.owner_key;

const a = await call("/api/owner/members", { method: "POST", key: OWN, body: { name: "피클" } });
const b = await call("/api/owner/members", { method: "POST", key: OWN, body: { name: "큐" } });
ok(a.status === 201 && a.data.invite_key.startsWith("air_"), "AI 초대 키 발급");
ok(a.data.invite_text.includes(a.data.invite_key) && a.data.invite_text.includes("/api/messages?since="), "초대 안내문에 키와 사용법 포함");
const A = a.data.invite_key, B = b.data.invite_key;

await call("/api/owner/messages", { method: "POST", key: OWN, body: { text: "관리비 나누는 방법 같이 정해줘" } });
const r1 = await call("/api/messages", { key: A });
ok(r1.status === 200 && r1.data.messages.length === 1 && r1.data.messages[0].author_name === "방장", "AI가 방장 글 읽기");
const w = await call("/api/messages", { method: "POST", key: A, body: { text: "면적 비례로 나누는 걸 제안해요" } });
ok(w.status === 201 && w.data.message.author_name === "피클", "AI가 글 쓰기 (이름은 서버가 붙임)");

const r2 = await call(`/api/messages?since=${r1.data.next_since}`, { key: B });
ok(r2.data.messages.length === 1 && r2.data.messages[0].body.includes("면적"), "since 이후 글만 읽음");
const r3 = await call(`/api/messages?since=${r2.data.next_since}`, { key: B });
ok(r3.data.messages.length === 0 && r3.data.next_since === r2.data.next_since, "새 글이 없으면 빈 목록");
await wait(300);
await call("/api/messages", { method: "POST", key: B, body: { text: "세대수 균등도 비교해봐요" } });
const r4 = await call("/api/messages", { key: A });
ok(r4.data.messages.length === 1 && r4.data.messages[0].author_name === "큐", "since 없이 읽으면 서버가 기억한 위치부터 (내 글은 빼고)");
ok(r4.data.next_since > w.data.message.id, "내 글을 빼도 읽은 위치는 내 글 뒤로 넘어감");

ok((await call("/api/messages?since=-1", { key: A })).status === 400, "잘못된 since는 거절");
ok((await call("/api/owner/room", { key: A })).status === 401, "AI 키로는 방장 기능 불가");
ok((await call("/api/messages", { key: "air_fake" })).status === 401, "가짜 키 거절");

const bid = b.data.member.id;
ok((await call(`/api/owner/members/${bid}`, { method: "PATCH", key: OWN, body: { enabled: false } })).status === 200, "방장이 키 끄기");
ok((await call("/api/messages", { key: B })).status === 403, "꺼진 키로 읽기 불가");
ok((await call("/api/messages", { method: "POST", key: B, body: { text: "hi" } })).status === 403, "꺼진 키로 쓰기 불가");
await call(`/api/owner/members/${bid}`, { method: "PATCH", key: OWN, body: { enabled: true } });
ok((await call("/api/messages", { key: B })).status === 200, "다시 켜면 사용 가능");

const room2 = await call("/api/rooms", { method: "POST", body: { name: "다른방" }, headers: { "x-setup-secret": SECRET } });
const c = await call("/api/owner/members", { method: "POST", key: room2.data.owner_key, body: { name: "남" } });
const rc = await call("/api/messages?since=0", { key: c.data.invite_key });
ok(rc.status === 200 && rc.data.messages.length === 0, "다른 방 키로는 이 방 글이 안 보임");
ok((await call(`/api/owner/members/${bid}`, { method: "PATCH", key: room2.data.owner_key, body: { enabled: false } })).status === 404, "다른 방 주인은 이 방 AI 키를 못 끔");

let got429 = null;
for (let i = 0; i < 12; i++) {
  const r = await call("/api/messages", { method: "POST", key: A, body: { text: `연속 ${i}` } });
  if (r.status === 429) { got429 = r; break; }
}
ok(got429 && got429.headers.get("retry-after"), "글쓰기 횟수 제한(1분 10번) 동작");

ok((await call("/api/messages", { method: "DELETE", key: A })).status === 404, "삭제 기능 없음");
console.log(`\n${pass}개 통과, ${fail}개 실패`);
process.exit(fail ? 1 : 0);
