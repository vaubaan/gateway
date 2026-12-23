---
name: vaubaan-parts
description: Use after vaubaan-actions, once src/resource-types.ts and src/actions.yaml are written, to write src/parts.ts (pure, fail closed), its exact tests and src/examples.ts, then prove every tool with npm run try. The gateway decides every call from the parts this file returns.
---

# Write the split

The same step for a person, with its reasons: https://vaubaan.com/docs/plugins-guide/parts and https://vaubaan.com/docs/plugins-guide/test (append `.md` to the path for Markdown). Read them when a rule below is unclear; this skill decides what you do and where you stop.

`parts(tool, args, resources, account?)` returns `{ parts: [{ type, resource, action }] }`, or
`{ declined: '<sentence>' }`. `resources` are every resource of the account, inside the mission
and outside it; `account` its non-secret form fields and settings. The gateway allows a call
when the mission holds every part's action on the label of every part's resource: a part that
understates a call lets the call through. This is the file reviewers read line by line.

## Inputs

- `src/resource-types.ts` (the tree, from the account's root), `src/actions.yaml` (each action
  on one type, its five facts), `src/tools.ts`.
- The service's documentation of each endpoint the tools call, and where each argument lands
  (a URL path segment, a query, a JSON body, a GraphQL variable).

## Steps

1. **The resource a call names.** Read it with one function of `src/parts.ts`, the same one
   `execute` sends from. A value must be the ref of a resource of the account of the type the
   argument names, else `declinedOf(unknownResource(<type>, value))` from `@vaubaan/plugin-sdk`.
   An argument left out is declined as missing, naming nothing, unless the resource is the root:
   then the part names `rootResourceOf(resources, <resource types>)`, and the call is declined
   when it answers nothing. Never take "the only resource" of a type: it may be outside the
   mission.
2. **What a decline says.** Only what the agent gave, and where to look:
   `<arg>: argument missing; name one with <arg>. <list tool> lists the ones you can name.` No
   resource's name, count or fact (a ceiling, a setting), not even whether one is set.
3. **One grammar function per kind of identifier**, returning the value or `null`, shared by
   `parts` and `execute`. Choose it for where the value lands:
   - a URL path segment: `pathIdent` (`^[A-Za-z0-9_-]{1,64}$`): no `.` or `..`, no separator,
     no `%`;
   - a dotted or multi-segment value (a domain, a file path, a branch): a grammar of its own that
     forbids empty and dot-only segments, backslashes and control characters, and bounds the
     length.

   A value outside its grammar is declined, never trimmed, escaped or read as absent.
4. **One `case` per tool**, giving exactly what the call does:
   - one part per resource the call acts on, its action named by what it does there: a read, a
     change, a delete apart from a change (a label may allow one without the other);
   - an effect that depends on an argument (a `force` flag, a query, a command): split from that
     argument; decline when you cannot read it;
   - a call that creates a resource says so in `creates` (its type, the parent's ref, its name),
     from a tool listed in `creatingTools`;
   - anything that changes state, sends a message, or hands out a credential or a signed URL is
     never a read. When the documentation leaves it unclear, stop and ask the human.

   The `default` branch declines, naming the unknown tool. Export `toolActions`, the actions each
   tool's parts may carry, and give `parts` and `toolActions` to `definePlugin`.
5. **Undeclared arguments.** If `execute` will forward `args` as they are (a JSON body or a query
   built from them), call `undeclaredArgumentDenial(declaredArgumentsOf(tools), tool, args)` from
   `@vaubaan/plugin-sdk` at the top of `parts`, and again in `execute`, through one exported
   function of your own. If `execute` builds each request field by field from declared arguments,
   no check is needed: say which in a comment.
6. **No IO.** No `fetch`, no `Date`, no credential, no file, no environment variable. Same input,
   same output.
7. **Examples.** Rewrite `src/examples.ts` with `samplesOn(<resources>, {...})`: at least one
   realistic sample per tool and per action it may carry, and the declines worth showing with
   `expectDenied: true` (a resource the account does not list, an argument missing). Give the
   samples' resources the fields discovery writes: a decline must read the same whatever they hold.
8. **Tests.** In `tests/unit/sdk6.test.ts`:
   - each tool's exact parts for a valid call (`toEqual`, never a partial match);
   - each decline's exact reason: unknown tool, a value the account does not list (with its
     `unknown`), an argument missing, a malformed identifier;
   - the kit on the examples: `assertPartsCoverage(plugin)` and `assertDeclinesTellNothing(plugin)`
     from `@vaubaan/plugin-sdk/testing`.

   In `tests/unit/plugin.test.ts`, `assertIdentifiersRefused(plugin, samples, …)`: it feeds hostile
   identifiers (`..`, `.`, `a/b`, `a%2Fb`, `%2e%2e`, an empty string, 65 characters, a number,
   `null`, a line break, `r1?x=1#y`) to `parts` and to `execute`: what the split declines must
   send nothing, what it accepts must be sent exactly as split.
9. **Prove each tool with `npm run try`.** For every tool, with the arguments of a real call:
   - `npm run try -- <tool> '<args>' --resources <ref>,…` exits 0 and prints one `parts` line per
     part: its type, its resource and its action, the ones you meant;
   - a hostile identifier, `npm run try -- <tool> '{"<arg>":".."}'`, exits 1 and prints the
     `declined` reason you wrote.

   Paste the `parts` and `declined` lines of each tool into your report.

## Stop for the human

When a tool's action, or the resource it acts on, is not settled by the documentation, show the
human the tool, the endpoint and your two readings, and wait for their choice.

Done when: `npx vitest run tests/unit/sdk6.test.ts tests/unit/plugin.test.ts` exits 0.
