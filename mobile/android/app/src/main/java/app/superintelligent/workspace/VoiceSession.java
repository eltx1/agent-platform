package app.superintelligent.workspace;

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
            if (action.equals("stop")) { stop(); return; }
            if (!action.equals("listen") && !action.equals("speak")) return;
            stop();
            int token = serial;
            id = tag;
            reply = caller;
            String language = data.optString("lang").equals("ar-EG") ? "ar-EG" : "en-US";
            if (action.equals("speak")) {
                String text = data.optString("text");
                if (text.length() > 500 || text.isEmpty()) { finish(token,"error",""); return; }
                speak(token, language, text);
            } else if (activity.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                afterPermission = () -> listen(token, language);
                activity.requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, MICROPHONE);
            } else listen(token, language);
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
        if (serial != token || reply == null) return;
        JavaScriptReplyProxy target = reply;
        String tag = id;
        serial++;
        reply = null;
        afterPermission = null;
        releaseMic();
        try {
            target.postMessage(new JSONObject().put("id", tag).put("event", event).put("text", text).toString());
        } catch (Exception ignored) { /* Navigation discarded the requesting frame. */ }
    }

    private void listen(int token, String language) {
        if (token != serial) return;
        try {
            if (!SpeechRecognizer.isRecognitionAvailable(activity)) { finish(token,"unavailable",""); return; }
            mic = SpeechRecognizer.createSpeechRecognizer(activity);
            mic.setRecognitionListener(new RecognitionListener() {
                public void onResults(Bundle results) {
                    ArrayList<String> words = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                    if (words == null || words.isEmpty()) finish(token,"silence","");
                    else finish(token,"done",words.get(0));
                }
                public void onError(int error) {
                    finish(token,error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT ?
                        "silence" : error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS ? "denied" : "error","");
                }
                public void onPartialResults(Bundle b) {}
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
                .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
            mic.startListening(input);
        } catch (Exception e) { finish(token,"error",""); }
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
        speaker.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            public void onStart(String s) {}
            public void onDone(String s) { if (key.equals(s)) activity.runOnUiThread(() -> finish(token,"done","")); }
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
