// 앱 아이콘을 만들어요. 화면(index.html)에 있는 캐릭터 그리는 코드를 그대로 가져다 써요.
//   node tools/make-icons.js      (Playwright 필요)
const fs = require("fs"), path = require("path");
const { chromium } = require("playwright");
const root = path.join(__dirname, "..", "..");
const html = fs.readFileSync(path.join(root, "ai-room-viewer/index.html"), "utf8");
const from = html.indexOf("const Sprite = (() => {"), to = html.indexOf("/* ───────── 픽셀 오피스");
const spriteSrc = html.slice(from, to);

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const out = await page.evaluate((src) => {
    const hash = (s) => { let h = 7; for (const c of s) h = (h * 31 + c.codePointAt(0)) >>> 0; return h; };
    const Sprite = new Function("hash", src + "; return Sprite;")(hash);
    // 36x36 칸에 그린 뒤 키워요. 가운데 24x24 칸이 실제로 보이는 부분이에요.
    function art(withBg) {
      const c = document.createElement("canvas"); c.width = 36; c.height = 36;
      const x = c.getContext("2d"), R = (a, b, w, h, col) => { x.fillStyle = col; x.fillRect(a, b, w, h); };
      if (withBg) R(0, 0, 36, 36, "#3b3566");
      [[8, 10], [27, 15], [9, 17], [13, 8]].forEach(([a, b]) => R(a, b, 1, 1, "#cfd0ff"));
      R(24, 9, 3, 3, "#f4f1d0"); R(26, 9, 1, 1, "#3b3566");                  // 달
      R(10, 15, 16, 12, "#7b6fae"); R(11, 14, 14, 1, "#7b6fae");            // 의자
      Sprite.draw(x, "vooy", 9, 6, "open");                                  // 곰
      R(14, 22, 8, 5, "#8d93a3"); R(15, 23, 6, 4, "#cfd3dc"); R(17, 24, 2, 1, "#35c9d6"); // 노트북
      R(11, 25, 2, 2, "#f4e3c8"); R(23, 25, 2, 2, "#f4e3c8");                // 손
      R(0, 27, 36, 1, "#f4d3a3"); R(0, 28, 36, 1, "#e9bd86"); R(0, 29, 36, 1, "#b98552"); R(0, 30, 36, 6, "#d6a470"); // 책상
      R(7, 24, 3, 3, "#fff8ee"); R(10, 25, 1, 1, "#fff8ee"); R(8, 21, 1, 2, "rgba(255,255,255,.8)"); // 머그컵
      return c;
    }
    function scale(src, sx, sy, sw, sh, size) {
      const c = document.createElement("canvas"); c.width = c.height = size;
      const x = c.getContext("2d"); x.imageSmoothingEnabled = false;
      x.drawImage(src, sx, sy, sw, sh, 0, 0, size, size);
      return c.toDataURL("image/png").split(",")[1];
    }
    return {
      fg: scale(art(false), 0, 0, 36, 36, 432),          // 안드로이드 적응형 아이콘 앞면
      legacy: scale(art(true), 6, 6, 24, 24, 192),       // 옛 안드로이드·웹용
      web192: scale(art(true), 4, 5, 28, 28, 192),
      web512: scale(art(true), 4, 5, 28, 28, 512),
    };
  }, spriteSrc);
  const w = (rel, b64) => fs.writeFileSync(path.join(root, rel), Buffer.from(b64, "base64"));
  w("ai-office-android/res/mipmap-xxxhdpi/ic_launcher_fg.png", out.fg);
  w("ai-office-android/res/mipmap-xxxhdpi/ic_launcher.png", out.legacy);
  w("ai-room-viewer/icon-192.png", out.web192);
  w("ai-room-viewer/icon-512.png", out.web512);
  await browser.close();
  console.log("아이콘을 만들었어요");
})();
