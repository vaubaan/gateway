/**
 * Data model of the `notion` service.
 *
 * Spec     : docs/spec/gateway-risk-model.md §2, §7.3.
 * Handbook : docs/handbook/services/notion.md.
 *
 * Two planes. `workspace` holds the root leaves (the space list, Notion's docs).
 * `content` : the resource is a **space** : a teamspace the person
 * has joined, or their Private section. Notion's tree is recursive and a
 * slice cannot say "any depth below", so the model is **flat under the
 * space** : every page, database and comment of a space is a direct child of
 * `space` in the slice, whatever its real depth. Which space a page is in is
 * not proven : the executor filters it through Notion's answers (`place.ts`,
 * ADR notion-resource-is-a-teamspace-filtered-not-proven).
 *
 * No entity carries an environment : Notion has none, and the destructive
 * operations are gated by their row instead.
 */

import type { DataModel } from '@vaubaan/plugin-sdk';

import { SERVICE_ID } from './identity.ts';

const leaf = (name: string, parent: string, description: string) => ({
  name,
  parent,
  cardinalities: ['one'] as const,
  description,
});

export const notionDataModel: DataModel = {
  service: SERVICE_ID,
  planes: [
    {
      slug: 'workspace',
      description: 'The workspace itself, the root : what names no space, nothing of its content.',
      entities: [
        {
          name: 'spaces-list',
          parent: null,
          cardinalities: ['one'],
          description:
            "The workspace's space list as the mission sees it : `list_spaces`, answered from the mission's spaces.",
        },
        {
          name: 'docs',
          parent: null,
          cardinalities: ['one'],
          description:
            "Notion's MCP documentation (`fetch` of `notion://docs/<name>`) : nothing of the workspace.",
        },
      ],
    },
    {
      slug: 'content',
      description:
        'The pages and databases of the teamspaces the person joined and of their Private section, with their comments.',
      entities: [
        {
          name: 'space',
          parent: null,
          cardinalities: ['one', 'bounded', 'unbounded'],
          description:
            'The resource : one teamspace the person joined, or "private", their Private section ; and every page and database in it.',
        },
        {
          name: 'page',
          parent: 'space',
          cardinalities: ['one', 'unbounded'],
          description:
            'Any page of the space (a database entry is a page too) ; absent for a new page at the top of the space.',
        },
        leaf('subpage', 'page', 'Verb leaf : create a page under this page.'),
        leaf('duplicate', 'page', 'Verb leaf : copy the page, beside it.'),
        leaf('move', 'page', 'Verb leaf : move the page under another parent of the mission.'),
        leaf('trash', 'page', 'Verb leaf : move the page, and everything under it, to the trash.'),
        leaf('restore', 'page', 'Verb leaf : bring the page back from the trash.'),
        {
          name: 'comment',
          parent: 'page',
          cardinalities: ['one', 'unbounded'],
          description:
            'The comments of a page ; identified by its discussion or comment id, absent for a new discussion.',
        },
        {
          name: 'database',
          parent: 'space',
          cardinalities: ['one', 'unbounded'],
          description:
            'A database of the space, with its data sources (schema) ; absent for a new database.',
        },
        {
          name: 'entry',
          parent: 'database',
          cardinalities: ['one', 'unbounded'],
          description: 'The entries (rows) of a database ; absent for a new entry.',
        },
      ],
    },
  ],
};
