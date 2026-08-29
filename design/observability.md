# Observability Approach

## Purpose

This document describes how observability is designed across this project — from local development all the way to defense-grade production deployments. The goal is twofold:

1. **Learning vehicle** — Use a single, approachable tool (OpenObserve) up front to build fluency in the end-to-end observability lifecycle (ingest, store, query, alert, dashboard).
2. **Demonstrable depth** — Architect the pipeline so the backend is **swappable**, not the system. This lets the same design serve commercial clients today and defense / regulated clients later — without rework.

The principle is simple:

> **Couple to standards. Decouple from products.**

We standardize on **OpenTelemetry (OTel)** for instrumentation, agents, and schemas. The storage and visualization layer starts with **OpenObserve** for velocity and graduates to a **CNCF-grade stack (Prometheus / Mimir, Loki, Tempo, Grafana)** when the program requires it.

---

## Why this ordering

| Stage | Tool | Reason |
|---|---|---|
| Learning & dev | **OpenObserve** | Single binary, fast to stand up, full-stack (logs/metrics/traces), good for showing working telemetry quickly. |
| Production-grade commercial | **Grafana stack** (Mimir / Loki / Tempo + Grafana) | CNCF-aligned, PromQL-native, scalable, widely accepted by enterprise clients. |
| Defense / regulated | **Grafana stack + hardening layer** | Air-gap, FIPS-enabled OS, OIDC via CAC/PIV, SBOMs, signed artifacts, audit logging. Backend-portable by design. |

OpenObserve is **not** used in defense environments — it lacks certifications and formal supply-chain controls. It is intentionally limited to development and unclassified internal use.

---

## Architecture (logical)

```
┌────────────────────┐
│ Application(s)     │
│  - OTel SDK        │
└────────┬───────────┘
         │ OTLP (gRPC/HTTP)
         ▼
┌────────────────────┐
│ OTel Collector     │   ◀── neutral agent; the seam
│  - receivers       │
│  - processors      │
│  - exporters       │
└────┬─────────┬─────┘
     │         │
     │         │   (current dev backend, swappable)
     ▼         ▼
┌─────────┐  ┌──────────────┐
│ Metrics │  │ Logs/Traces  │
│  (any)  │  │ (OpenObserve │
│         │  │  → later     │
│         │  │  Loki/Tempo) │
└─────────┘  └──────────────┘
```

Key boundary: **the Collector**. Everything to the left of it (apps, schemas, semantics) is backend-agnostic. Everything to the right is replaceable without touching apps.

---

## Phased rollout

### Phase 1 — OpenObserve (weeks 1–6)

**Goals**
- Stand up OpenObserve locally via Docker.
- Send logs, metrics, and traces from a sample application.
- Build 2–3 dashboards, 1–2 alerts.
- Understand the full ingest → store → query lifecycle.

**Why OpenObserve first**
- Single binary, no cluster.
- Good UI for learning queries and dashboards.
- Accepts OTel natively — no immediate lock-in.

**Constraints in this phase**
- OTel Collector is the only ingest path. **No direct app-to-backend coupling.**
- Schemas follow OTel semantic conventions. No vendor-specific field names.
- Dashboards exported as JSON for portability.

### Phase 2 — Standards layer (weeks 4–8, overlaps Phase 1)

**Goals**
- Make OTel Collector the **single agent** for the whole system.
- Add Prometheus alongside OpenObserve (metrics parity).
- Add Grafana for dashboards — it reads from both backends natively.
- Demonstrate that one agent, one schema, can route to multiple backends.

**This is where "system design depth" shows up**: anyone can run a product, but designing the **plumbing** that supports multiple backends is the differentiator.

### Phase 3 — Graduate to Grafana stack (weeks 8–14)

**Goals**
- Move logs → Loki (or Keep).
- Move traces → Tempo (or Jaeger).
- Move metrics → Prometheus + Mimir (or Thanos).
- Retire OpenObserve.
- **Collector config changes. Apps change nothing.**

### Phase 4 — Harden for defense-readiness (when defense work begins)

This phase does **not** start until the platform graduates. Hardening without a stable architecture is wasted work.

- Air-gap the deployment; remove all external network calls.
- Run on a FIPS-enabled OS (RHEL / Rocky Linux in FIPS mode).
- SSO via OIDC to an IdAM the program controls (CAC/PIV where required).
- SBOMs and signed images for every component.
- Tamper-evident audit logging at the platform layer.
- Map controls to NIST 800-53; pursue RMF/ATO through the program's authorizing official.

---

## What this design demonstrates

To a **commercial client**:
- "Telemetry flow is decoupled from telemetry storage."
- "Switching vendors is a config change in the Collector, not a rewrite."
- "Fast iteration with OpenObserve, prod-grade with the Grafana stack."

To a **defense client**:
- "OTel-anchored, Grafana stack, hardened OS and IAM, swappable backends."
- "Schema governed by OTel semantic conventions, not vendor formats."
- "Metrics are PromQL-shaped; alerting is portable."
- "Crypto, network, and audit come from platform/OS hardening — not from the telemetry tool itself."
- "Evidence-driven ATO artifacts (SBOMs, configs, control mappings) are first-class deliverables."

Same architecture. Different framing. That is the point.

---

## Repository layout (planned)

```
observability/
├── docker-compose.yml              # dev stack: OTel Collector + OpenObserve
├── otel/
│   ├── collector.dev.yaml          # dev: export to OpenObserve
│   ├── collector.prod.yaml         # prod: export to Loki/Tempo/Mimir
│   └── README.md
├── exporters/
│   └── sample-app/                 # tiny app emitting OTLP
├── dashboards/
│   └── *.json                      # exported dashboards (portable)
├── alerts/
│   └── *.yaml                      # alert rules (PromQL-shaped)
└── design/
    ├── architecture.md
    └── defense-readiness.md
```

---

## Standards & references

- **OpenTelemetry** — instrumentation, agents, semantic conventions.
- **Prometheus / PromQL** — metric and alert semantics.
- **W3C Trace Context** — distributed trace propagation.
- **NIST SP 800-53** — control catalog referenced in defense work.
- **NIST SP 800-218 (SSDF)** — secure software development framework.
- **FIPS 140-3** — cryptographic module requirements.

---

## Status

| Phase | State |
|---|---|
| Phase 1 — OpenObserve dev | **Planned** |
| Phase 2 — Standards layer | Planned |
| Phase 3 — Grafana stack | Planned |
| Phase 4 — Defense hardening | Deferred |

Update this table as work progresses.
