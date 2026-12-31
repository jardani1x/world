import js from '@eslint/js';
import globals from 'globals';

export default [
  {
    ignores: [
      'vendor/',
      'assets/',
      'news/',
      'src/photo/lib/',
      'src/sun/lib/',
      'tests/shots/',
      'tests/fixtures/',
    ],
  },
  js.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: {
        ...globals.browser,
        ...globals.worker,
        ...globals.node,
        maplibregl: 'readonly',
        Deno: 'readonly',
      },
    },
    rules: {
      'prefer-const': 'error',
      'no-var': 'error',
      eqeqeq: ['error', 'smart'],
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', ignoreRestSiblings: true }],
    },
  },
];
