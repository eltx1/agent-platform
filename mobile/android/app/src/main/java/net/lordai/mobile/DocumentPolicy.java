package net.lordai.mobile;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.function.BooleanSupplier;
import java.util.regex.Pattern;

/** Allow only the generated attachment endpoints and names returned by Lord AI. */
final class DocumentPolicy {
    static final int LIMIT = 16 * 1024 * 1024;
    private static final String ID = "([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})";
    private static final Pattern ARTIFACT = Pattern.compile("/api/agent/artifact[?]id=" + ID + "(?:&as=(docx|xlsx))?");
    private static final Pattern DRAFT = Pattern.compile("/api/lord/file[?]id=" + ID + "&revision=[1-9][0-9]{0,9}");
    private static final Pattern MEDIA = Pattern.compile("/api/creations/file[?]id=" + ID + "&download=1");
    private static final String OFFICE = "application/vnd.openxmlformats-officedocument.";

    static String mime(String type) {
        return type == null ? "" : type.split(";", 2)[0].trim().toLowerCase(java.util.Locale.ROOT);
    }

    static String name(String origin, String url, String type) {
        if (url == null || !url.startsWith(origin)) return null;
        String endpoint = url.substring(origin.length());
        java.util.regex.Matcher file = ARTIFACT.matcher(endpoint);
        if (file.matches()) {
            String format = file.group(2);
            if (format == null) {
                if (type.equals("text/plain")) return "lord-ai-result.txt";
                if (type.equals("text/csv")) return "lord-ai-result.csv";
                if (type.equals("application/zip")) return "lord-ai-site.zip";
            } else if (format.equals("docx") && type.equals(OFFICE + "wordprocessingml.document")) {
                return "lord-ai-result.docx";
            } else if (format.equals("xlsx") && type.equals(OFFICE + "spreadsheetml.sheet")) {
                return "lord-ai-result.xlsx";
            }
        }
        if (DRAFT.matcher(endpoint).matches()) {
            if (type.equals("text/plain")) return "Lord-AI.txt";
            if (type.equals("application/zip")) return "Lord-AI.zip";
            if (type.equals(OFFICE + "wordprocessingml.document")) return "Lord-AI.docx";
            if (type.equals(OFFICE + "spreadsheetml.sheet")) return "Lord-AI.xlsx";
            if (type.equals(OFFICE + "presentationml.presentation")) return "Lord-AI.pptx";
        }
        java.util.regex.Matcher media = MEDIA.matcher(endpoint);
        if (media.matches() && type.matches("image/(png|jpeg|webp)|video/(mp4|webm)"))
            return "Lord-AI-" + media.group(1).substring(0, 8) + "." + type.substring(type.indexOf('/') + 1);
        return null;
    }

    static boolean validResponse(String file, String type, int status, String actual, String disposition, long length) {
        return status == 200 && type.equals(mime(actual)) && length > 0 && length <= LIMIT
            && ("attachment; filename=\"" + file + "\"").equals(disposition);
    }

    static void copy(InputStream in, OutputStream out, long expected, BooleanSupplier current) throws IOException {
        if (expected < 1 || expected > LIMIT) throw new IOException();
        byte[] buffer = new byte[32768];
        long total = 0;
        int n;
        while ((n = in.read(buffer)) != -1) {
            total += n;
            if (total > expected || !current.getAsBoolean()) throw new IOException();
            out.write(buffer, 0, n);
        }
        if (total != expected) throw new IOException();
    }
}
