import { dirname } from 'path'
import { fileURLToPath } from 'url'
import { FlatCompat } from '@eslint/eslintrc'

const __dirname = dirname(fileURLToPath(import.meta.url))

const compat = new FlatCompat({
  baseDirectory: __dirname,
})

const eslintConfig = [
  // FlatCompat-converted legacy configs don't reliably pick up .jsx by
  // default (this project is plain JS/JSX, no TypeScript) — force every
  // converted block to also match .jsx so JSX files are actually linted.
  ...compat.extends('next/core-web-vitals').map((config) => ({
    ...config,
    files: ['**/*.{js,jsx,mjs,cjs}'],
  })),
  {
    ignores: [
      'node_modules/**',
      '.next/**',
      'out/**',
      'build/**',
      'next-env.d.ts',
      'testing/**',
      'test_reports/**',
    ],
  },
]

export default eslintConfig
