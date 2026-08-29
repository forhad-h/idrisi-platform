# `specs/` — Buildable Specifications

Concrete, versioned specifications that code and infrastructure are built against. These are contracts, not exploration — once accepted, changes go through review.

When a design doc graduates to a stable contract (schemas, interface definitions, deployment specs), it lives here.

## Status

Empty. Specifications will be added as the design in `design/` firms up.

## Conventions

- **Naming:** lowercase, hyphen-separated. Group by domain if it grows (`specs/observability/`, `specs/data/`).
- **Versioned:** each spec carries a version (`v0.1`, `v1.0`). Changes bump the version and the changelog.
- **Linked:** every spec references the design decision(s) that justify it (link to `design/adr-NNNN-*.md`).
