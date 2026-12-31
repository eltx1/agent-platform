# Member workspace review and release checks

These changes use the existing Lord task queue, private browser, Studio, OpenClaw and assistant permissions. The local tools run inside the member's browser. They add no subscriptions, emulators, remote model calls, background page reads or account connections. Submitting an agent task still uses the configured plan and its normal review rules. The app flow keeps the original builder and available export targets.

## Orange – follow work and stay in control

| Surface | Finding | Change and acceptance check |
| --- | --- | --- |
| Live workspace | A pending frame could arrive after the member hid the screen. | **Browser → Hide preview** drops the image, polling timer and outstanding response generation. Other task updates continue. Return to the preview explicitly. A late reply must leave the image empty. |
| Browser control | A stale task, attempt or session cannot safely request a private handoff. | The viewer validates the watch response against the active task, owner, browser binding and attempt. Review, stopping, expired frames and hidden previews block takeover. Test both a rejected stale response and a valid handoff. The existing server remains authoritative. |
| Task center | A failed task and a failed refresh had the same label. Opened notifications could make pending work hard to find. | **My tasks → Needs attention** puts unexpired approvals first, then failed, paused and uncertain work. **Failed** isolates failures. Search and cursors stay owner-scoped. Open an approval notification and verify it remains in Needs attention until resolved. |
| Chat to agent | The copied brief, conversation link, optional reply and source file have different purposes. | **Detach chat link** keeps editable instructions and removes the source link and both context choices. Review any copied text before sending. Relinking requires opting back into the original message and file. A detached app request can use the usual optional platform picker. |
| Notifications | A single unread badge gave no hint about urgency. | The task button announces unread and action-needed counts. The filter shows new interventions. Receipt matching still protects later events. Reading a notice in another tab must leave the next page accessible. These are in-app notices. |

The browser follows the [Page Visibility API](https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API) when a tab is hidden. The counts use an [ARIA status region](https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Reference/Roles/status_role) so updates need no focus change.

### Recovery and privacy checks

| Surface | Risk | Behavior to check |
| --- | --- | --- |
| Live workspace | A network interruption can leave stale browser controls on screen. | Disconnect during an approval. The live panel closes and private input stops. Reconnection refreshes task state without sending a decision, resuming a task or reopening private control. Expanded lists keep their current position and offer manual refresh. |
| Private browser | A member can leave the tab while waiting for a private desktop. | Hiding the tab withdraws a known queue position and discards late viewer replies. An active session keeps its deadline and hides the screen and touch controls until the member explicitly shows them. **Hide private screen** does the same without leaving the tab. A previously accepted handoff may still leave the agent paused. Check its status before continuing. |
| Task center and notifications | A member may have read a failure but still need to follow up later. | In **Needs attention**, choose **Remind me later** for a recent paused, uncertain or failed task and enter whole minutes. **Reminders** lists these by time. Edit or cancel from there. At the chosen time the matching event becomes unread again. Opening a due reminder clears it. New failures and approvals bypass the older reminder. No task launches or external notifications are triggered. |
| Chat to agent | Detaching a link alone leaves sensitive text in the copied instructions. | **Mask text locally and detach chat** appears for a supported match. It runs the local pattern matcher, removes optional chat and source-file context, then returns focus to the edited draft. Review it for missed data and any separate attachments. The original chat stays unchanged. The parallel task hint uses the effective server limit. |
| Connected accounts | Multiple app cards can represent one grant. A closed card could retain a private preview. | Filter by saved access, no recorded success or disconnection. Drive, Docs and Sheets count as one saved connection. Refresh the directory to read the latest recorded metadata. Closing a saved-account card clears its preview, code and credential inputs, and late previews stay hidden. This does not revoke grants or remove previously saved tasks. |
| Egyptian speech | An API callback cannot confirm that the listener heard the phrase clearly. | In the speech check, choose Egyptian Arabic. The next-check button focuses a missing microphone, playback or listener step without starting it. Record and play each phrase explicitly. Device and server feedback remain separate. A reported fallback locale raises a warning. Repeat on physical Android and iOS devices to assess the actual microphone, audio and dialect. |

The task center creates the additive `task_notice_reminders` table on startup. It retains one job ID, matching notice and due timestamp per task. The existing 30-day notification window bounds scheduling. Switching owners, new events and stale edit or cancel requests cannot redirect a reminder. Delivery is in-app when Lord is visible or reopened. No background timer or push subscription is required.

## Green – handle larger tasks

| Surface | Finding | Change and acceptance check |
| --- | --- | --- |
| Team | Role progress, held tokens and completed usage were scattered across detail panels. | **Live workspace → Team** totals completed parts and separates recorded tokens from reservations or unknown charges. Role caps and incomplete work receive warnings. Check that a held amount never increases displayed usage. Elapsed time appears only when delivered by the worker. |
| Concurrent work | The plan limit alone did not explain whether a task was isolated or waiting. | **My tasks → Active** identifies the main workspace, isolated text tasks, candidates for parallelism and server or privacy waits. Only controlled labels reach the UI. A candidate can still run serially when capacity or balance is low. No scheduler policy changes. |
| Project memory | Existing open work was awkward to copy without duplicating titles or losing edits. | **Projects** shows estimated note bytes, linked files and the actual saved context size on preview. The pending-title action appends whole, distinct lines that fit the 650-character field. Review and save manually. Saved context retains the existing 24,000-byte cap. |
| Results editor | Repeated changes on long documents required manual editing. | **Lord Studio → Find and replace in draft** supports literal search, next match, replace all and one undo for text, Word and slide drafts. The preview updates before save. Oversize replacements and completely empty drafts are blocked. Structured app, site and spreadsheet formats remain outside the tool. |
| Deep research | Mirrored excerpts and metadata could crowd out read passages. | **Prioritize distinct passages** favors fetched text, abstracts and distinct hosts. It skips normalized identical passages and picks up to eight web results within 24,000 bytes. Review coverage and adjust selections manually. The comparison still validates the final payload, including any PDF. Host diversity alone cannot establish publisher independence or correctness. |

## Blue – reuse tools safely

| Surface | Finding | Change and acceptance check |
| --- | --- | --- |
| Lord Apps | Cross-language queries missed useful tools. Developer defaulted to a website even for clear app requests. | Try **تطبيق Android**, **CTR حملات** and **SRT**. Developer passes recognized app requests to a reviewable draft with automatic platform choice. An explicit website, debug or code-review selection wins. A code attachment stays on the ordinary task path. The local app builder uses the brief alone. |
| Custom assistants | Reusing a writing style should leave prior files, task history and service permissions behind. | Search saved assistants by name or specialty. **Copy style only** creates an unsaved draft with name, specialty and style. Review free text for sensitive details. Verify file list and tool selections are empty. |
| Skill catalog | Community averages obscured the member's own choices. | Filter by personal four- or five-star ratings, any personal rating, or unrated skills. Check removal and filter reset in both languages. Each copy retains its own grants and launch review. |
| Business and creators | Sales comparisons and caption timing required another tool. | **Business** calculates three cases from sales, variable costs and fixed costs. Choose a 1–90% change and download CSV. The variable cost ratio stays constant and fixed costs stay flat. Business and campaign calculations keep four decimal places until display rounding. **Writer → Video script** times one caption per line using word counts with at least one second each, up to 600 seconds. Download SRT and verify it against the actual recording. |

## Release checks

Run from the repository root using the project's Node version, Python Playwright and a local Chromium executable in CHROME_BIN.

```sh
node --test test/{workspace-refinements,task-center,lord-apps,tenant-parallel,parallel-team,research-audit,studio-projects,work-tools}.test.mjs
node --test test/{browser-access,tenant-browser-wait,tenant-privacy-ui,voice}.test.mjs
python3 test/agent_browser.py
python3 test/task_reminders_browser.py
python3 test/app_connections_browser.py
python3 test/chat_browser.py
python3 test/custom_agents_browser.py
python3 test/skill_marketplace_browser.py
python3 test/interactive_studio_browser.py
```

With an isolated local web process running, set `LORD_TEST_ORIGIN` to its origin and run `python3 test/private_browser_ui.py`. Its default origin is `http://127.0.0.1:4173`.

The agent browser test imports the isolated preview and Lord Apps fixtures. It checks delayed responses, team usage, document undo, mobile downloads, Arabic and English controls, handoffs and prior selectors. The local tests use synthetic accounts, services and SQLite data. They do not verify production tenant isolation, provider availability, native builds, assistive-device output or the accuracy of caption timing on real recordings.

For a staged rollout, begin with internal members. Confirm a real private-browser handoff, a delayed approval across tabs and the active task labels under load. Compare approval wait times, duplicate launches and abandoned queued tasks against the prior period without retaining screenshots or prompts. Roll back the UI and task-center code together if ownership checks, pending approvals or task selection regress. The previous task center ignores the new reminder table. Keep it in place during rollback so saved reminders survive.
