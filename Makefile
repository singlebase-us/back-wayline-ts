.PHONY: help install format format-check lint typecheck test build qa api api-check api-gateway api-user api-hub api-ai api-oss docker-build env key compose-config up down restart ps logs smoke clean cf-config deploy db-migrate migrate-install dev prod docker cloud-key cloud-secret cloud-secret-oss cloud-deploy-user cloud-deploy-hub cloud-deploy-ai cloud-deploy-oss cloud-deploy-oss-first cloud-deploy-gateway cloud-deploy

PNPM ?= pnpm
DOCKER ?= docker
ENV_FILE ?= .env.compose
ENV_EXAMPLE ?= .env.example
USER_COMPOSE_JWT_PRIVATE_KEY_FILE ?= secrets/jwt_private_key.pem
SERVICE ?=
WAYLINE_CLOUD_ENV ?= dev
USER_CLOUD_JWT_PRIVATE_KEY_FILE ?= secrets/jwt_private_key.$(WAYLINE_CLOUD_ENV).pem
COMPOSE = WAYLINE_ENV_FILE=$(ENV_FILE) $(DOCKER) compose --env-file $(ENV_FILE)
CLOUD_WRANGLER = $(PNPM) exec wrangler
MIGRATE_VERSION ?= v4.20.1
TOOLS_DIR ?= $(CURDIR)/.tools
MIGRATE ?= $(TOOLS_DIR)/migrate
WRANGLER_TEMPLATE := wrangler.template.jsonc
WRANGLER_ENV_FILES := $(wildcard .env.*)
AI_WRANGLER_CONFIG := apps/ai-worker/wrangler.jsonc
OSS_WRANGLER_CONFIG := apps/oss-worker/wrangler.jsonc
GATEWAY_WRANGLER_CONFIG := apps/gateway-worker/wrangler.jsonc
HUB_WRANGLER_CONFIG := apps/hub-worker/wrangler.jsonc
USER_WRANGLER_CONFIG := apps/user-worker/wrangler.jsonc
WRANGLER_CONFIGS := $(AI_WRANGLER_CONFIG) $(GATEWAY_WRANGLER_CONFIG) $(HUB_WRANGLER_CONFIG) $(OSS_WRANGLER_CONFIG) $(USER_WRANGLER_CONFIG)

ifeq ($(firstword $(MAKECMDGOALS)),db-migrate)
MIGRATION_FOLDER_GOALS := $(patsubst migrations/%/,%,$(wildcard migrations/*/))
.PHONY: $(MIGRATION_FOLDER_GOALS)
$(MIGRATION_FOLDER_GOALS):
	@:
endif

help:
	@printf '%s\n' \
		'make install         Install workspace dependencies' \
		'make format          Format source and configuration files' \
		'make format-check    Check formatting without changes' \
		'make lint            Run ESLint and DDD dependency rules' \
		'make typecheck       Run TypeScript checks for every package' \
		'make test            Run all tests' \
		'make build           Run offline Wrangler builds' \
		'make qa              Run the complete local quality suite' \
		'make api             Generate OpenAPI JSON and YAML for every service' \
		'make api-check       Fail when generated OpenAPI files are stale' \
		'make api-user        Generate OpenAPI files for one service' \
		'make docker-build    Build the shared Docker image' \
		'make up              Build and start PostgreSQL plus all five services' \
		'make down            Stop the Compose stack' \
		'make restart         Restart the Compose stack' \
		'make ps              Show Compose service status' \
		'make logs            Follow logs; optionally set SERVICE=user' \
		'make smoke           Exercise the running stack through Gateway with curl' \
		'make compose-config  Validate the resolved Compose model' \
		'make clean           Stop the stack and delete its PostgreSQL volume' \
		'make db-migrate user docker  Apply User migrations to local PostgreSQL'
	@printf '%s\n' \
		'make cf-config                                      Generate ignored Wrangler configs from .env' \
		'make deploy dev|prod                                Deploy all Workers to one environment' \
		'make db-migrate <folder> dev|prod                   Apply one folder to Supabase' \
		'make cloud-key WAYLINE_CLOUD_ENV=dev              Generate an environment JWT key' \
		'make cloud-secret WAYLINE_CLOUD_ENV=dev           Upload User JWT and OSS client secrets'
	@printf '%s\n' \
		'make cloud-secret-oss WAYLINE_CLOUD_ENV=dev       Upload the OSS Supabase and internal API keys' \
		'make cloud-deploy-oss-first WAYLINE_CLOUD_ENV=dev First deploy OSS with its secrets'

install:
	$(PNPM) install

format:
	$(PNPM) format

format-check:
	$(PNPM) format:check

lint:
	$(PNPM) lint

typecheck:
	$(PNPM) typecheck

test:
	$(PNPM) test

build:
	$(PNPM) build

qa:
	$(PNPM) check

api:
	$(PNPM) api:generate

api-check:
	$(PNPM) api:check

api-gateway:
	$(PNPM) api:generate -- --service gateway

api-user:
	$(PNPM) api:generate -- --service user

api-hub:
	$(PNPM) api:generate -- --service hub

api-ai:
	$(PNPM) api:generate -- --service ai

api-oss:
	$(PNPM) api:generate -- --service oss

env:
	@test -f "$(ENV_FILE)" || { cp "$(ENV_EXAMPLE)" "$(ENV_FILE)"; printf '%s\n' "created $(ENV_FILE)"; }

key:
	@if [ ! -s "$(USER_COMPOSE_JWT_PRIVATE_KEY_FILE)" ]; then \
		mkdir -p "$$(dirname "$(USER_COMPOSE_JWT_PRIVATE_KEY_FILE)")"; \
		umask 077; \
		openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$(USER_COMPOSE_JWT_PRIVATE_KEY_FILE)" >/dev/null 2>&1; \
		printf '%s\n' "generated $(USER_COMPOSE_JWT_PRIVATE_KEY_FILE)"; \
	fi

compose-config: env
	$(COMPOSE) config --quiet

docker-build: env
	$(COMPOSE) build

up: env key compose-config
	$(COMPOSE) up -d --build --wait
	$(MAKE) db-migrate user docker
	$(MAKE) db-migrate hub docker

down: env
	$(COMPOSE) down

restart: down up

ps: env
	$(COMPOSE) ps

logs: env
	$(COMPOSE) logs -f --tail=100 $(SERVICE)

smoke:
	bash scripts/smoke-compose.sh

clean: env
	$(COMPOSE) down --volumes --remove-orphans

cf-config:
	node --import tsx scripts/sync-wrangler-config.ts

$(WRANGLER_CONFIGS): $(WRANGLER_TEMPLATE) scripts/sync-wrangler-config.ts $(WRANGLER_ENV_FILES)
	node --import tsx scripts/sync-wrangler-config.ts

deploy: cf-config
	@if [ "$(words $(MAKECMDGOALS))" -ne 2 ]; then printf '%s\n' 'usage: make deploy <dev|prod>'; exit 2; fi
	@case "$(word 2,$(MAKECMDGOALS))" in dev|prod) ;; *) printf '%s\n' 'usage: make deploy <dev|prod>'; exit 2;; esac
	$(MAKE) cloud-deploy WAYLINE_CLOUD_ENV=$(word 2,$(MAKECMDGOALS))

db-migrate:
	@if [ "$(words $(MAKECMDGOALS))" -ne 3 ]; then printf '%s\n' 'usage: make db-migrate <folder> <docker|dev|prod>'; exit 2; fi
	@case "$(word 3,$(MAKECMDGOALS))" in docker|dev|prod) ;; *) printf '%s\n' 'usage: make db-migrate <folder> <docker|dev|prod>'; exit 2;; esac
	@$(MAKE) --no-print-directory migrate-install
	@WAYLINE_ENV_FILE="$(ENV_FILE)" bash scripts/db-migrate.sh $(word 2,$(MAKECMDGOALS)) $(word 3,$(MAKECMDGOALS)) "$(MIGRATE)"

migrate-install:
	@if [ ! -x "$(MIGRATE)" ]; then \
		mkdir -p "$(TOOLS_DIR)"; \
		GOBIN="$(TOOLS_DIR)" go install -tags postgres github.com/golang-migrate/migrate/v4/cmd/migrate@$(MIGRATE_VERSION); \
	fi

# Positional environment arguments for `make deploy` and `make db-migrate`.
dev prod docker:
	@:

cloud-key:
	@if [ ! -s "$(USER_CLOUD_JWT_PRIVATE_KEY_FILE)" ]; then \
		mkdir -p "$$(dirname "$(USER_CLOUD_JWT_PRIVATE_KEY_FILE)")"; \
		umask 077; \
		openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$(USER_CLOUD_JWT_PRIVATE_KEY_FILE)" >/dev/null 2>&1; \
		printf '%s\n' "generated $(USER_CLOUD_JWT_PRIVATE_KEY_FILE)"; \
	fi

cloud-secret: cf-config
	@test -s "$(USER_CLOUD_JWT_PRIVATE_KEY_FILE)" || { printf '%s\n' "missing $(USER_CLOUD_JWT_PRIVATE_KEY_FILE); run make cloud-key first"; exit 1; }
	$(CLOUD_WRANGLER) secret put USER_JWT_PRIVATE_KEY_PEM --config apps/user-worker/wrangler.jsonc --env $(WAYLINE_CLOUD_ENV) < "$(USER_CLOUD_JWT_PRIVATE_KEY_FILE)"
	node --import tsx scripts/put-wrangler-secret.ts user USER_OSS_API_KEY $(WAYLINE_CLOUD_ENV) OSS_INTERNAL_API_KEY

cloud-secret-oss: cf-config
	node --import tsx scripts/put-wrangler-secret.ts oss OSS_INTERNAL_API_KEY $(WAYLINE_CLOUD_ENV)
	node --import tsx scripts/put-wrangler-secret.ts oss OSS_SUPABASE_SECRET_KEY $(WAYLINE_CLOUD_ENV)

cloud-deploy-user: $(USER_WRANGLER_CONFIG)
	$(CLOUD_WRANGLER) deploy --config apps/user-worker/wrangler.jsonc --env $(WAYLINE_CLOUD_ENV)

cloud-deploy-hub: $(HUB_WRANGLER_CONFIG)
	$(CLOUD_WRANGLER) deploy --config apps/hub-worker/wrangler.jsonc --env $(WAYLINE_CLOUD_ENV)

cloud-deploy-ai: $(AI_WRANGLER_CONFIG)
	$(CLOUD_WRANGLER) deploy --config apps/ai-worker/wrangler.jsonc --env $(WAYLINE_CLOUD_ENV)

cloud-deploy-oss: $(OSS_WRANGLER_CONFIG)
	$(CLOUD_WRANGLER) deploy --config apps/oss-worker/wrangler.jsonc --env $(WAYLINE_CLOUD_ENV)

cloud-deploy-oss-first: $(OSS_WRANGLER_CONFIG)
	node --import tsx scripts/deploy-worker-with-env-secrets.ts oss $(WAYLINE_CLOUD_ENV) OSS_SUPABASE_SECRET_KEY OSS_INTERNAL_API_KEY

cloud-deploy-gateway: $(GATEWAY_WRANGLER_CONFIG)
	$(CLOUD_WRANGLER) deploy --config apps/gateway-worker/wrangler.jsonc --env $(WAYLINE_CLOUD_ENV)

cloud-deploy:
	$(MAKE) cloud-deploy-user WAYLINE_CLOUD_ENV=$(WAYLINE_CLOUD_ENV)
	$(MAKE) cloud-deploy-hub WAYLINE_CLOUD_ENV=$(WAYLINE_CLOUD_ENV)
	$(MAKE) cloud-deploy-ai WAYLINE_CLOUD_ENV=$(WAYLINE_CLOUD_ENV)
	$(MAKE) cloud-deploy-oss WAYLINE_CLOUD_ENV=$(WAYLINE_CLOUD_ENV)
	$(MAKE) cloud-deploy-gateway WAYLINE_CLOUD_ENV=$(WAYLINE_CLOUD_ENV)
