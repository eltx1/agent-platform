# Concurrent assistant regression

Run the [assistant test](../test/custom-agents.test.mjs) from the repository root with Node 24.

```sh
node --test --test-name-pattern='concurrent assistant load' test/custom-agents.test.mjs
```

Four accounts each have three assistants. All twelve use the same filename and task title with distinct private file contents and personalities. Each round deliberately reuses a request UUID across accounts. Nine rounds alternate a search, a page fetch and a task without external access. Promise barriers hold each batch until four lookups or four signed worker calls have actually entered their respective handlers. The test releases each batch before the next phase.

| Check | Expected outcome |
| --- | --- |
| Isolation | Every dispatch matches its own profile, file and job. Other owners cannot read the result. Every model turn has browser access disabled and no host grants. |
| Tool access | 24 synthetic lookups contain only the requested query and routing fields. Four disallowed tool requests fail before a lookup. |
| Overlap | Four simultaneous lookups in each lookup phase and four simultaneous agent jobs in each execution phase. |
| Idempotency | 24 duplicate requests during lookup return busy. 36 completed admissions replay their existing IDs. 36 altered payloads using those IDs conflict. |
| Accounting | One queued cancellation refunds its reservation. Each account completes nine tasks and has nine distinct quota receipts. Four further attempts hit the cap without leaving extra records. |
| Completion | 36 unique signed releases, 36 distinct saved results and no foreign key violations. |

The fixture uses an in-memory database, a controlled worker clock, real request validation, admission and signed policy callbacks. Native tools, model responses and verification are local fixtures. The diagnostic counts describe this run. They do not establish production throughput, provider billing or performance under live traffic.
