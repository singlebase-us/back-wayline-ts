.PHONY: help install format format-check lint typecheck test build qa api api-check api-gateway api-user api-hub api-ai docker-build env key compose-config up down restart ps logs smoke clean

PNPM ?= pnpm
DOCKER ?= docker
ENV_FILE ?= .env.compose
ENV_EXAMPLE ?= .env.compose.example
JWT_PRIVATE_KEY ?= secrets/jwt_private_key.pem
SERVICE ?=
COMPOSE = WAYLINE_ENV_FILE=$(ENV_FILE) $(DOCKER) compose --env-file $(ENV_FILE)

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
		'make up              Build and start PostgreSQL plus all four services' \
		'make down            Stop the Compose stack' \
		'make restart         Restart the Compose stack' \
		'make ps              Show Compose service status' \
		'make logs            Follow logs; optionally set SERVICE=user' \
		'make smoke           Exercise the running stack through Gateway with curl' \
		'make compose-config  Validate the resolved Compose model' \
		'make clean           Stop the stack and delete its PostgreSQL volume'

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

env:
	@test -f "$(ENV_FILE)" || { cp "$(ENV_EXAMPLE)" "$(ENV_FILE)"; printf '%s\n' "created $(ENV_FILE)"; }

key:
	@if [ ! -s "$(JWT_PRIVATE_KEY)" ]; then \
		mkdir -p "$$(dirname "$(JWT_PRIVATE_KEY)")"; \
		umask 077; \
		openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$(JWT_PRIVATE_KEY)" >/dev/null 2>&1; \
		printf '%s\n' "generated $(JWT_PRIVATE_KEY)"; \
	fi

compose-config: env
	$(COMPOSE) config --quiet

docker-build: env
	$(COMPOSE) build

up: env key compose-config
	$(COMPOSE) up -d --build --wait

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
