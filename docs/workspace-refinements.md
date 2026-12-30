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
python3 test/agent_browser.py
python3 test/custom_agents_browser.py
python3 test/skill_marketplace_browser.py
python3 test/interactive_studio_browser.py
```

The agent browser test imports the isolated preview and Lord Apps fixtures. It checks delayed responses, team usage, document undo, mobile downloads, Arabic and English controls, handoffs and prior selectors. The local tests use synthetic accounts, services and SQLite data. They do not verify production tenant isolation, provider availability, native builds, assistive-device output or the accuracy of caption timing on real recordings.

For a staged rollout, begin with internal members. Confirm a real private-browser handoff, a delayed approval across tabs and the active task labels under load. Compare approval wait times, duplicate launches and abandoned queued tasks against the prior period without retaining screenshots or prompts. Roll back the UI and task-center code together if ownership checks, pending approvals or task selection regress. No database migration is required for these changes.
