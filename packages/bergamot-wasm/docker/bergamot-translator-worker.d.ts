/**
 * TypeScript declarations for @anylang/bergamot-wasm: the embind interface exposed by
 * the Bergamot Translator WASM build.
 *
 * Provenance: compiled from browsermt/bergamot-translator v0.4.5+05a8778 with Emscripten
 * 3.1.8 (-sMODULARIZE=1 -sEXPORT_NAME=createBergamotModule, dual ESM+CJS targets); recipe
 * in packages/bergamot-wasm/docker/makefile. This file is the source copy; the recipe
 * copies it verbatim into build/bergamot-translator-worker.d.ts and .d.cts.
 * Annotations added 2026-12-21.
 *
 * Sources of truth - every annotation below traces to one of these:
 *
 * [S1] Upstream C++ contracts and bindings, browsermt/bergamot-translator pinned at 05a8778
 *      (https://github.com/browsermt/bergamot-translator/tree/05a87784973b6e1cc591f1f1a9a05c5873d9971e):
 *      - wasm/bindings/service_bindings.cpp          AlignedMemory, AlignedMemoryList,
 *                                                    TranslationModel, BlockingService
 *                                                    (+Config), VectorString; vocab-sharing
 *                                                    rules; buffer ownership moves into WASM.
 *      - wasm/bindings/response_options_bindings.cpp the three registered ResponseOptions
 *                                                    fields; VectorResponseOptions.
 *      - wasm/bindings/response_bindings.cpp         Response methods; ByteRange;
 *                                                    VectorResponse.
 *      - src/translator/service.h                    BlockingService contract: blocking
 *                                                    workflow, cacheSize semantics,
 *                                                    translateMultiple/pivotMultiple docs.
 *      - src/translator/response_options.h           ResponseOptions field types/comments.
 *      - src/translator/response.h                   Response::size() == sentence count;
 *                                                    byte-range accessors.
 *      - wasm/CMakeLists.txt                         What compiles into the worker binary.
 *      - wasm/node-test.js                           Upstream worked example: alignments,
 *                                                    argument order, cleanup.
 *      - wasm/test_page/js/worker.js                 Second consumer: cacheSize 20000,
 *                                                    sentence slicing, empty-text guards.
 * [S2] Generated Emscripten glue
 *      (packages/bergamot-wasm/build/bergamot-translator-worker.js, byte-identical to the
 *      published 0.0.2), cited by line: ready-promise mechanics (L14-19, L2956,
 *      L2999-3003), embind symbol attachment (L1343, L1619-1673), value-object field
 *      strictness (L905-910), handle deletion/finalizers (L1243-1298), console defaults
 *      (L96, L98), GEMM fallback exports (L2868-2894).
 * [S3] Build recipe: packages/bergamot-wasm/docker/makefile (revision pin, EXPORT_NAME,
 *      artifact copy steps).
 * [S4] Production consumers in this repository:
 *      src/translators/Bergamot/engine/BergamotEngine.ts (all constructors/methods),
 *      engine/wasmLoader.ts (factory contract), engine/modelConfig.ts + engine/YAML.ts
 *      (known-good Marian YAML config sets).
 * [S5] Live browser-console verification, 2026-12-21: the factory resolves asynchronously
 *      (skipping the await yields "... is not a constructor"); a ResponseOptions object
 *      missing any registered key throws TypeError: Missing field; a full en->ru
 *      translation succeeded.
 */

/**
 * Configuration accepted by {@link createBergamotModule}: standard Emscripten module
 * arguments. wasmBinary and instantiateWasm together cover every loading strategy.
 */
export type BergamotEmscriptenModuleConfig = {
	/**
	 * Pre-fetched .wasm bytes. When provided, the engine never touches the network or
	 * filesystem for the binary [S2 L116-118]. Node.js: fs.readFile of the resolved
	 * '@anylang/bergamot-wasm/wasm' path; browser: fetch of a CDN/bundler URL
	 * [S4 engine/wasmLoader.ts].
	 */
	wasmBinary?: ArrayBuffer | Uint8Array;
	/**
	 * Overrides how the .wasm path is resolved; default is relative to the glue script's
	 * location [S2 L39-44]. Needed when the binary is served from elsewhere and no
	 * wasmBinary was passed.
	 */
	locateFile?: (path: string, scriptDirectory: string) => string;
	/**
	 * Takes over instantiation entirely (custom loaders, bundler integrations); called
	 * before the default async instantiation path [S2 L561-569].
	 */
	instantiateWasm?: (
		imports: WebAssembly.Imports,
		successCallback: (
			instance: WebAssembly.Instance,
			module?: WebAssembly.Module,
		) => void,
	) => WebAssembly.Exports | Record<string, never>;
	/** stdout sink; defaults to console.log [S2 L96]. */
	print?: (text: string) => void;
	/** stderr sink; defaults to console.warn [S2 L98]. */
	printErr?: (text: string) => void;
};

/**
 * A live view into an AlignedMemory buffer inside WASM heap. Mutating the view writes
 * straight into WASM memory [S1 service_bindings.cpp: getByteArrayView returns a
 * typed_memory_view over the aligned buffer].
 */
export type BergamotWasmMemoryView = {
	/** Copies elements into the underlying buffer [S4 engine/BergamotEngine.ts usage]. */
	set(array: ArrayLike<number>, offset?: number): void;
};

/**
 * A raw byte buffer inside WASM memory: new AlignedMemory(byteLength, alignmentSize),
 * filled through getByteArrayView().set(bytes). Consumers use 256 for the model and 64
 * for shortlist/vocabs/quality buffers [S1 node-test.js file table, S4 BergamotEngine.ts].
 *
 * Ownership: handing a handle to TranslationModel moves its bytes into the native
 * MemoryBundle [S1 service_bindings.cpp prepareMemoryBundle]; afterwards treat the handle
 * as released and rely on the model's delete().
 */
export type BergamotAlignedMemory = {
	/** Buffer length in bytes [S1 service_bindings.cpp registers "size"]. */
	size(): number;
	getByteArrayView(): BergamotWasmMemoryView;
	/** Releases the WASM buffer [S2 ClassHandle_delete L1285]. */
	delete(): void;
};

/**
 * std::vector<AlignedMemory*> binding [S1 service_bindings.cpp register_vector]; used for
 * the vocabs argument. One entry means the same vocabulary file backs both source and
 * target (allocated once); two entries mean [sourceVocab, targetVocab]
 * [S1 prepareVocabsSmartMemories comment].
 */
export type BergamotAlignedMemoryList = {
	push_back(memory: BergamotAlignedMemory): void;
	/** Entry count [S1 register_vector surface; observed on sibling vector bindings in worker.js]. */
	size(): number;
	delete(): void;
};

/**
 * A loaded translation model for exactly one language direction.
 *
 * The constructor maps 1:1 to TranslationModelFactory(config, model, shortlist, vocabs,
 * qualityEstimator) [S1 service_bindings.cpp]: built through a shared_ptr factory with
 * allow_raw_pointers(), so handles pass as-is and qualityModel accepts null (nullptr-
 * checked). All passed buffers are moved into WASM ownership at construction. Instances
 * coexist freely (the engine keeps a Map of directions [S4]); delete() destroys the
 * native model and frees its weights [S2 ClassHandle_delete].
 */
export type BergamotWasmTranslationModel = {
	delete(): void;
};

/**
 * std::vector<std::string> binding [S1 service_bindings.cpp register_vector]; each pushed
 * string is one input text of the translation batch.
 *
 * Guard empty/whitespace-only paragraphs: they break the translation upstream
 * [S1 worker.js _prepareSourceText: "prevent empty paragraph - it breaks the translation"].
 */
export type BergamotVectorString = {
	push_back(text: string): void;
	/** Pushed-text count [S1 worker.js empty-guard uses size()]. */
	size(): number;
	delete(): void;
};

/**
 * Per-input-text response flags. Maps to value_object<ResponseOptions> whose JS-visible
 * fields are exactly these three [S1 response_options_bindings.cpp]:
 *
 * - qualityScores: include quality-scores or not [S1 response_options.h comment]. Note:
 *   no JS accessor reads score data back in this binding set; the flag affects native
 *   computation only.
 * - alignment: include alignments or not [S1 response_options.h comment]; likewise no JS
 *   accessor reads them back.
 * - html: bound from the C++ member ResponseOptions::HTML; upstream comment: "Remove HTML
 *   tags from text and insert in output" [S1 response_options.h].
 *
 * The C++ struct also carries sentenceMappings and concatStrategy, which the wasm
 * bindings do not expose [S1 response_options.h vs response_options_bindings.cpp].
 *
 * Runtime strictness: every registered key MUST be present on the JS object; omitting one
 * throws TypeError: Missing field: "<name>" [S2 __embind_finalize_value_object L905-910;
 * verified in the browser console 2026-12-21, S5]. The optional marker below exists only
 * for core's shorthand-object convenience - always pass qualityScores: false explicitly
 * instead of relying on it [S5].
 */
export type BergamotResponseOptions = {
	alignment: boolean;
	html: boolean;
	qualityScores?: boolean;
};

/**
 * std::vector<ResponseOptions> binding [S1 response_options_bindings.cpp register_vector];
 * one options object per pushed input text.
 */
export type BergamotVectorResponseOptions = {
	push_back(options: BergamotResponseOptions): void;
	/** Pushed-options count [S1 worker.js empty-guard uses size()]. */
	size(): number;
	delete(): void;
};

/**
 * A UTF-8 byte range inside a Response text: slice
 * encoder.encode(text).subarray(begin, end) [S1 response_bindings.cpp
 * value_object<ByteRange>; worker.js _getSubString].
 */
export type BergamotByteRange = {
	begin: number;
	end: number;
};

/**
 * One translation result [S1 response_bindings.cpp class_<Response>]. The input text was
 * split into sentences internally; size() counts them [S1 response.h]. Sentence accessors
 * return byte ranges into getOriginalText()/getTranslatedText(). Quality scores and
 * alignment matrices exist on the C++ Response, but this binding set exposes no accessors
 * to them [S1 response_bindings.cpp registers only the members below].
 */
export type BergamotWasmResponse = {
	/** Number of sentence units; valid indices satisfy 0 <= index < size() [S1 response.h]. */
	size(): number;
	/** Source text as fed in [S1 response.h getOriginalText -> source.text]. */
	getOriginalText(): string;
	/** Translated text [S1 response.h getTranslatedText -> target.text]. */
	getTranslatedText(): string;
	/** i-th source sentence as a byte range of getOriginalText() [S1 response.h getSourceSentenceAsByteRange]. */
	getSourceSentence(index: number): BergamotByteRange;
	/** i-th translated sentence as a byte range of getTranslatedText() [S1 response.h getTargetSentenceAsByteRange]. */
	getTranslatedSentence(index: number): BergamotByteRange;
	delete(): void;
};

/**
 * std::vector<Response> binding [S1 response_bindings.cpp register_vector]; the
 * synchronous return of BlockingService.translate/translateViaPivoting. One entry per
 * input text.
 */
export type BergamotVectorResponse = {
	get(index: number): BergamotWasmResponse;
	/** Response count [S1 worker.js _parseTranslatedText loops over size()]. */
	size(): number;
	delete(): void;
};

/**
 * Synchronous translation service. Upstream contract: "BlockingService is a not-threaded
 * counterpart of AsyncService which can operate only in a blocking workflow (queue a bunch
 * of texts and optional args to translate, wait till the translation finishes)"
 * [S1 service.h class doc]. Calls run on the caller's thread - keep them off the UI
 * thread; anylang isolates this service inside Web/Node workers [S4 engine/worker/
 * adapters]. Constructed through a shared_ptr factory that pins logger.level = "critical"
 * [S1 service_bindings.cpp BlockingServiceFactory]. AsyncService, cacheStats() and clear()
 * exist upstream but are not compiled into the wasm target [S1 wasm/CMakeLists.txt binds
 * only the three *_bindings.cpp files].
 */
export type BergamotBlockingService = {
	/**
	 * Translate one batch synchronously (C++ translateMultiple [S1 service_bindings.cpp]):
	 * all pushed texts share the model; response options align one-per-text [S1 service.h
	 * translateMultiple doc].
	 */
	translate(
		model: BergamotWasmTranslationModel,
		input: BergamotVectorString,
		options: BergamotVectorResponseOptions,
	): BergamotVectorResponse;
	/**
	 * Pivot translation (C++ pivotMultiple [S1]): chain sourceToPivot then pivotToTarget
	 * so the result reads as if translated from the first model's source language to the
	 * second's target language. Requires sourceToPivot's target == pivotToTarget's source
	 * [S1 service.h pivotMultiple doc].
	 */
	translateViaPivoting(
		sourceToPivotModel: BergamotWasmTranslationModel,
		pivotToTargetModel: BergamotWasmTranslationModel,
		input: BergamotVectorString,
		options: BergamotVectorResponseOptions,
	): BergamotVectorResponse;
	delete(): void;
};

/**
 * The initialized module, available after the factory promise resolves. Binding
 * constructors are attached to it by embind during initRuntime, before resolution
 * [S2 L1343 exposePublicSymbol / L1670 replacePublicSymbol / L2956 readyPromiseResolve].
 * Every handle class also carries embind's runtime-injected lifecycle methods (isDeleted(),
 * deleteLater(), installed by init_ClassHandle [S2 L1319-1325]); they are intentionally
 * not declared here.
 */
export type BergamotEmscriptenModule = {
	/** Raw minified wasm exports (e.g. fa = wasm ctors, ga/ha = free/malloc) [S2 L524-530, L2856-2866]. */
	asm?: Record<string, (...args: unknown[]) => unknown>;
	/**
	 * options.cacheSize: history items kept in the random-eviction translation cache; 0
	 * disables caching ("Loosely corresponds to sentences to cache in the real world")
	 * [S1 service.h Config doc]. The upstream demo uses 20000 [S1 worker.js]; core uses 0
	 * [S4 BergamotEngine.ts initialize].
	 */
	BlockingService: new (options: { cacheSize: number }) => BergamotBlockingService;
	/**
	 * configYaml: Marian YAML settings string. Known-good sets: core's buildMarianConfig
	 * defaults (gemm-precision must match the model quantization, e.g. int8shiftAlphaAll;
	 * 'int8' is normalized to 'int8shiftAll') [S4 modelConfig.ts] and the upstream array
	 * form [S1 node-test.js].
	 */
	TranslationModel: new (
		configYaml: string,
		modelMemory: BergamotAlignedMemory,
		shortlistMemory: BergamotAlignedMemory,
		vocabs: BergamotAlignedMemoryList,
		qualityModel: BergamotAlignedMemory | null,
	) => BergamotWasmTranslationModel;
	/** (byteLength, alignmentSize); see BergamotAlignedMemory for usage rules. */
	AlignedMemory: new (
		byteLength: number,
		alignmentSize: number,
	) => BergamotAlignedMemory;
	AlignedMemoryList: new () => BergamotAlignedMemoryList;
	VectorString: new () => BergamotVectorString;
	VectorResponseOptions: new () => BergamotVectorResponseOptions;
	/**
	 * Runtime extras attached during initialization: HEAP views, _malloc/_free, dynCall_*,
	 * the int8Prepare*Fallback GEMM symbols [S2 L2868-2894], embind helpers
	 * (count_emval_handles, flushPendingDeletes, setDelayFunction [S2 L1136-1141]) and the
	 * error classes InternalError/BindingError/UnboundTypeError [S2 L2768-2782].
	 */
	[key: string]: unknown;
};

/**
 * Instantiates a fresh, isolated Bergamot Emscripten WASM module. The returned promise
 * resolves to the initialized module once the runtime callbacks, including embind class
 * registration, have run [S2 L2956]; the factory literally returns Module["ready"]
 * [S2 L2999]. ALWAYS await it: skipping the await leaves a Promise whose binding
 * properties are undefined, producing "... is not a constructor" at first use [S5]. Each
 * call creates an independent instance [S4 wasmLoader.ts]; the name comes from
 * -sEXPORT_NAME at build time [S3].
 */
export type CreateBergamotModule = (
	config?: BergamotEmscriptenModuleConfig,
) => Promise<BergamotEmscriptenModule>;

declare const createBergamotModule: CreateBergamotModule;

export default createBergamotModule;