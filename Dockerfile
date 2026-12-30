# Build tooling: Rust (for the WebAssembly kernel) and Node. Source is bind-mounted at /app by
# the Makefile. Debian (glibc), not Alpine: Node on musl's small thread stacks segfaults.
FROM node:24.21.0-bookworm-slim AS node

FROM rust:1.99.0-slim-bookworm AS build
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
	&& ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx
# The CLI must match the wasm-bindgen crate in Cargo.lock; the Makefile passes its version.
ARG WASM_BINDGEN_VERSION
RUN test -n "$WASM_BINDGEN_VERSION" \
	&& rustup target add wasm32-unknown-unknown \
	&& rustup component add rustfmt \
	&& cargo install wasm-bindgen-cli --version "$WASM_BINDGEN_VERSION" --locked \
	&& rm -rf "$CARGO_HOME/registry" "$CARGO_HOME/git"
WORKDIR /app
