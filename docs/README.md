# `docs/` — Built & Operational

Documentation for what the system **already does** and **how to operate it**: runbooks, deployment guides, dashboards, RMF/ATO artifacts, SOPs.

This folder grows as the system is built.

## Status

Empty. Operational docs will be added as components ship.

## Conventions

- **Naming:** lowercase, hyphen-separated. Group by audience or system when it grows (`docs/runbooks/`, `docs/dashboards/`, `docs/rmf/`).
- **Living:** these docs are expected to drift from reality if not maintained. Every doc has an owner and a "last verified" date.
- **Evidence-grade:** in defense contexts, these are the artifacts reviewed during ATO. Write them to be auditable, not just informative.

## Subfolders to expect

- `docs/deployment/` — how to deploy each component
- `docs/runbooks/` — incident response and operational procedures
- `docs/dashboards/` — exported dashboards with explanation
- `docs/rmf/` — RMF/ATO artifacts when defense work begins (SSP, control mappings, test results)
