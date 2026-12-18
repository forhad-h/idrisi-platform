# al-Idrisi developer shortcuts. Run `make help` for the list.
#
# Compose stacks are picked up only if their file exists, so these targets
# work from Plan 00 onward and grow as later plans add stacks:
#   infra/docker-compose.yml  data plane, later the telemetry stack (Plan 02+)
#   apps/docker-compose.yml   api, worker and web containers (Plan 04+)

COMPOSE_FILES := $(wildcard infra/docker-compose.yml apps/docker-compose.yml)
COMPOSE := docker compose --project-name idrisi $(foreach f,$(COMPOSE_FILES),-f $(f))

.DEFAULT_GOAL := help
.PHONY: help install up down logs reset test e2e typecheck lint format

help: ## List the available targets
	@grep -E '^[a-zA-Z0-9_/-]+:.*?## ' $(MAKEFILE_LIST) | \
		awk 'BEGIN {FS = ":.*?## "} {printf "  \033[36m%-10s\033[0m %s\n", $$1, $$2}'

install: ## Install workspace dependencies
	pnpm install

define no_stacks
	@echo "No compose stacks yet (looked for infra/docker-compose.yml, apps/docker-compose.yml). Nothing to $(1)."
endef

up: ## Start every compose stack that exists
ifeq ($(COMPOSE_FILES),)
	$(call no_stacks,start)
else
	$(COMPOSE) up -d --wait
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
