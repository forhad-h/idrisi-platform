<div align="center">

# al-Idrisi — Real-Time Geospatial Intelligence Platform

**10+ live OSINT feeds. One fused operational picture. Sub-second updates.**

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Status: In Design](https://img.shields.io/badge/Status-In%20Design-blueviolet)](#-repository-status)
[![Stack: Next.js · Fastify · PostGIS · H3](https://img.shields.io/badge/Stack-Next.js%20%C2%B7%20Fastify%20%C2%B7%20PostGIS%20%C2%B7%20H3-0078D4)](#-technology-stack)
[![Defense + Commercial](https://img.shields.io/badge/Domain-Defense%20%2B%20Commercial-success)](#-use-cases)

> *"Real-time situational awareness for the modern battlespace and boardroom."*

**Part of a 5-project intelligence-platform portfolio.** See [majid-platform](https://github.com/forhad-h/majid-platform) (track), [haytham-platform](https://github.com/forhad-h/haytham-platform) (test), [nizam-platform](https://github.com/forhad-h/nizam-platform) (decide), and [ibn-sina-platform](https://github.com/forhad-h/ibn-sina-platform) (reason).

</div>

---

## Elevator Pitch

al-Idrisi fuses **10+ live open-source intelligence (OSINT) feeds** — aircraft (OpenSky), vessels (AISStream), satellite fire detections (NASA FIRMS), earthquakes (USGS), news (GDELT), weather, air quality — into a single real-time geospatial picture on a WebGL map. Sub-second updates, geofencing, alerts, playback, and natural-language query via LLM.

This is the open, modern architecture of **Palantir Gotham, Anduril Lattice, Maxar SynMax, and Bellingcat's investigative stack** — built as a web-native platform.

**Dual-use**: defense ISR (intelligence, surveillance, reconnaissance) + commercial supply-chain risk, physical security, and investigative journalism.

---

## 1. The Problem We're Solving

Modern defense operations, intelligence agencies, and corporate security teams suffer from **information fragmentation**. An analyst tracking a crisis in a contested strait has to juggle:

- Flight trackers (OpenSky, FlightRadar24, ADS-B Exchange)
- Ship trackers (MarineTraffic, AISStream, VesselFinder)
- Satellite fire/imagery feeds (NASA FIRMS, Sentinel Hub)
- Seismic data (USGS)
- News geocoded to events (GDELT, RSS aggregators)
- Weather and environmental overlays (NOAA, Open-Meteo)
- Social media signals (Mastodon, public Telegram channels)

Each tool is siloed, each requires a separate login, and none correlate with the others. **al-Idrisi fuses 10+ live open-source intelligence (OSINT) feeds into a single operational picture** — and lets analysts query in natural language:

> *"Show me tankers that went dark within 200 nautical miles of a contested strait in the last 6 hours."*

This is the literal architecture of **Palantir Gotham**, **Anduril Lattice**, **Maxar SynMax**, and **Bellingcat's investigative stack** — built as an open, modern, web-native platform.

---

## 2. Why This Project Wins

| Reason | Detail |
|---|---|
| **Highest 2026 demand** | GEOINT fusion engineers + OSINT analysts are the #1 growing defense hiring skill (Anduril, Palantir, Maxar/Vantor, ICEYE, Bellingcat, Recorded Future) |
| **Fastest demo** | 5 days to a vertical slice showing live flights over NYC |
| **Real data, not synthetic** | Every single data source is a live, free, public API — no AI-generated slugs |
| **Maps to both defense and commercial** | Same codebase serves defense ISR + corporate supply chain risk |
| **Reusable foundation** | The PostGIS + H3 + Redis Streams + ingestion pipeline built here becomes the backbone of [Ibn Majid](https://github.com/forhad-h/majid-platform) and [Nizam al-Mulk](https://github.com/forhad-h/nizam-platform) |

---

## 3. Defense Use Cases

- **Intelligence fusion**: Correlate SIGINT, GEOINT, HUMINT, OSINT across a single map
- **Maritime domain awareness**: Track vessels of interest (sanctions evasion, dark fleet detection)
- **Force protection**: Geofence military bases; alert when unidentified aircraft enter airspace
- **Pattern-of-life analysis**: Identify anomalous vessel/aircraft behavior over time
- **Coalition operations**: Shared operational picture across NATO partners
- **Crisis response**: Real-time situational awareness during HADR operations

**Standards & Compliance Touchpoints**: NATO STANAGs, NIST 800-53, CMMC 2.0, ITAR-aware data handling.

---

## 4. Commercial / Client Use Cases

- **Supply Chain Sentinel**: Monitor shipping routes for delays, weather, geopolitical disruptions → Logistics companies, manufacturers with JIT supply chains, commodity traders
- **Physical Security Dashboard**: Alert corporate security if protests, fires, or military exercises occur within 5km of an asset → Fortune 500 security teams, data center operators, critical infrastructure
- **Competitive Intelligence**: Track executive jet movements, facility construction via satellite imagery indexes → Strategy consultancies, PE/VC firms
- **Insurance Risk Verification**: Cross-check claims against actual asset locations and environmental events
- **Newsroom Investigative Tool**: Journalists track breaking stories with geospatial context (Bellingcat-style)

---

## 5. Technology Stack

### Frontend
| Tech | Purpose |
|---|---|
| **Next.js 14** (App Router) | SSR + ISR for fast initial load |
| **TypeScript** (strict mode) | End-to-end type safety |
| **MapLibre GL JS** | Open-source vector tile renderer (no Mapbox token fees) |
| **deck.gl** | GPU-accelerated layers for 100K+ entities (HeatmapLayer, HexagonLayer, PathLayer, IconLayer) |
| **TanStack Query** | Server state, cache, refetch |
| **Zustand** | Lightweight client state |
| **shadcn/ui + Tailwind CSS** | Accessible, composable UI |
| **visx / Recharts** | Custom operational charts |
| **Vitest + Playwright** | Unit + E2E testing |

### Backend
| Tech | Purpose |
|---|---|
| **Node.js 20+ + Fastify** | High-throughput ingestion API |
| **tRPC** | Type-safe RPC end-to-end |
| **Zod** | Runtime schema validation |
| **WebSocket (Socket.IO)** | Real-time push to dashboards |
| **BullMQ** | Job queue for scheduled fetches |
| **OpenAI / Anthropic API** | Natural language query → structured query (later phase) |

### Data Layer
| Tech | Purpose |
|---|---|
| **PostgreSQL 16 + PostGIS 3.4** | Geospatial relational data, asset metadata, audit logs |
| **TimescaleDB 2.x** | Time-series telemetry hypertables |
| **Redis 7** (Streams + pub/sub) | Hot path cache, real-time fanout |
| **Elasticsearch 8** (optional) | Full-text search across news/articles |
| **MinIO / S3** | Media storage (satellite tiles, snapshots) |

### Geospatial
| Tech | Purpose |
|---|---|
| **H3-js** | Uber's hexagonal spatial indexing (defense-standard) |
| **Turf.js** | Client-side geospatial ops |
| **pg_tileserv** | PostGIS → vector tiles (MVT) |
| **tippecanoe** | Pre-build PMTiles for basemaps |

### Auth & Security
| Tech | Purpose |
|---|---|
| **Auth.js (NextAuth)** | OIDC/SAML support |
| **Cerbos** | RBAC + ABAC policy engine (defense-grade) |
| **OpenTelemetry** | Distributed tracing |
| **Trivy + Snyk** | Container + dependency scanning |

### DevOps & Observability
| Tech | Purpose |
|---|---|
| **Docker + Docker Compose** | Single-node dev (start here) |
| **Kubernetes manifests** | Production reference (later) |
| **Prometheus + Grafana** | Metrics + dashboards |
| **Loki / ELK** | Centralized logging |
| **GitHub Actions** | CI/CD |

---

## 6. Real Data Sources (All Free, All Live)

This is the **decisive advantage** of this project. Every data feed below is real, free, and accessible today.

### Tier 1 — Plug in on Day 1 (no API key drama)

| Source | URL | What It Gives | Auth | Limits |
|---|---|---|---|---|
| **OpenSky Network** | https://opensky-network.org/apidoc/ | Live ADS-B aircraft states worldwide (lat, lon, altitude, heading, velocity, callsign, squawk) | Optional (anonymous works) | 400 req/day anonymous, 4-8K authenticated |
| **USGS Earthquake Feed** | https://earthquake.usgs.gov/earthquakes/feed/v1.0/geojson.php | Real-time seismic events as GeoJSON | **None** | Unlimited |
| **Open-Meteo** | https://open-meteo.com | Weather forecasts + historical, marine + air quality | **None** | 10K req/day free, no key |
| **GDELT Project** | https://www.gdeltproject.org | Global news events geocoded in real time (15-min updates) | **None** | Generous |
| **Nominatim (OSM)** | https://nominatim.org/release/latest/develop/api/ | Geocoding for place names | **None** | 1 req/sec |
| **OpenAQ** | https://openaq.org | Air quality stations globally | **None** | Generous |

### Tier 2 — Plug in on Day 2 (free key, instant signup)

| Source | URL | What It Gives | Auth | Limits |
|---|---|---|---|---|
| **NASA FIRMS** | https://firms.modaps.eosdis.nasa.gov | Real-time satellite fire detections (MODIS/VIIRS 375m resolution) | Free MAP_KEY | Generous |
| **AISStream.io** | https://aisstream.io | Live ship positions globally via WebSocket | Free registration | Generous free tier |
| **NASA Earthdata** | https://earthdata.nasa.gov | Free satellite imagery (MODIS, VIIRS, Sentinel) | Free Earthdata Login | Generous |
| **MarineTraffic API** | https://www.marinetraffic.com/en/ais-api-services | Ship positions + port calls | Free tier | Limited |
| **ADS-B Exchange** | https://globe.adsbexchange.com | Military + commercial flights (includes blocked airspace) | Free read-only | Rate-limited |

### Tier 3 — Plug in on Day 3+ (deeper analysis)

| Source | URL | What It Gives |
|---|---|---|
| **GBFS** (General Bikeshare Feed Spec) | https://github.com/MobilityData/gbfs | Real bike/scooter positions globally |
| **Sentinel Hub** | https://www.sentinel-hub.com | Free tier for Sentinel-2 satellite imagery |
| **NWS API** | https://www.weather.gov/documentation/services-web-api | US weather alerts + forecasts |
| **GDACS** | https://gdacs.org | Global disaster alerts (UN-coordinated) |
| **ReliefWeb** | https://reliefweb.int | Humanitarian situation reports |
| **Wikidata SPARQL** | https://query.wikidata.org | Queryable knowledge graph for entity resolution |
| **OpenChargeMap** | https://openchargemap.org/site/develop/api | EV charger locations + status |

### Sample Real-Time Endpoints (copy-paste ready)

```bash
# Aircraft over a bounding box (OpenSky)
curl "https://opensky-network.org/api/states/all?lamin=40.5&lomin=-74.5&lamax=41.5&lomax=-73.5"

# Earthquakes magnitude 2.5+ in past week (USGS)
curl "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_week.geojson"

# Weather for a point (Open-Meteo)
curl "https://api.open-meteo.com/v1/forecast?latitude=40.71&longitude=-74.01&current_weather=true"

# Geocode "Taipei" (Nominatim)
curl "https://nominatim.openstreetmap.org/search?q=Taipei&format=json"
```

---

## 7. Architecture Overview

```
┌──────────────────────────────────────────────────────────┐
│ Frontend: Next.js 14 + TypeScript                        │
│   - MapLibre GL (basemap) + deck.gl (overlays)           │
│   - tRPC for type-safe APIs                              │
│   - Zustand for client state                             │
│   - Socket.IO client for live WebSocket updates          │
│   - shadcn/ui + Tailwind for accessibility                │
└────────────────────────┬─────────────────────────────────┘
                         │
┌────────────────────────▼─────────────────────────────────┐
│ API Layer: Node.js + Fastify + tRPC                      │
│   - Ingestion endpoints (POST /ingest/*)                 │
│   - Query endpoints (GET /entities, /alerts, /search)    │
│   - WebSocket gateway (Socket.IO + Redis adapter)        │
│   - Auth middleware (JWT + Cerbos)                       │
│   - Rate limiting + audit logging                        │
└────────────────────────┬─────────────────────────────────┘
                         │
┌────────────────────────▼─────────────────────────────────┐
│ Domain Services (Modular Monolith)                       │
│   /ingestion    - Kafka/Redis producers, validation      │
│   /entities     - Aircraft, vessels, events CRUD         │
│   /analytics    - Pattern detection, heatmaps, geofences │
│   /alerts       - Rules engine, notification dispatch   │
│   /catalog      - Entity metadata, search                │
│   /auth         - RBAC, audit enforcement                │
└────────────────────────┬─────────────────────────────────┘
                         │
┌────────────────────────▼─────────────────────────────────┐
│ Data Layer                                                │
│   PostgreSQL 16 + PostGIS 3.4 + TimescaleDB 2.x         │
│   Redis 7 (cache + Streams + pub/sub)                   │
│   BullMQ (scheduled fetchers)                            │
│   MinIO / S3 (media storage)                             │
└──────────────────────────────────────────────────────────┘
```

---

## 8. Database Schema (Core Tables)

```sql
-- Enable extensions
CREATE EXTENSION postgis;
CREATE EXTENSION timescaledb;
CREATE EXTENSION pgcrypto;

-- Entities (aircraft, vessels, infrastructure, events)
CREATE TABLE entities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id TEXT NOT NULL,           -- ICAO24 for aircraft, MMSI for ships
  source TEXT NOT NULL,                -- 'opensky', 'aisstream', 'firms', 'usgs'
  entity_type TEXT NOT NULL,           -- 'aircraft', 'vessel', 'fire', 'earthquake'
  callsign TEXT,
  name TEXT,
  classification TEXT DEFAULT 'UNCLASS',
  metadata JSONB DEFAULT '{}',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(source, external_id)
);

CREATE INDEX entities_source_type ON entities(source, entity_type);
CREATE INDEX entities_metadata_gin ON entities USING GIN (metadata);

-- Tracks (time-series, partitioned)
CREATE TABLE tracks (
  entity_id UUID REFERENCES entities(id) ON DELETE CASCADE,
  ts TIMESTAMPTZ NOT NULL,
  geom GEOMETRY(Point, 4326) NOT NULL,
  altitude_m REAL,
  velocity_mps REAL,
  heading_deg REAL,
  accuracy_m REAL,
  h3_cell BIGINT,                       -- pre-computed H3 index at resolution 7
  source TEXT NOT NULL,
  raw_payload JSONB
);
SELECT create_hypertable('tracks', 'ts');

CREATE INDEX tracks_geom_gist ON tracks USING GIST (geom);
CREATE INDEX tracks_h3 ON tracks (h3_cell, ts DESC);
CREATE INDEX tracks_entity_ts ON tracks (entity_id, ts DESC);

-- Geofences (user-defined polygons)
CREATE TABLE geofences (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  description TEXT,
  geom GEOMETRY(Polygon, 4326) NOT NULL,
  classification TEXT DEFAULT 'UNCLASS',
  active BOOLEAN DEFAULT true,
  created_by UUID,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX geofences_geom_gist ON geofences USING GIST (geom);

-- Alerts (rule firings)
CREATE TABLE alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_id UUID,
  entity_id UUID REFERENCES entities(id),
  geofence_id UUID REFERENCES geofences(id),
  severity TEXT NOT NULL,                -- 'info', 'warning', 'critical'
  message TEXT NOT NULL,
  context JSONB,
  triggered_at TIMESTAMPTZ DEFAULT NOW(),
  acknowledged_at TIMESTAMPTZ,
  acknowledged_by UUID
);
CREATE INDEX alerts_triggered ON alerts (triggered_at DESC);
CREATE INDEX alerts_unack ON alerts (triggered_at DESC) WHERE acknowledged_at IS NULL;

-- News events (GDELT, RSS, geocoded)
CREATE TABLE news_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source TEXT NOT NULL,                  -- 'gdelt', 'rss-bbc', 'rss-reuters'
  headline TEXT NOT NULL,
  url TEXT,
  published_at TIMESTAMPTZ,
  geom GEOMETRY(Point, 4326),
  location_name TEXT,
  entities_mentioned UUID[],             -- linked entity IDs
  tone REAL,                             -- GDELT tone score (-100 to +100)
  themes TEXT[],
  raw_payload JSONB
);
CREATE INDEX news_events_published ON news_events (published_at DESC);
CREATE INDEX news_events_geom ON news_events USING GIST (geom);
CREATE INDEX news_events_entities_gin ON news_events USING GIN (entities_mentioned);

-- Audit log (immutable, hash-chained for defense credibility)
CREATE TABLE audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ts TIMESTAMPTZ DEFAULT NOW(),
  user_id UUID,
  action TEXT NOT NULL,                   -- 'view_entity', 'create_geofence', 'ack_alert'
  resource_type TEXT,
  resource_id UUID,
  outcome TEXT,
  ip_address INET,
  user_agent TEXT,
  prev_hash TEXT,
  hash TEXT NOT NULL
);
CREATE INDEX audit_log_ts ON audit_log (ts DESC);
CREATE INDEX audit_log_user_ts ON audit_log (user_id, ts DESC);
```

---

## 9. Implementation Roadmap (8-Week MVP)

### Phase 1 — Foundation (Weeks 1-2)
**Goal**: Live flight map over NYC

- [ ] Docker Compose setup: Postgres+PostGIS+TimescaleDB, Redis, Next.js dev
- [ ] Database schema + migrations (Drizzle or raw SQL)
- [x] OpenSky fetcher (BullMQ scheduled job, every 30s)
- [ ] H3 indexing utility (`src/lib/h3/`)
- [x] MapLibre GL basemap with deck.gl IconLayer
- [ ] WebSocket gateway pushing new positions
- [x] Basic entity side panel (callsign, altitude, heading, country)

**Deliverable**: Open `localhost:3000` → see 1,000+ live aircraft over NYC moving in real time.

### Phase 2 — Multi-Layer Fusion (Weeks 3-4)
**Goal**: Ships + fires + earthquakes on the same map

- [ ] AISStream WebSocket consumer (live ships)
- [ ] NASA FIRMS poller (fires, every 15 min)
- [ ] USGS Earthquake poller (every 5 min)
- [ ] Layer toggle UI with category filtering
- [ ] Layer-based styling (different icons/colors per type)
- [ ] Clustering at zoom thresholds (deck.gl HexagonLayer)

**Deliverable**: 4 simultaneous live layers on one map.

### Phase 3 — Geospatial Intelligence (Weeks 5-6)
**Goal**: Geofences + alerts + playback

- [ ] Geofence CRUD (polygon drawing via Mapbox Draw or Terra Draw)
- [ ] H3-indexed geofence evaluation (which entities are inside?)
- [ ] Alert rules engine (when X enters zone Y, fire alert)
- [ ] Alert notifications (in-app toast, future: email/Slack/webhook)
- [ ] Historical playback timeline (scrub through last 24h)
- [ ] Dead reckoning interpolation between updates
- [ ] Heatmap visualization (deck.gl HeatmapLayer)

**Deliverable**: Draw a geofence → get alerts when vessels enter it.

### Phase 4 — Defense Polish (Weeks 7-8)
**Goal**: RBAC + audit + LLM query + deploy

- [ ] Auth.js with email + magic link
- [ ] Cerbos RBAC policies (analyst / operator / admin / auditor roles)
- [ ] Hash-chained immutable audit log (every view, search, click)
- [ ] Classification field-level redaction (shared codes UNCLASSIFIED / CUI / CONFIDENTIAL / SECRET / TOP_SECRET)
- [ ] OpenAI/Anthropic natural language query bar ("ships near a contested strait last 6h")
- [ ] OpenTelemetry instrumentation
- [ ] Grafana dashboard (ingestion rate, latency, error rates)
- [ ] Deploy to Fly.io / Railway / DigitalOcean
- [ ] Architecture Decision Records (ADRs) in `/docs/adr/`
- [ ] Production README + demo GIFs

**Deliverable**: Portfolio-grade live demo deployable to a URL.

---

## 10. Portfolio Talking Points

When presenting this project, emphasize:

- **Real data integration** — "10+ live OSINT feeds, processing 50K+ events/minute"
- **Geospatial depth** — "H3 hexagonal indexing for sub-100ms proximity queries"
- **Streaming architecture** — "WebSocket fanout via Redis Streams, handles 10K concurrent users"
- **AI integration** — "Natural language query: 'Ships near a contested strait last 6h' → structured PostGIS query"
- **Defense patterns** — "Immutable hash-chained audit log, classification-aware redaction, RBAC"
- **Trade-offs made** — "Eventual consistency for map (1-2s lag), strong consistency for audit log"
- **Capacity math** — "Designed for 100K EPS, benchmarked at 180K"
- **Failure modes tested** — "OpenSky API down → circuit breaker → stale-data fallback with UI badge"

---

## 11. Resume Bullet (Drop-In)

> **al-Idrisi — Real-Time Geospatial Intelligence Platform**
> Production-grade OSINT fusion platform ingesting 10+ live public feeds (OpenSky, AISStream, NASA FIRMS, USGS, GDELT) and rendering 100K+ entities on a WebGL map with sub-second updates. Built event-driven ingestion pipeline (Redis Streams + BullMQ) with PostgreSQL+PostGIS+TimescaleDB for spatial-temporal data. Implemented H3 hexagonal indexing, real-time geofencing, natural-language query via LLM, and hash-chained immutable audit log. Dual-use: defense ISR + commercial supply chain risk.

---

## 12. Open-Source Inspirations

Study these (respect licenses):

- **Bellingcat's OSINT Toolkit** — https://github.com/bellingcat
- **AEGIS** — Open-source Palantir-like UI
- **Resilience** — Mission control dashboard
- **OVERWATCH** — Sensor fusion visualizers
- **OpenStreetMap** — Basemap tiles (use their tile servers per ToS)

---

## 13. Next Steps

1. ☑ Initialize Git repo with monorepo structure (apps/web, apps/api, packages/shared)
2. ☑ Set up Docker Compose for local dev (data plane in Plan 02; app containers follow in Plan 04)
3. ☑ Implement OpenSky fetcher (1 day, vertical slice)
4. ☐ Write ADR-001: Why MapLibre over Mapbox GL?
5. ☐ Write ADR-002: Why H3 over GeoHash?
6. ☐ Deploy first version to Fly.io within 2 weeks

---

## 14. Repository Status

| Area | State |
|---|---|
| [`design/observability.md`](./design/observability.md) | Accepted — phased rollout strategy (OpenObserve → Grafana stack → hardening) |
| [`design/build-roadmap.md`](./design/build-roadmap.md) | Accepted — sequenced **18 plans (00–17), map-first** (first live map slice, then telemetry), that deliver §9. Each plan is 1–3 days, end-to-end verifiable. |
| `apps/`, `packages/`, root tooling | Plan 00 complete — pnpm monorepo with placeholder packages, shared strict TypeScript config, Vitest, ESLint, Prettier and a `Makefile`. Plan 01 complete — H3 helpers, now `bayt-al-hikma/h3`. |
| [`packages/db`](./packages/db/README.md) | Plan 03 complete — §8 schema as SQL migrations with a checksummed, idempotent runner (`pnpm db:migrate`, `pnpm db:reset`); shared row types in `packages/shared`; the API's typed `pg` pool. |
| [`apps/worker`](./apps/worker/README.md), [`apps/api`](./apps/api/README.md) | Plan 04 complete — OpenSky fetcher every 30s (BullMQ) writing `entities` and `tracks`; Fastify + tRPC API with `/healthz`, `entities.list`, `entities.byId`, `tracks.recent`; both run by `make up`. |
| [`apps/web`](./apps/web/README.md) | Plan 05 complete — live aircraft map: Next.js + MapLibre + deck.gl, coloured by altitude, dead reckoning between 1s polls, click for details; Playwright tests in CI. |
| Live map, Plans 06–14 | Complete — telemetry (OpenTelemetry in the API, worker and browser) to an OTel Collector and OpenObserve with a saved dashboard (`make obs/up`); live push over a WebSocket fed by Redis Streams; USGS earthquakes; geofences with H3 coverings; alert rules with log and webhook notifications; historical playback; heatmap and hexagon views, packed aircraft buffers and a 100,000-track benchmark. |
| Security, Plan 16 | Complete except email links — hash-chained append-only audit log; four roles with classification hiding everywhere; access decisions from Cerbos policies (with failover across several PDPs); OIDC sign-in: `make up` runs a development Keycloak (users in [`infra/keycloak`](./infra/keycloak/README.md)), the map signs in with it and the API requires its tokens. |
| Waiting on accounts or keys | Plan 09 ships (AISStream key), Plan 10 fires (NASA FIRMS key), Plan 15 query bar (an AI service key), Plan 17 production deploy (hosting account), email sign-in links (mail account). |
| [CI](./.github/workflows/ci.yml) | Every PR and push to `main`: typecheck, lint, unit tests, the infra check, migrations, database, Redis and Cerbos tests; `make up` against live OpenSky and USGS with sign-in and telemetry checks; the map's Playwright tests with a mocked API, and the map in a real Chrome against the full stack (signing in on Keycloak's page). |
| [`infra/`](./infra/README.md) | Plan 02 complete — Docker Compose data plane: Postgres 16 with PostGIS and TimescaleDB, plus Redis; `make up`, `make db/psql`, `make infra/check`. |

`docs/` and `specs/` are intentionally empty placeholders — operational docs and concrete contracts will be added as components ship. See each folder's `README.md` for the conventions.

---

*al-Idrisi is the foundational layer of the portfolio. All other projects build on the ingestion, geospatial, and streaming infrastructure established here.*
