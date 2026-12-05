## Summary

<!-- What changed and why, in 1-3 sentences. -->

## Traceability

- Requirement IDs: <!-- FR-### / NFR-###; every change references at least one (AGENTS.md §4) -->
- Origin: <!-- issue/ticket, user request quote, or decision link; say so if no ID exists -->
- Docs updated: <!-- requirements / design / traceability / lifecycle; "-" if behaviour is unchanged -->

## Type of change

- [ ] feat
- [ ] fix
- [ ] docs
- [ ] refactor / perf
- [ ] test
- [ ] build / ci / chore

## Verification (evidence, not intention)

| Check | Command | Result |
|---|---|---|
| Tests | `bun run test` | |
| Full suite | `DB_PATH=:memory: bun test` | |
| Doc lint | `bun run lint:docs` | |
| Diff hygiene | `git diff --check` | |
| Manual / browser | <!-- what you opened, and what you could not check --> | |

## Version closure checklist

Complete this section only when the PR closes a version; delete it otherwise. The phases, artifacts and exit criteria are defined in `AGENTS.md` §12.1 and the phase status is tracked in `docs/lifecycle.md`.

- [ ] **Requirements:** `docs/requirements-vN.md` has IDs, MoSCoW and acceptance criteria; §0 Predecessor gate cites the previous evaluation verdict
- [ ] **Design:** every in-scope FR has an entity/endpoint/UI home; open decisions have owners
- [ ] **Development:** all Must items implemented; docs match behaviour; CI green
- [ ] **Testing:** every in-scope requirement has a named test or recorded manual evidence in `docs/traceability.md`; no Must is untested
- [ ] **Evaluation:** verdict recorded (Complete / Complete with accepted deviations / Not complete) in the version's requirements doc; every deviation has an owner and target version
- [ ] **Deployment:** the target environment is verified working, not merely uploaded; rollback plan recorded
- [ ] **Monitoring:** findings are triaged into the next version's backlog
- [ ] **Ledger:** `docs/lifecycle.md` rows and the gate table are updated
- [ ] **Next version:** `docs/requirements-vN+1.md` §0 cites this evaluation

## Risks and rollback

<!-- What could break, how it would be detected, and how to undo it. -->

## Review notes

<!-- Decisions taken, alternatives rejected, and anything left unverified. -->
