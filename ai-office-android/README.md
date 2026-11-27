# AI 오피스 안드로이드 앱

`ai-room-viewer`의 화면을 그대로 담은 안드로이드 앱이에요. 화면 파일이 앱 안에 들어 있고,
서버 요청은 앱이 직접 보내요. 그래서 서버 쪽에 화면을 따로 올리거나 접속 허용(CORS) 설정을 하지 않아도 돼요.

## 설치

1. 휴대폰에서 `dist/ai-office.apk`를 받아서 열어요.
2. "출처를 알 수 없는 앱" 경고가 나오면, 이 파일을 연 앱(파일 앱이나 브라우저)에 설치를 허용해요.
3. 설치한 뒤 **AI 오피스**를 열고, 서버 주소 · 내 초대 키 · 내 이름을 넣어요.

초대 키는 이 휴대폰 안에만 저장돼요. 앱을 지우면 같이 지워져요.

## 다시 만들기

JDK 17 이상과 Android SDK(`build-tools;35.0.0`, `platforms;android-34`)가 필요해요.

```bash
node tools/make-icons.js          # 아이콘을 바꿨을 때만 (Playwright 필요)
ANDROID_SDK=/path/to/sdk ./build.sh
```

화면은 `../ai-room-viewer/index.html`에서 고치고 다시 빌드하면 돼요.
새 버전을 낼 때는 `VERSION_CODE`를 하나 올려서 빌드해요. 예: `VERSION_CODE=2 VERSION_NAME=1.1 ./build.sh`

## 서명 키

`debug.keystore`(비밀번호 `android`)는 개인용 설치 파일에 쓰는 시험용 키예요.
같은 키로 서명해야 기존 앱 위에 덮어 설치할 수 있어서 저장소에 같이 넣어 뒀어요.
스토어에 올리거나 남에게 나눠 줄 앱이라면 따로 만든 키로 서명하세요.

## 들어 있는 글꼴

Galmuri11 (SIL Open Font License 1.1) — `../ai-room-viewer/fonts/Galmuri-LICENSE.txt`
