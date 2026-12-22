---
title: What is executed is what was split — one grammar per identifier, a closed argument surface, refuse never escape
status: accepted
date: 2026-10-13
---

# What is executed is what was split

## Context

The gateway decides a call from what the plugin's split says it touches (`parts()` since SDK 6,
`classify` before), then hands the same arguments to `execute`. The template let
`widget_id: '..'` be read as a widget and sent to the parent endpoint (URL parsers remove dot
segments), and executors forwarding the whole argument object sent arguments the split never read
(`teamId`, `force`, a second `id`). Every shipped plugin had a variant of the flaw.

## Decision

The split and `execute` read every identifier through the same grammar function, one per kind,
fitting where the value lands, and `execute` builds its request only from what that reader
returned. A value outside its grammar, or an argument the tool's schema does not declare, is
refused in both (the split declines the call), never repaired, escaped or dropped.

## Consequences

- The SDK kit's `assertIdentifiersRefused` runs every plugin's `parts()` and `execute` on hostile
  values: a call the split declines sends nothing, an accepted value is named exactly. Every
  plugin directory, the template included, calls it.
- A new argument must be declared in the schema before the split or the executor can use it.
- A part names one resource by its ref: an identifier its grammar cannot carry is declined,
  never widened to every instance.
- Values a provider would accept but the grammar does not are refused, naming the argument;
  widening a grammar is a reviewed change with its tests.

## Rejected alternatives

### Escape instead of refuse

`.` and `..` survive `encodeURIComponent`, and a value that needed escaping was read
unescaped: the defect itself.

### Drop undeclared arguments silently

The call the agent believes it made and the one that ran would differ.

### A single grammar in the SDK, or validation in the host

Identifier shapes differ per provider, and the host knows neither which argument is an identifier
nor where it lands.
