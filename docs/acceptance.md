# Release acceptance

Record the revision, environment, account tier, client build, language, UTC interval, provider mode and result of each check. Keep account IDs, private files, raw prompts, session cookies and upstream identifiers out of public evidence. Mark an unavailable dependency as blocked. A passing local fixture and a verified external result are separate observations.

## Reproducible local checks

Start in a clean checkout with Node 24, npm, Python 3.12, Chromium, curl, FFmpeg and ffprobe. Keep loopback ports 4173 and 4187 free for these journeys. Use an isolated environment without production settings or credentials. The [CI workflow](../.github/workflows/check.yml) pins Playwright and lists all required browser journeys.

```sh
set -e
node --check public/app.js
npm test
python3 test/engine_sync.py
qa_env="$(mktemp -d)"
python3 -m venv "$qa_env"
. "$qa_env/bin/activate"
python -m pip install playwright==1.56.0
export CHROME_BIN="$(command -v google-chrome || command -v chromium)"
test -x "$CHROME_BIN" || exit 1
(
  export RUNNER_TEMP="$qa_env"
  PLATFORM_ADMIN_ID=browser-test-owner PORT=4173 APP_ORIGIN=http://127.0.0.1:4173 DB_PATH="$qa_env/ux.sqlite" node server.mjs &
  pid=$!
  trap 'kill "$pid" 2>/dev/null || true' EXIT
  curl --retry 5 --retry-connrefused -fsS http://127.0.0.1:4173/health
  kill -0 "$pid"
  python test/browser.py
  python test/r2_browser.py
  python test/admin_browser.py
)
python test/agent_browser.py
python test/chat_browser.py
python test/lobster_browser.py
python test/custom_agents_browser.py
python test/skill_marketplace_browser.py
python test/app_connections_browser.py
python test/interactive_studio_browser.py
```

The first group shares a disposable local database and server. The remaining journeys launch their own fixture servers on loopback. The Node suite checks internal documentation links and section references. The Agent journey imports [Lord Apps checks](../test/lord_apps_browser.py). The Chat journey includes [creative checks](../test/creative_browser.py). See [installation modes](workspace-architecture.md#installation-modes) for a manual session. On first launch verify `GET /health`, Arabic and English navigation, account creation, logout and restoration after reload. Use two disposable accounts to check isolation.

## Platform checks

| Area | Exercise | Pass condition |
| --- | --- | --- |
| Identity and admin | Registration switch, ordinary and admin sessions, device list and revocation, member review and stale edits | The member cannot read operator data. Existing sessions and device policy reflect each approved change. |
| Chat | Retry a lost response, open stored status, branch from an older reply, edit personal instructions, compare two answers, open Temporary Chat | One receipt per accepted request. The branch excludes later turns. Temporary content disappears on exit and adds no saved memory. |
| Chat to Agent | Select a reply, check the original task and attached context. Cancel a queued run. | Only the selected account's context is used. Cancellation before dispatch releases the eligible reservation once. |
| Live Workspace and Task Center | Check running, queued, paused, uncertain, completed and approval views on desktop and narrow RTL. Compare Browser, Terminal, Files, Preview, Activity and Team with the actual work. | Events and outputs match actual execution. No fabricated command text or credential exposure. Unread and intervention lists update. |
| Private browser | On a disposable controlled site transfer control, sign into a fixture account, select a harmless file and verify its received bytes or digest. Close sensitive tabs before returning control. | Agent observation and execution stay paused during private input. Closing the viewer alone leaves the agent paused. A resumed run never repeats a confirmed write. |
| Project Brain and reusable tasks | Edit goals, files, decisions and current state. Start a reviewed continuation. Save a successful run as a skill, supply fresh data, remove a permission and retry. | New context is visible, stale revisions fail, past input stays separate and each sensitive operation requires its own approval. |
| Editor, history and sharing | Preview and edit a result, restore an earlier version, export and reopen, share a snapshot and revoke it | Unrelated accounts cannot open private artifacts. The public link shows only the selected revision and fails after revocation. |
| Research and connections | Use two domains, a slow optional index, an unavailable source, one revoked connector and a source with conflicting figures. | Missing evidence remains visible. Quotes and numbers can be checked against selected material. No silent approval or write on reconnect. |
| Social, messages and media | Publish a fixture post, check moderation and a private message. Exercise an upload error and a successful processed video. | Recipient and owner permissions hold. Only explicitly published media appears publicly. Check storage cleanup separately. |
| Usage and operations | Compare member receipts, plan overrides, daily limits, queue and [concurrency](concurrent-tasks.md) with operator metrics | Tokens and provider cost remain distinct. No leaked launch hold. Restore any authorized test entitlement. |
| Deployment and devices | Check [web and worker](release-receipt.md), [startup timing](cold-start.md), [Android and iOS](../mobile/README.md), policy and local exports | Match promoted versions. Verify artifacts, install and store availability independently. |

## Personal workspace acceptance

| Area | Isolated test | Separate release check |
| --- | --- | --- |
| [Assistants](custom-agents.md) | Create two profiles. Select only the intended extracts, run one allowed lookup and follow up. Verify a stale approved job cannot continue after editing or deleting. | Verify the same web and worker build, then run one harmless task with a synthetic file and tools off. |
| [Marketplace](marketplace.md) | Sort, filter, stage an example, update and remove a rating. Check grants and digests independently. | Compare count and examples in both languages. Do not seed production ratings during QA. |
| [Connections](app-connections.md) | Exercise all named service reads with fixtures. Check scope mismatch, disconnect races, access revocation, ticket ownership and empty responses. | Record configuration and grants separately. Test one public resource. Use dedicated accounts for any authorized non-public data. |
| [Interactive Studio](interactive-studio.md) | Test the Arabic ledger, edits, version restoration and standalone HTML. Attempt parent and local storage access from the frame. | Confirm the preview opens with the live frame policy. Check a reversible calculation without customer data. |
| Transform | Validate seven formats with supported input, including archived Office content, browser image output and a decodable WAV when available. | Confirm available voices on the host, try a download and ensure the original answer is unchanged. |

## Lord Apps

Open each tool using the same language and viewport as its target audience. Test one invalid input first. For each model-backed path inspect the staged content and submit only with an enabled, authorized provider. Match the signed usage receipt, final review and downloaded artifact. **Opening all twelve cards only proves discovery.**

| Tool | Fixture and local expectation | Live acceptance |
| --- | --- | --- |
| Research | A narrow research question and two independent public domains. Review the search plan. | Generate a report, open both references, verify an exact quotation and identify any missing evidence. |
| Developer | Stage a one-page site. Separately attach a short broken function as plain text. | Open the site preview, inspect the ZIP and run the corrected function in the isolated runner. |
| Excel | Append two CSVs with reordered headers. Match two reports by key and amount, including a missing key. | Analyze a single small workbook. Compare totals with hand-calculated values and reopen the exported table. |
| Designer | Generate a square and a portrait PNG with Arabic text. Check dimensions and cropping. | Open the generator with a scene. Verify the card copy and dimensions stay out of the scene. For one authorized request, download and decode the returned image, compare actual dimensions with the history label and check the quota once. |
| Writer | Stage a brief with explicit facts and tone. Separately use the plain Agent composer to request a single original story in exactly 120 words on one line. | Count the cleaned text with whitespace boundaries including any markers. Check review evidence and reopen DOCX. |
| Slides | Specify three slides, one supporting document and a target audience. | Inspect three slides in the editor, save, reopen the deck and compare with the source. |
| PDF | Assemble pages `3,1,2` from two unlocked PDFs with different headings. | Ask about a known figure in a text PDF and compare the answer with the original page. |
| Marketing | Use a campaign with known spend, sales, clicks and impressions. Repeat with zero clicks. | Confirm model commentary uses the supplied period and treats undefined ratios accurately. |
| Video | Try the short sample. Check visual changes and the available sound readings. Paste a known caption. | Separately authorize 1–3 frames for a saved vision turn, edit the notes, review the text timeline and verify an editing suggestion against the clip. |
| Business | Set revenue, variable costs and fixed costs to known values. Include a zero-revenue case. | Check operating result, break-even assumptions and handling of unavailable ratios. |
| Browser | Reject a sign-in URL in public read mode. Stage a public HTTPS page with a known heading. | Approve that address, verify the heading and test decline. If evidence expired, preparing a fresh read must leave an unsent draft. |
| Translator | Provide a DOCX with styled runs, table cells and a glossary. | Verify segment order and terms, restore against the original document and reopen Word output. Missing segment numbers must fail restoration. |

## Speech and mobile

- Follow [the on-device transcription check](on-device-speech.md#verification) on real browser builds. Check a nonzero time offset, pause, cancellation, re-entry, no automatic submission, no transfer of original audio and the corrected transcript in the staged edit plan. Use the same known reference for both sizes. Keep an empty result in the error denominator.
- Run `node --test test/voice.test.mjs test/video-analysis.test.mjs test/android-files.test.mjs`. The optional [recording check](../test/voice_recordings.py) evaluates a separate local recognizer. With Playwright, `CHROME_BIN`, PocketSphinx 5.0.4 and FFmpeg with flite installed, run `python test/voice_recordings.py /path/to/pocketsphinx-5.1.1/test/data/librivox` using the local test recordings. For Egyptian Arabic, use `python test/voice_recordings.py /path/to/egyptian-samples --arabic-model /path/to/ggml-tiny-q5_1.bin` with NumPy, `pywhispercpp==1.5.3` and `espeakng-loader==0.2.4`. To compare twelve clips instead, pass `--arabic-clips 12` and run the same clips again with `--arabic-model /path/to/ggml-small-q5_1.bin`. The script lists EGYSpeak clip IDs, the dataset attribution and required reference filenames. Those references are machine-generated. The recordings and model weights are external inputs. This measures disagreement with the supplied transcriptions, independent of the speech service installed on a phone.
- Use the [voice test](lord-voice-media.ar.md) for each installed recognizer and speaker. Record the requested locale, device and recognition service, reference word count, substitutions, deletions, insertions, utterance duration, response delay and any false interruption. Include at least a quiet and a noisy sample from a consenting speaker per dialect before reporting comparative quality.
- For the [WebView journey](../.github/workflows/android-webview.yml) verify the native build and loaded web release separately. Record the emulator image and audio source. Synthetic loopback tests wiring. Physical acoustics and broad dialect accuracy remain separate tests.

## Release decision

Use the [operating checklist](operations.md#repeatable-acceptance-on-a-private-account) on the candidate build. Separate fixture results, staging results and production receipts. A queued job, visible tool, prepared draft, build artifact or store submission cannot establish delivery. Before announcing a release verify the serving web version, worker heartbeat, required runtime version, asset delivery and any published store track.

### Interrupted private sign-in

If the connection drops, the agent stays paused. In the same tab and signed-in session, check status and explicitly open Private sign-in again while the desktop is active. The existing tab and selected site survive a viewer disconnect within the lease. The new ticket is single-use, expires within 45 seconds and cannot extend either deadline. Another session cannot take over this desktop. After expiry or restart, check the destination before submitting anything again. Close sensitive tabs before returning control.

The hosted viewer test uses disposable credentials, an authenticated download, an offline interval on the viewing client, manual re-entry and one matching multipart upload to a loopback site. The host journey compares complete receipts across the UTC reset against each current allowance. No external customer's credentials or documents are involved.
