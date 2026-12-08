import tseslint from 'typescript-eslint'

export default [
  { ignores: ['dist/**', 'release/**', 'test-results/**', 'playwright-report/**'] },
  ...tseslint.configs.recommended,
]
