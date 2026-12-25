SHELL=/bin/bash

# v0.4.5
BERGAMOT_REVISION := 05a87784973b6e1cc591f1f1a9a05c5873d9971e

build: buildWasm exportWasm

exportWasm:
	mkdir -p build
	# Verify both ESM and CJS Emscripten builds produced byte-identical WASM binaries
	cmp -s bergamot-translator/build-wasm/bergamot-translator-worker.wasm \
		bergamot-translator/build-wasm/bergamot-translator-worker-cjs.wasm
	# Copy only one .wasm file
	cp bergamot-translator/build-wasm/bergamot-translator-worker.wasm build/bergamot-translator-worker.wasm

	# Copy ESM glue & types
	cp bergamot-translator/build-wasm/bergamot-translator-worker.js build/bergamot-translator-worker.js
	cp bergamot-translator-worker.d.ts build/bergamot-translator-worker.d.ts

	# Copy CJS glue & types
	cp bergamot-translator/build-wasm/bergamot-translator-worker-cjs.js build/bergamot-translator-worker.cjs
	cp bergamot-translator-worker.d.ts build/bergamot-translator-worker.d.cts

buildWasm: prepareWasm
	# Clean up any previous CMakeLists.txt modifications so the build is idempotent
	cd bergamot-translator && git checkout -- CMakeLists.txt wasm/CMakeLists.txt
	# Enable Emscripten MODULARIZE=1 and include our dual ESM+CJS targets (wasm-targets.cmake)
	sed -i 's/-sENVIRONMENT=web,worker/-sENVIRONMENT=web,worker\n    -sMODULARIZE=1\n    -sEXPORT_NAME=createBergamotModule/' bergamot-translator/CMakeLists.txt
	sed -i '/-sDECLARE_ASM_MODULE_EXPORTS=0/d' bergamot-translator/CMakeLists.txt
	printf '\ninclude($${CMAKE_SOURCE_DIR}/../wasm-targets.cmake)\n' >> bergamot-translator/wasm/CMakeLists.txt
	cd bergamot-translator && mkdir -p build-wasm
	source bergamot-translator/emsdk/emsdk_env.sh && cd bergamot-translator/build-wasm && \
		emcmake cmake -DCMAKE_BUILD_TYPE=Release -DCOMPILE_WASM=on -DWORMHOLE=off ../ && \
		emmake make -j$$(nproc)

prepareWasm:
	- git clone https://github.com/browsermt/bergamot-translator.git
	cd bergamot-translator && git checkout "${BERGAMOT_REVISION}"
	- cd bergamot-translator && git clone https://github.com/emscripten-core/emsdk.git
	cd bergamot-translator/emsdk && ./emsdk install 3.1.8 && ./emsdk activate 3.1.8

clean:
	rm -rf ./build
