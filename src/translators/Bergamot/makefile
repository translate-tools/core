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
	cd bergamot-translator && git checkout -- CMakeLists.txt
	# Add node environment support while keeping DECLARE_ASM_MODULE_EXPORTS=0 so wasm_gemm imports are not minified
	sed -i 's/-sENVIRONMENT=web,worker/-sENVIRONMENT=web,worker,node/' bergamot-translator/CMakeLists.txt
	cd bergamot-translator && mkdir -p build-wasm
	source bergamot-translator/emsdk/emsdk_env.sh && cd bergamot-translator/build-wasm && \
		emcmake cmake -DCMAKE_BUILD_TYPE=Release -DCOMPILE_WASM=on -DWORMHOLE=off ../ && \
		emmake make -j$$(nproc)
	# Wrap Emscripten output in a clean UMD/CJS factory returning a Promise<Module>
	{ \
		printf '%s\n' \
			'var createBergamotModule = function(Module) {' \
			'  Module = Module || {};' \
			'  return new Promise(function(resolve, reject) {' \
			'    var prevInit = Module.onRuntimeInitialized;' \
			'    Module.onRuntimeInitialized = function() {' \
			'      if (prevInit) prevInit();' \
			'      resolve(Module);' \
			'    };' \
			'    var prevAbort = Module.onAbort;' \
			'    Module.onAbort = function(what) {' \
			'      if (prevAbort) prevAbort(what);' \
			'      reject(new Error(String(what)));' \
			'    };' \
			'    (function(Module) {'; \
		cat bergamot-translator/build-wasm/bergamot-translator-worker.js; \
		printf '\n%s\n' \
			'    }).call(Module, Module);' \
			'  });' \
			'};' \
			'if (typeof exports === "object" && typeof module === "object")' \
			'  module.exports = createBergamotModule;' \
			'else if (typeof define === "function" && define["amd"])' \
			'  define([], function() { return createBergamotModule; });' \
			'else if (typeof exports === "object")' \
			'  exports["createBergamotModule"] = createBergamotModule;'; \
	} > bergamot-translator/build-wasm/bergamot-translator-worker.wrapped.js
	mv bergamot-translator/build-wasm/bergamot-translator-worker.wrapped.js bergamot-translator/build-wasm/bergamot-translator-worker.js

prepareWasm:
	- git clone https://github.com/browsermt/bergamot-translator.git
	cd bergamot-translator && git checkout "${BERGAMOT_REVISION}"
	- cd bergamot-translator && git clone https://github.com/emscripten-core/emsdk.git
	cd bergamot-translator/emsdk && ./emsdk install 3.1.8 && ./emsdk activate 3.1.8

clean:
	rm -rf ./build
