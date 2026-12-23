# Rayuela Editor — tareas habituales
#
#   make setup    instala las dependencias
#   make dev      app web en http://localhost:5174
#   make desktop  app de escritorio en modo desarrollo
#   make test     tests del frontend y de los crates
#   make build    build web de producción
#   make app      instalador de escritorio para esta plataforma

.PHONY: setup dev desktop test build app wasm clean

setup:
	cd clients/mobile && npm ci
	cd clients/desktop && npm ci

dev:
	cd clients/mobile && npm run dev

desktop:
	cd clients/desktop && npm run dev

test:
	cd clients/mobile && npx vitest run
	cargo test --workspace

build:
	cd clients/mobile && npm run build

app:
	cd clients/desktop && npm run build

# Recompila el motor de PDF (Rust → WebAssembly). Requiere wasm-pack.
wasm:
	cd crates/rayuela-wasm && wasm-pack build --target web --release --out-dir ../../clients/mobile/src/wasm

clean:
	rm -rf clients/mobile/dist target clients/desktop/src-tauri/target
