# 00. Baseline

**Tested commit:** `384a345` (`origin/main`, merge of PR #110). **Node:** v22.23.5, pnpm 11.28.6.
**Machine:** one 8-core MacBook shared with the other test-37 workers (load average 5 to 9 during the gates).
**Database:** own container `t37-base-db` (postgres:18-alpine, 127.0.0.1:5440, data in memory), init scripts of `infra/postgres/init` mounted, test DB `erp_test37_base`, e2e DB `erp_e2e`. Ports 5432 and 5433 were never used. API on 3003, web on 3005.
**Logs and results:** `e2e/artifacts/test-37/baseline/` (`summary.txt` lists every step with exit code and seconds).

## How to rerun

```bash
bash e2e/test-37/baseline.sh            # db, gates, three Playwright projects, cleanup
bash e2e/test-37/baseline.sh rerun-failed   # the reruns of section 3 (stack up, last-failed, mobile.spec)
```

Single steps: `db`, `gates`, `retest`, `e2e`, `down`, `one <project> <spec[:line]>`.
The gates run with `--force` (turbo shares its cache between worktrees, a replayed result is not a baseline) and `--concurrency=1`, chosen up front because of the load.
Env: `DATABASE_URL_TEST` and `DATABASE_URL` point at 5440, `NEXT_PUBLIC_API_URL=http://localhost:3003` for the build (the bundle contains `localhost:3003`, checked).

## 1. Gates

| Command | Result | Time |
|---|---|---|
| `pnpm lint` | pass, 4/4 tasks | 106 s |
| `pnpm typecheck` | pass, 4/4 tasks | 29 s |
| `pnpm test` | **fail**: 3 API integration tests, see 1.1 | 947 s |
| `pnpm --filter @erp/web test` (turbo stopped before it) | pass, 44 files, 346 tests | 14 s |
| `pnpm --filter @erp/api test:int` (rerun, whole integration project) | pass, 95 suites, 1457 tests | 602 s |
| `NEXT_PUBLIC_API_URL=http://localhost:3003 pnpm build` | pass, 3/3 tasks | 57 s |

`@erp/shared` tests in the first run: 57 files, 887 tests, pass. First `pnpm test` API result: 126 suites passed, 3 failed; 1706 tests passed, 3 failed.

### 1.1 The three red tests of the first `pnpm test`

All three are `Exceeded timeout of 5000 ms for a test` (suites took 108 to 133 s under load):

- `test/treasury.int-spec.ts:698` "a movement backdated before it does not count"
- `test/objectives-qa.int-spec.ts:513` "counts BLs grouped on one facture of one seller once, with the same caisses and CA"
- `test/assistant.int-spec.ts:674` "drops conversations after 90 days, on the next question too"

Rerun alone (the whole integration project, one worker, same database): **all green**, 95 suites, 1457 tests. Likely cause: the 5 s Jest default against a loaded machine, not a product defect. Not proven further. Note for the owner: `pnpm test` is not reliably green on a busy laptop.
(A note on the rerun command: the first version passed the three file names after `--selectProjects`, which swallowed them as project names, so the whole integration project ran. That is what the table reports.)

## 2. Playwright, first valid run (`e2e/web/playwright.config.ts`, production build)

An earlier run was thrown away: the Mac went to sleep during it (power log: sleep 08:40, wake 08:43), the API lost its database transaction, and mobile-360 died with `fetch failed`. Its logs are kept in `baseline/invalid-run-1-machine-slept/` and count for nothing.

| Project | Passed | Failed | Not run | Time (Playwright) |
|---|---|---|---|---|
| desktop | 204 | 0 | 0 | 15.8 min (950 s) |
| mobile (Pixel 5, 393) | 195 | 3 | 6 | 17.7 min (1060 s) |
| mobile-360 | 59 | 12 | 133 | 13.3 min (800 s) |

The host slept again during this run despite `caffeinate -dimsu` (API log timestamps jump by about 6 h between the mobile and mobile-360 runs), so the times above are Playwright's own durations and the mobile-360 result is partly polluted. 0 ms failures in the JSON (9 of the 12 at mobile-360) are tests that failed in `beforeAll` or at login without running a step: a cascade, see section 3.

Failures, mobile (3) and mobile-360 (12):

1. `mobile.spec.ts:803` "every signed-in screen fits the phone (ar)" at step `/stock/vehicules/[id]`: `locator('h1').first()` not visible after 20 s (`settle`, `mobile.spec.ts:751`), 55 to 59 s. Both phone projects.
2. Same test in `fr`, same step, 59 s (mobile) and 110 s (mobile-360).
3. `mobile.spec.ts:1448` "the assistant sheet fits the phone (fr)": `HTTP 409 PLAN_LIMIT_REACHED Your plan allows 5 users (/users/invite)` in `prepareIds` (`mobile.spec.ts:270`, called from `beforeAll` at 746). After a failure Playwright restarts the worker and runs `beforeAll` again, which invites one more seller into the same tenant. A follow-on of failures 1 and 2, not an independent bug.
4. mobile-360 only, 0 to 55 s, nine tests: `objectifs-qa-41a:176`, `objectifs:408` (login `waitForURL` timeout, 30 s), `posts-41b:126`, `posts-41c:171`, `prevente:391`, `route-days:274`, `stats-qa:179`, `wilaya-41c:158`, `zones:227`.

## 3. Reruns, once, stack up, `caffeinate` on

Command: `baseline.sh rerun-failed`. Logs: `rerun-mobile-360-last-failed.txt`, `rerun-mobile-spec.txt`.

| Rerun | Result | Time |
|---|---|---|
| `--project=mobile-360 --last-failed` | 136 passed, 3 failed, 6 not run | 646 s |
| `--project=mobile --project=mobile-360 web/mobile.spec.ts` | 5 passed, 4 failed, 19 not run | 162 s |

Reading:

- The nine mobile-360 tests of failure 4 and the 133 not-run tests **pass** on rerun. They were a cascade (sleeping host, then `beforeAll` and login failures), not defects.
- **Reproducible, twice, in both phone projects:** `mobile.spec.ts:803` at `/stock/vehicules/[id]` (`ar` and `fr`): the page has no visible `h1` within 20 s after the client-side `router.push`. The `assistant sheet` test then fails again with `PLAN_LIMIT_REACHED` because of the `beforeAll` rerun described above, so it stays red whenever test 803 is red. Desktop has no such step and is green.
- Suspected, not proven: the vehicle detail page for the id that `mobile.spec.ts` resolves (`resolve(route.pattern, v)`) renders an error or empty state without an `h1`, or the route needs the truck that was created in `prepareIds`. Not dug into (task rule: no digging after a rerun). This is a pre-existing failure of `main` at `384a345`, not a phase 37 finding; test 36 reported the same screen family. Part E (`stats.spec.ts`) does not depend on it.

## 4. Counts

| Item | Value |
|---|---|
| desktop (valid run) | 204 pass, 0 fail |
| mobile (valid run + rerun) | 195 pass, 3 fail (reproduced), 6 not run |
| mobile-360 (valid run + rerun) | 59 + 136 pass across the two runs, 3 fail (reproduced), 6 not run |
| API integration | 1457 pass (rerun), 3 timeouts in the loaded first run |
| web unit | 346 pass |
| shared unit | 887 pass |

## 5. Cleanup

API and web stopped, `lsof` shows nothing on 3003 and 3005. Container `t37-base-db` removed. `e2e/artifacts/web.json` restored with `git checkout`. Only own files committed.
