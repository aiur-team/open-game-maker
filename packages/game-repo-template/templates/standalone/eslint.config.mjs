import tseslint from 'typescript-eslint';

export default [
  { ignores: ['node_modules/**', 'dist/**', 'vendor/**', 'upstream/**', 'generated/**', '.gm/**'] },
  {
    files: ['**/*.{js,mjs,ts}'],
    languageOptions: { parser: tseslint.parser },
    rules: {
      'no-constant-binary-expression': 'error',
      'no-duplicate-case': 'error',
      'no-unexpected-multiline': 'error',
    },
  },
];
