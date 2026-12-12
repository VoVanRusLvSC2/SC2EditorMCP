import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import com.google.gson.Gson;
import lv.lenc.GlossaryService;
import lv.lenc.TranslationService;

/** File protocol for the upstream engine. Never launch the desktop application. */
public final class Sc2Localize {
    record Item(String key, String text) {}
    record Request(String source, String target, String provider, List<Item> items) {}
    record Row(String value, String via) {}
    static String iso(String code) {
        return switch (code) {
            case "zhTW" -> "zh-TW";
            case "zhCN" -> "zh-CN";
            default -> code.substring(0, 2).toLowerCase(Locale.ROOT);
        };
    }

    static List<Row> translate(Request r) throws Exception {
        GlossaryService glossary = GlossaryService.loadDefault();
        for (String file : List.of("sc2_word_glossary_KSP.txt","sc2_phrase_glossary_KSP.txt",
                "Addition_Abilities_Detailed_KSP.txt","Addition_UnitNames_Detailed_KSP.txt",
                "Addition_Weapons_Detailed_KSP.txt"))
            glossary.loadTxtFromResource("/glossary/" + file);
        List<Row> results = new ArrayList<>();
        Map<String,List<Integer>> pending = new LinkedHashMap<>();
        for (Item row : r.items) {
            String hit = glossary.findExact(row.key, r.source, row.text, r.target);
            if (hit == null || hit.isBlank()) hit = glossary.findTxtMatch(r.source, row.text, r.target);
            if (hit == null || hit.isBlank()) hit = glossary.findWordMatch(r.source, row.text, r.target);
            if (hit != null && !hit.isBlank()) results.add(new Row(hit, "glossary"));
            else {
                pending.computeIfAbsent(row.text, k -> new ArrayList<>()).add(results.size());
                results.add(new Row(null, "unresolved"));
            }
        }
        if (pending.isEmpty() || "glossary".equals(r.provider)) return results;
        var backend = TranslationService.TranslationBackend.valueOf(r.provider);
        TranslationService.setPersistentCacheEnabled(false);
        TranslationService.setSelectedBackend(backend);
        if (!TranslationService.isSelectedBackendReady()) throw new IOException("Provider not configured");
        List<String> all = new ArrayList<>(pending.keySet());
        for (int start = 0; start < all.size();) {
            int end = start, chars = 0;
            while (end < all.size() && end-start < 36 && (end == start || chars+all.get(end).length() < 3200))
                chars += all.get(end++).length();
            List<String> batch = all.subList(start, end);
            List<String> translated = TranslationService.translatePreservingTags(null,batch,iso(r.source),iso(r.target));
            if (translated.size() != batch.size()) throw new IOException("Provider result count changed");
            for (int i=0; i<translated.size(); i++) {
                String output = translated.get(i);
                if (output == null || output.isBlank()) throw new IOException("Empty provider response");
                for (int index : pending.get(batch.get(i))) results.set(index,new Row(output,r.provider));
            }
            start=end;
        }
        return results;
    }

    public static void main(String[] args) {
        int status = 0;
        try {
            Gson gson = new Gson();
            Request input = gson.fromJson(Files.readString(Path.of(args[0]),StandardCharsets.UTF_8), Request.class);
            Files.writeString(Path.of(args[1]),gson.toJson(translate(input)),StandardCharsets.UTF_8);
        } catch (Throwable problem) {
            // Diagnostics must not contain the source text, service URL or credential.
            System.err.println("SC2_LOCALIZER_FAILED " + problem.getClass().getSimpleName());
            status = 2;
        }
        System.exit(status);
    }
}
