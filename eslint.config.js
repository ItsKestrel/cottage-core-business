import tseslint from 'typescript-eslint';

// Only promise-safety rules: a missing `await` must not slip through once the database is async.
export default tseslint.config(
	{
		ignores: [
			'build/**',
			'.svelte-kit/**',
			'src/service-worker/**',
			'node_modules/**',
			'dist-screens/**',
			'tests/screens/overlay/**'
		]
	},
	{
		files: ['src/**/*.ts', 'tests/**/*.ts'],
		languageOptions: {
			parser: tseslint.parser,
			parserOptions: { project: './tsconfig.json', tsconfigRootDir: import.meta.dirname }
		},
		plugins: { '@typescript-eslint': tseslint.plugin },
		rules: {
			'@typescript-eslint/no-floating-promises': 'error',
			'@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: false }]
		}
	}
);
