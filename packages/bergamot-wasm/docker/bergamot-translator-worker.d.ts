export type BergamotEmscriptenModuleConfig = {
	wasmBinary?: ArrayBuffer | Uint8Array;
	locateFile?: (path: string, scriptDirectory: string) => string;
	instantiateWasm?: (
		imports: WebAssembly.Imports,
		successCallback: (
			instance: WebAssembly.Instance,
			module?: WebAssembly.Module,
		) => void,
	) => WebAssembly.Exports | Record<string, never>;
	print?: (text: string) => void;
	printErr?: (text: string) => void;
};

export type BergamotWasmMemoryView = {
	set(array: ArrayLike<number>, offset?: number): void;
};

export type BergamotAlignedMemory = {
	getByteArrayView(): BergamotWasmMemoryView;
	delete(): void;
};

export type BergamotAlignedMemoryList = {
	push_back(memory: BergamotAlignedMemory): void;
	delete(): void;
};

export type BergamotWasmTranslationModel = {
	delete(): void;
};

export type BergamotVectorString = {
	push_back(text: string): void;
	delete(): void;
};

export type BergamotResponseOptions = {
	alignment: boolean;
	html: boolean;
	qualityScores?: boolean;
};

export type BergamotVectorResponseOptions = {
	push_back(options: BergamotResponseOptions): void;
	delete(): void;
};

export type BergamotWasmResponse = {
	getTranslatedText(): string;
};

export type BergamotVectorResponse = {
	get(index: number): BergamotWasmResponse;
	delete(): void;
};

export type BergamotBlockingService = {
	translate(
		model: BergamotWasmTranslationModel,
		input: BergamotVectorString,
		options: BergamotVectorResponseOptions,
	): BergamotVectorResponse;
	translateViaPivoting(
		sourceToPivotModel: BergamotWasmTranslationModel,
		pivotToTargetModel: BergamotWasmTranslationModel,
		input: BergamotVectorString,
		options: BergamotVectorResponseOptions,
	): BergamotVectorResponse;
	delete(): void;
};

export type BergamotEmscriptenModule = {
	asm?: Record<string, (...args: unknown[]) => unknown>;
	BlockingService: new (options: { cacheSize: number }) => BergamotBlockingService;
	TranslationModel: new (
		configYaml: string,
		modelMemory: BergamotAlignedMemory,
		shortlistMemory: BergamotAlignedMemory,
		vocabs: BergamotAlignedMemoryList,
		qualityModel: BergamotAlignedMemory | null,
	) => BergamotWasmTranslationModel;
	AlignedMemory: new (
		byteLength: number,
		alignmentSize: number,
	) => BergamotAlignedMemory;
	AlignedMemoryList: new () => BergamotAlignedMemoryList;
	VectorString: new () => BergamotVectorString;
	VectorResponseOptions: new () => BergamotVectorResponseOptions;
	[key: string]: unknown;
};

export type CreateBergamotModule = (
	config?: BergamotEmscriptenModuleConfig,
) => Promise<BergamotEmscriptenModule>;

declare const createBergamotModule: CreateBergamotModule;

export default createBergamotModule;