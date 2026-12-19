# Draft Omega <-> NightMart Contracts (v1.0.0-draft)

All 6 files in this directory are **draft** contracts so `nightmart-demo` can build Stages 3–7 without blocking on `nightshift-agent`.
Once Favian confirms final field names, update these JSON files in one commit.

| File | Purpose |
| --- | --- |
| `incident-cohort.json` | Incident ID, defect fixture, base SHA, target vs control cohort |
| `reproduction-result.json` | Machine-readable Playwright reproduction output and evidence refs |
| `repair-task.json` | Bounded Tirion repair task with `allowed_paths` and `forbidden_paths` |
| `verification-result.json` | Independent check matrix (`PASS`/`FAIL`/`PENDING`/`UNAVAILABLE`) and final state |
| `evidence-layout.json` | Deterministic artifact paths and secret-redaction rules |
| `omega-policy.json` | Retries, timeouts, idempotency, and escalation rules |
