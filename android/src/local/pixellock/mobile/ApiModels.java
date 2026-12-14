package local.pixellock.mobile;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;
import java.util.regex.Pattern;
import local.pixellock.mobile.ApiClient.Problem;

/** Match the desktop filter, retaining unclassified aliases only for explicit searches. */
final class ApiModels {
    private enum Kind { IMAGE, OTHER, UNKNOWN }
    private static final Pattern NON_IMAGE = Pattern.compile("embedding|rerank|moderation|audio|whisper|speech|transcri|tts|video|image[-_]to[-_]text|image[-_]caption|ocr|dall-e-3");
    private static final Pattern IMAGE = Pattern.compile("(?:^|[./:_-])(image|images|img2img|inpaint(?:ing)?|flux|sdxl|stable[-_]diffusion|kontext|seedream)(?:$|[./:_-])|绘图|图像编辑|生图");
    private static final Pattern CHAT = Pattern.compile("(?:^|[./:_-])(gpt|chatgpt|o[1-9]|text|chat|vision|coder|llama|claude|gemini|deepseek|qwen|mistral|realtime|reasoner|vl|llm)(?:$|[./:_-])");

    private static JSONArray nested(JSONObject item, String object, String name) {
        JSONObject container = item.optJSONObject(object);
        return container == null ? null : container.optJSONArray(name);
    }

    private static Kind kind(JSONObject item, String id) {
        JSONArray endpoints = item.optJSONArray("supported_endpoints");
        if (endpoints == null) endpoints = item.optJSONArray("endpoints");
        if (endpoints != null && endpoints.length() > 0) {
            boolean allPaths = true;
            for (int i = 0; i < endpoints.length(); i++) {
                String name = endpoints.optString(i, "");
                if (name.matches("(?i)(?:.*/)?images/(edits|generations)/?")) return Kind.IMAGE;
                allPaths &= name.startsWith("/");
            }
            if (allPaths) return Kind.OTHER;
        }
        // A model that only accepts image input can still be a text model.
        JSONArray outputs = item.optJSONArray("output_modalities");
        if (outputs == null) outputs = nested(item, "architecture", "output_modalities");
        if (outputs == null) outputs = nested(item, "modalities", "output");
        if (outputs != null && outputs.length() > 0) {
            for (int i = 0; i < outputs.length(); i++)
                if ("image".equalsIgnoreCase(outputs.optString(i))) return Kind.IMAGE;
            return Kind.OTHER;
        }
        JSONObject capabilities = item.optJSONObject("capabilities");
        if (capabilities != null && capabilities.has("image_editing"))
            return capabilities.optBoolean("image_editing") ? Kind.IMAGE : Kind.OTHER;
        JSONArray tags = item.optJSONArray("capabilities");
        if (tags != null) for (int i = 0; i < tags.length(); i++) {
            if (tags.optString(i).matches("(?i)image[_-]edit(ing)?|inpaint(ing)?")) return Kind.IMAGE;
        }
        String type = item.optString("type", item.optString("task", ""));
        if (type.matches("(?i)text|chat|audio|embedding|image-to-text|text-generation|video")) return Kind.OTHER;
        if (type.matches("(?i)image|image-editing|image-to-image|inpainting")) return Kind.IMAGE;
        String lower = id.toLowerCase(Locale.ROOT);
        if (NON_IMAGE.matcher(lower).find()) return Kind.OTHER;
        if (IMAGE.matcher(lower).find()) return Kind.IMAGE;
        return CHAT.matcher(lower).find() ? Kind.OTHER : Kind.UNKNOWN;
    }

    static JSONObject parse(JSONArray data, String key) throws Exception {
        if (data == null) throw new Problem("API 未返回有效的模型列表，请检查地址。");
        Map<String, Kind> unique = new TreeMap<>();
        for (int i = 0; i < data.length(); i++) {
            JSONObject item = data.optJSONObject(i);
            if (item == null || !(item.opt("id") instanceof String)) continue;
            String id = item.getString("id").trim();
            if (!ApiSettings.validModel(id) || id.equals(key) || (key.length() >= 8 && id.contains(key))) continue;
            Kind kind = kind(item, id);
            if (!unique.containsKey(id) || kind != Kind.UNKNOWN) unique.put(id, kind);
        }
        if (unique.isEmpty()) throw new Problem("未获取到可用模型。可以手动填写模型名。");
        JSONArray models = new JSONArray(), unknown = new JSONArray();
        for (Map.Entry<String, Kind> e : unique.entrySet()) {
            if (e.getValue() == Kind.IMAGE) models.put(e.getKey());
            else if (e.getValue() == Kind.UNKNOWN) unknown.put(e.getKey());
        }
        return new JSONObject().put("ok", true).put("models", models).put("unknown", unknown);
    }
}
