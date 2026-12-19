SHELL=/bin/bash

# include docs https://www.gnu.org/software/make/manual/html_node/Include.html
include .env

build: buildWorker buildWasm exportWasm

buildWorker:
	npm install
	npm run worker:build

exportWasm:
	mkdir -p build
	cp bergamot-translator/build-wasm/bergamot-translator-worker.{js,wasm} build/

buildWasm: prepareWasm
	# Clean up any previous CMakeLists.txt modifications so the patch is idempotent
	cd bergamot-translator && git checkout -- CMakeLists.txt wasm/CMakeLists.txt
	# Configure Emscripten for a clean, modular, universal Node.js + Browser + Worker build
	# with static C++ GEMM linking (zero external wasm_gemm imports, zero post-build JS patching).
	sed -i 's/-sENVIRONMENT=web,worker/-sENVIRONMENT=web,worker,node\n    -sMODULARIZE=1\n    -sEXPORT_NAME=createBergamotModule/' bergamot-translator/CMakeLists.txt
	sed -i '/-sDECLARE_ASM_MODULE_EXPORTS=0/d' bergamot-translator/CMakeLists.txt
	sed -i 's|bindings/response_bindings.cpp|bindings/response_bindings.cpp\n    $${CMAKE_SOURCE_DIR}/../wasm-gemm-static.cpp|' bergamot-translator/wasm/CMakeLists.txt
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
