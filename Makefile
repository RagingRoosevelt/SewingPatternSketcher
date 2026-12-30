# Prunus Domestic Sewing Pattern CAD developer commands. Host needs only Docker, make, and git.
# Container targets run in the `build` image as the host user with the repo mounted at /app.

.DEFAULT_GOAL := help
SHELL := /bin/bash

IMAGE      := sewing-sketcher-build
# 7000 is the user's dev server. Agents (Claude Code sets CLAUDECODE, others AI_AGENT) default to
# 7001 and may not take 7000; a second agent picks another port with PORT=....
USER_PORT  := 7000
AGENT      := $(CLAUDECODE)$(AI_AGENT)
ifneq ($(AGENT),)
PORT       ?= 7001
ifeq ($(PORT),$(USER_PORT))
$(error Port $(USER_PORT) is the user's dev server; agents use another, such as PORT=7001)
endif
else
PORT       ?= $(USER_PORT)
endif
SERVE_PORT ?= 4173
# First host address, for opening the servers from other computers on the network (Linux).
LAN_IP     := $(shell hostname -I 2>/dev/null | cut -d' ' -f1)
# npm and crate caches live outside the repo so dev-server file watching never sees them.
NPM_CACHE   ?= $(HOME)/.cache/sewing-sketcher-npm
CARGO_CACHE ?= $(HOME)/.cache/sewing-sketcher-cargo
POLL       ?=
# The wasm-bindgen CLI in the image must match the crate version pinned in Cargo.lock.
WASM_BINDGEN_VERSION := $(shell sed -n '/^name = "wasm-bindgen"$$/{n;s/version = "\(.*\)"/\1/p;}' Cargo.lock)

# Pre-steps run before the git action; append targets to extend.
COMMIT_PRE ?= check
export MSG
PUSH_PRE   ?= ensure-clean ensure-not-main build

KERNEL     := public/kernel/sketcher_wasm_bg.wasm
KERNEL_SRC := Cargo.toml Cargo.lock $(shell find crates -name '*.rs' -o -name Cargo.toml)
NODE_DEPS  := node_modules/.package-lock.json

TTY := $(shell [ -t 0 ] && echo -it)
# Quoted: the checkout path may contain spaces.
RUN = docker run --rm $(TTY) -u $$(id -u):$$(id -g) \
	-e HOME=/tmp -e npm_config_cache=/npm-cache -v "$(NPM_CACHE)":/npm-cache \
	-v "$(CARGO_CACHE)":/usr/local/cargo/registry -e CHOKIDAR_USEPOLLING="$(POLL)" \
	-v "$(CURDIR)":/app -w /app $(1) $(IMAGE)

.PHONY: help image install kernel dev build test lint format check serve clean commit push release ensure-clean ensure-not-main

help: ## List targets
	@grep -hE '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  \033[36m%-12s\033[0m %s\n", $$1, $$2}'

image:
	@mkdir -p "$(NPM_CACHE)" "$(CARGO_CACHE)"
	@docker build -q --target build --build-arg WASM_BINDGEN_VERSION=$(WASM_BINDGEN_VERSION) -t $(IMAGE) . >/dev/null

# Dockerfile: a new base image may need its own native packages (biome, rollup), so reinstall.
$(NODE_DEPS): package.json package-lock.json Dockerfile | image
	$(RUN) npm ci

$(KERNEL): $(KERNEL_SRC) Dockerfile | image
	$(RUN) npm run build:kernel

install: image ## Install dependencies (npm ci)
	$(RUN) npm ci

kernel: image ## Rebuild the Rust/WASM kernel into public/kernel/
	$(RUN) npm run build:kernel

dev: $(NODE_DEPS) $(KERNEL) ## Dev server on :7000 with live reload (POLL=1 for polling)
	@echo "Dev server: http://localhost:$(PORT)/$(if $(LAN_IP), · http://$(LAN_IP):$(PORT)/)"
	$(call RUN,-p $(PORT):$(PORT)) npx vite --host 0.0.0.0 --port $(PORT) --strictPort

build: $(NODE_DEPS) $(KERNEL) ## Production build into dist/
	$(RUN) npm run build

test: $(NODE_DEPS) $(KERNEL) ## Run TypeScript and Rust tests
	$(RUN) npm test
	$(RUN) npm run test:rust

lint: $(NODE_DEPS) ## Type check and format check (TypeScript and Rust)
	$(RUN) npm run typecheck
	$(RUN) npm run format:check
	$(RUN) cargo fmt --all --check

format: $(NODE_DEPS) ## Auto-format files with Biome and rustfmt
	$(RUN) npm run format
	$(RUN) cargo fmt --all

check: lint test build ## lint -> test -> build (stops at first failure)

serve: build ## Serve the production build from dist/ on :4173
	@echo "Serving http://localhost:$(SERVE_PORT)/$(if $(LAN_IP), · http://$(LAN_IP):$(SERVE_PORT)/)"
	$(call RUN,-p $(SERVE_PORT):$(SERVE_PORT)) npx vite preview --host 0.0.0.0 --port $(SERVE_PORT) --strictPort

clean: image ## Remove node_modules, the kernel, Rust build output and dist/
	$(RUN) rm -rf node_modules public/kernel target dist dist-bench

commit: $(COMMIT_PRE) ## Run checks, then commit everything (MSG="...")
	git add -A
	@# Read MSG from the environment so multi-line messages survive make expansion.
	@if [ -n "$$MSG" ]; then git commit -m "$$MSG"; else git commit; fi

release: ## Pick major/minor/hotfix, then Claude follows scripts/release.md
	@scripts/release.sh

push: $(PUSH_PRE) ## Refuse if dirty or on main, then push current branch
	git push -u origin HEAD

ensure-clean:
	@git diff --quiet && git diff --cached --quiet && [ -z "$$(git ls-files --others --exclude-standard)" ] \
		|| { echo "Working tree is dirty; commit first (make commit)."; exit 1; }

# Every push to main deploys the site, so main takes only releases (make release).
ensure-not-main:
	@[ "$$(git rev-parse --abbrev-ref HEAD)" != main ] \
		|| { echo "main only takes releases; push a feature branch or run make release."; exit 1; }
