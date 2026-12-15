const js = require('@eslint/js');
const globals = require('globals');

const rules = {
	'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none' }],
	'no-undef': 'error',
	'eqeqeq': 'warn',
	'no-useless-escape': 'off',
	'no-empty': 'warn',
};

module.exports = [
	{
		// Third-party code shipped as-is, and build output
		ignores: [
			'node_modules/**',
			'**/*.min.js',
			'plugin/highlight/highlight.js',
			'plugin/markdown/marked.js',
			'lib/**',
			'dist/**',
		],
	},
	js.configs.recommended,
	{
		// Browser scripts: the core, the embed and the plugins
		files: ['js/**/*.js', 'plugin/**/*.js'],
		languageOptions: {
			ecmaVersion: 2020,
			sourceType: 'script',
			globals: {
				...globals.browser,
				define: 'readonly',
				module: 'writable',
				exports: 'writable',
				require: 'readonly',
				Anna: 'readonly',
				hljs: 'readonly',
				io: 'readonly',
				mermaid: 'readonly',
				MathJax: 'readonly',
			},
		},
		rules: {
			...rules,
			// ES5-style code that redeclares `var`s in sibling loops
			'no-redeclare': 'off',
			'no-prototype-builtins': 'off',
		},
	},
	{
		// Run by PhantomJS, not in a browser page
		files: ['plugin/print-pdf/print-pdf.js'],
		languageOptions: { globals: { phantom: 'readonly', WebPage: 'readonly' } },
	},
	{
		// The CLI and the tests run on Node
		files: ['cli/**/*.js', 'test/**/*.js', '*.config.js'],
		languageOptions: {
			ecmaVersion: 2023,
			sourceType: 'commonjs',
			globals: { ...globals.node },
		},
		rules,
	},
];
