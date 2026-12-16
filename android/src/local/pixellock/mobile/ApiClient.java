package local.pixellock.mobile;

import android.content.Context;
import android.util.JsonReader;
import android.util.JsonToken;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Timer;
import java.util.TimerTask;
import java.util.UUID;
import javax.net.ssl.HttpsURLConnection;

import static java.nio.charset.StandardCharsets.UTF_8;

/** Runs on the bridge's background executor. Only local, user-facing errors cross the bridge. */
final class ApiClient {
    private static final int MiB = 1024 * 1024;
    private static final int MAX_OUTPUT = 16 * MiB;
    private static final int MAX_ERROR = 16 * 1024;
    private static final long PNG = 0x89504e470d0a1a0aL;
    private static final String GENERATIONS = "/images/generations";
    private static final String TOO_LARGE = "API 返回的数据过大，请降低生成分辨率。";
    private final ApiSettings settings;
    private volatile Job active;

    static final class Problem extends IOException {
        private static final long serialVersionUID = 1L;
        Problem(String text) { super(text); }
    }

    private static final class Job {
        volatile HttpsURLConnection connection;
        volatile boolean canceled, expired;

        void stop(boolean timeout) {
            if (timeout) expired = true;
            else canceled = true;
            HttpsURLConnection pending = connection;
            if (pending != null) pending.disconnect();
        }

        void check() throws Problem {
            if (expired || canceled) throw new Problem("请求已停止。");
        }
    }

    ApiClient(Context context) { settings = new ApiSettings(context); }

    void cancel() {
        Job job = active;
        if (job == null) return;
        // disconnect() may wait for a socket, so don't block the UI thread.
        job.canceled = true;
        new Thread("cancel-image-api") {
            @Override public void run() { job.stop(false); }
        }.start();
    }

    private static JSONObject failure(String message) {
        try { return new JSONObject().put("ok", false).put("error", message); }
        catch (JSONException impossible) { throw new AssertionError(impossible); }
    }

    synchronized JSONObject call(String method, JSONObject input) {
        Job job = new Job();
        active = job;
        try {
            switch (method) {
                case "readApi": return settings.read();
                case "saveApi": return settings.save(input);
                case "clearApi": return settings.clear();
                case "revealApiKey":
                    return new JSONObject().put("ok", true).put("key", settings.resolve(input).getString("key"));
                case "fetchModels": return request(job, settings.credentials(input), null);
                case "generate": return request(job, settings.resolve(input.optJSONObject("config")), input);
                default: return failure("不支持的请求。");
            }
        } catch (Exception e) {
            if (job.canceled) {
                try { return new JSONObject().put("ok", false).put("canceled", true); }
                catch (JSONException impossible) { throw new AssertionError(impossible); }
            }
            if (job.expired || e instanceof SocketTimeoutException) return failure("等待 API 超时，请检查网络和服务状态。");
            if (e instanceof Problem) return failure(e.getMessage());
            if (e instanceof JSONException) return failure("API 数据格式异常，请检查接口与模型。");
            return failure("请求失败，请检查网络、服务地址和本机设置。");
        } finally {
            active = null;
        }
    }

    private static JSONObject request(Job job, JSONObject config, JSONObject input) throws Exception {
        String base = config.getString("baseUrl"), key = config.getString("key");
        boolean listing = input == null, json = base.endsWith(GENERATIONS);
        String endpoint = listing ? base.replaceFirst("/images/generations$", "") + "/models" :
                json ? base : base + "/images/edits";
        HttpsURLConnection connection = (HttpsURLConnection) new URL(endpoint).openConnection();
        job.connection = connection;
        int timeout = listing ? 15000 : 480000;
        Timer timer = new Timer(true);
        timer.schedule(new TimerTask() {
            @Override public void run() { job.stop(true); }
        }, timeout);
        try {
            connection.setConnectTimeout(15000);
            connection.setReadTimeout(timeout);
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setRequestMethod(listing ? "GET" : "POST");
            connection.setRequestProperty("Authorization", "Bearer " + key);
            job.check();
            if (!listing) writeRequest(job, input, config.getString("model"), json);
            job.check();
            int status = connection.getResponseCode();
            if (status < 200 || status >= 300) {
                // A slow error body should not consume the full generation timeout.
                timer.schedule(new TimerTask() {
                    @Override public void run() { connection.disconnect(); }
                }, 5000);
                String code = status >= 400 && status < 500 ? errorCode(connection) : "";
                throw new Problem(httpError(status, listing, !listing && input.has("reference"), code));
            }
            int limit = listing ? 2 * MiB : (MAX_OUTPUT + 2) / 3 * 4 + MiB;
            if (connection.getContentLengthLong() > limit) throw new Problem(TOO_LARGE);
            try (BufferedInputStream in = new BufferedInputStream(new LimitedStream(connection.getInputStream(), limit))) {
                JSONObject result = listing ?
                        ApiModels.parse(new JSONObject(new String(readBytes(in, limit), UTF_8)).optJSONArray("data"), key) :
                        new JSONObject().put("ok", true).put("image", readImage(in));
                job.check();
                return result;
            }
        } finally {
            timer.cancel();
            job.connection = null;
            connection.disconnect();
        }
    }

    // Ignore provider messages, URLs, request IDs, and echoed user data. Only
    // an exact match in the switch below can contribute a code to the UI.
    private static String errorCode(HttpsURLConnection connection) {
        if (connection.getContentLengthLong() > MAX_ERROR) return "";
        try (InputStream stream = connection.getErrorStream()) {
            if (stream == null) return "";
            try (JsonReader reader = new JsonReader(new InputStreamReader(new LimitedStream(stream, MAX_ERROR), UTF_8))) {
                String code = readCode(reader, true);
                return reader.peek() == JsonToken.END_DOCUMENT ? code : "";
            }
        } catch (IOException | RuntimeException ignored) {
            return ""; // Keep the HTTP status even for a broken error response.
        }
    }

    private static String readCode(JsonReader reader, boolean root) throws IOException {
        String code = "", nested = "";
        reader.beginObject();
        while (reader.hasNext()) {
            String name = reader.nextName();
            if (root && "error".equals(name) && reader.peek() == JsonToken.BEGIN_OBJECT) {
                nested = readCode(reader, false);
            } else if ("code".equals(name) && reader.peek() == JsonToken.STRING) {
                code = reader.nextString();
            } else reader.skipValue();
        }
        reader.endObject();
        return nested.isEmpty() ? code : nested;
    }

    private static String httpError(int status, boolean listing, boolean reference, String code) {
        String label = "HTTP " + status;
        String hint;
        switch (code) {
            case "ModelNotOpen":
            case "InvalidEndpointOrModel.NotOpen":
                hint = "当前账号尚未开通该模型。请在服务商控制台开通，或在「API 设置」中改用已开通的图像模型。";
                break;
            case "InvalidEndpointOrModel.ModelIDAccessDisabled":
                hint = "当前账号不能直接使用模型 ID。请在方舟控制台创建或选择已启用的推理接入点，把接入点 ID（ep-…）填入「图像模型」。";
                break;
            case "UnsupportedModel":
                hint = "当前接口不支持所选模型，请核对接口路径，或改用支持图生图的模型。";
                break;
            case "InvalidEndpointOrModel.NotFound":
            case "ModelNotFound":
            case "InvalidModel.NotFound":
            case "model_not_found":
                hint = "模型或接入点不存在，或当前账号无权使用。请在「API 设置」点「获取模型」，核对模型 ID 和开通权限。";
                break;
            case "OperationDenied.ServiceNotOpen":
                hint = "当前账号尚未开通这项服务，请在服务商控制台开通后再试。";
                break;
            case "AccountOverdueError":
                hint = "服务商提示账号欠费或计费受限。请在费用中心检查余额、账单和计费项。";
                break;
            case "PermissionDenied":
            case "permission_denied":
            case "AccessDenied":
            case "ModelAccessDenied":
            case "InvalidEndpointOrModel.AccessDenied":
                hint = listing ? "当前密钥无权获取模型列表，请检查查询权限或手动填写模型 ID。" :
                        "当前密钥无权访问该资源，请检查密钥所属项目和模型调用权限。";
                break;
            case "InvalidEndpoint.NotFound":
            case "EndpointNotFound":
                hint = "未找到接入点，请检查服务地址、接入点 ID 和访问权限。";
                break;
            case "PathNotFound":
            case "RouteNotFound":
            case "route_not_found":
                hint = listing ? "服务未提供此模型列表接口，请核对服务地址或手动填写模型名。" :
                        "服务未提供此图片接口，请核对 API 地址和图片接口路径。";
                break;
            case "InvalidAction":
                hint = "服务不支持当前操作，请核对接口路径、API 版本和请求方法。";
                break;
            case "MethodNotAllowed":
            case "method_not_allowed":
                hint = listing ? "当前接口不支持用 GET 获取模型列表，请核对服务地址或手动填写模型名。" :
                        "当前接口不支持用 POST 生成图片，请核对图片接口路径。";
                break;
            case "invalid_api_key":
            case "InvalidApiKey":
                hint = "API 密钥无效或已过期，请重新填写。";
                break;
            case "InvalidParameter.Model":
                hint = "模型参数无效，请在「API 设置」点「获取模型」并核对模型 ID。";
                break;
            case "InvalidParameter":
            case "MissingParameter":
            case "invalid_parameter":
            case "invalid_request_error":
                hint = listing ? "模型列表请求参数无效，请核对服务地址或手动填写模型名。" :
                        reference ? "请求参数无效，请检查模型是否支持多图编辑，以及参考图和修改要求是否符合要求。" :
                                "请求参数无效，请检查模型是否支持图生图，以及图片和修改要求是否符合要求。";
                break;
            default: return statusHint(status, listing, reference) + "（" + label + "）";
        }
        if (status == 401 || status == 413 || status == 429) hint = statusHint(status, listing, reference);
        return hint + "（" + label + " · " + code + "）";
    }

    private static String statusHint(int status, boolean listing, boolean reference) {
        if (status >= 300 && status < 400) return "API 地址发生跳转，已停止请求。请填写最终地址。";
        if (status == 401) return "API 密钥无效或已过期，请重新填写。";
        if (status == 403) return listing ? "当前密钥无权获取模型列表，请检查查询权限或手动填写模型 ID。" :
                "API 拒绝访问，请检查密钥和模型权限。";
        if (status == 402 || status == 429) return "API 额度不足或请求过于频繁，请检查用量或稍后再试。";
        if (status == 413) return reference ? "上传的图片过大，请缩小参考图或选区。" : "上传的图片过大，请缩小选区。";
        if (listing) return "获取模型失败，请检查服务地址或手动填写模型名。";
        if (status == 404) return "服务未说明找不到哪项资源。请核对图片接口路径，再点「获取模型」检查模型 ID 和开通权限。";
        if (status == 405) return "此地址不接受图片生成请求，请核对 API 地址和图片接口路径。";
        if (status == 400 || status == 422) return reference ?
                "API 未接受请求，请确认所选模型支持多图编辑，并检查参考图和修改要求。" :
                "API 未接受请求，请确认模型支持参考图编辑。";
        return "API 请求失败，请检查地址或服务状态。";
    }

    // The editor produces Base64 PNGs. Only retain the representation needed
    // for this endpoint, avoiding a second encode of several large images.
    private static final class Upload {
        final byte[] bytes;
        final long dimensions;

        Upload(Object data, String label, boolean json) throws Problem {
            String invalid = label + "数据无效，请重新选择图片。";
            if (!(data instanceof String) || ((String)data).isEmpty()) throw new Problem(invalid);
            if (((String)data).length() > 16 * MiB) throw new Problem(label + "过大，请缩小图片后再试。");
            byte[] encoded = ((String)data).getBytes(UTF_8);
            byte[] png;
            try { png = Base64.getDecoder().decode(encoded); }
            catch (IllegalArgumentException e) { throw new Problem(invalid); }
            ByteBuffer header = ByteBuffer.wrap(png);
            if (png.length < 57 || header.getLong(0) != PNG || header.getLong(8) != 0x0000000d49484452L ||
                    header.getInt(png.length - 12) != 0 || header.getLong(png.length - 8) != 0x49454e44ae426082L)
                throw new Problem(invalid);
            if (header.getInt(16) < 1 || header.getInt(16) > 1536 || header.getInt(20) < 1 || header.getInt(20) > 1536)
                throw new Problem(label + "尺寸无效，长边不得超过 1536 像素。");
            dimensions = header.getLong(16);
            bytes = json ? encoded : png;
        }
    }

    private static void writeRequest(Job job, JSONObject input, String model, boolean json) throws Exception {
        String prompt = input.optString("prompt", "").trim();
        if (prompt.length() > 2000) throw new Problem("修改要求不能超过 2000 个字符。");
        if (prompt.isEmpty() && !input.has("reference")) throw new Problem("请输入修改要求或添加参考图。");
        Upload photo = new Upload(input.opt("image"), "原图裁剪", json);
        Upload mask = new Upload(input.opt("mask"), "选区蒙版", json);
        if (photo.dimensions != mask.dimensions) throw new Problem("原图裁剪与蒙版尺寸不匹配。");
        if (input.has("sketch") && !(input.opt("sketch") instanceof Boolean)) throw new Problem("草稿类型无效，请重新绘制。");
        boolean sketch = Boolean.TRUE.equals(input.opt("sketch"));
        boolean move = Boolean.TRUE.equals(input.opt("move"));
        if ((input.has("move") && !(input.opt("move") instanceof Boolean)) || (move && (sketch || input.has("reference"))))
            throw new Problem("智能移动请求无效，请重新选择移动区域。");
        Upload reference = input.has("reference") ? new Upload(input.opt("reference"), sketch ? "草稿" : "参考图", json) : null;
        if (sketch && (reference == null || reference.dimensions != photo.dimensions))
            throw new Problem("草稿应与原图裁剪尺寸一致，请重新绘制。");
        byte[] extra = reference == null ? null : reference.bytes;
        HttpsURLConnection target = job.connection;
        List<byte[]> parts;
        if (json) {
            target.setRequestProperty("Content-Type", "application/json");
            parts = generation(input.optJSONObject("selection"), model, prompt, photo.bytes, mask.bytes, extra, sketch, move);
        } else {
            String boundary = "PixelLock-" + UUID.randomUUID();
            target.setRequestProperty("Content-Type", "multipart/form-data; boundary=" + boundary);
            parts = edits(boundary, model, prompt, photo.bytes, mask.bytes, extra, sketch, move);
        }
        // Avoid a second copy of the uploaded PNGs and do not follow auth redirects.
        int length = 0;
        for (byte[] bytes : parts) length += bytes.length;
        target.setFixedLengthStreamingMode(length);
        target.setDoOutput(true);
        job.check();
        try (OutputStream out = target.getOutputStream()) {
            for (byte[] bytes : parts) {
                job.check();
                out.write(bytes);
            }
        }
    }

    private static List<byte[]> edits(String boundary, String model, String prompt, byte[] image, byte[] mask,
                                      byte[] reference, boolean sketch, boolean move) {
        String label = "--" + boundary + "\r\nContent-Disposition: form-data; name=\"";
        String instruction;
        if (reference == null) {
            instruction = "Edit only the transparent part of the mask. Keep details that do not need changing. ";
            if (!move) instruction +=
                    "When removing an object, restore the background behind it, including its shadow or reflection. " +
                    "Continue features across both edges using nearby unmasked surfaces at the same depth. ";
        } else {
            instruction = "Image 1 is the scene. Its mask permits edits only in the transparent area. ";
            if (sketch) {
                instruction += "Image 2 is a hand-drawn sketch at the same coordinates as image 1. " +
                        "Turn the sketch into a finished subject at the indicated position. Follow its outline, pose, " +
                        "layout, proportions, scale and color placement together with the user's instructions. " +
                        "Ignore the neutral paper background and omit all sketch guides. ";
            } else {
                instruction += "Prioritize the user's stated use for image 2. Otherwise identify whether it is a sketch or a subject reference. " +
                        "For a sketch, render a finished subject following its outline, pose, composition and proportions, without guide lines. " +
                        "For a subject reference, replace the selected content in image 1 with the subject from image 2, excluding its background. " +
                        "Preserve its distinctive shape, colors, markings and details. Fit it to the selection. ";
            }
            instruction += "Match the materials, style, perspective, lighting, shadows and reflections of image 1. ";
        }
        if (!move) instruction += "Match the texture direction, scale, spacing, sharpness, grain, color gradients and light. " +
                "Preserve framing, aspect ratio, geometry, original medium and unmasked background. ";
        instruction += "Return one complete edited image without borders or annotations.";
        if (!prompt.isEmpty()) instruction += " Requested edit: " + prompt;
        List<byte[]> parts = new ArrayList<>();
        String name = reference == null ? "image" : "image[]";
        String png = "\"\r\nContent-Type: image/png\r\n\r\n";
        parts.add((label + "model\"\r\n\r\n" + model + "\r\n" +
                label + "prompt\"\r\n\r\n" + instruction + "\r\n" +
                label + name + "\"; filename=\"original.png" + png).getBytes(UTF_8));
        parts.add(image);
        if (reference != null) {
            parts.add(("\r\n" + label + name + "\"; filename=\"reference.png" + png).getBytes(UTF_8));
            parts.add(reference);
        }
        parts.add(("\r\n" + label + "mask\"; filename=\"mask.png" + png).getBytes(UTF_8));
        parts.add(mask);
        parts.add(("\r\n--" + boundary + "--\r\n").getBytes(UTF_8));
        return parts;
    }

    private static List<byte[]> generation(JSONObject selection, String model, String prompt, byte[] image, byte[] mask,
                                            byte[] reference, boolean sketch, boolean move)
            throws Exception {
        JSONArray box = selection == null ? null : selection.optJSONArray("bbox");
        String invalid = "选区坐标无效，请重新选区。";
        if (box == null || box.length() != 4) throw new Problem(invalid);
        for (int i = 0; i < 4; i++) {
            Object n = box.opt(i);
            if (!(n instanceof Number) || box.getDouble(i) != box.getInt(i) ||
                    box.getInt(i) < 0 || box.getInt(i) > 999 || (i >= 2 && box.getInt(i) < box.getInt(i - 2)))
                throw new Problem(invalid);
        }
        boolean rectangular = Boolean.TRUE.equals(selection.opt("rectangular"));
        boolean single = rectangular && reference == null;
        String guide = rectangular ? "" : (reference == null ? "图2" : "图3") +
                "仅为对应图1的选区示意，框内只改白色部分，黑色区域保持原样。不要将示意图画进结果。";
        String instruction = "仅在图1的 <bbox>" + box.join(" ") + "</bbox> 区域内";
        if (reference == null) {
            instruction += "进行以下修改：" + prompt + (move ? "\n" : "。") + guide + "保留区域内无需修改的细节。";
            if (!move) instruction += "移除物体时同时去除它的投影和倒影，按周围同一表面补全背景，";
        } else {
            instruction += "根据图2生成成品。" + guide;
            if (sketch) {
                instruction += "图2是与图1逐点对应的手绘草稿。结合文字要求，在图1对应位置按草稿的轮廓、姿态、布局、比例、大小和局部配色绘制完整成品。忽略草稿的中性底色，不保留辅助线。";
            } else {
                instruction += "优先遵循用户文字指定的参考用途，否则自行判断图2是草稿还是实物参考。" +
                        "若为草稿，按草稿的轮廓、姿态、构图和比例生成完整成品，不保留辅助线。" +
                        "若为实物参考，将选中内容替换为图2的主体，不带入图2的背景，保留主体的形状、配色、标记和细节，根据选区调整主体大小。";
            }
            instruction += "让材质、画风、透视、光线、阴影和倒影与图1一致。";
            if (!prompt.isEmpty()) instruction += "具体要求：" + prompt + "。";
        }
        if (!move) instruction += "延续两侧纹理的方向、间距、粗细、清晰度、颗粒与色彩渐变。";
        instruction += "保留原画风、光照、视角、构图和宽高比。" +
                "只输出一张完整的修改结果，不画框、不加标签。";
        String header = "{\"model\":" + JSONObject.quote(model) + ",\"prompt\":" + JSONObject.quote(instruction) +
                ",\"size\":\"2K\",\"response_format\":\"b64_json\",\"stream\":false,\"watermark\":true,\"image\":" +
                (single ? "" : "[") + "\"data:image/png;base64,";
        List<byte[]> parts = new ArrayList<>();
        byte[] separator = "\",\"data:image/png;base64,".getBytes(UTF_8);
        parts.add(header.getBytes(UTF_8));
        parts.add(image);
        if (reference != null) {
            parts.add(separator);
            parts.add(reference);
        }
        if (!rectangular) {
            parts.add(separator);
            parts.add(mask);
        }
        parts.add((single ? "\"}" : "\"]}").getBytes(UTF_8));
        return parts;
    }

    private static boolean imageHeader(byte[] data) {
        if (data.length < 24) return false;
        ByteBuffer bytes = ByteBuffer.wrap(data);
        return bytes.getLong(0) == PNG || bytes.getShort(0) == (short) 0xffd8 ||
                (bytes.getInt(0) == 0x52494646 && bytes.getInt(8) == 0x57454250);
    }

    private static String readImage(BufferedInputStream in) throws Exception {
        in.mark(24);
        byte[] prefix = new byte[24];
        new java.io.DataInputStream(in).readFully(prefix);
        in.reset();
        if (imageHeader(prefix)) return Base64.getEncoder().encodeToString(readBytes(in, MAX_OUTPUT));

        // Parse only data[0].b64_json. Never fetch a URL provided in an API response.
        try (JsonReader reader = new JsonReader(new InputStreamReader(in, UTF_8))) {
            reader.beginObject();
            while (reader.hasNext()) {
                if (!"data".equals(reader.nextName()) || reader.peek() != JsonToken.BEGIN_ARRAY) {
                    reader.skipValue();
                    continue;
                }
                reader.beginArray();
                if (!reader.hasNext()) break;
                reader.beginObject();
                while (reader.hasNext()) {
                    if (!"b64_json".equals(reader.nextName()) || reader.peek() != JsonToken.STRING) {
                        reader.skipValue();
                        continue;
                    }
                    String text = reader.nextString();
                    if (text.startsWith("data:")) text = text.replaceFirst("(?i)^data:image/(png|jpeg|webp);base64,", "");
                    if (text.length() > (MAX_OUTPUT + 2) / 3 * 4) throw new Problem(TOO_LARGE);
                    byte[] bytes = Base64.getDecoder().decode(text);
                    if (bytes.length <= MAX_OUTPUT && imageHeader(bytes)) return text;
                    break;
                }
                break;
            }
        }
        throw new Problem("服务未返回图片，请确认接口支持 b64_json 格式。");
    }

    private static byte[] readBytes(InputStream in, int limit) throws IOException {
        byte[] buffer = new byte[16384];
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        int count;
        while ((count = in.read(buffer)) != -1) {
            if (bytes.size() + count > limit) throw new Problem(TOO_LARGE);
            bytes.write(buffer, 0, count);
        }
        return bytes.toByteArray();
    }

    private static final class LimitedStream extends FilterInputStream {
        private int remaining;

        LimitedStream(InputStream in, int limit) { super(in); remaining = limit; }

        @Override public int read() throws IOException {
            int n = super.read();
            if (n >= 0 && --remaining < 0) throw new Problem(TOO_LARGE);
            return n;
        }

        @Override public int read(byte[] data, int offset, int length) throws IOException {
            int n = super.read(data, offset, Math.min(length, remaining + 1));
            if (n > 0 && (remaining -= n) < 0) throw new Problem(TOO_LARGE);
            return n;
        }
    }
}
