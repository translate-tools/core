const gulp = require('gulp');
const ts = require('gulp-typescript');
const mergeStream = require('merge-stream');
const babel = require('gulp-babel');
const sourcemaps = require('gulp-sourcemaps');

const cleanPackageJson = require('gulp-clean-package');

const buildDir = 'dist';

// Helpers
function tsCompilerFactory(outPath, settings) {
	return function compileTS() {
		const tsProject = ts.createProject('tsconfig.json', settings);

		return gulp
			.src(['src/**/!(*.test).{ts,tsx}'])
			.pipe(sourcemaps.init())
			.pipe(tsProject())
			.pipe(sourcemaps.write())
			.pipe(gulp.dest(outPath));
	};
}

function copyNotTranspilableSourcesFactory(outPath) {
	return function copyNotTranspilableSources() {
		return gulp
			.src([
				`src/**/!(*.test).{js,d.ts}`,
				'!src/translators/Bergamot/build/**',
			])
			.pipe(gulp.dest(outPath));
	};
}

// Main
function buildESM() {
	const out = `${buildDir}/esm`;

	return gulp.parallel([
		// Compile TS files
		Object.assign(tsCompilerFactory(out, { module: 'esnext' }), {
			displayName: 'TSC:esnext',
		}),

		// Copy js files and declarations
		Object.assign(copyNotTranspilableSourcesFactory(out), {
			displayName: 'CopyPureSources:esnext',
		}),
	]);
}

function makeCJSFromESM() {
	const esm = `${buildDir}/esm`;
	const out = buildDir;

	return mergeStream(
		// Copy type declarations
		gulp.src([`${esm}/**/*.ts`]),
		// Convert to CJS
		gulp
			.src([`${esm}/**/*.js`])
			.pipe(sourcemaps.init())
			.pipe(
				babel({
					plugins: [
						'@babel/plugin-transform-modules-commonjs',
						function transformImportMetaUrl({ types }) {
							return {
								visitor: {
									MemberExpression(path) {
										const object = path.node.object;
										if (
											object.type !== 'MetaProperty' ||
											object.meta.name !== 'import' ||
											object.property.name !== 'meta' ||
											path.node.computed ||
											path.node.property.type !== 'Identifier' ||
											path.node.property.name !== 'url'
										) {
											return;
										}
										const requireUrl = types.callExpression(
											types.identifier('require'),
											[types.stringLiteral('node:url')],
										);
										const pathToFileUrl = types.memberExpression(
											requireUrl,
											types.identifier('pathToFileURL'),
										);
										const fileUrl = types.callExpression(pathToFileUrl, [
											types.identifier('__filename'),
										]);
										path.replaceWith(
											types.memberExpression(fileUrl, types.identifier('href')),
										);
										},
								},
							};
						},
					],
				}),
			)
			.pipe(sourcemaps.write()),
	).pipe(gulp.dest(out));
}

function copyBergamotAssets() {
	const files = [
		'src/translators/Bergamot/build/bergamot-translator-worker.js',
		'src/translators/Bergamot/build/bergamot-translator-worker.wasm',
	];
	return mergeStream(
		gulp
			.src(files, { base: 'src/translators/Bergamot/build' })
			.pipe(gulp.dest(`${buildDir}/esm/translators/Bergamot/build`)),
		gulp
			.src(files, { base: 'src/translators/Bergamot/build' })
			.pipe(gulp.dest(`${buildDir}/translators/Bergamot/build`)),
	);
}

function copyMetaFiles() {
	return mergeStream(
		// Clean package.json
		gulp.src(['package.json']).pipe(cleanPackageJson()),
		// Copy other
		gulp.src(['README.md', 'LICENSE', 'CHANGELOG.md']),
	).pipe(gulp.dest(buildDir));
}

// Compilations
const fullBuild = gulp.series([
	copyMetaFiles,
	buildESM(),
	makeCJSFromESM,
	copyBergamotAssets,
]);

module.exports.default = fullBuild;
