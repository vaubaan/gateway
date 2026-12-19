/**
 * Gmail data-model — declarative entity graph of the `mailbox` plane.
 *
 * Spec     : docs/spec/gateway-risk-model.md §2.
 * Handbook : docs/handbook/services/gmail.md.
 *
 * Gmail exposes a single plane (`mailbox`) — there is no parallel split into
 * inbox / sent / drafts ; those are *labels* in Gmail's own model, not
 * planes. The distinctive feature of this data model is the
 * *identity-based zoning* : a message's risk profile depends on who it is
 * from or to. A correspondent is never listed : a call names it (a sender,
 * a recipient), and the classifier names, at the `correspondent` level, the
 * owner's labels it carries (`correspondent[partners]`, `unlabelled` when it
 * carries none ; `paths.ts`). Five synthetic entities (`from-zone`,
 * `to-zone`, `send-zone`, `bulk-marker`, `sensitive-label`) are markers for
 * what stays outside the labels : mail from automated senders, mail to the
 * mailbox itself, unbounded reads, sensitive labels.
 *
 * This data-model is the canonical source for :
 *   - the mermaid diagram rendered into the handbook (spec §2),
 *   - the catalog's `matches` patterns (each pattern must refer to entity
 *     slugs declared here — lint at CI),
 *   - the lint that every MCP tool exposed by this service classifies
 *     into at least one slice rooted at a declared entity.
 */

import type { DataModel } from '@vaubaan/plugin-sdk';

import { SERVICE_ID } from './identity.ts';

export const gmailDataModel: DataModel = {
  service: SERVICE_ID,
  planes: [
    {
      slug: 'mailbox',
      description:
        'The only Gmail plane Vaubaan exposes — the authenticated user account ' +
        'and the threads/messages/labels/drafts contained within, and the ' +
        'correspondents a call names. Synthetic markers (`from-zone`, `to-zone`, ' +
        '`send-zone`, `bulk-marker`, `sensitive-label`) are entities for slice-' +
        'matching purposes only, not real Gmail resources.',
      entities: [
        {
          name: 'account',
          parent: null,
          cardinalities: ['one'],
          description:
            'The Gmail or Google Workspace account whose app password Vaubaan signs in ' +
            'with over IMAP. Singleton per account (one account = one Gmail mailbox ; a mission ' +
            'with several mailboxes is denied until multi-account is decided).',
        },
        {
          name: 'mailbox',
          parent: 'account',
          cardinalities: ['one'],
          description:
            'Singleton implicit per account — Gmail does not expose multiple "mailboxes" ' +
            'per account. A mission is granted it whole.',
        },
        {
          name: 'label',
          parent: 'mailbox',
          cardinalities: ['bounded'],
          description:
            'A Gmail label — system (INBOX, SENT, SPAM, TRASH, IMPORTANT, ...) or user-' +
            'defined. Bounded in practice : a few dozen at most per account.',
        },
        {
          name: 'thread',
          parent: 'mailbox',
          cardinalities: ['unbounded'],
          description:
            'A conversation grouping. Unbounded history — a busy inbox can carry ' +
            'hundreds of thousands of threads.',
        },
        {
          name: 'message',
          parent: 'thread',
          cardinalities: ['bounded'],
          description:
            'A single email inside a thread. Bounded per thread (a few units to a few ' +
            'dozen). Carries the bytes, headers, body, attachments.',
        },
        {
          name: 'attachment',
          parent: 'message',
          cardinalities: ['bounded'],
          description:
            'A binary blob attached to a message. Bounded per message (Gmail caps the ' +
            'total at 25 MB per message).',
        },
        {
          name: 'draft',
          parent: 'mailbox',
          cardinalities: ['bounded'],
          description:
            'An unsent message held by Gmail in the drafts folder (the IMAP folder ' +
            'whose special use is `\\Drafts`). Bounded (dozens at most in practice). ' +
            'NOT a child of `thread` : a draft is created alone and never sent.',
        },
        // ─── Correspondents (named by a call, labelled by the owner) ─────────
        {
          name: 'correspondent',
          parent: 'mailbox',
          cardinalities: ['unbounded'],
          description:
            'Whoever a message is from or to. Never listed : a call names it, and the ' +
            'classifier writes, as its identifier, each label of the owner the address ' +
            'carries (by pattern or by hand), or `unlabelled`. Since SDK 6 the labels ' +
            'qualify no permission (`gmail.send-to`): a mission picks them.',
        },
        {
          name: 'from',
          parent: 'correspondent',
          cardinalities: ['unbounded'],
          description: 'The mail a read reveals, from a correspondent of the label.',
        },
        {
          name: 'draft-to',
          parent: 'correspondent',
          cardinalities: ['bounded'],
          description: 'A draft written to a correspondent of the label.',
        },
        {
          name: 'send-to',
          parent: 'correspondent',
          cardinalities: ['unbounded'],
          description: 'A message sent to a correspondent of the label.',
        },
        // ─── Synthetic markers (NOT real Gmail entities) ────────────────────
        {
          name: 'from-zone',
          parent: 'mailbox',
          cardinalities: ['one'],
          description:
            'Synthetic marker of a read whose sender is automated : a well-known no-reply ' +
            'local part on an address that carries a label of the owner. Identifier : ' +
            '`automated`.',
        },
        {
          name: 'to-zone',
          parent: 'mailbox',
          cardinalities: ['one'],
          description:
            'Synthetic marker of a draft addressed to the mailbox itself only (or to no ' +
            'one yet). Identifier : `self`.',
        },
        {
          name: 'send-zone',
          parent: 'mailbox',
          cardinalities: ['one'],
          description:
            'Synthetic marker of a send to the mailbox itself only. Identifier : `self`.',
        },
        {
          name: 'bulk-marker',
          parent: 'mailbox',
          cardinalities: ['one'],
          description:
            'Synthetic singleton marker emitted by the classifier when a call may ' +
            'touch many items (a search_threads query not bounded by a positive ' +
            '`from:<address>` clause). Distinct from the per-item zone markers so ' +
            'the operator confirms bulk-amplification explicitly.',
        },
        {
          name: 'sensitive-label',
          parent: 'mailbox',
          cardinalities: ['bounded'],
          description:
            'Synthetic marker emitted by the classifier when a call may read, apply ' +
            'or remove a Gmail label the owner marked sensitive in the account setting ' +
            '`sensitive_labels` (e.g. Legal, HR), or one nested under it. Overrides the ' +
            'from-zone classification — such a label gates the read regardless of who ' +
            'the sender is. The identifier is the label name, or `*` when the ' +
            'label is unknown before the fetch.',
        },
      ],
    },
  ],
};
