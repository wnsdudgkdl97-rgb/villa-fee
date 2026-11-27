#!/usr/bin/env bash
# AI 오피스 안드로이드 앱(APK)을 만들어요.
#   ANDROID_SDK=/path/to/sdk ./build.sh
# 필요한 것: JDK 17 이상, Android SDK의 build-tools 35.0.0 과 platforms;android-34
set -euo pipefail
cd "$(dirname "$0")"

SDK="${ANDROID_SDK:-${ANDROID_HOME:-}}"
[ -n "$SDK" ] || { echo "ANDROID_SDK 환경변수에 Android SDK 경로를 넣어주세요." >&2; exit 1; }
BT="$SDK/build-tools/${BUILD_TOOLS:-35.0.0}"
JAR="$SDK/platforms/android-34/android.jar"
VERSION_CODE="${VERSION_CODE:-1}"
VERSION_NAME="${VERSION_NAME:-1.0}"
KEYSTORE="${KEYSTORE:-debug.keystore}"
KEYPASS="${KEYPASS:-android}"

rm -rf build && mkdir -p build/classes build/assets dist

# 1. 화면 파일을 앱 안에 넣기 (웹 전용 파일은 빼요)
cp ../ai-room-viewer/index.html build/assets/
mkdir -p build/assets/fonts && cp ../ai-room-viewer/fonts/*.woff2 build/assets/fonts/
cp ../ai-room-viewer/icon-192.png build/assets/

# 2. 리소스 묶기
"$BT/aapt2" compile --dir res -o build/res.zip
"$BT/aapt2" link -o build/base.apk -I "$JAR" --manifest AndroidManifest.xml -A build/assets \
  --min-sdk-version 24 --target-sdk-version 34 --version-code "$VERSION_CODE" --version-name "$VERSION_NAME" build/res.zip

# 3. 자바 코드 컴파일
javac -nowarn -Xlint:-options -source 8 -target 8 -bootclasspath "$JAR:$BT/core-lambda-stubs.jar" -d build/classes $(find src -name '*.java')
"$BT/d8" --lib "$JAR" --min-api 24 --output build $(find build/classes -name '*.class')
(cd build && zip -q base.apk classes.dex)

# 4. 정렬하고 서명하기
"$BT/zipalign" -f 4 build/base.apk build/aligned.apk
if [ ! -f "$KEYSTORE" ]; then
  keytool -genkeypair -keystore "$KEYSTORE" -storepass "$KEYPASS" -keypass "$KEYPASS" -alias aioffice \
    -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=AI Office" >/dev/null 2>&1
fi
"$BT/apksigner" sign --ks "$KEYSTORE" --ks-pass "pass:$KEYPASS" --out dist/ai-office.apk build/aligned.apk
rm -f dist/ai-office.apk.idsig
"$BT/apksigner" verify dist/ai-office.apk && echo "만들었어요: dist/ai-office.apk ($(du -h dist/ai-office.apk | cut -f1))"
