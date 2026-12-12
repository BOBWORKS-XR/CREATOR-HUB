# Creator Hub maintenance transition

Status: working plan for the Windows candidate, not an end-of-support date or
release approval. Keep the existing download and working connections available.
There is no reason to uninstall Hub to try a Kit guide.

## What users keep

- **Existing creators:** leave working AI client entries, project selections,
  preferences and Unity bridges in place. Check the project and live Editor
  before acting. A saved entry or queued command is not evidence that Unity
  accepted it. After an interrupted operation inspect the outcome before retrying.
- **New creators:** the Kit supplies guidance. An appropriate bridge supplies
  Unity tools; without one, use the manual steps. A guide cannot grant a tool
  or add an SDK feature. Check the project's actual package and ports.
- **Maintainers:** move reusable lessons into the relevant Kit guides. Keep
  the graph inspector separate from the knowledge changes. Contribute
  reproducible examples, never private feedback, project paths or user files.
  Keep the existing MCP usable without requiring a second skill installation.

## When a service or package changes

| Dependency | Safe path | What still needs support |
|---|---|---|
| Creator SDK registry | Resolve a stable version and its dependencies before creation. If lookup fails, retry or explicitly choose a known recipe. | Changed package names, sources, Unity requirements or incompatible dependencies need review. Never silently downgrade. |
| Existing Unity project | Check for embedded and local SDKs before proposing repair. Back up the entire project before reviewing replacement in the SDK's own Setup window. | A matching version does not prove a matching build. Do not delete custom packages, replace a working render pipeline or remove a Unity lock. |
| Unity Hub or Editor discovery | Keep saved projects. Add a folder manually or open the matching Editor through Unity Hub. | Recheck registration, opening and custom Editor locations when Unity changes its CLI, registry or file format. Failed discovery does not prove an Editor is missing. |
| Live SDK docs and Kit guides | Use the bundled SDK reference offline. Use a local Kit installation for offline guides. Online Kit results are optional community advice; the cache lasts only for the MCP session. | A moved repository, renamed index or incompatible guide must not become an automatic download or execution path. Recheck the offline snapshot's licence, provenance and limits before updating it. |
| MCP runtime or client | Keep existing per-project bindings and shared routes distinct. Check which project answers after restarting the client. | A missing or damaged runtime needs verified recovery, not an arbitrary executable or a global client rewrite. Do not assume a running session proves new connections work. |
| Hub updates | Keep the installed version usable if discovery fails. Retry from Home once the service returns. | Retain signed metadata, original downloads, stable identity, rollback evidence and the old-client response size limit. Do not redirect legacy feeds or weaken verification. |

## Before switching to maintenance only

Use disposable Windows profiles and test the exact candidate. Keep a baseline
of versions, file hashes, settings, project list, client entries and routes.
Record what changed and retain recovery evidence. A failed gate holds the
transition; an offline lookup or browser test cannot certify an installer.

1. Run fresh setup and upgrade from the previous stable Windows build. Test
   cancellation before replacement, retry after closing Hub, a temporary
   file lock, failed verification, interrupted download and normal restart.
   Count prompts at each step. No prompt should repeat without a new decision
   or a fresh check; no force-close or bypass of a failed check.
2. With the update service unavailable or slow, verify Projects, Setup and MCP
   recover without racing an installation or project operation. In the Windows
   candidate the read-only request runs outside the operation lock. Let a
   delayed response return while a tool holds that lock. Saving update records
   and installing still require the lock. Check Cancel during a download.
3. Check one returning profile and one clean profile end to end using the
   actual distributed Kit, without lab helpers. Sync twice and compare every
   copied guide, catalogue and rules file, not just the skill headers. Verify
   recovery after interruption and test the no-bridge path.
4. With Hub closed and online lookups unavailable, start two independent MCP
   clients, verify their distinct project bindings, restart and repeat. Check
   stale Editor results, alternate runtime routes and missing runtime recovery.
   Verify real Unity separately from simulated clients and compare settings
   and untouched project files to baseline.
5. On disposable projects validate current registry creation, close and
   reopen in Unity, inspect without needless repair, then test a local SDK
   copy. Verify player-only features in the player, not by graph validation.
6. Require the [release gates](RELEASE-GATES.md) and
   [publication checklist](HUB-PUBLICATION-CHECKLIST.md) before considering
   a final update. Public staging requires separate approval. Only then test
   prior-stable public discovery, cancellation, signed install, automatic
   restart, exact hashes and preservation before any promotion.

After those checks, decide whether to announce maintenance only. Keep an
emergency path for data loss, wrong-project edits, security issues or a
breaking upstream change. New guidance can be maintained in the Kit without
promising indefinite compatibility with future Unity or SDK releases.

## Local checks and remaining evidence

These are source and disposable fixture results, not approval of a new build.

- All 754 browser checks passed. Setup and MCP opened during stalled discovery;
  downloading paused conflicting actions including Open. Cancel restored both
  tools with their unsaved entries. A late progress event did not restore
  Cancel. The earlier 750/751 run missed a stylesheet in the retired community
  fixture at 680 px. Loading the same stylesheet locally and handling pending
  restore in the fixture passed 66 focused checks with the width assertions
  intact, before the full rerun.
- Integrated Windows update, operation and migration tests: 151 passed,
  3 ignored. The delayed check could not write while a workflow owned the
  lock or shutdown had started. A separate project, preference and installer
  preflight selection passed 53 checks, with 1 ignored. Isolated MCP settings
  tests: 66 passed, 2 ignored. No live inventory was required.
- Reproduced the previous lockout with 33 completed records and one pending
  change. The new scan verifies up to 128 retained records, counting only
  unfinished changes towards the limit of 32. It stops for manual review on
  invalid evidence or excess records; it never prunes files to fit.
- MCP: the broader run passed 406 checks before the two-client case was
  added. That case then passed against compiled source and the same isolated
  bundle (12 connection and shutdown tests plus the smoke checks). Two SDK
  clients with different explicit project paths shared one saved profile,
  exchanged session selections, closed and restarted in reverse order.
  Each returned to its original binding with all six routing tools and a
  byte-identical fixture. This tests the server, not client config discovery.
  With fetch unavailable, a new core session without a project returned
  bundled Inventory Objects and Udon guidance, reported Kit unavailable
  and wrote no profile files.
- Windows router: 8 isolated checks passed with test generations of the same
  MCP bundle. Old sessions stayed connected, new ones used the new generation,
  and invalid or older payloads were refused. This is not a transition from
  the shipped MCP or a live Codex and Unity test.
- Installer fixtures covered temporary and persistent locks. In a separate
  16-case comparison, cancelling at Install stopped before copying the test
  payload. The current installer still needs one final dismissal at that
  stage. An immediate exit skipped the failure callback. Keep the final page
  until the previous-install removal path has been tested. Check both upgrade
  and manual reinstall, including any legacy MSI migration; verify the old
  app can still start or there is a tested recovery path after cancellation.

## Next Windows qualification

Use the [0.1.28 baseline and prior evidence](RELEASE-0.1.28.md). This checkout
still identifies as 0.1.28. Do not reuse its version or signatures for
different product bytes. Test the actual new runtime against the shipped one,
not two copies of the lab bundle. Review the version-specific release workflow
and bring forward the separate Windows validation harness before packaging.
Do not treat the previous qualification as evidence for this candidate.

The route UI and reviewed 0.1.27 script checks passed (23). Two historic
checks do not pass against this product checkout: the direct-update test
expects 0.1.16 (16 passed, 1 optional receipt skipped on its matching source),
and the 0.1.17 outgoing test expects a separate validation workflow and
drivers. Keep those historical checks intact. The exact signed update,
restart, live Editor and client reconnection still need the gates above.
