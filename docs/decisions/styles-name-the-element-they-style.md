---
title: A style names the element it styles, never its rank
status: accepted
date: 2026-12-03
author: Renaud Pelissier (product owner), drafted with Claude
---

# A style names the element it styles, never its rank

## Context

The move from CSS modules to Tailwind (e5868411, 2026-11-22) copied the sheets' structural
selectors into arbitrary variants: `[&_>_:first-child]:w-[20px]` on the head of a kit step,
`[&>:first-child]:size-5` on a form step, `[&>*>:not(:first-child):not(:last-child)]` on the form
rail, `[&_>_:first-child]:flex-1` on a line form. Such a rule lives in the parent's class string,
far from the markup it reaches, and holds only while the markup keeps its order. Five days later
the kit's step mark became optional (265d8257): the title came first and took the mark's 20 px, a
word per line, over the next step. In three line forms a hidden input came first and took the growth
meant for the field. The layout audit of 2026-12-03 found 14 rank selectors, three of them sizing.

## Decision

A size or a layout is set on the element it applies to: a class on it, a prop of its component
that takes one (`StepMark className`, `Field className`), or a stable name the component already
draws (`data-slot="card-content"`). A parent never reaches a child by its rank
(`:first-child`, `:last-child`, `:nth-*`, `:only-*`, `*-of-type`) to size it, place it or let it
scroll. A rank may still reset an edge of the element it reaches (a margin, a padding, a border, a
radius), where the first or last of a list is the point: `[&_tr:last-child_td]:border-b-0`. A
variant on the element itself (`first:mt-0`, `[&:first-of-type]`) is not reaching.

`apps/gateway/tests/unit/structural/layout-classes.test.ts` enforces it on `apps/gateway/src`
(code quality rule 8).

## Consequences

- The kit's mark, the form step's mark, the rail's scrolling body and the growing field of a line
  form are named; the two line forms whose field came after a hidden input (a plugin's activation, the removal
  of a signer) now grow it.
- A component that a page must size takes a `className` (merged with `cn`), as `StepMark` and
  `Field` now do.
- Descendant variants that name a marker class or a slot (`[.vb-cards-rowOff_&]`,
  `[&_[data-slot=card-content]]`) stay allowed: they name what they reach.

## Rejected alternatives

### Keep the rank selectors and test the markup order

A test per component pins an order that the next change has every reason to alter, and says
nothing to whoever reads the class string.

### Move every descendant variant into the components

Right in the long run (the audit counts 310 `[&…]` variants), but a rewrite of every styles map; a
proposed intent reduces them as the files change.
