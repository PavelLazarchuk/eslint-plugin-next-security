---
'eslint-plugin-next-security': minor
---

Close three false negatives in the Server Action rules.

- An action exported through an alias (`const handler = async () => {…}; export const deleteUser = handler;`) is now recognised by every rule.
- `no-raw-formdata-to-db` follows tainted values through `String`, `Number`, `Boolean`, `JSON.parse`, `decodeURIComponent` and `decodeURI` by default.
- `require-auth-guard` only counts a guard that runs on the action's path: a guard in a closure that is never called, or handed to a timer or listener, no longer counts. A guard that may be skipped — behind a condition, in a `.catch`/`.forEach`-style callback, in a `try` whose `catch` swallows the error, or after an `if` that does work and returns — is reported with the new `conditionalGuard` message. `requireGuardFirst` now follows execution order through callbacks and helpers.
