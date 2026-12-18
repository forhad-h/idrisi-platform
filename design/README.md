# `design/` — Architecture & Design

Living documents that capture **how we think about the system**: research, comparisons, architecture exploration, and Architecture Decision Records (ADRs).

Update freely as the design evolves.

## Contents

| File | Topic |
|---|---|
| [`observability.md`](./observability.md) | Observability stack — OpenObserve for dev, Grafana stack for prod, hardening layer for defense. |
| [`build-roadmap.md`](./build-roadmap.md) | Sequenced 18-plan roadmap (Plans 00–17) that delivers `README.md` §9, **map-first**: the first live map slice, then telemetry. Each plan is 1–3 days, end-to-end verifiable, and moves the project from demo to production-grade. |

## Conventions

- **Naming:** lowercase, hyphen-separated (kebab-case). One concept per file when possible.
- **Status:** every doc carries a `Status:` line (`Draft` · `Proposed` · `Accepted` · `Superseded`).
- **Decisions:** when a design decision is made, capture it as a short ADR in this folder named `adr-NNNN-short-name.md`. Link it from any doc that depends on it.
- **Sequencing:** [`build-roadmap.md`](./build-roadmap.md) is the canonical "what order do we work in" document. Plans are small, shippable, and end-to-end verifiable.

## Coming next

- `architecture.md` — top-level system architecture diagram and rationale
- `adr-0001-opentelemetry-as-neutral-agent.md`
- `adr-0002-graduation-path-openobserve-to-grafana-stack.md`
- `adr-0003-why-h3-over-geohash.md`
- `adr-0004-why-maplibre-over-mapbox-gl.md`
