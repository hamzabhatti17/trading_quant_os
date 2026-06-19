module.exports = {
  root: true,
  env: {
    browser: true,
    es2022: true,
  },
  extends: [
    'eslint:recommended',
    'plugin:@typescript-eslint/recommended',
    'next/core-web-vitals',
  ],
  parser: '@typescript-eslint/parser',
  parserOptions: {
    ecmaVersion: 'latest',
    sourceType: 'module',
  },
  plugins: ['@typescript-eslint'],
  rules: {
    // Enforce logger usage (warn for frontend — browser has no logger)
    'no-console': 'warn',
    // Disallow var declarations
    'no-var': 'error',
    // Prefer const over let where possible
    'prefer-const': 'error',
    // TypeScript-specific rules — relaxed for React components
    '@typescript-eslint/no-explicit-any': 'warn',
    '@typescript-eslint/explicit-function-return-type': 'off',
    '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
  },
  ignorePatterns: [
    'node_modules/',
    '.next/',
    '.turbo/',
    '*.js',
    '!.eslintrc.js',
  ],
};
