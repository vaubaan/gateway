---
name: vaubaan-model-service
description: Use first, when the project still describes the imaginary widgets service. Reads the real service's API documentation, draws the resource tree from the root in src/resource-types.ts, writes the tool names in src/identity.ts and the tools in src/tools.ts.
---

# Model the service

The same step for a person, with its reasons: https://vaubaan.com/docs/plugins-guide/model-a-service (append `.md` to the path for Markdown). Read it when a rule below is unclear; this skill decides what you do and where you stop.

You replace the imaginary service (an account holding workspaces of widgets) with the real one:
its resource tree and the tools the plugin offers. No action yet, no split, no credential, no
call to the service.

## Inputs

Ask the human for what you do not have:

- the service and the link to its API documentation;
- what agents will do with it (the use case): it bounds which tools are worth offering;
- the tools they want, if they already know.

The plugin's id is fixed: `SERVICE_ID` in `src/identity.ts`. Do not change it.

## Steps

1. Read the service's API documentation from its source (the official reference, or a docs tool
   such as Context7). Never from memory. Note the pages and the date: they go in a comment at the
   top of `src/resource-types.ts` and `src/tools.ts`.
2. **The root**: exactly one type has no `parent`, the account the credential opens, in the
   service's word. Discovery lists it first; when the service gives the account no id, its ref is
   `ACCOUNT_ROOT_REF`. A call on the account itself (a list across everything, a creation of a
   top-level resource) acts on the root.
3. **The types under it**, each with one `parent` among the types (a branch under a repository, a
   record under a zone). For each type (`ResourceType` of `@vaubaan/plugin-sdk`):
   - `id` (lowercase, a letter first, at most 32 characters) and `word: { one, other }` in the
     service's words; `nameWord` when the name is not called a name (`path`, `domain`);
   - `example`: a pattern on the name the label editor shows (`prod-*`);
   - `fields`: what a rule may test beyond the name (a repository's visibility, a branch's
     protection), `values` for a closed set. What the service itself marks (production, live
     mode) is a field, never a label and never part of an action;
   - `defaultRules`: the ordered rules written when an account is connected, each naming the label
     it fills (`{ label, operator, when: [{ field, glob }] }`); they start with no rights;
   - `finding: 'named'` for things only calls name (a mail's recipients: build that type with
     `correspondentType({ parent, id, narrative })`); `refUnderParent: true` when the identifier
     is unique only under its parent (ref `<parent ref>:<own>`);
   - `narrative`: two to four sentences, at most 600 characters, what an agent does on this type
     and why its actions are cut this way.

   Where one resource holds parts with different stakes (production beside staging in one
   project), make the smaller one a type of its own, so each lands in its own label. Use the
   service's stable id as a ref, never a name that can change.
4. Write `src/resource-types.ts` (keep its shape: the type id constants, then the
   `ResourceType[]` array `definePlugin` and `loadActionsYaml` read).
5. Choose the tools: the operations the use case needs, not the whole API. One tool per
   operation, named `<verb>_<noun>` (`list_projects`, `delete_record`). Write them in `TOOL` in
   `src/identity.ts`, built with the prefix already there. Every tool that acts on a resource
   below the root takes the resource's ref as an explicit argument, required even when the
   account holds one.
6. Write `src/tools.ts`: for each tool a description an agent reads, an `inputSchema` whose
   `properties` are the whole argument surface (an argument not declared there is never used), the
   `required` list, and a short title in the titles table (a verb and its object, sentence case,
   no final period, 60 characters at most). A tool of the service left out on purpose and worth
   explaining goes in `excludedTools` in `src/index.ts`, one sentence.
7. In `src/index.ts` set `displayName`, `description`, `summary` (≤ 600 characters: what one
   account is, what one resource is, how its labels are filled) and `manualRevocation`. In
   `src/icon.ts` put the service's mark (a Simple Icons path, CC0, naming the slug in the comment,
   or one drawn on a 24×24 grid) and its colour. In `src/execute.ts` set the API base URL constant
   to the real one.
8. Make the project compile without the imaginary service's names. Later skills rewrite each of
   these files; here they only need to type-check and stay fail-closed:
   - `src/actions.yaml`: one provisional action per new tool on the type it acts on
     (`vaubaan-actions` rewrites them);
   - `src/parts.ts` and `src/call.ts`: remove the widget cases; keep the `ACTION_OF_TOOL` lookup
     and the `unknown tool` decline, so every unmapped call is declined for now; keep
     `toolActions` built from it;
   - `src/execute.ts`: remove the widget cases; keep the `default` branch that returns
     `refusalResult(...)`;
   - `src/examples.ts` and `src/demo.ts`: one sample per new tool, demo resources of every type
     (the root first), with your best guess of the arguments;
   - `src/credential.ts`: the permissions table lists every new tool under some permission
     (provisional; `vaubaan-credential` rewrites it);
   - `tests/unit/plugin.test.ts` and `tests/unit/sdk6.test.ts`: keep the `… plugin — structural
     kit` block and the kit calls; replace the widget tool names, refs and actions they use with
     new ones; the cases of the split and of `execute` are rewritten by `vaubaan-parts` and
     `vaubaan-execute`. The original template, tests included, stays readable under
     `node_modules/@vaubaan/plugin-cli/template/`.
9. List what is left of the imaginary service: `grep -rniE 'widget|workspace|example\.com' src tests`.
   Each remaining hit belongs to a later skill; say which in your report.

## Stop for the human

Before step 4, show the human the resource tree (each type, its parent, its fields and default
rules) and the tool list in a few lines, and ask whether it matches what their agents will do.
Write the files once they agree.

## Report

The documentation pages used, the tree, the tools with their arguments and the type each acts on,
the operations left out and why.

`npm run check` is expected to fail until `vaubaan-execute` is done; the type check must pass now.

Done when: `npx tsc --noEmit` exits 0.
