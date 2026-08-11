# ADR 0001: Use site-scoped Note Sets and composite Note References

- Status: accepted
- Date: 2026-08-11

## Context

LiberNote previously treated a generated `noteid` as global identity and stored one implicit collection per website. Selective import, independent versions of annotations for one website, and deterministic cross-set navigation require an explicit owner for every note.

## Decision

A Note Set belongs to exactly one Site. Every Site owns a permanent `default` Note Set and independently remembers one Active Note Set. A Note is identified by `{siteKey, setId, noteId}`; its `noteId` is unique only inside the target Note Set.

Storage keys use encoded site, set, path and note components. List queries read note summaries; DOM snapshots and screenshots live in separately loaded assets. Import maps each source Note Set to merge, replace, or create-new behavior without exposing internal storage keys in the backup envelope.

## Consequences

- The same imported note can exist in several independent Note Sets without collision.
- Navigation and mutation APIs must carry a complete Note Reference.
- Switching sets is a session lifecycle operation, not a list filter.
- Legacy data requires an idempotent, checkpointed migration into each Site's default set.
- Storage operations and import transactions have more coordination work, but the domain boundary remains stable if the internal key layout changes.

## Alternatives considered

- Global Note Sets were rejected because one selection would unexpectedly affect unrelated websites.
- Treating sets as aggregate-page filters was rejected because page annotations would still share identity and lifecycle.
- Keeping `noteid` globally unique was rejected because importing one backup into multiple sets should create independent copies without rewriting user data.
