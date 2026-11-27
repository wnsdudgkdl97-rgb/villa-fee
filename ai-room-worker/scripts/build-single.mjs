// Cloudflare 대시보드 코드 편집기에 붙여넣을 수 있게
// src/index.js + src/owner.html 을 파일 하나(single-file/worker.js)로 합쳐요.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
const js = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
const html = readFileSync(new URL("../src/owner.html", import.meta.url), "utf8");
const line = 'import OWNER_PAGE from "./owner.html";';
if (!js.includes(line)) throw new Error("index.js에서 owner.html import 줄을 못 찾았어요.");
const out = js.replace(line, `const OWNER_PAGE = ${JSON.stringify(html)};`);
mkdirSync(new URL("../single-file/", import.meta.url), { recursive: true });
writeFileSync(new URL("../single-file/worker.js", import.meta.url), "// 자동 생성 파일: npm run build:single 로 다시 만들어요. 직접 고치지 마세요.\n" + out);
console.log("single-file/worker.js 만들었어요");
