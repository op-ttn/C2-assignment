import js from '@eslint/js';
import tseslint from 'typescript-eslint';

const providerImports = ['@langchain/ollama', '@langchain/openai', '@langchain/anthropic'];

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**', 'sample_docs/**', 'data/**', 'eval/reports/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      // Only src/providers may import provider SDKs (see plan, phase 0.5).
      'no-restricted-imports': [
        'error',
        {
          paths: providerImports.map((name) => ({
            name,
            message: 'Import provider SDKs only inside src/providers/.',
          })),
        },
      ],
    },
  },
  {
    files: ['src/providers/**/*.ts'],
    rules: { 'no-restricted-imports': 'off' },
  },
);
