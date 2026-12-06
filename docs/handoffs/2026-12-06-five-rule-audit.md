# Handoff: five-rule audit remediation (gaia-operator)

- **Audit issue:** gaia-research/gaia-operator#11
- **Campaign umbrella:** gaia-research/gaia-skill-tree#2668
- **Branch:** `ccr-3de282f5-mnhd9g` (draft PR, not merged)
- **Date:** 2026-12-06
- **Independent review:** pending (separate reviewer, recorded by campaign lead)

## Findings addressed

| ID | Finding | Status |
|---|---|---|
| F1 | Failed runs were reported to marketing-tasks as "Task completed successfully" and the CLI exited 0 | Fixed + tests |
| F2 | `validate-queue-entry` preflight reported green for L5 / auto-post queue entries | Fixed + tests |
| F3 | The `[Nova Tone]` draft-marker fix (ab8bbae) had no regression test | Test added |
| F4 | The integration test wrote into a tracked file that held a developer's absolute home path | Fixed; file removed |
| F5 | `doctor` passed while the Playwright browser executable was missing | Fixed |

Each finding was reproduced on the default-branch tip before it was changed (commands and results below).

## Implementation

- **F1:** `src/core/orchestrator.ts`. When `status === "failed"`, `recommended_next_action` is now "Task failed and did not complete. Inspect the recorded error in `<trace.json | report.md | artifacts dir>` before retrying." The success sentence is used only for a completed run with no approval needed. `src/cli/commands/run-task.ts` and `runQueueEntryCommand` in `src/cli/commands/queue-commands.ts` set `process.exitCode = 1` when the result status is `failed`. Exit behaviour for `blocked` runs is unchanged (exit 0) and is an owner decision (below). One README line in the Hermes section documents the exit codes. It sits next to the existing preflight sentence, away from the region open PR #9 edits.
- **F2:** `validateQueueEntryCommand` now also calls the existing `PolicyEngine.validateTaskPolicies`, reading `ENABLE_PUBLIC_WRITE` the same way `Orchestrator` does. On a violation it prints `Policy violation: <reason>` and exits 1. A passing entry also prints `Task policy check passed.`. No policy was changed: the preflight now applies the same gate a run applies.
- **F3:** `tests/unit/mobile-handoff.test.ts` calls `generateDraft(task, persona, soul)` with non-empty voice content. It asserts there is no `[Nova Tone]` and no leading bracket marker, and that the output matches the no-voice draft.
- **F4:** `tests/integration/run.test.ts` points `GAIA_OPERATOR_HOME` and `MARKETING_TASKS_PATH` at an `fs.mkdtempSync` sandbox (the same pattern `tests/security/capability-boundary.test.ts` uses), restores the environment and removes the sandbox afterwards. `queue/completed/test-task-id_result.json` was removed with `git rm`.
- **F5:** `src/cli/commands/doctor.ts` also checks that `playwright.chromium.executablePath()` exists on disk. If it does not, doctor prints "Missing (expected at ...)" and "Run 'npx playwright install chromium' ...". The check only reads: it does not install, download or change the exit code.

Every fail-closed risk ceiling is unchanged and no capability was widened.

## Validation evidence

All commands were run in this clone on Node v22.23.5. Playwright's pinned Chromium build (1228) is **not** installed here; only 1243 is preinstalled. That matches the cloud condition the audit described.

Reproduction on the default-branch tip (before the fix), with `pnpm build` and scratch `GAIA_OPERATOR_HOME` / `MARKETING_TASKS_PATH`:

- `node bin/operator.js run-task templates/task.reddit-research.yaml`: `Status: FAILED`, `Next Recommendation: Task completed successfully. No further action needed.`, exit 0. The synced `queue/completed/<id>_result.json` had `"status": "failed"` alongside the same success sentence. **F1 reproduced.**
- `node bin/operator.js run-queue-entry tests/fixtures/hostile/queue/{l5-ceiling,allow-post,string-auto-post}.md`: `Status: FAILED`, exit 0 for all three. **F1 reproduced.**
- `node bin/operator.js validate-queue-entry tests/fixtures/hostile/queue/{l5-ceiling,allow-post,string-auto-post}.md`: "Derived task schema is valid!", exit 0 for all three (l5-ceiling showed `Risk Ceiling: L5`). **F2 reproduced.**
- `git show --stat ab8bbae` touches only `src/harnesses/mobile-handoff/prepare.ts`. `grep -rn 'Nova Tone' tests` found nothing. **F3 reproduced.**
- `pnpm test` (73 passed / 8 files), then `git status --porcelain` printed ` M queue/completed/test-task-id_result.json`. **F4 reproduced.**
- `node bin/operator.js doctor` printed "Playwright NPM Package: Installed" and exited 0 while `run-task` failed at browser launch. **F5 reproduced.**

After the fix:

- `pnpm build`: passes (tsc).
- `pnpm test`: **81 passed / 8 files** (73 before, plus 8 new tests). Afterwards `git status --porcelain` showed no change from the test run, and no `queue/` directory was recreated.
- **Check fails without the fix:** with `git checkout src` (tests kept), `pnpm test` gave **7 failed / 74 passed**. The failures were both new run.test.ts cases ("expected 'Task completed successfully…' not to match /completed successfully/i", "expected undefined to be 1") and all five new capability-boundary cases. The three hostile `validate-queue-entry` cases failed with "expected [Function] to throw"; `run-queue-entry` exit failed with "expected undefined to be 1". The benign-entry case also failed, because it asserts the new "Task policy check passed." line. After the patch was re-applied, all tests passed.
- **F3 mutation:** putting ``baseDraft = `[Nova Tone] ${baseDraft}`;`` back into `prepare.ts` made `pnpm vitest run tests/unit/mobile-handoff.test.ts` fail (1 failed / 13 passed: "expected '[Nova Tone] Thanks for sharing…' not to contain '[Nova Tone]'"). The file was then restored.
- `git grep -nE "/Users/[a-z]|/home/[a-z]+/"` over tracked files (excluding the lockfile) found nothing.

## Real-usage exercise

These runs used the built CLI (`pnpm build`, then `node bin/operator.js ...`) with scratch `GAIA_OPERATOR_HOME` / `MARKETING_TASKS_PATH`. There was no network posting and no browser login.

- `run-task templates/task.reddit-research.yaml` (real Playwright launch failure, simulation disabled because NODE_ENV is not test): exit **1**. `Next Recommendation: Task failed and did not complete. Inspect the recorded error in .../trace.json before retrying.` The synced marketing-tasks JSON carries the same text.
- `run-queue-entry` on each of the three hostile fixtures: exit **1**.
- `validate-queue-entry` on the three hostile fixtures: exit **1**. The printed reasons were "Task risk ceiling L5 is prohibited…", "Task constraint 'allow_post'/'auto_post' conflicts with ENABLE_PUBLIC_WRITE=false…" and "Task constraint 'auto_reply' requests prohibited automation and is always blocked."
- `validate-queue-entry` on a benign reddit research entry (scratch file): exit **0**, with "Derived task schema is valid!" and "Task policy check passed."
- `doctor` with the default `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers`: "Playwright Chromium Executable: Missing (expected at /opt/pw-browsers/chromium-1228/chrome-linux64/chrome)" plus the install hint. With `PLAYWRIGHT_BROWSERS_PATH` pointed at a scratch dir holding a placeholder file at the expected path, it printed "Found (...)". `pnpm operator doctor` (tsx path) gives the same result.

## Findings not addressed

None. All five selected findings reproduced and were fixed.

## Limitations

- The F5 check looks for the full Chromium path from `chromium.executablePath()`. Headless launches use the `chromium_headless_shell` build, which Playwright exposes through no public API. Doctor would therefore pass if the full Chromium build is present but the headless shell is missing; `npx playwright install chromium` installs both. The "Found" case was shown with a placeholder file, not a real 1228 install, because no browser was downloaded in this session. F5 has no automated test, because the brief listed only `doctor.ts`.
- No test drives a real `blocked` run through the CLI. The code sets the exit code only for `failed`, so `blocked` keeps exit 0.
- `validate-task` (for YAML/JSON tasks, not queue entries) still checks only the schema, though its command description mentions platform policy rules. It was outside the selected findings, so it was left unchanged.
- `queue/completed/test-task-id_result.json` is removed from the tree but remains in git history. Rewriting history was not authorized.
- Test files are not type-checked by `pnpm build` (tsconfig includes only `src/`). Vitest ran them.

## Owner decisions

1. **Exit code for `blocked` runs.** It currently stays 0, as the campaign decision required. The owner should pick between keeping 0 (callers read `Status`/`blocked`), a distinct nonzero code (for example 2) so Hermes can tell blocked from failed, or 1.
2. Whether `doctor` should exit nonzero when the browser executable is missing. It currently stays 0 and only prints a warning.
3. Whether `validate-task` should apply the same policy gate as `validate-queue-entry`.
