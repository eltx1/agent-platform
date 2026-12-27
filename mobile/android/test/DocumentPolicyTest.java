package net.lordai.mobile;

import java.io.*;

public final class DocumentPolicyTest {
    private static void check(boolean valid) {
        if (!valid) throw new AssertionError();
    }

    private static void blocked(byte[] payload, long length, boolean active) throws IOException {
        try {
            DocumentPolicy.copy(new ByteArrayInputStream(payload), new ByteArrayOutputStream(), length, () -> active);
            throw new AssertionError("Invalid download accepted");
        } catch (IOException expected) {}
    }

    public static void main(String[] args) throws Exception {
        check(DocumentPolicy.localType(new byte[0]) == null);
        check(DocumentPolicy.localType(new byte[DocumentPolicy.LIMIT+1]) == null);
        check(DocumentPolicy.localType(new byte[]{80,75,3,4,0,0,0,0}) == null);
        check("image/png".equals(DocumentPolicy.localType(new byte[]{-119,80,78,71,13,10,26,10})));
        check("text/csv".equals(DocumentPolicy.localType(new byte[]{-17,-69,-65,34,65,34,44,34})));
        check("application/pdf".equals(DocumentPolicy.localType("%PDF-1.4".getBytes())));
        java.io.ByteArrayOutputStream bytes=new java.io.ByteArrayOutputStream();
        try (java.util.zip.ZipOutputStream out=new java.util.zip.ZipOutputStream(bytes)) {
            for(String part:new String[]{"[Content_Types].xml","word/document.xml"}) {
                out.putNextEntry(new java.util.zip.ZipEntry(part));out.write(1);out.closeEntry();
            }
        }
        check(DocumentPolicy.localType(bytes.toByteArray()).endsWith("wordprocessingml.document"));
        String origin = "https://lordai.net", id = "8cb986e0-918b-4545-ba61-aadee8244711";
        String artifact = origin + "/api/agent/artifact?id=" + id, media = origin + "/api/creations/file?id=" + id;
        String office = "application/vnd.openxmlformats-officedocument.";
        check("lord-ai-result.txt".equals(DocumentPolicy.name(origin, artifact, "text/plain")));
        check("lord-ai-result.csv".equals(DocumentPolicy.name(origin, artifact, "text/csv")));
        check("lord-ai-site.zip".equals(DocumentPolicy.name(origin, artifact, "application/zip")));
        check("lord-ai-result.docx".equals(DocumentPolicy.name(origin, artifact + "&as=docx", office + "wordprocessingml.document")));
        check("lord-ai-result.xlsx".equals(DocumentPolicy.name(origin, artifact + "&as=xlsx", office + "spreadsheetml.sheet")));
        for (String mime : new String[]{"image/png","image/jpeg","image/webp","video/mp4","video/webm"})
            check(("Lord-AI-8cb986e0." + mime.split("/")[1]).equals(DocumentPolicy.name(origin, media + "&download=1", mime)));
        for (String bad : new String[]{artifact.replace("net/", "net.invalid/"), artifact.replace("net/", "net@invalid/"),
                artifact.replace("https:", "http:"), artifact + "#fragment", artifact + "&extra=1", artifact + "&as=docx",
                media, artifact.replace(id, "../"), origin + "/api/chat-file?id=" + id, "file:///tmp/report.csv", "blob:" + artifact})
            check(DocumentPolicy.name(origin, bad, "text/plain") == null);
        check(DocumentPolicy.name(origin, artifact, "text/html") == null);
        check(DocumentPolicy.name(origin, media, "image/png") == null);
        String title = "lord-ai-result.csv", type = "text/csv", header = "attachment; filename=\"" + title + "\"";
        check(DocumentPolicy.validResponse(title,type,200,"text/csv; charset=utf-8",header,25));
        check(!DocumentPolicy.validResponse(title,type,302,type,header,25));
        check(!DocumentPolicy.validResponse(title,type,200,"text/html",header,25));
        check(!DocumentPolicy.validResponse(title,type,200,type,header.replace("attachment","inline"),25));
        check(!DocumentPolicy.validResponse(title,type,200,type,header,-1));
        check(!DocumentPolicy.validResponse(title,type,200,type,header,DocumentPolicy.LIMIT+1L));
        byte[] b = new byte[65000];
        ByteArrayOutputStream sink = new ByteArrayOutputStream();
        DocumentPolicy.copy(new ByteArrayInputStream(b), sink, b.length, () -> true);
        check(sink.size() == b.length);
        blocked(b, b.length - 1, true);
        blocked(b, b.length + 1, true);
        blocked(b, b.length, false);
        blocked(b, 0, true);
        blocked(b, DocumentPolicy.LIMIT + 1L, true);
    }
}
