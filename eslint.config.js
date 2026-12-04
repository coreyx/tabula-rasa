// Lint config: recommended JS and TypeScript rules plus the React hooks rules.
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import noLiteralUiText from './scripts/eslint/no-literal-ui-text.mjs';

export default tseslint.config(
  { ignores: ['dist/**', 'dist-mcp/**', 'coverage/**', 'node_modules/**', '*.zip'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser, ...globals.webextensions, chrome: 'readonly' } },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      // `cond && fn()` and `cond ? a() : b()` are used on purpose for short event handlers.
      '@typescript-eslint/no-unused-expressions': ['error', { allowShortCircuit: true, allowTernary: true }],
    },
  },
  {
    // Only the classic hook rules: the plugin's other rules assume the React Compiler, which this project doesn't use.
    files: ['src/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  {
    // Every user-visible string goes through the message catalogue (REQ-29). Tests may use literal text.
    files: ['src/**/*.tsx'],
    ignores: ['src/**/__tests__/**'],
    plugins: { local: { rules: { 'no-literal-ui-text': noLiteralUiText } } },
    rules: { 'local/no-literal-ui-text': 'error' },
  },
  {
    files: ['scripts/**/*.mjs', 'e2e/hosts/**/*.mjs', '*.config.{js,ts}'],
    languageOptions: { globals: globals.node },
  },
  {
    // The connector is a Node program, not part of the extension.
    files: ['mcp/**/*.ts'],
    languageOptions: { globals: globals.node },
  },
  {
    // Plain scripts copied into the extension as they are, such as the early appearance script.
    files: ['public/**/*.js'],
    languageOptions: { sourceType: 'script', globals: globals.browser },
  },
);
