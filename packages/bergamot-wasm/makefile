SHELL=/bin/bash
PACKAGE_NAME=bergamot-wasm.tgz

.PHONY: build
build:
	mkdir -p build
	docker compose run --rm --build bergamot make build exportWasm

.PHONY: lint
lint:
	npx --yes publint .

.PHONY: clean
clean:
	rm -rf build "${PACKAGE_NAME}"

.PHONY: publish
publish: clean build lint
	npm publish --access public

.PHONY: package
package:
	PACKED_FILE="$$(npm pack --silent | tail -n 1)" && mv "./$$PACKED_FILE" "${PACKAGE_NAME}"