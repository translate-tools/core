/**
 * Statically links bergamot-translator's 7 int8 GEMM symbols directly to the
 * compiled WASM SIMD fallback implementations in marian-dev (`wasm_intgemm_fallback.cpp`).
 *
 * Eliminates external `wasm_gemm` imports so Emscripten's standard
 * `-sMODULARIZE=1 -sENVIRONMENT=web,worker,node` works at full `-O3` with
 * zero post-build JS patching and zero JS<->WASM boundary overhead.
 */

#include <cstdint>

using Index = uint32_t;

extern "C" {
void int8PrepareAFallback(const float* input_A, float scale, float zero_point, Index rows_A, Index width, int8_t* output);
void int8PrepareBFallback(const float* input_B, float scale, float zero_point, Index width, Index cols_B, int8_t* output);
void int8PrepareBFromTransposedFallback(const float* input_B_transposed, float scale, float zero_point, Index width, Index cols_B, int8_t* output);
void int8PrepareBFromQuantizedTransposedFallback(const int8_t* input_B_quant_transposed, Index width, Index cols_B, int8_t* output);
void int8PrepareBiasFallback(const int8_t* input_B_prepared, float scale_A, float zero_point_A, float scale_B, float zero_point_B, Index width, Index cols_B, const float* input_bias, float* output);
void int8MultiplyAndAddBiasFallback(const int8_t* input_A_prepared, float scale_A, float zero_point_A, const int8_t* input_B_prepared, float scale_B, float zero_point_B, const float* input_bias_prepared, float unquant_multiplier, Index rows_A, Index width, Index cols_B, float* output);
void int8SelectColumnsOfBFallback(const int8_t* input_B_prepared, Index width, Index cols_B, const Index* cols, const Index num_cols, int8_t* output);

void int8PrepareA(const float* input_A, float scale, float zero_point, Index rows_A, Index width, int8_t* output) {
  int8PrepareAFallback(input_A, scale, zero_point, rows_A, width, output);
}

void int8PrepareB(const float* input_B, float scale, float zero_point, Index width, Index cols_B, int8_t* output) {
  int8PrepareBFallback(input_B, scale, zero_point, width, cols_B, output);
}

void int8PrepareBFromTransposed(const float* input_B_transposed, float scale, float zero_point, Index width, Index cols_B, int8_t* output) {
  int8PrepareBFromTransposedFallback(input_B_transposed, scale, zero_point, width, cols_B, output);
}

void int8PrepareBFromQuantizedTransposed(const int8_t* input_B_quant_transposed, Index width, Index cols_B, int8_t* output) {
  int8PrepareBFromQuantizedTransposedFallback(input_B_quant_transposed, width, cols_B, output);
}

void int8PrepareBias(const int8_t* input_B_prepared, float scale_A, float zero_point_A, float scale_B, float zero_point_B, Index width, Index cols_B, const float* input_bias, float* output) {
  int8PrepareBiasFallback(input_B_prepared, scale_A, zero_point_A, scale_B, zero_point_B, width, cols_B, input_bias, output);
}

void int8MultiplyAndAddBias(const int8_t* input_A_prepared, float scale_A, float zero_point_A, const int8_t* input_B_prepared, float scale_B, float zero_point_B, const float* input_bias_prepared, float unquant_multiplier, Index rows_A, Index width, Index cols_B, float* output) {
  int8MultiplyAndAddBiasFallback(input_A_prepared, scale_A, zero_point_A, input_B_prepared, scale_B, zero_point_B, input_bias_prepared, unquant_multiplier, rows_A, width, cols_B, output);
}

void int8SelectColumnsOfB(const int8_t* input_B_prepared, Index width, Index cols_B, const Index* cols, const Index num_cols, int8_t* output) {
  int8SelectColumnsOfBFallback(input_B_prepared, width, cols_B, cols, num_cols, output);
}
}
