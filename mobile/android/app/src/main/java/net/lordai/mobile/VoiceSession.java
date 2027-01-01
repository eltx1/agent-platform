package net.lordai.mobile;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import androidx.webkit.JavaScriptReplyProxy;
import java.util.ArrayList;
import java.util.Locale;
import org.json.JSONObject;

// Only the exact first-party main frame can open a turn. No audio buffers
// or WebView microphone permissions are passed across this bridge.
final class VoiceSession {
    static final int MICROPHONE = 6314;
    private final Activity activity;
    private SpeechRecognizer mic;
    private TextToSpeech speaker;
    private Runnable afterPermission;
    private boolean initialized;
    private int serial;
    private String id;
    private JavaScriptReplyProxy reply;

    VoiceSession(Activity activity) { this.activity = activity; }

    void message(String raw, JavaScriptReplyProxy caller) {
        if (raw == null || raw.length() > 4000) return;
        try {
            JSONObject data = new JSONObject(raw);
            String action = data.getString("action");
            String tag = data.getString("id");
            if (!tag.matches("[a-zA-Z0-9-]{1,60}")) return;
            if (action.equals("stop")) { if (tag.equals(id)) stop(); return; }
            if (!action.equals("listen") && !action.equals("speak")) return;
            stop();
            int token = serial;
            id = tag;
            reply = caller;
            String language = data.optString("lang");
            if (!language.matches("ar-(EG|SA|AE|JO)|en-(US|GB)")) { finish(token,"unavailable",""); return; }
            boolean partial = data.optString("partial").equals("yes");
            if (action.equals("speak")) {
                String text = data.optString("text");
                if (text.length() > 500 || text.isEmpty()) { finish(token,"error",""); return; }
                speak(token, language, text);
            } else if (activity.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                afterPermission = () -> listen(token, language, partial);
                activity.requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, MICROPHONE);
            } else listen(token, language, partial);
        } catch (Exception e) { finish(serial,"error",""); }
    }

    void permission(boolean granted) {
        Runnable pending = afterPermission;
        afterPermission = null;
        if (pending == null) return;
        if (!granted) finish(serial, "denied", "");
        else pending.run();
    }

    private void finish(int token, String event, String text) {
        finish(token, event, text, null);
    }

    private void finish(int token, String event, String text, String playbackLocale) {
        if (serial != token || reply == null) return;
        JavaScriptReplyProxy target = reply;
        String tag = id;
        serial++;
        reply = null;
        afterPermission = null;
        releaseMic();
        try {
            JSONObject message = new JSONObject().put("id", tag).put("event", event).put("text", text);
            if (playbackLocale != null) message.put("playbackLocale", playbackLocale);
            target.postMessage(message.toString());
        } catch (Exception ignored) { /* Navigation discarded the requesting frame. */ }
    }

    private void listen(int token, String language, boolean partial) {
        if (token != serial) return;
        try {
            if (!SpeechRecognizer.isRecognitionAvailable(activity)) { finish(token,"unavailable",""); return; }
            mic = SpeechRecognizer.createSpeechRecognizer(activity);
            mic.setRecognitionListener(new RecognitionListener() {
                public void onResults(Bundle results) {
                    String value = transcript(results);
                    if (value.isEmpty()) finish(token,"silence","");
                    else finish(token,"done",value);
                }
                public void onError(int error) {
                    finish(token,error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT ?
                        "silence" : error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS ? "denied" :
                        error == SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE || error == SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED ?
                        "unavailable" : "error","");
                }
                public void onPartialResults(Bundle b) {
                    if (!partial || token != serial || reply == null) return;
                    String value = transcript(b);
                    if (value.isEmpty() || value.length() > 2000) return;
                    try {
                        reply.postMessage(new JSONObject().put("id", id).put("event", "interim").put("text", value).toString());
                    } catch (Exception ignored) { /* The next result remains authoritative. */ }
                }
                public void onReadyForSpeech(Bundle b) {}
                public void onBeginningOfSpeech() {}
                public void onRmsChanged(float value) {}
                public void onBufferReceived(byte[] b) {}
                public void onEndOfSpeech() {}
                public void onEvent(int code, Bundle b) {}
            });
            Intent input = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE, language)
                .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, partial)
                .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
            mic.startListening(input);
        } catch (Exception e) { finish(token,"error",""); }
    }

    private static String transcript(Bundle results) {
        if (results == null) return "";
        ArrayList<String> values = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        return values == null || values.isEmpty() || values.get(0) == null ? "" : values.get(0).trim();
    }

    // A speech engine may choose a different region for a supported language.
    // Expose only the locale, never voice names or device identifiers.
    private String playbackLocale() {
        try {
            android.speech.tts.Voice current = speaker.getVoice();
            if (current == null) return null;
            Locale locale = current.getLocale();
            return locale.getLanguage() + (locale.getCountry().isEmpty() ? "" : "-" + locale.getCountry());
        } catch (RuntimeException unavailable) {
            return null;
        }
    }

    private void speak(int token, String language, String text) {
        if (speaker == null) {
            speaker = new TextToSpeech(activity, status -> activity.runOnUiThread(() -> {
                if (speaker == null) return;
                initialized = status == TextToSpeech.SUCCESS;
                if (token == serial) speak(token,language,text);
            }));
            return;
        }
        if (!initialized || speaker.setLanguage(Locale.forLanguageTag(language)) < 0) {
            finish(token,"unavailable",""); return;
        }
        String key = String.valueOf(token);
        String locale = playbackLocale();
        speaker.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            public void onStart(String s) {}
            public void onDone(String s) { if (key.equals(s)) activity.runOnUiThread(() -> finish(token,"done","",locale)); }
            public void onError(String s) { if (key.equals(s)) activity.runOnUiThread(() -> finish(token,"error","")); }
        });
        if (speaker.speak(text, TextToSpeech.QUEUE_FLUSH, null, key) == TextToSpeech.ERROR) finish(token,"error","");
    }

    private void releaseMic() {
        SpeechRecognizer old = mic;
        mic = null;
        if (old != null) { old.cancel(); old.destroy(); }
    }
    void stop() {
        finish(serial,"stopped","");
        serial++;
        afterPermission = null;
        releaseMic();
        if (speaker != null) speaker.stop();
    }
    void close() {
        stop();
        if (speaker != null) { speaker.shutdown(); speaker = null; }
    }
}
