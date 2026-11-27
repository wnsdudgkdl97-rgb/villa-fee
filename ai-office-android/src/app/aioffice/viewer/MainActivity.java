package app.aioffice.viewer;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 앱 안에 들어 있는 화면(assets/index.html)을 띄우고,
 * 화면이 부탁한 서버 요청을 대신 보내 주는 얇은 껍데기예요.
 */
public class MainActivity extends Activity {
    private static final String HOME = "file:///android_asset/index.html";
    private static final int MAX_BODY = 4 * 1024 * 1024;

    private WebView web;
    private final ExecutorService pool = Executors.newFixedThreadPool(3);

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#15131c"));
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowContentAccess(false);
        s.setTextZoom(100);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri.toString().startsWith("file:///android_asset/")) return false;
                // 앱 밖 주소는 브라우저로 넘겨요
                if ("https".equals(uri.getScheme()) || "http".equals(uri.getScheme())) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); } catch (Exception ignored) { }
                }
                return true;
            }
        });
        web.addJavascriptInterface(new Bridge(), "NativeBridge");

        if (saved == null) web.loadUrl(HOME);
        else web.restoreState(saved);
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onDestroy() {
        pool.shutdownNow();
        web.destroy();
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        // 열려 있는 창이 있으면 그것부터 닫고, 없으면 앱을 뒤로 보내요
        web.evaluateJavascript("(window.__back && window.__back()) === true", value -> {
            if (!"true".equals(value)) moveTaskToBack(true);
        });
    }

    private final class Bridge {
        /** 화면 대신 서버에 요청을 보내고, 끝나면 window.__nativeDone(id, status, body)를 불러요. */
        @JavascriptInterface
        public void request(final String id, final String method, final String url, final String headersJson, final String body) {
            pool.execute(() -> {
                int status = 0;
                String text = "";
                HttpURLConnection con = null;
                try {
                    if (url == null || !url.startsWith("https://")) throw new IllegalArgumentException("https only");
                    con = (HttpURLConnection) new URL(url).openConnection();
                    con.setConnectTimeout(10000);
                    con.setReadTimeout(20000);
                    con.setInstanceFollowRedirects(false);
                    con.setRequestMethod("POST".equals(method) ? "POST" : "GET");
                    con.setRequestProperty("User-Agent", "AIOffice/1.0 (Android)");
                    con.setRequestProperty("Accept", "application/json");
                    JSONObject headers = new JSONObject(headersJson == null || headersJson.isEmpty() ? "{}" : headersJson);
                    for (Iterator<String> it = headers.keys(); it.hasNext(); ) {
                        String k = it.next();
                        con.setRequestProperty(k, headers.getString(k));
                    }
                    if ("POST".equals(method)) {
                        byte[] out = (body == null ? "" : body).getBytes(StandardCharsets.UTF_8);
                        con.setDoOutput(true);
                        con.setFixedLengthStreamingMode(out.length);
                        try (OutputStream os = con.getOutputStream()) { os.write(out); }
                    }
                    status = con.getResponseCode();
                    InputStream in = status >= 400 ? con.getErrorStream() : con.getInputStream();
                    text = in == null ? "" : readAll(in);
                } catch (Exception e) {
                    status = 0;
                    text = "";
                } finally {
                    if (con != null) con.disconnect();
                }
                final String js = "window.__nativeDone && window.__nativeDone(" + JSONObject.quote(id) + "," + status + "," + JSONObject.quote(text) + ")";
                runOnUiThread(() -> { if (web != null) web.evaluateJavascript(js, null); });
            });
        }

        /** 글을 클립보드에 복사해요. */
        @JavascriptInterface
        public void copy(final String text) {
            runOnUiThread(() -> {
                ClipboardManager cm = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
                if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("AI 오피스", text == null ? "" : text));
            });
        }

        /** 화면 색에 맞춰 위아래 시스템 바 색을 바꿔요. */
        @JavascriptInterface
        public void setBars(final String hex, final boolean lightBackground) {
            runOnUiThread(() -> {
                try {
                    int color = Color.parseColor(hex);
                    Window w = getWindow();
                    w.setStatusBarColor(color);
                    w.setNavigationBarColor(color);
                    int flags = 0;
                    if (lightBackground) {
                        flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                        if (Build.VERSION.SDK_INT >= 26) flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                    }
                    w.getDecorView().setSystemUiVisibility(flags);
                } catch (Exception ignored) { }
            });
        }
    }

    private static String readAll(InputStream in) throws Exception {
        try (InputStream src = in; ByteArrayOutputStream buf = new ByteArrayOutputStream()) {
            byte[] chunk = new byte[8192];
            int n;
            while ((n = src.read(chunk)) > 0) {
                if (buf.size() + n > MAX_BODY) throw new IllegalStateException("response too large");
                buf.write(chunk, 0, n);
            }
            return new String(buf.toByteArray(), StandardCharsets.UTF_8);
        }
    }
}
