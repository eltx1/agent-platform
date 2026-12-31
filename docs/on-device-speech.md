# On-device speech

[Member guide](lord-voice-media.ar.md) · [Video workflow](lord-apps.ar.md) · [Runtime and model licenses](speech-licenses.md)

## Choosing a path

| Use case | Input | Result and boundaries |
| --- | --- | --- |
| Live Talk | Device or browser recognition and playback | The configured speech service may process audio. The connection check alone does not exercise recognition. |
| On-device dictation in a supported web browser | User starts and stops a recording in Chat or task details, up to 30 seconds and 2 MiB | The user asks for transcription and can correct or discard the draft. Sending is a separate action even if hands-free chat is on. Native wrappers keep their existing speech bridge. |
| Lord Video | Select 0.3 to 120 seconds of a supported local clip. Repeat for other ranges. | Estimated cues use positions in the original video. Correct the draft and append it before staging the edit plan. Images for vision require separate selection and submission. |

The optional model runs in a disposable worker. A browser with recording permission is needed only for the microphone. File transcription does not open the microphone. Browser-native track recognition and importing or pasting captions remain available separately. For a long clip the audio worklet captures just the selection at playback speed, so allow time for audio extraction before model execution.

## Recognition and resource limits

The [client](../public/offline-speech.js) resamples to 16 kHz mono, checks for silent samples and transfers a copy to the [worker](../public/transcription-worker.js). Clips with opposite stereo polarity retain the stronger channel. The worker rejects constant signals, repeated loops and common non-speech markers. For long Arabic tracks it may split at quiet intervals and restore each cue's offset. Video and dictation flag the time ranges of attempted sections that produced no usable text alongside a partial draft. Other words or whole passages can still be omitted. Review names, numbers, punctuation and cuts against playback. All Arabic locale choices currently map to one multilingual Arabic decoder. Device recognition uses the regional tag when supported.

Base downloads roughly 65 MB including the runtime. Small is an explicit option of about 195 MB total, recommended for capable desktops. It is hidden when reported device memory is below 8 GB. Unknown memory is not a guarantee of capacity. The model can require substantially more working memory than the download. Try a shorter selection and Base if a tab runs low. One job may run per page and, with Web Locks, per site in that browser profile. Cancelling terminates the worker. The execution timeout is five minutes for Base and ten for Small. No account tokens are used for local transcription. Sending text to a model follows normal accounting.

## Asset delivery

A signed-in browser requests only the four fixed [manifest](../lib/speech-assets.mjs) entries it needs, three per model. There is no media upload route in this feature. The [server](../lib/speech-delivery.mjs) checks the asset name, accepts no query parameters and allows 36 requests per account per minute. It retrieves the pinned runtime from jsDelivr and model weights from Hugging Face over HTTPS, with limited redirects to their storage hosts. No user cookies, audio or identifiers are forwarded. The main page retains its existing script policy. Only the dedicated transcription worker has permission to compile WebAssembly.

On first request, simultaneous downloads of the same asset share one bounded stream. Size and SHA-256 must match before the private temporary file is renamed. Verified copies live in the speech-assets directory beside the database. The first read after restart or file change checks the digest again. To pre-stage for an offline host supply the exact filenames and content in the manifest and ensure the service user can read them. No keys are required. Never put recordings or account material in that directory. Generic software and weights may remain in the browser HTTP cache for 30 days, subject to browser eviction. This feature does not make the workspace available offline.

A failed fetch returns 503, with a 15-second cooldown. Check available disk space, outbound HTTPS, CDN reachability and file digests. A 401 requires a current session. A 404 can indicate a stale worker after a manifest rotation. Reload the workspace before trying again. When upgrading keep names content-versioned, update worker sizes and digests, check notices and run both the cold and warm test.

## Verification

1. Run `node --test test/offline-speech.test.mjs test/speech-delivery.test.mjs test/transcription-worker.test.mjs test/video-analysis.test.mjs test/voice.test.mjs`. The normal agent and chat browser suites check microphone, cancellation, review and handoff with fixtures.
2. For model accuracy use the [optional browser benchmark](../test/transcription_worker.py) with a local copy of the hashed assets and paired licensed 16 kHz mono audio and references. Its header gives example commands. Run the same clips with each model. Report total word edits divided by reference words, including empty predictions as deletions. Record language, model, number of speakers if known, reference method, noise conditions and hardware. Keep recorded microphone quality and raw-PCM benchmarks separate.
3. In a private test account open Lord Video and select the sample. Confirm there is no weight request before opting in. Choose English and transcribe. Verify the spoken numbers against the clip. Review, edit, add and seek to a cue. Repeat with a nonzero offset, a longer human recording, a cancelled request and a file change. Check that microphone permission is never requested. Ordinary workspace refresh traffic may be present.
4. In Chat use a consenting speaker or a virtual microphone, record, stop, replay and transcribe. Verify that the uploaded payload contains no recording, the draft stays unsent and closing or switching accounts discards it. Test a second tab while recognition is active. Native Android dictation, physical speakers and interruption timing need independent checks.

## Testing Egyptian Arabic on a physical device

1. Open Voice on the intended phone or tablet. Select Arabic (Egypt) and expand **Check speech and playback**. Confirm the reported route matches the intended iOS app, Android app or browser. API presence only signals whether a speech interface was detected. Selecting a phrase never requests the microphone.
2. Tap **Test microphone** and read the sentence. Use **Next phrase** to cover task status, a summary request, a time with an Arabic numeral and a payment question. Every recording requires its own explicit tap.
3. Tap **Test speaker**. Listen for the requested dialect. The browser can use a different regional voice. Its reported locale is displayed when available. After the playback callback, optionally mark what you heard as clear, unclear or silent. The latest completed trial for that phrase and route holds the rating. Repeating the test clears that rating. A callback by itself does not confirm audible speech.
4. Choose **Download measurements without audio or transcript** before closing. For wrappers that cannot save downloads, use **View and select report to copy** and the phone's Copy command. No automatic clipboard access occurs. Version 2 contains coarse API availability and aggregate measurements for the current language and session, separated by phrase and speech route. Device model, account, transcript, voice recording and raw errors are excluded. The word error rate sums insertions, deletions and substitutions across successfully recognized samples, divided by the total reference words. Repeated attempts contribute to the total. Failures count separately.
5. Check pause, interruption, backgrounding and permission denial separately. Repeat in each supported native wrapper and on mobile web. Language changes and closing the check clear the in-memory measurements. The operating system’s speech service may process audio online. Server playback is used only when selected.

## Voluntary Egyptian Arabic reports

The microphone and playback checks, download and copy controls never submit a feedback report. A signed-in tester can tick the consent box and select **Share test summary** once per open Egyptian Arabic check. A changed rating resets pending consent. If delivery is uncertain, retry resends the original summary with the same random receipt to avoid double counting. Close and reopen the check for a separate report.

In **AI & costs → Operating review**, administrators see totals from today and the previous six UTC dates, separated by reported app or browser family. Word error rate uses successfully recognized samples. Mean listen duration includes failed attempts. Device playback and server playback each show callbacks and listener ratings separately. The report contains no recording, transcript, account name or raw user agent. The server checks sign-in, rate limits and consent, and stores only daily totals and replay protection digests. Older rows are trimmed on startup and on the next new report.

These reports describe what clients submitted. They cannot verify hardware, prove an accent was correct, count unique testers or replace a supervised physical phone test.

في اختبار المصري، إرسال الملخص اختياري. علّم على مربع الموافقة ثم اضغط **مشاركة قياسات الاختبار**. تقدر تنزّل التقرير أو تنسخه من غير ما تبعته. في **مراجعة التشغيل** بتظهر أعداد المحاولات ونسبة أخطاء الكلمات وتقييمات السماعة لكل نوع تطبيق أو متصفح. التقارير ما فيهاش تسجيل أو نص أو اسم حساب. نوع الجهاز مصدره التطبيق أو المتصفح، واختبار التليفون الفعلي يظل خطوة مستقلة.
