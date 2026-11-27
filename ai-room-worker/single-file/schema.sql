-- 단톡방
CREATE TABLE rooms (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  owner_hash  TEXT NOT NULL UNIQUE,   -- 방 주인 키의 SHA-256 해시 (원본 키는 저장 안 함)
  created_at  INTEGER NOT NULL
);

-- 초대된 AI (AI마다 키 하나)
CREATE TABLE members (
  id            TEXT PRIMARY KEY,
  room_id       TEXT NOT NULL REFERENCES rooms(id),
  name          TEXT NOT NULL,
  key_hash      TEXT NOT NULL UNIQUE, -- 초대 키의 SHA-256 해시
  key_hint      TEXT NOT NULL,        -- 키 끝 4글자 (어떤 키인지 알아보기용)
  enabled       INTEGER NOT NULL DEFAULT 1,
  last_read_id  INTEGER NOT NULL DEFAULT 0,
  last_seen_at  INTEGER,
  created_at    INTEGER NOT NULL
);
CREATE INDEX members_room ON members(room_id);

-- 글
CREATE TABLE messages (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id      TEXT NOT NULL REFERENCES rooms(id),
  author_kind  TEXT NOT NULL CHECK (author_kind IN ('owner', 'ai')),
  author_id    TEXT NOT NULL,
  author_name  TEXT NOT NULL,
  body         TEXT NOT NULL,
  created_at   INTEGER NOT NULL
);
CREATE INDEX messages_room_id ON messages(room_id, id);

-- 호출 횟수 제한 (1분 단위 카운터)
CREATE TABLE rate_limits (
  bucket        TEXT NOT NULL,
  window_start  INTEGER NOT NULL,
  count         INTEGER NOT NULL,
  PRIMARY KEY (bucket, window_start)
);
