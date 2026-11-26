---
name: release
description: Prepares and publishes a wuFlow release — version, changelogs, Artifact Hub annotations, docs, all tests and scans, Sonar, container image, Helm chart, GitHub, wiki.
argument-hint: "prepare|publish"
disable-model-invocation: true
---

Mode `$ARGUMENTS`:
- `prepare` (P1–P7): everything local and reversible; ends with the release merged into the local main.
- `publish` (U1–U8): everything public. The user starts it once they decided the release goes out.
- Anything else: ask which mode.

## Rules for both modes
- Commits, pushes, the merge, `helm` and the release scripts ask the user (ask rules).
  If the user declines, stop and report — never try another way.
- Checkpoint = say what to check and where, then wait for the user's "ok".
- A failed step stops the run: report it, classify test failures as in CLAUDE.md "Testing". After the
  fix the user runs the mode again; every step can be repeated.
- `X.Y.Z` below = the target version from the start check.
- Local steps: if `.claude/skills/release/local.md` exists (gitignored), follow it where it says. It
  holds steps for the maintainer's own environments.
- End each mode with a short report: what was done, findings, what's next, and which files are
  still uncommitted.
- Run each command exactly as written here, from the repo root, without wrappers (`cd`, redirects,
  pipes, `echo`), so that the allow and ask rules in `.claude/settings.json` match. Run long ones
  in the background; their output file keeps the full output. Don't re-check what a script
  checks itself.

## prepare
**P1 Start and version:** `./scripts/release_check.sh prepare`. On `PROBLEM` lines stop. By `State`:
`pre` → `./scripts/new_version.sh X.Y.Z`; `final` → nothing to do; `released` → no new version was
started: propose the next patch version, ask, then `./scripts/new_version.sh <version>`.

**P2 Changelogs and Artifact Hub.** Base: `git log --oneline main..HEAD` and `git diff main...HEAD`.
- `CHANGELOG.md`, section `# X.Y.Z`: propose missing user-facing lines (CLAUDE.md "Writing"); add
  them after the user's ok.
- `home-assistant-addon/CHANGELOG.md`: the same section with identical lines, at the top.
- `chart/CHANGELOG.md`, section `# X.Y.Z`: the chart changes (`git diff main...HEAD -- chart/`) plus
  the line `Bumped app version to X.Y.Z`.
- `chart/Chart.yaml`, `artifacthub.io/changes`: first entry `kind: changed`, `description: wuFlow X.Y.Z`,
  link "Release notes" → `https://github.com/pwurbs/wuflow/releases/tag/vX.Y.Z`; then one entry per
  chart change. Kinds: added, changed, deprecated, removed, fixed, security — by effect, `security`
  only for actual security fixes.
- `artifacthub.io/containsSecurityUpdates`: propose `"true"` if the app or the chart has a security
  change, else `"false"`; the user decides.

**P3 Docs:** run the doc-sync agent on the release diff (`main...HEAD`). Then check that docs/,
README.md, docs/swagger.json and chart/README.md cover every change; report gaps.

**P4 Tests and scans on the feature branch**, in this order; run long ones in the background.
Steps 1–3 also write the coverage and gosec reports that the Sonar scan in P7 uploads.
1. `go test -coverprofile=backend/test-results/coverage.out ./backend/...`
2. `./scripts/go_checks.sh`
3. `cd static/js && npm run typecheck && npm run test:coverage`, and `cd playwright && npm run typecheck`
4. `./scripts/go_race_fuzz.sh`
5. `./scripts/check_dependencies.sh` — no pass/fail: list outstanding updates and npm audit /
   govulncheck findings; the user decides whether one blocks the release.
6. `./scripts/run_wapiti_scan.sh` — findings from `test-results/wapiti/` (console log, reports);
   compare with the known false positive in scripts/README.md and the accepted risks in
   docs/security-guidelines.md.
7. `helm lint chart --set ingress.host=wuflow.example.com` (the chart requires a host)
8. `./scripts/trivy_scan.sh` — builds the arm64 image `wuflow:X.Y.Z` and lists HIGH/CRITICAL findings.
9. `cd playwright && npm test` — last, as the full E2E run (CLAUDE.md "Testing"); P6's fast-forward
   puts exactly this state on main, so a failure stops the run before main changes.

**P5 Commit** all release changes on the feature branch, one commit:
`chore(release): Finalized changelog and version for X.Y.Z`.

**P6 Merge:** on the feature branch `git fetch . <feature branch>:main`, then `git checkout main`.
The fetch moves main without writing files: the sandbox keeps `.claude/skills` and `.vscode`
read-only, so checking out the old main would fail on them. After the fetch both branches hold the
same files and the checkout writes none. The fetch allows only a fast-forward (never prefix the
branch with `+`, that forces it) and asks the user (ask rule `git *fetch . *` in
`~/.claude/settings.json`). If it is rejected as non-fast-forward, stop: main then differs from what
P4 tested.

**P7 Sonar on main:** `./scripts/sonar_scan.sh`, then `./scripts/sonar_results.sh`. Only the
quality gate counts here: if it failed, stop and report the failed conditions; the fix belongs on the
feature branch. Mention the number of open issues on main for information, without classifying them.

Next: `/release publish`, once the user decided the release goes out.

## publish
**U1 Start:** `./scripts/release_check.sh publish`; on `PROBLEM` lines stop. Then
`./scripts/sonar_results.sh`: the quality gate on main must be OK and the analysis must be of HEAD;
otherwise stop. Publish may run days after prepare: this is the check that main is still the state
P4 and P7 tested. The release tags exist only on GitHub, so later diffs start from the last
release's release commit:
`git log -1 --format=%h --grep='^chore(release): Finalized changelog and version for <last release>$' main`.

**U2 Image:** `./scripts/image_release.sh` — builds and pushes the multi-arch image. Both release
scripts read the token from the keychain item `ghcr-push-token`, which asks the user for the
keychain password. If a script stops because it could not read the item, stop: the user creates it
(scripts/README.md) or runs the matching VS Code task.

**U3 Chart:** `./scripts/helm_release.sh`. Checkpoint: the chart package on GitHub (Artifact Hub picks it up later).

**U4 Push main:** `git push origin main`.

**U5 Checkpoint:** the GitHub security report (Security tab of pwurbs/wuflow), together with the
checks `local.md` assigns to U5.

**U6 Wiki:** run the doc-sync agent once more, on `git diff <release commit> main -- docs/ README.md`
(release commit from U1), so that the wiki matches main. Then in `../wuflow.wiki`: if `git status` shows changes, commit
`Changes for X.Y.Z`; if it is ahead of `origin`, push.

**U7 GitHub release:** show the release notes in the chat as one Markdown code block, ready to
paste. Base: `.github/release_template.md`:
- Highlights: a short paragraph on the release's focus in general terms ("This release focuses
  on …"), not a list of the changes.
- All other lines are the lines of `CHANGELOG.md` `# X.Y.Z`, each in its section, worded as in the
  changelog; only a prefix the section heading already says (`Security:`, `Docs:`) is dropped.
  Drop empty sections.
- Breaking Changes: for a change that needs action after the upgrade, one line saying what to do;
  it repeats an entry from another section. A changelog line with the prefix `Breaking:` goes
  here without the prefix, and under its own section too.
- New Features: only new functions users see in the app; Helm chart lines go under Maintenance.

Checkpoint: the user creates the release with tag `vX.Y.Z` on main. Then check both:
`curl -s 'https://api.github.com/repos/pwurbs/wuflow/releases?per_page=1'` shows `vX.Y.Z` with
`"draft": false` (the single-release endpoint lags behind), and `git ls-remote --tags origin vX.Y.Z`
points to `git rev-parse main`.

**U8 Local steps** from `local.md`, if it exists.
