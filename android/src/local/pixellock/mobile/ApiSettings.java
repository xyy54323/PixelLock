package local.pixellock.mobile;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import org.json.JSONObject;
import org.json.JSONException;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Locale;
import java.util.regex.Pattern;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import local.pixellock.mobile.ApiClient.Problem;

/** One authenticated record: the API destination cannot change independently of the key. */
final class ApiSettings {
    private static final String ALIAS = "pixellock.api.v1";
    private static final String ADDRESS_ERROR = "请填写有效的 HTTPS 接口地址，不要包含账号、密码、查询参数或片段。";
    private static final Pattern ENDPOINT = Pattern.compile("/(?:images/(?:edits|generations)|models)$", Pattern.CASE_INSENSITIVE);
    private static final Pattern INVALID_MODEL = Pattern.compile("[\\s\\p{C}\\p{Z}]");
    private final AtomicFile file;

    ApiSettings(Context context) {
        file = new AtomicFile(new File(context.getNoBackupFilesDir(), "api-settings.bin"));
    }

    static String normalize(String value) throws Problem {
        String input = value.trim();
        boolean bare = !input.contains("://");
        if (input.isEmpty() || input.length() > 2048 || input.matches("(?s).*[\\s\\p{C}\\p{Z}\\\\?#@].*"))
            throw new Problem(ADDRESS_ERROR);
        URI uri;
        try { uri = URI.create(bare ? "https://" + input : input); }
        catch (IllegalArgumentException e) { throw new Problem(ADDRESS_ERROR); }
        String host = uri.getHost();
        int port = uri.getPort();
        if (!"https".equalsIgnoreCase(uri.getScheme()) || host == null || uri.getRawUserInfo() != null ||
                port == 0 || port > 65535 || (bare && !host.contains(".") && !host.startsWith("[")))
            throw new Problem(ADDRESS_ERROR);
        String path = uri.getRawPath().replaceFirst("/+$", "");
        String root = ENDPOINT.matcher(path).replaceFirst("").replaceFirst("/+$", "");
        if (ENDPOINT.matcher(root).find() || root.matches("(?i).*/(?:chat/completions|responses)$") ||
                root.matches("(?i).*/(?:\\.|%2e){1,2}(?:/.*)?"))
            throw new Problem("请填写 Base URL 或完整的图片接口地址。");
        if (path.toLowerCase(Locale.ROOT).endsWith("/images/generations")) root += "/images/generations";
        String url = "https://" + host.toLowerCase(Locale.ROOT) +
                (port == -1 || port == 443 ? "" : ":" + port) + (root.isEmpty() ? "/v1" : root);
        if (url.length() > 2048) throw new Problem(ADDRESS_ERROR);
        return url;
    }

    static boolean validModel(String id) {
        return !id.isEmpty() && id.length() <= 128 && !INVALID_MODEL.matcher(id).find();
    }

    private static SecretKey encryptionKey(boolean create) throws Exception {
        KeyStore keys = KeyStore.getInstance("AndroidKeyStore");
        keys.load(null);
        SecretKey key = (SecretKey) keys.getKey(ALIAS, null);
        if (key != null || !create) return key;
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256).build());
        return generator.generateKey();
    }

    private JSONObject load() throws Problem {
        try {
            byte[] bytes = file.readFully();
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, encryptionKey(false), new GCMParameterSpec(128, bytes, 0, 12));
            byte[] plain = cipher.doFinal(bytes, 12, bytes.length - 12);
            JSONObject record = new JSONObject(new String(plain, StandardCharsets.UTF_8));
            String base = record.getString("baseUrl");
            if (base.equals(normalize(base)) && validModel(record.getString("model")) &&
                    record.getString("key").matches("[!-~]{1,4096}")) return record;
        } catch (FileNotFoundException missing) {
            if (!file.getBaseFile().exists()) return null;
        } catch (Exception ignored) { /* Never log decrypted settings or platform errors. */ }
        throw new Problem("无法读取已保存的 API 设置，请重新填写后保存。");
    }

    private static JSONObject summary(JSONObject record) throws JSONException {
        return new JSONObject().put("ok", true).put("hasKey", record != null)
                .put("baseUrl", record == null ? "" : record.getString("baseUrl"))
                .put("model", record == null ? "" : record.getString("model"));
    }

    JSONObject read() throws Exception { return summary(load()); }

    JSONObject clear() throws Exception {
        file.delete();
        if (file.getBaseFile().exists()) throw new Problem("无法清除本机 API 配置。");
        return summary(null);
    }

    JSONObject credentials(JSONObject input) throws Exception {
        String base = normalize(input.optString("baseUrl", ""));
        String key = input.optString("key", "");
        if (key.isEmpty()) {
            JSONObject old = load();
            if (old == null) throw new Problem("请填写 API 密钥。");
            if (!base.equals(old.getString("baseUrl"))) throw new Problem("API 地址已改变，请重新填写密钥。");
            key = old.getString("key");
        }
        if (!key.matches("[!-~]{1,4096}")) throw new Problem("请输入有效的 API 密钥，不要包含空格或换行。");
        return new JSONObject().put("baseUrl", base).put("key", key);
    }

    JSONObject resolve(JSONObject expected) throws Exception {
        JSONObject saved = load();
        if (saved == null) throw new Problem("请先保存 API 设置。");
        if (expected == null || !saved.getString("baseUrl").equals(expected.optString("baseUrl")) ||
                !saved.getString("model").equals(expected.optString("model")))
            throw new Problem("API 设置已更改，请重新确认地址和模型。");
        return saved;
    }

    JSONObject save(JSONObject input) throws Exception {
        String model = input.optString("model", "").trim();
        if (!validModel(model)) throw new Problem("请输入 1 至 128 个字符的模型名称，不能包含空白字符。");
        JSONObject record = credentials(input).put("model", model);
        FileOutputStream output = null;
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, encryptionKey(true));
            byte[] iv = cipher.getIV();
            if (iv.length != 12) throw new IllegalStateException();
            byte[] encrypted = cipher.doFinal(record.toString().getBytes(StandardCharsets.UTF_8));
            output = file.startWrite();
            output.write(iv);
            output.write(encrypted);
            file.finishWrite(output);
        } catch (Exception failure) {
            if (output != null) file.failWrite(output);
            throw new Problem("无法加密保存 API 设置，请检查手机密钥库和存储空间。");
        }
        return summary(record);
    }
}
