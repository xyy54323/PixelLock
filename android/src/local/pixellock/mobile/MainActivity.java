package local.pixellock.mobile;

import android.app.Activity;
import android.content.Intent;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;
import android.window.OnBackInvokedDispatcher;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** The WebView is only an editor for packaged resources. API calls run natively. */
public final class MainActivity extends Activity {
    private static final String ORIGIN = "https://appassets.androidplatform.net";
    private static final String HOME = ORIGIN + "/mobile/index.html";
    private static final String CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
            + "img-src 'self' blob: data:; worker-src 'self' blob:; frame-src 'none'; "
            + "frame-ancestors 'none'; base-uri 'none'; form-action 'none'; connect-src 'none'";
    private static final int PICK = 1, SAVE = 2, CHUNK = 128 * 1024;
    private static final int MAX_PNG = 32 * 1024 * 1024;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private WebView editor;
    private ApiClient api;
    private ValueCallback<Uri[]> chooser;
    private String generating, pendingSave, saveName;
    private volatile boolean stopped, canceled;
    private boolean privatePanel, paused = true;
    // These fields belong to the I/O thread. No entire PNG crosses the bridge at once.
    private File draft;
    private int encodedLength;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        api = new ApiClient(this);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(0xff15171b);
        editor = new WebView(this);
        editor.setBackgroundColor(0xff15171b);
        editor.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        editor.setSaveEnabled(false);
        editor.setVerticalScrollBarEnabled(false);
        editor.setHorizontalScrollBarEnabled(false);
        editor.setOverScrollMode(View.OVER_SCROLL_NEVER);
        root.addView(editor);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((view, insets) -> {
                android.graphics.Insets safe = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        setContentView(root);
        if (Build.VERSION.SDK_INT >= 33) {
            setRecentsScreenshotEnabled(false);
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);
        }
        WebSettings settings = editor.getSettings();
        settings.setAllowFileAccess(false);
        // Allow reading the system picker's content URI as a File. Navigations
        // and page resource requests still pass through the local allowlist.
        settings.setAllowContentAccess(true);
        settings.setJavaScriptEnabled(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        settings.setDomStorageEnabled(false);
        settings.setGeolocationEnabled(false);
        editor.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest req) {
                return true; // All links and redirects are disabled.
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView w, WebResourceRequest req) {
                return localResource(req);
            }
        });
        editor.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView w, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (chooser != null || !trusted()) { cb.onReceiveValue(null); return true; }
                chooser = cb;
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                        .addCategory(Intent.CATEGORY_OPENABLE).setType("image/*")
                        .putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"image/png", "image/jpeg", "image/webp"});
                try { startActivityForResult(intent, PICK); }
                catch (RuntimeException unavailable) {
                    chooser = null;
                    cb.onReceiveValue(null);
                    Toast.makeText(MainActivity.this, "无法打开系统图片选择器。", Toast.LENGTH_SHORT).show();
                }
                return true;
            }
        });
        editor.addJavascriptInterface(new EditorBridge(), "PixelLock");
        editor.loadUrl(HOME);
    }

    private WebResourceResponse localResource(WebResourceRequest req) {
        String url = req.getUrl().toString();
        if ("GET".equals(req.getMethod()) && url.startsWith(ORIGIN + "/")
                && (!req.isForMainFrame() || HOME.equals(url))) {
            String path = url.substring(ORIGIN.length() + 1);
            if (path.matches("mobile/index\\.html|sketch\\.css|(?:mobile|js)/[a-zA-Z0-9_-]+\\.(?:js|css)|assets/mark\\.svg")) {
                String mime = path.endsWith(".js") ? "text/javascript" : path.endsWith(".css") ? "text/css"
                        : path.endsWith(".svg") ? "image/svg+xml" : "text/html";
                Map<String,String> headers = new HashMap<>();
                headers.put("Content-Security-Policy", CSP);
                headers.put("X-Content-Type-Options", "nosniff");
                headers.put("Cache-Control", "no-store");
                try {
                    return new WebResourceResponse(mime,"utf-8",200,"OK",headers,getAssets().open(path));
                } catch (IOException missing) { /* Return a local error; never fetch a missing asset. */ }
            }
        }
        return new WebResourceResponse("text/plain","utf-8",403,"Forbidden",null,new ByteArrayInputStream(new byte[0]));
    }

    private boolean trusted() {
        return !stopped && !isFinishing() && HOME.equals(editor.getUrl());
    }

    private final class EditorBridge {
        @JavascriptInterface public void request(String id, String method, String json) {
            if (id == null || id.length() > 100 || method == null || json == null) return;
            main.post(() -> {
                if (!trusted()) return;
                if ("privacy".equals(method)) {
                    try {
                        privatePanel = new JSONObject(json).getBoolean("enabled");
                        updatePrivacy();
                        reply(id,result(true,null));
                    } catch (JSONException invalid) {
                        reply(id,result(false,"隐私设置无效。"));
                    }
                    return;
                }
                if ("exit".equals(method)) {
                    reply(id, result(true,null));
                    finish();
                    return;
                }
                if ("cancel".equals(method)) {
                    if (generating != null) {
                        canceled = true;
                        api.cancel();
                    }
                    reply(id, result(true,null));
                    return;
                }
                if (pendingSave != null || generating != null) {
                    reply(id, result(false,"请等待当前任务完成。"));
                    return;
                }
                if ("generate".equals(method)) {
                    generating = id;
                    canceled = false;
                }
                if ("save".equals(method)) pendingSave = id;
                io.execute(() -> execute(id,method,json));
            });
        }
    }

    private void execute(String id, String method, String json) {
        if (stopped) return;
        try {
            JSONObject input = new JSONObject(json);
            if ("savePart".equals(method)) {
                appendPng(input.getInt("offset"),input.getString("data"));
                complete(id,result(true,null));
            } else if ("save".equals(method)) {
                validatePng();
                String name = input.optString("name","叠像").replaceAll("[\\p{Cntrl}\\\\/:*?\"<>|]", "-").trim();
                if (name.isEmpty()) name = "叠像";
                if (name.length() > 80) name = name.substring(0,80);
                final String file = name.toLowerCase(java.util.Locale.ROOT).endsWith(".png") ? name : name + ".png";
                main.post(() -> chooseDestination(file));
            } else {
                if ("generate".equals(method) && canceled) complete(id,cancelResult());
                else complete(id,api.call(method,input));
            }
        } catch (Exception invalid) {
            boolean exporting = "save".equals(method) || "savePart".equals(method);
            if (exporting) discardDraft();
            complete(id,result(false,exporting ? "无法准备 PNG，请检查存储空间或缩小图片。" : "操作失败，请检查设置后重试。"));
        }
    }

    private static JSONObject result(boolean ok, String error) {
        JSONObject object = new JSONObject();
        try {
            object.put("ok",ok);
            if (error != null) object.put("error",error);
        } catch (JSONException impossible) { throw new AssertionError(impossible); }
        return object;
    }

    private static JSONObject cancelResult() {
        JSONObject object = result(false,null);
        try { object.put("canceled",true); } catch (JSONException impossible) { throw new AssertionError(impossible); }
        return object;
    }

    private void complete(String id, JSONObject response) {
        Object image = response.remove("image");
        main.post(() -> {
            if (!trusted()) return;
            if (id.equals(pendingSave)) pendingSave = null;
            if (id.equals(generating) && image instanceof String) {
                // Queue just one bounded JS evaluation at a time, so large results do not stall touches.
                deliver(id,(String)image,0,response);
            } else {
                boolean job = id.equals(generating);
                if (job) generating = null;
                reply(id,job && canceled ? cancelResult() : response);
            }
        });
    }

    private void deliver(String id, String data, int offset, JSONObject response) {
        if (!trusted() || !id.equals(generating)) return;
        if (canceled || offset >= data.length()) {
            generating = null;
            reply(id,canceled ? cancelResult() : response);
            return;
        }
        int end = Math.min(data.length(),offset+CHUNK);
        editor.evaluateJavascript("window.nativePart(" + JSONObject.quote(id) + ","
                + JSONObject.quote(data.substring(offset,end)) + ")", ignored -> deliver(id,data,end,response));
    }

    private void reply(String id, JSONObject response) {
        if (trusted()) editor.evaluateJavascript("window.nativeResult(" + JSONObject.quote(id) + "," + response + ")",null);
    }

    private void appendPng(int offset, String chunk) throws IOException {
        if (chunk.isEmpty() || chunk.length() > 192*1024 || chunk.length()%4 != 0) throw new IOException();
        if (offset == 0) {
            discardDraft();
            draft = File.createTempFile("export-", ".png", getCacheDir());
        }
        if (draft == null || offset != encodedLength) throw new IOException();
        byte[] bytes = Base64.decode(chunk, Base64.NO_WRAP);
        if (draft.length()+bytes.length > MAX_PNG) throw new IOException();
        try (OutputStream stream = new FileOutputStream(draft,true)) { stream.write(bytes); }
        encodedLength += chunk.length();
    }

    private void validatePng() throws IOException {
        if (draft == null || draft.length() < 57) throw new IOException();
        try (RandomAccessFile f = new RandomAccessFile(draft,"r")) {
            if (f.readLong() != 0x89504e470d0a1a0aL || f.readLong() != 0x0000000d49484452L) throw new IOException();
            f.seek(f.length()-12);
            if (f.readInt() != 0 || f.readLong() != 0x49454e44ae426082L) throw new IOException();
        }
        BitmapFactory.Options opts = new BitmapFactory.Options();
        opts.inJustDecodeBounds = true;
        BitmapFactory.decodeFile(draft.getAbsolutePath(),opts);
        if (opts.outWidth <= 0 || opts.outHeight <= 0 || (long)opts.outWidth*opts.outHeight > 24000000) throw new IOException();
    }

    private void chooseDestination(String file) {
        if (!trusted()) return;
        saveName = file;
        Intent save = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType("image/png").putExtra(Intent.EXTRA_TITLE,file);
        try { startActivityForResult(save,SAVE); }
        catch (RuntimeException unavailable) {
            io.execute(this::discardDraft);
            reply(pendingSave,result(false,"无法打开系统保存窗口。"));
            pendingSave = null;
        }
    }

    @Override protected void onActivityResult(int request, int status, Intent intent) {
        super.onActivityResult(request,status,intent);
        Uri uri = status == RESULT_OK && intent != null ? intent.getData() : null;
        boolean valid = uri != null && "content".equals(uri.getScheme());
        if (request == PICK && chooser != null) {
            ValueCallback<Uri[]> callback = chooser;
            chooser = null;
            callback.onReceiveValue(valid && trusted() ? new Uri[]{uri} : null);
        } else if (request == SAVE && pendingSave != null) {
            final String id = pendingSave, name = saveName;
            io.execute(() -> {
                try {
                    if (!valid) { complete(id,cancelResult()); return; }
                    try (InputStream source = new FileInputStream(draft);
                         OutputStream out = getContentResolver().openOutputStream(uri,"w")) {
                        if (out == null) throw new IOException();
                        byte[] buffer = new byte[64*1024];
                        int count;
                        while ((count = source.read(buffer)) != -1) out.write(buffer,0,count);
                    }
                    complete(id,result(true,null).put("name",name));
                } catch (Exception writeError) {
                    complete(id,result(false,"无法保存图片，请更换保存位置或检查存储空间。"));
                } finally { discardDraft(); }
            });
        }
    }

    private void discardDraft() {
        if (draft != null) draft.delete();
        draft = null;
        encodedLength = 0;
    }

    private void back() {
        if (!trusted()) { finish(); return; }
        editor.evaluateJavascript("typeof window.mobileBack==='function' && (window.mobileBack(),true)",
                handled -> { if (!"true".equals(handled)) finish(); });
    }

    @Override public void onBackPressed() { back(); }

    private void updatePrivacy() {
        int secure = WindowManager.LayoutParams.FLAG_SECURE;
        if (paused || privatePanel || !hasWindowFocus()) getWindow().addFlags(secure);
        else getWindow().clearFlags(secure);
    }

    @Override public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        updatePrivacy();
    }

    @Override protected void onPause() {
        paused = true;
        updatePrivacy();
        if (trusted()) editor.evaluateJavascript("window.dispatchEvent(new Event('blur'))",null);
        editor.onPause();
        super.onPause();
    }

    @Override protected void onResume() {
        super.onResume();
        paused = false;
        updatePrivacy();
        editor.onResume();
    }

    @Override protected void onDestroy() {
        stopped = true;
        api.cancel();
        io.execute(this::discardDraft);
        io.shutdown();
        if (chooser != null) chooser.onReceiveValue(null);
        editor.removeJavascriptInterface("PixelLock");
        ((FrameLayout)editor.getParent()).removeView(editor);
        editor.destroy();
        super.onDestroy();
    }
}
