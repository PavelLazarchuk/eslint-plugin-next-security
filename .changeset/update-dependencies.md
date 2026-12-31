---
'eslint-plugin-next-security': patch
---

The development toolchain moves to Vitest 5, tsup 9, size-limit 14 and Changesets 3, with minor updates across ESLint, Prettier and typescript-eslint. TypeScript stays on 6.0 because typescript-eslint does not support 6.1 and later yet. `editorconfig` is overridden to 4.0.3 so npm audit is clean.

The `minimatch` dependency moves to `^11.0.31`, so installs no longer resolve to a `minimatch` with known advisories.

npm audit reports no vulnerabilities.
