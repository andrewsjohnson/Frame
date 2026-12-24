# Frame development workflow

Frame is a typed UI language targeting React. Read [README](README.md), [release record and roadmap](frame/docs/roadmap.md), [compatibility](frame/docs/compatibility.md), and the closest scoped AGENTS.md (notably [frame/AGENTS.md](frame/AGENTS.md)) before changing code. Scoped instructions remain authoritative for that area.

## Sources of truth

- [GitHub Issues](https://github.com/andrewsjohnson/Frame/issues) is the actionable backlog. The roadmap holds direction and release history, not a second task-status list.
- An issue records objective, scope, acceptance criteria, priority (P0–P3), area, dependencies and status. Use issue numbers in branches, commits and PRs.
- P0 is release-blocking/correctness; P1 is important; P2 is improvement; P3 is exploration. Verify actual state before starting: descriptions of proposed gaps are not proof.
- Do not change licensing, publish packages, change repository visibility, or introduce an incompatible public contract without owner approval.

## Pick up and coordinate work

1. Fetch current main, inspect open issues, PRs, comments and relevant code. Respect dependencies and existing stacked PRs. Search before opening issues.
2. Select highest-priority unblocked work. If unclear, propose a bounded reproduction/design issue first. Do not treat owner decisions or physical-device checks as runnable automated tasks.
3. Record a claim in the issue (session/worker identifier, scope, branch and UTC time); check for competing claims and PRs before editing. Use status metadata/labels if available. A comment or label is not a lock: a single coordinator must allocate exclusive work and reconcile concurrent claims. Without a coordinator, avoid overlapping concurrent changes. Resume stale claims only after checking the existing work and documenting handoff.
4. Make a dedicated branch (e.g. issue-11/conditional-await) and use a separate worktree for each concurrent change. Keep unrelated changes and generated artifacts out of the branch. Avoid rewriting other agents' branches.
5. Implement the smallest coherent change; update tests, docs and examples. Include issue references and evidence in the PR. If not complete, open a draft or leave a progress comment with exact remaining tasks.
6. Review the diff independently and verify acceptance criteria. Merge only when authorized by the owner or an explicit task to merge, with required checks passing and conflicts resolved. Do not bypass required checks; record any unavailable/manual checks and keep affected criteria open.
7. Use `Fixes #N` only when a PR fully satisfies the issue; otherwise use `Refs #N`. Document test commands/results and known limitations. Close only after merge and verification (or an explicit evidence-backed decision not to pursue). Report newly discovered work as a separate linked issue.

## Validation

At minimum run relevant checks; compiler/runtime changes require `cd frame && npm test`, `npm run test:node` and `node tools/verify-rc.mjs`; editor changes use `cd editors/vscode && npm ci && npm test`; Relay changes use `cd Relay && npm ci && npm test`. Use the release record for full browser, host and release checks. Rebuild affected standalone HTML outputs and confirm the generated artifacts match source. Treat measurements as evidence, not universal speed guarantees. Never claim CI or manual hardware coverage until observed.

Maintain the 1.x compatibility contract unless an approved major-release decision says otherwise. Keep public issues and PRs free of credentials and private user data.
