# Custom CMake extension included by bergamot-translator/wasm/CMakeLists.txt.
# Builds both native Emscripten ESM and CJS bindings linked statically against
# marian-dev's compiled WASM SIMD GEMM fallback (zero post-build JS patching).

# 1. ESM target (existing bergamot-translator-worker)
target_sources(bergamot-translator-worker PRIVATE ${CMAKE_SOURCE_DIR}/../wasm-gemm-static.cpp)
target_link_options(bergamot-translator-worker PRIVATE
    -sEXPORT_ES6=1
    -sUSE_ES6_IMPORT_META=0
)

# 2. CJS/UMD target (native Emscripten output without EXPORT_ES6)
add_executable(bergamot-translator-worker-cjs
    bindings/service_bindings.cpp
    bindings/response_options_bindings.cpp
    bindings/response_bindings.cpp
    ${CMAKE_SOURCE_DIR}/../wasm-gemm-static.cpp
)

target_include_directories(bergamot-translator-worker-cjs
    PRIVATE ${CMAKE_SOURCE_DIR}/src/translator
    PRIVATE ${CMAKE_SOURCE_DIR}
)

target_compile_definitions(bergamot-translator-worker-cjs PRIVATE WASM_BINDINGS)
target_compile_options(bergamot-translator-worker-cjs PRIVATE ${WASM_COMPILE_FLAGS})
target_link_options(bergamot-translator-worker-cjs PRIVATE ${WASM_LINK_FLAGS})
target_link_options(bergamot-translator-worker-cjs PRIVATE --extern-pre-js=${CMAKE_CURRENT_BINARY_DIR}/project_version.js)

set_target_properties(bergamot-translator-worker-cjs PROPERTIES
    SUFFIX ".js"
    RUNTIME_OUTPUT_DIRECTORY ${CMAKE_BINARY_DIR}
)

target_link_libraries(bergamot-translator-worker-cjs bergamot-translator)
