# Issue tracker

## Local Markdown

By default, keep specs and tickets under the ignored `.scratch/` directory in the checkout that owns the work. A request to publish to this tracker creates local files. Keep them out of Git and GitHub.

- One feature per directory: `.scratch/<feature-slug>/`
- The spec is `.scratch/<feature-slug>/spec.md`
- Implementation issues are one file per ticket at `.scratch/<feature-slug>/issues/<NN>-<slug>.md`, numbered from `01`, never a single combined tickets file
- List prerequisite ticket numbers under `Blocked by`. Use `None` when the ticket can start immediately.
- Triage state is recorded as a `Status:` line near the top of each issue file (see [Triage labels](triage-labels.md))
- Comments and conversation history append to the bottom of the file under a `## Comments` heading

Resolve a feature and number to its issue file and the feature’s spec. In a linked worktree, use the original checkout's tracker if the local files are absent. Check `git worktree list` and read the originals in place. If the reference is ambiguous, ask.

Before starting, check that every prerequisite is complete. To close a ticket, check off its verified acceptance criteria, record completion and link the evidence under `## Comments`. Leave unverified work open.

## GitHub

For a GitHub URL or `#N`, use `gh issue view N -R kamp-us/demlik --json number,title,body,comments,labels,state,parent,blockedBy` and read the linked spec and blockers. Keep updates on the referenced issue. A local ticket number is scoped to its feature. It never identifies a GitHub issue.

**PRs as a request surface: no.**

## Wayfinding operations

Used by `/wayfinder`. The **map** is a file with one **child** file per ticket.

- **Map**: `.scratch/<effort>/map.md` (the Notes / Decisions-so-far / Fog body).
- **Child ticket**: `.scratch/<effort>/issues/NN-<slug>.md`, numbered from `01`, with the question in the body. A `Type:` line records the ticket type (`research`/`prototype`/`grilling`/`task`); a `Status:` line records `claimed`/`resolved`.
- **Blocking**: a `Blocked by: NN, NN` line near the top. A ticket is unblocked when every file it lists is `resolved`.
- **Frontier**: scan `.scratch/<effort>/issues/` for files that are open, unblocked, and unclaimed; first by number wins.
- **Claim**: set `Status: claimed` and save before any work.
- **Resolve**: append the answer under an `## Answer` heading, set `Status: resolved`, then add a context pointer (gist + link) under the `## Decisions so far` heading in `map.md`.
