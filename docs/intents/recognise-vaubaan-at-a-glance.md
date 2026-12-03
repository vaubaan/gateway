---
title: Recognise Vaubaan at a glance
status: proposed
actors: [developer, consultant]
spec: ../spec/style-guide.md
last_reviewed: 2026-12-02
---

# Recognise Vaubaan at a glance

As a person moving between the site and my instance, I want one mark, one accent and the same parts
everywhere, so that I recognise Vaubaan and read a risk or a refusal the same way on every page.

## Read the site in the Trace identity

status: implemented
requires: token, component
anchors: apps/website/src/app/globals.css, apps/website/src/app/layout.tsx, apps/website/src/components/Lockup.tsx, apps/website/src/components/ui/button.tsx, apps/website/src/app/icon.svg, apps/website/src/app/opengraph-image.png, packages/design-tokens/src/palette.ts, apps/website/tests/unit/site/trace-identity.test.tsx, packages/design-tokens/tests/unit/contrast.test.ts
spec: ../spec/style-guide.md#3-tokens

## See the interface in the new palette

status: implemented
requires: token, theme
anchors: apps/gateway/src/app/globals.css, apps/gateway/src/lib/brand.ts, apps/gateway/src/components/ui/Marks.tsx, apps/gateway/src/server/http/document.ts, apps/gateway/tests/unit/app/design-tokens.test.ts, packages/design-tokens/tests/unit/contrast.test.ts
spec: ../spec/style-guide.md#31-colour
acceptance:

- The interface's accent is `#2F55C7`; no orange or yellow remains in either theme
- The four rows read green, cool grey, mauve and deep plum, each a light pill with its word, and red appears only for refused, stopped or limit reached
- The contrast probe passes every documented pair in both themes

## Use the interface's components rebuilt on shared primitives

status: implemented
requires: component
anchors: apps/gateway/src/components/ui/, apps/gateway/src/lib/utils.ts, apps/gateway/src/app/(app)/design/, apps/gateway/tests/e2e/shell.spec.ts, apps/gateway/tests/unit/app/design-system.test.tsx, apps/gateway/tests/unit/app/class-names.test.ts
spec: ../spec/style-guide.md#5-components
acceptance:

- Dialogs, menus, tabs, toasts and form controls of `components/ui` are built on the shared primitives, behind the same exports
- The `/design` gallery shows every component in every state in both themes, and its browser test passes
- Escape, focus trap and focus return behave as before in every dialog and menu

## Recognise the V on every square icon

status: implemented
requires: token
spec: ../spec/style-guide.md#3-tokens
anchors: apps/website/brand/apple-touch-icon.svg, apps/website/src/app/apple-icon.png, apps/gateway/src/app/apple-icon.png, apps/gateway/public/logo-vaubaan.svg, apps/gateway/public/logo-vaubaan.png, apps/desktop/icon.svg, plugins/vaubaan/src/icon.ts, apps/gateway/tests/unit/app/trace-mark.test.ts

## Read every page whole, whatever the length of its data

The layout audit of 2026-12-03 and its fixes; `layout-long-data.spec.ts` checks for overflow, these
three steps finish the work.

### Read a long identifier whole, or broken where it must be

status: proposed
requires: component, data-point
spec: ../spec/style-guide.md#5-components
acceptance:

- The style guide's Identifier says what happens when an identifier is wider than its column: whole on its line when it fits, broken between its words, inside a word only when the word alone is wider
- Every component of the `/design` gallery that shows a data point has a long-data variant (a 100-character name, an identifier of 48 characters with no break, a long address)
- The layout spec opens `/design` at 1440, 1024 and 390 px and finds no overflow in those variants

### See a page change its layout at the same few widths everywhere

status: proposed
requires: token, component
spec: ../spec/style-guide.md#3-tokens
acceptance:

- The console's styles switch layout at no more than four widths, each a named token; no two differ by one pixel (14 distinct widths on 2026-12-03, five pairs one pixel apart)
- The count of descendant arbitrary variants (`[&…]`) in `apps/gateway/src` is a baseline of a structural test that may only go down (310 on 2026-12-03)

### See no component move without a test noticing

status: proposed
requires: component, theme
spec: ../spec/style-guide.md#5-components
acceptance:

- CI compares a screenshot of each section of the `/design` gallery at 1440, 1024 and 390 px, in both themes, with a reference image kept in the repository
- A change that moves a component fails the comparison until its reference images are updated in the same commit
- The comparison runs on the gallery only, never on the pages of the console
