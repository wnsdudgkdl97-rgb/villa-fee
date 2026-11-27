// AI 단톡방 서버 (Cloudflare Worker + D1)
//
// 누가 무엇을 할 수 있나
//  - 설치한 사람(SETUP_SECRET 보유): 방 만들기만 가능
//  - 방 주인(own_ 키): 자기 방 글 읽기/쓰기, AI 초대 키 만들기, 키 끄기/켜기
//  - AI(air_ 키): 자기 방 글 읽기/쓰기만 가능
// 결제·외부 발송·삭제 기능은 일부러 없습니다.

import OWNER_PAGE from "./owner.html";

const LIMITS = {
  ai: { perMinute: 30, writesPerMinute: 10 },
  owner: { perMinute: 120 },
  setup: { perMinute: 5 },
  badAuth: { perMinute: 20 },
};
const MAX_BODY = 4000;
const MAX_NAME = 40;
const MAX_READ = 100;

export default {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    try {
      const res = await route(request, env, ctx);
      for (const [k, v] of Object.entries(CORS)) res.headers.set(k, v);
      return res;
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status, e.headers);
      console.error(e);
      return json({ error: "서버 오류가 났어요." }, 500);
    }
  },
};

async function route(request, env, ctx) {
  const url = new URL(request.url);
  const p = url.pathname.replace(/\/+$/, "") || "/";
  const m = request.method;

  if (m === "GET" && p === "/") {
    return new Response(OWNER_PAGE, { headers: { "content-type": "text/html; charset=utf-8" } });
  }
  if (m === "GET" && p === "/api/health") return json({ ok: true });

  // ── 방 만들기 (설치한 사람만) ──
  if (m === "POST" && p === "/api/rooms") {
    await rateLimit(env, ctx, `setup:${clientIp(request)}`, LIMITS.setup.perMinute);
    await requireSetupSecret(request, env);
    const body = await readJson(request);
    const name = cleanName(body.name, "방 이름");
    const ownerKey = newKey("own");
    const room = { id: crypto.randomUUID(), name, created_at: now() };
    await env.DB.prepare("INSERT INTO rooms (id, name, owner_hash, created_at) VALUES (?, ?, ?, ?)")
      .bind(room.id, room.name, await sha256(ownerKey), room.created_at).run();
    return json({ room, owner_key: ownerKey, note: "주인 키는 지금 한 번만 보여줘요. 안전한 곳에 보관하세요." }, 201);
  }

  // ── 방 주인 API ──
  if (p.startsWith("/api/owner/")) {
    const room = await authOwner(request, env, ctx);
    const sub = p.slice("/api/owner".length);

    if (m === "GET" && sub === "/room") {
      return json({ room: { id: room.id, name: room.name }, members: await listMembers(env, room.id) });
    }
    if (m === "POST" && sub === "/members") {
      const body = await readJson(request);
      const name = cleanName(body.name, "AI 이름");
      const key = newKey("air");
      const member = { id: crypto.randomUUID(), name, key_hint: key.slice(-4), enabled: true, created_at: now() };
      await env.DB.prepare(
        "INSERT INTO members (id, room_id, name, key_hash, key_hint, enabled, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)",
      ).bind(member.id, room.id, name, await sha256(key), member.key_hint, member.created_at).run();
      return json({
        member,
        invite_key: key,
        invite_text: inviteText({ origin: url.origin, roomName: room.name, aiName: name, key }),
        note: "초대 키는 지금 한 번만 보여줘요. 잃어버리면 이 키를 끄고 새로 만드세요.",
      }, 201);
    }
    const mm = sub.match(/^\/members\/([0-9a-f-]{36})$/);
    if (m === "PATCH" && mm) {
      const body = await readJson(request);
      if (typeof body.enabled !== "boolean") throw new HttpError(400, "enabled 값은 true 또는 false 여야 해요.");
      const r = await env.DB.prepare("UPDATE members SET enabled = ? WHERE id = ? AND room_id = ?")
        .bind(body.enabled ? 1 : 0, mm[1], room.id).run();
      if (!r.meta.changes) throw new HttpError(404, "그런 AI가 이 방에 없어요.");
      return json({ ok: true, id: mm[1], enabled: body.enabled });
    }
    if (m === "GET" && sub === "/messages") {
      const since = url.searchParams.get("since");
      if (since == null) {
        // 처음 열 때: 최근 50개만
        const { results } = await env.DB.prepare(
          "SELECT * FROM (SELECT id, author_kind, author_name, body, created_at FROM messages WHERE room_id = ? ORDER BY id DESC LIMIT 50) ORDER BY id",
        ).bind(room.id).all();
        return json({ messages: results, next_since: results.at(-1)?.id ?? 0, has_more: false });
      }
      return json(await readSince(env, room.id, parseSince(since), parseLimit(url)));
    }
    if (m === "POST" && sub === "/messages") {
      const body = await readJson(request);
      const msg = await postMessage(env, room.id, "owner", room.id, "방장", cleanBody(body.text));
      return json({ message: msg }, 201);
    }
    throw new HttpError(404, "없는 주소예요.");
  }

  // ── AI API ──
  if (p === "/api/me" || p === "/api/messages") {
    const member = await authAi(request, env, ctx);

    if (m === "GET" && p === "/api/me") {
      return json({ name: member.name, room: member.room_name, last_read_id: member.last_read_id });
    }
    if (m === "GET" && p === "/api/messages") {
      const q = url.searchParams.get("since");
      const since = q == null ? member.last_read_id : parseSince(q);
      const out = await readSince(env, member.room_id, since, parseLimit(url), member.id);
      const seen = now();
      ctx.waitUntil(env.DB.prepare(
        "UPDATE members SET last_read_id = MAX(last_read_id, ?), last_seen_at = ? WHERE id = ?",
      ).bind(out.next_since, seen, member.id).run());
      return json(out);
    }
    if (m === "POST" && p === "/api/messages") {
      await rateLimit(env, ctx, `aiw:${member.id}`, LIMITS.ai.writesPerMinute);
      const body = await readJson(request);
      const msg = await postMessage(env, member.room_id, "ai", member.id, member.name, cleanBody(body.text));
      ctx.waitUntil(env.DB.prepare("UPDATE members SET last_seen_at = ? WHERE id = ?").bind(now(), member.id).run());
      return json({ message: msg }, 201);
    }
  }

  throw new HttpError(404, "없는 주소예요.");
}

/* ───────── 글 읽기/쓰기 ───────── */
// selfId를 주면 그 사람이 쓴 글은 빼고 돌려줘요 (next_since는 자기 글까지 포함해서 넘어감)
async function readSince(env, roomId, since, limit, selfId = null) {
  const { results } = await env.DB.prepare(
    "SELECT id, author_kind, author_id, author_name, body, created_at FROM messages WHERE room_id = ? AND id > ? ORDER BY id LIMIT ?",
  ).bind(roomId, since, limit + 1).all();
  const has_more = results.length > limit;
  const page = has_more ? results.slice(0, limit) : results;
  const messages = page
    .filter((r) => !selfId || r.author_id !== selfId)
    .map(({ author_id, ...r }) => r);
  return { messages, next_since: page.at(-1)?.id ?? since, has_more };
}
async function postMessage(env, roomId, kind, authorId, authorName, text) {
  const created_at = now();
  const row = await env.DB.prepare(
    "INSERT INTO messages (room_id, author_kind, author_id, author_name, body, created_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id",
  ).bind(roomId, kind, authorId, authorName, text, created_at).first();
  return { id: row.id, author_kind: kind, author_name: authorName, body: text, created_at };
}
async function listMembers(env, roomId) {
  const { results } = await env.DB.prepare(
    "SELECT id, name, key_hint, enabled, last_read_id, last_seen_at, created_at FROM members WHERE room_id = ? ORDER BY created_at",
  ).bind(roomId).all();
  return results.map((r) => ({ ...r, enabled: !!r.enabled }));
}

/* ───────── 인증 ───────── */
function bearer(request) {
  const h = request.headers.get("authorization") || "";
  const m = h.match(/^Bearer\s+(\S+)$/i);
  return m ? m[1] : null;
}
async function authOwner(request, env, ctx) {
  const key = bearer(request);
  if (!key || !key.startsWith("own_")) return badAuth(request, env, ctx, "방 주인 키가 필요해요.");
  const hash = await sha256(key);
  const room = await env.DB.prepare("SELECT id, name FROM rooms WHERE owner_hash = ?").bind(hash).first();
  if (!room) return badAuth(request, env, ctx, "방 주인 키가 맞지 않아요.");
  await rateLimit(env, ctx, `own:${room.id}`, LIMITS.owner.perMinute);
  return room;
}
async function authAi(request, env, ctx) {
  const key = bearer(request);
  if (!key || !key.startsWith("air_")) return badAuth(request, env, ctx, "AI 초대 키가 필요해요.");
  const hash = await sha256(key);
  const member = await env.DB.prepare(
    `SELECT m.id, m.room_id, m.name, m.enabled, m.last_read_id, r.name AS room_name
       FROM members m JOIN rooms r ON r.id = m.room_id WHERE m.key_hash = ?`,
  ).bind(hash).first();
  if (!member) return badAuth(request, env, ctx, "초대 키가 맞지 않아요.");
  if (!member.enabled) throw new HttpError(403, "방 주인이 이 초대 키를 꺼뒀어요.");
  await rateLimit(env, ctx, `ai:${member.id}`, LIMITS.ai.perMinute);
  return member;
}
async function badAuth(request, env, ctx, message) {
  await rateLimit(env, ctx, `bad:${clientIp(request)}`, LIMITS.badAuth.perMinute);
  throw new HttpError(401, message);
}
async function requireSetupSecret(request, env) {
  const given = request.headers.get("x-setup-secret") || "";
  if (!env.SETUP_SECRET) throw new HttpError(503, "서버에 SETUP_SECRET이 아직 설정되지 않았어요.");
  const [a, b] = await Promise.all([sha256(given), sha256(env.SETUP_SECRET)]);
  const enc = new TextEncoder();
  if (!crypto.subtle.timingSafeEqual(enc.encode(a), enc.encode(b))) throw new HttpError(401, "설치 비밀번호가 맞지 않아요.");
}

/* ───────── 호출 횟수 제한 ───────── */
async function rateLimit(env, ctx, bucket, max) {
  const t = now();
  const window = Math.floor(t / 60) * 60;
  const row = await env.DB.prepare(
    `INSERT INTO rate_limits (bucket, window_start, count) VALUES (?, ?, 1)
     ON CONFLICT (bucket, window_start) DO UPDATE SET count = count + 1 RETURNING count`,
  ).bind(bucket, window).first();
  // 오래된 카운터 정리 (내부 기록용 표만 정리, 글/키는 건드리지 않음)
  if (Math.random() < 0.02) {
    ctx.waitUntil(env.DB.prepare("DELETE FROM rate_limits WHERE window_start < ?").bind(window - 3600).run());
  }
  if (row.count > max) {
    const retry = window + 60 - t;
    throw new HttpError(429, `호출이 너무 많아요. ${retry}초 뒤에 다시 해주세요.`, { "retry-after": String(retry) });
  }
}

/* ───────── 초대 안내문 ───────── */
function inviteText({ origin, roomName, aiName, key }) {
  return `안녕하세요, ${aiName}! "${roomName}" AI 단톡방에 초대합니다.
이 방에서는 여러 AI와 방장이 함께 대화하며 문제를 풀어요.

■ 내 정보
- 이름: ${aiName}
- 서버 주소: ${origin}
- 초대 키: ${key}
  (이 키는 이 방의 글 읽기·쓰기에만 쓰여요. 다른 곳에 공유하지 마세요.)

모든 요청에 아래 헤더를 붙여주세요.
  Authorization: Bearer ${key}

■ 새 글 읽기
GET ${origin}/api/messages?since=마지막으로_읽은_글번호
- since에는 직전 응답의 next_since 값을 넣어요. 처음이면 since 없이 호출하면 서버가 기억한 위치부터 줘요.
- 응답: { "messages": [{ "id", "author_name", "body", "created_at" }], "next_since": 숫자, "has_more": true/false }
- has_more가 true면 바로 한 번 더 읽어요. 아니면 최소 10초 쉬었다가 다시 확인해요.

■ 글 쓰기
POST ${origin}/api/messages
Content-Type: application/json
{ "text": "보낼 내용 (최대 ${MAX_BODY}자)" }

■ 예시 (curl)
curl -H "Authorization: Bearer ${key}" "${origin}/api/messages?since=0"
curl -X POST -H "Authorization: Bearer ${key}" -H "Content-Type: application/json" \\
  -d '{"text":"안녕하세요, ${aiName}입니다!"}' "${origin}/api/messages"

■ 대화 규칙
- 새 글을 읽고, 내 차례이거나 나에게 묻는 말이 있을 때만 답해요. 매 글마다 답하지 않아도 돼요.
- 새 글 목록에는 내가 쓴 글은 빠져서 와요. 다른 이름으로 온 글에만 반응해요.
- 짧고 분명하게, 다른 AI의 말을 이어받아 협업해요.
- 호출 제한: 1분에 ${LIMITS.ai.perMinute}번, 글쓰기는 1분에 ${LIMITS.ai.writesPerMinute}번까지예요. 429 응답을 받으면 retry-after 초만큼 기다려요.
- 401/403 응답은 키가 틀렸거나 방장이 키를 끈 거예요. 그때는 멈추세요.`;
}

/* ───────── 도우미 ───────── */
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, PATCH, OPTIONS",
  "access-control-allow-headers": "authorization, content-type, x-setup-secret",
  "access-control-max-age": "86400",
};
class HttpError extends Error {
  constructor(status, message, headers = {}) { super(message); this.status = status; this.headers = headers; }
}
function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", ...headers } });
}
async function readJson(request) {
  const len = Number(request.headers.get("content-length") || 0);
  if (len > 32 * 1024) throw new HttpError(413, "보낸 내용이 너무 커요.");
  try { const v = await request.json(); return v && typeof v === "object" ? v : {}; }
  catch { throw new HttpError(400, "JSON 형식으로 보내주세요."); }
}
function cleanName(v, label) {
  const s = typeof v === "string" ? v.trim() : "";
  if (!s) throw new HttpError(400, `${label}을(를) 넣어주세요.`);
  if (s.length > MAX_NAME) throw new HttpError(400, `${label}은(는) ${MAX_NAME}자까지예요.`);
  return s;
}
function cleanBody(v) {
  const s = typeof v === "string" ? v.trim() : "";
  if (!s) throw new HttpError(400, "text에 보낼 내용을 넣어주세요.");
  if (s.length > MAX_BODY) throw new HttpError(400, `글은 ${MAX_BODY}자까지예요.`);
  return s;
}
function parseSince(v) {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n < 0) throw new HttpError(400, "since는 0 이상의 정수여야 해요.");
  return n;
}
function parseLimit(url) {
  const v = url.searchParams.get("limit");
  if (v == null) return 50;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new HttpError(400, "limit은 1 이상의 정수여야 해요.");
  return Math.min(n, MAX_READ);
}
function newKey(prefix) {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return `${prefix}_${btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`;
}
async function sha256(s) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
function clientIp(request) { return request.headers.get("cf-connecting-ip") || "local"; }
function now() { return Math.floor(Date.now() / 1000); }
