# al-Idrisi developer shortcuts. Run `make help` for the list.
#
# Compose stacks are picked up only if their file exists, so these targets
# work from Plan 00 onward and grow as later plans add stacks:
#   infra/docker-compose.yml  data plane, later the telemetry stack (Plan 02+)
#   apps/docker-compose.yml   api, worker and web containers (Plan 04+)

COMPOSE_FILES := $(wildcard infra/docker-compose.yml apps/docker-compose.yml)
COMPOSE := docker compose --project-name idrisi $(foreach f,$(COMPOSE_FILES),-f $(f))
# The data plane alone (Plan 02): Postgres + PostGIS + TimescaleDB, and Redis.
INFRA := docker compose --project-name idrisi -f infra/docker-compose.yml
# Everything above plus the telemetry stack (Plan 07): OTel Collector and
# OpenObserve, with the apps exporting to the Collector.
# The stack itself comes from bayt-al-hikma (infra/observability/), so it needs
# `pnpm install`; its dev login is in infra/observability.env.
OBS := $(COMPOSE) -f infra/docker-compose.observability.yml -f apps/docker-compose.otel.yml
OBS_DASHBOARDS := set -a && . infra/observability.env && set +a && \
	node node_modules/bayt-al-hikma/infra/observability/dashboards.mjs infra/observability/dashboards
OBS_ALERTS := set -a && . infra/observability.env && set +a && OBS_ALERT_DESTINATION=idrisi-alerts \
	node node_modules/bayt-al-hikma/infra/observability/alerts.mjs

.DEFAULT_GOAL := help
.PHONY: help install up down logs reset test e2e typecheck lint format \
	infra/up infra/down infra/check db/psql db/migrate db/reset redis/cli \
	obs/up obs/down obs/logs obs/reset obs/check obs/dashboards obs/alerts obs/alerts/listen drill \
	cerbos/test cerbos/up cerbos/down

help: ## List the available targets
	@grep -E '^[a-zA-Z0-9_/-]+:.*?## ' $(MAKEFILE_LIST) | \
		awk 'BEGIN {FS = ":.*?## "} {printf "  \033[36m%-12s\033[0m %s\n", $$1, $$2}'

install: ## Install workspace dependencies
	pnpm install

define no_stacks
	@echo "No compose stacks yet (looked for infra/docker-compose.yml, apps/docker-compose.yml). Nothing to $(1)."
endef

up: ## Start every compose stack that exists (rebuilds app images when code changed)
ifeq ($(COMPOSE_FILES),)
	$(call no_stacks,start)
else
	$(COMPOSE) up -d --wait --build
endif

down: ## Stop the compose stacks (keeps volumes)
ifeq ($(COMPOSE_FILES),)
	$(call no_stacks,stop)
else
	$(COMPOSE) down
endif

logs: ## Follow logs from the compose stacks
ifeq ($(COMPOSE_FILES),)
	$(call no_stacks,show)
else
	$(COMPOSE) logs -f --tail=200
endif

reset: ## Stop the stacks and delete their volumes (destroys local data)
ifeq ($(COMPOSE_FILES),)
	$(call no_stacks,reset)
else
	$(COMPOSE) down -v --remove-orphans
endif

infra/up: ## Start only the data plane (Postgres, Redis) and wait until healthy
	$(INFRA) up -d --wait

infra/down: ## Stop the data plane (keeps volumes)
	$(INFRA) down

infra/check: ## Start a throwaway data plane, assert versions and health, tear it down
	scripts/check-infra.sh

obs/up: ## Start every stack plus the telemetry stack (Collector, OpenObserve on :5080), with dashboards
	$(OBS) up -d --wait --build
	$(OBS_DASHBOARDS)

obs/dashboards: ## (Re)import the saved OpenObserve dashboards and check every panel query runs
	$(OBS_DASHBOARDS) --verify

drill: ## With make up and obs/up running: stop Postgres, then Redis, and check the stack reports and recovers
	scripts/failure-drill.sh

obs/alerts: ## Import the OpenObserve alerts (infra/observability/alerts), check their queries and that each reaches its webhook
	$(OBS_ALERTS) infra/observability/alerts --fire

obs/alerts/listen: ## Print OpenObserve alert notifications as they arrive (the alerts' development webhook, :9099)
	$(OBS_ALERTS) listen

obs/down: ## Stop every stack, telemetry included (keeps volumes)
	$(OBS) down

obs/logs: ## Follow the Collector and OpenObserve logs
	$(OBS) logs -f --tail=200 otel-collector openobserve

obs/reset: ## Stop the telemetry stack and delete OpenObserve's stored data
	$(OBS) rm -sf otel-collector openobserve
	docker volume rm -f idrisi_openobserve-data

obs/check: ## With obs/up running, assert app telemetry reaches OpenObserve
	scripts/observability-smoke.sh

CERBOS_IMAGE := cerbos/cerbos:0.58.0

cerbos/test: ## Compile the Cerbos access policies and run their tests
	docker run --rm -v "$(CURDIR)/infra/cerbos/policies:/policies:ro" $(CERBOS_IMAGE) compile /policies

cerbos/up: ## Start a standalone Cerbos PDP on :3592 (for the API's tests; make up runs its own)
	docker rm -f idrisi-cerbos-dev >/dev/null 2>&1 || true
	docker run -d --name idrisi-cerbos-dev -p 127.0.0.1:3592:3592 \
		-v "$(CURDIR)/infra/cerbos/config.yaml:/config.yaml:ro" \
		-v "$(CURDIR)/infra/cerbos/policies:/policies:ro" \
		$(CERBOS_IMAGE) server --config=/config.yaml
	for i in $$(seq 1 30); do docker exec idrisi-cerbos-dev /cerbos healthcheck --config=/config.yaml >/dev/null 2>&1 && exit 0; sleep 1; done; exit 1

cerbos/down: ## Stop the standalone Cerbos PDP
	docker rm -f idrisi-cerbos-dev >/dev/null 2>&1 || true

db/psql: ## Open psql in the running Postgres container
	$(INFRA) exec postgres sh -c 'psql -U "$$POSTGRES_USER" -d "$$POSTGRES_DB"'

db/migrate: ## Apply pending database migrations (DATABASE_URL, default: the dev database)
	pnpm db:migrate

db/reset: ## Drop and recreate the dev database, then migrate (destroys its data)
	pnpm db:reset

redis/cli: ## Open redis-cli in the running Redis container
	$(INFRA) exec redis redis-cli

test: ## Run unit tests across the workspace
	pnpm test

e2e: ## Run end-to-end tests across the workspace
	pnpm e2e

typecheck: ## Typecheck every package
	pnpm typecheck

lint: ## Lint and check formatting
	pnpm lint

format: ## Format the codebase
	pnpm format
