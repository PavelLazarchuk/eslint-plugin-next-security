# eslint-plugin-next-security

## 1.1.1

### Patch Changes

- 180b7e8: The development toolchain moves to Vitest 5, tsup 9, size-limit 14 and Changesets 3, with minor updates across ESLint, Prettier and typescript-eslint. TypeScript stays on 6.0 because typescript-eslint does not support 6.1 and later yet. `editorconfig` is overridden to 4.0.3 so npm audit is clean.
  
  The `minimatch` dependency moves to `^11.0.31`, so installs no longer resolve to a `minimatch` with known advisories.
  
  npm audit reports no vulnerabilities.

## 1.1.0

### Minor Changes

- dbcd73c: Close three false negatives in the Server Action rules.

    - An action exported through an alias (`const handler = async () => {…}; export const deleteUser = handler;`) is now recognised by every rule.
    - `no-raw-formdata-to-db` follows tainted values through `String`, `Number`, `Boolean`, `JSON.parse`, `decodeURIComponent` and `decodeURI` by default.
    - `require-auth-guard` only counts a guard that runs on the action's path: a guard in a closure that is never called, or handed to a timer or listener, no longer counts. A guard that may be skipped — behind a condition, in a `.catch`/`.forEach`-style callback, in a `try` whose `catch` swallows the error, or after an `if` that does work and returns — is reported with the new `conditionalGuard` message. `requireGuardFirst` now follows execution order through callbacks and helpers.

## 1.0.1

### Patch Changes

- cc0868e: Fix false positives and false negatives across the rule set:

    - `no-data-layer-outside-dal` no longer reports type-only imports and re-exports (`import type { User } from '@/db'`, `import { type User }`, `export type { … } from '@/db'`); they are erased at build time and never reach the database.
    - `require-auth-guard` and `no-sync-server-action-export` now resolve `export default handler` back to its local binding, so an action exported by reference is analysed instead of skipped.
    - `no-raw-formdata-to-db` matches the `FormData` name on word boundaries, so a parameter such as `transformData` is no longer treated as form data, while `raw_form_data` now is.
    - Type-only import bindings are excluded from callee resolution, so they can no longer stand in for a runtime guard, validator or data-layer call.
    - `settings['next-security']` and rule options that are not plain objects are ignored instead of being spread, and the default setting arrays are copied per rule instead of shared.
    - AST traversal skips `tokens` and `comments`, and Server Action collection is cached per file, so the three rules that need it walk the tree once instead of three times over every token.

## 1.0.0

### Major Changes

- Initial release.
- TypeScript support.
- Documentation.
