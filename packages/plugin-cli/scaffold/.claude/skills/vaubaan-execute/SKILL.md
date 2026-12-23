---
name: vaubaan-execute
description: Use after vaubaan-credential, to write src/execute.ts, the calls to the service through the SDK's httpJson and discoverResources, with tests against mockFetch. Ends when the whole kit passes.
---

# Write the execution

The same step for a person, with its reasons: https://vaubaan.com/docs/plugins-guide/execute and https://vaubaan.com/docs/plugins-guide/test (append `.md` to the path for Markdown). Read it when a rule below is unclear; this skill decides what you do and where you stop.

`execute(ctx, tool, args)` performs a call the gateway already allowed and counted, and returns an
MCP result. `discoverResources(ctx)` lists what a credential reaches when an account is connected.
No test ever calls the real service.

## Inputs

- `src/call.ts` and `src/parts.ts`: the resource resolution and grammar functions of the split,
  reused here.
- The service's documentation of each endpoint: method, path, body, answer shape, pagination.

## Steps

1. **One way to call the service**: the `request` helper of `src/execute.ts`, which wraps
   `httpJson(ctx, { url, method, headers, body, what }, guard)` from `@vaubaan/plugin-sdk`. It takes
   `fetch` and the caller's `signal` from the context, bounds the answer, refuses redirects, reads
   the answer through `guard`, and throws every failure typed. Never call `ctx.fetch` or `fetch`
   directly, never `.json()` or `.text()` on a response. A body you must read yourself (a stream, a
   file) goes through `readBounded`, its failure through `upstreamFailure(response, what)`.
2. Take the secret with `expectCredentialKind(SERVICE_ID, ctx.credential, '<kind>')`. Never log it,
   never put it in a result or an error message.
3. **What is split is what is sent.** At the top of `execute`, resolve the resource with the
   split's resolution function (`src/call.ts`); read every identifier with the split's grammar
   functions and build the request from what they returned, never from `args` directly. If
   `parts` checks undeclared arguments, call the same function here.
4. **One `case` per tool**, mirroring `src/parts.ts`. Build a query with `URLSearchParams`, a
   body field by field from declared arguments. Return `jsonResult(payload)` or
   `textResult(text)`; a success without content (204) reads as `null` through the `anyJson` guard:
   return a confirmation of your own.
5. **Declining vs failing.**
   - What `execute` declines itself, before any request (an unknown tool, a malformed argument, a
     resource the split would not name): `return refusalResult('<sentence>')`, or, deeper in the code,
     `throw new ExecutorRefusal('<sentence>')` inside `declining(async () => …)`. Never a plain
     `Error`: it reads as a service failure.
   - A service failure is thrown, never caught into a result: the transport throws
     `UpstreamAuthError` (401, 403), `UpstreamHttpError` (other status), `UpstreamProtocolError` (an
     answer the guard refuses).
6. **Untrusted answers.** Read every answer through a type guard (`httpJson`'s third argument, or
   `readShape(value, guard, what)`), never a cast (`as SomeDto`). `anyJson` for an answer passed to
   the agent as it is.
7. **`discoverResources`**: the root first (`type` the root type, `ref` the account's id or
   `ACCOUNT_ROOT_REF`), then call the service's list endpoints, read them through a guard, pass
   every id through the split's grammar (an id no call could name throws `UpstreamProtocolError`),
   and return `{ service: SERVICE_ID, ref, displayName, type, parent }` per resource, with
   `fields` for the type's rule fields the service gives (only a value of a closed set) and
   `metadata` for non-secret facts the split needs. Never a label. Follow pagination up to a named
   constant ceiling; a list it cut is returned as `{ resources, truncated: true }`.
8. **`createdResources(tool, args, result)`**, for each tool of `creatingTools`: read the new
   resource from the service's answer exactly as discovery describes it (same ref, type, parent,
   fields), through the same grammar; `[]` when the answer cannot be read. A tool whose success
   only reveals resources goes in `resourceRevealingTools`.
9. Rewrite the `execute… with mockFetch` block of `tests/unit/plugin.test.ts`, every case against
   `mockFetch([...routes])` from `@vaubaan/plugin-sdk/testing`:
   - per tool: the request sent (method, URL, headers, body via `fetch.calls`) and the result;
   - a 401 rejected as `UpstreamAuthError`, a 503 as `UpstreamHttpError`;
   - each refusal: an `isError` result (`refusalText(execute(...))`) and `fetch.calls` empty;
   - hostile identifiers (`..`, `%2e%2e`, `a/b`, `%2f`) in every identifier position: no request;
   - `discoverResources`: the root and the resources returned with their type, parent and
     fields, a payload the guard refuses, an unusable id;
   - `createdResources` on the answers a creating call gets.
10. Keep the identifier proof of the structural kit (`assertIdentifiersRefused` in
   `tests/unit/plugin.test.ts`) and update its `pathIdentifiers` expectations to your tools and
   arguments. When no identifier travels in a URL path, pass `pathIdentifiers: { none: '<why>' }`.
11. Remove what is left of the imaginary service:
    `grep -rniE 'widget|workspace|example\.com' src tests` prints nothing (unless the real service
    has workspaces).
12. In `README.md`, fill the section "The plugin" for the real service: the resource tree, the
    credential and what one resource is, the tools with the actions their parts carry, one line per
    action. State no version there: it lives in `package.json`.

Done when: `npm run check` exits 0.
