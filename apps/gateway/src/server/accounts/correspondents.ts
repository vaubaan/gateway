/**
 * The correspondent labels of an account (spec §2.3, §4.4; Gmail's correspondents): labels of
 * a level whose `qualifies` is true, never listed, never granted nor named by a rule. A
 * mission's permission lines name them (`gmail[partners].send-to`) and the classifier reads
 * them at each call (`loadMissionContext`). Each is a name, comma-separated patterns matched by
 * the plugin (no `!`: the classifier matches them, not the gateway), and addresses written by
 * hand. Stored as `account_labels` of kind `user` with `account_label_identifiers` (migration
 * 0051). A label a running mission's lines name keeps its name and is not deleted while they do.
 *
 * On an SDK 6 account the labels are the sorting's, at the plugin's correspondent type
 * (`correspondents-sorted.ts`); this file's `account_labels` reading leaves with SDK 5.x.
 */
import type { ResourceType, ServiceWord, UserLabelLevel } from '@vaubaan/plugin-sdk';

import { parseRiskId } from '@vaubaan/shared/risk-id';

import {
  hasExclusion,
  LABEL_IDENTIFIERS_MAX,
  LABEL_PATTERN_MAX,
  NOT_LABELLED,
  QUALIFIER_LABEL_NAME_RE,
} from '../../lib/labels/labels';
import { LabelWriteError } from '../store/errors';
import type { AccountLabelRecord, AccountRecord } from '../store/types';
import type { AccountServiceDeps, Actor } from './account-views';
import {
  correspondentTypesOf,
  SortedCorrespondents,
  type CorrespondentSorting,
} from './correspondents-sorted';
import { ConnectError } from './errors';

/** What the correspondent labels read of the account service. */
export interface CorrespondentsHost {
  requireUser(actor: Actor, accountId: string): Promise<AccountRecord>;
  nowIso(): string;
}

/** A running mission whose permission lines name a label. */
export interface NamingMission {
  readonly id: string;
  readonly name: string;
}

export interface CorrespondentLabelView {
  readonly id: string;
  readonly name: string;
  /** Its patterns as written, comma-separated; `null`: none. */
  readonly pattern: string | null;
  /** The addresses given it by hand. */
  readonly identifiers: readonly string[];
  /**
   * The running missions whose permissions name it (SDK 5.x: it keeps its name while they do),
   * or that pick it (SDK 6: it is not deleted while they do).
   */
  readonly named_by: readonly NamingMission[];
  /** `false`: its rule was written on the Labels page in a form this section cannot write. */
  readonly editable: boolean;
  /** SDK 6, a label carrying no right yet: its line on the Labels page; else `null`. */
  readonly rights_link: string | null;
}

/** One kind of correspondent of the account and its labels: a part of the section. */
export interface CorrespondentPart {
  /** SDK 6: the marked resource type; SDK 5.x: the qualifying level. What a new label holds. */
  readonly type: string;
  /** Its word ("correspondent" / "correspondents", "attendee" / "attendees"). */
  readonly word: ServiceWord;
  /** The plugin's example of a pattern (`*@acme.com`). */
  readonly example: string | null;
  readonly labels: readonly CorrespondentLabelView[];
}

export interface CorrespondentsView {
  readonly account_id: string;
  /** SDK 6: the labels are the sorting's, at the plugin's correspondent types; else 5.x. */
  readonly sorted: boolean;
  /** One per correspondent type the plugin marks (SDK 5.x: its one qualifying level). */
  readonly parts: readonly CorrespondentPart[];
}

/** A label as a user writes it; an absent field stays on an update. */
export interface CorrespondentInput {
  /** The part a new label goes to (`CorrespondentPart.type`): required on a create, read on no update. */
  readonly type?: string;
  readonly name?: string;
  readonly pattern?: string | null;
  readonly identifiers?: readonly string[];
}

/** The longest identifier given a label by hand (an e-mail address is at most 254). */
const IDENTIFIER_MAX = 254;

const invalid = (problem: string) => new ConnectError('invalid-input', problem);
const hasControl = (value: string) => [...value].some((c) => c.charCodeAt(0) < 0x20);

export class AccountCorrespondents {
  readonly #sorted: SortedCorrespondents;

  constructor(
    private readonly deps: Pick<AccountServiceDeps, 'store' | 'registry' | 'audit'>,
    private readonly host: CorrespondentsHost,
    sorting: CorrespondentSorting,
  ) {
    this.#sorted = new SortedCorrespondents(sorting, (raw) => this.checkIdentifiers(null, raw));
  }

  /** The account's correspondent labels; `null` when its plugin declares no correspondents. */
  async view(actor: Actor, accountId: string): Promise<CorrespondentsView | null> {
    const account = await this.host.requireUser(actor, accountId);
    const types = this.typesOf(account);
    if (types.length > 0) return this.#sorted.view(actor, account, types);
    const level = this.levelOf(account);
    if (!level) return null;
    const word = this.deps.registry
      .get(account.service)
      ?.plugin.paths?.levels.find((l) => l.entity === level.level)?.word;
    const labels = this.labelsAt(account, level);
    const missions = await this.runningMissions(account);
    return {
      account_id: account.id,
      sorted: false,
      parts: [
        {
          type: level.level,
          word: word ?? { one: level.level, other: level.level },
          example: level.pattern?.example ?? null,
          labels: labels.map((label) => ({
            id: label.id,
            name: label.name,
            pattern: label.pattern?.glob ?? null,
            identifiers: label.identifiers ?? [],
            named_by: missions
              .filter((m) => m.names.has(label.name))
              .map(({ id, name }) => ({ id, name })),
            editable: true,
            rights_link: null,
          })),
        },
      ],
    };
  }

  async create(actor: Actor, accountId: string, input: CorrespondentInput): Promise<void> {
    const sorted = await this.sortedWritable(actor, accountId);
    if (sorted) {
      const type = sorted.types.find((t) => t.id === input.type);
      if (!type)
        throw invalid(`a new label goes to one of: ${sorted.types.map((t) => t.id).join(', ')}`);
      return this.#sorted.create(actor, sorted.account, type, input);
    }
    const { account, level } = await this.writable(actor, accountId);
    if (input.type !== level.level) throw invalid(`a new label goes to: ${level.level}`);
    const created = await this.write(() =>
      this.deps.store.labels.createUserLabel({
        accountId: account.id,
        level: level.level,
        name: this.checkName(account, input.name ?? ''),
        pattern: this.checkPattern(level, input.pattern ?? null),
        itemIds: [],
        identifiers: this.checkIdentifiers(level, input.identifiers ?? []),
      }),
    );
    await this.audit(actor, account, null, created);
  }

  async update(
    actor: Actor,
    accountId: string,
    labelId: string,
    input: CorrespondentInput,
  ): Promise<void> {
    const sorted = await this.sortedWritable(actor, accountId);
    if (sorted) return this.#sorted.update(actor, sorted.account, sorted.types, labelId, input);
    const { account, level } = await this.writable(actor, accountId);
    const before = this.labelOf(account, level, labelId);
    const name = input.name === undefined ? undefined : this.checkName(account, input.name);
    if (name !== undefined && name !== before.name) {
      await this.refuseWhileNamed(account, before, 'rename');
    }
    const after = await this.write(() =>
      this.deps.store.labels.updateUserLabel(account.id, labelId, {
        ...(name !== undefined ? { name } : {}),
        ...(input.pattern !== undefined
          ? { pattern: this.checkPattern(level, input.pattern) }
          : {}),
        ...(input.identifiers !== undefined
          ? { identifiers: this.checkIdentifiers(level, input.identifiers) }
          : {}),
      }),
    );
    await this.audit(actor, account, before, after);
  }

  async remove(actor: Actor, accountId: string, labelId: string): Promise<void> {
    const sorted = await this.sortedWritable(actor, accountId);
    if (sorted) return this.#sorted.remove(actor, sorted.account, sorted.types, labelId);
    const { account, level } = await this.writable(actor, accountId);
    const before = this.labelOf(account, level, labelId);
    await this.refuseWhileNamed(account, before, 'delete');
    await this.write(() => this.deps.store.labels.deleteUserLabel(account.id, labelId));
    await this.audit(actor, account, before, null);
  }

  // ── Reads ──────────────────────────────────────────────────────────────────

  /** SDK 6: the plugin's correspondent types, whose labels are the sorting's. */
  private typesOf(account: Pick<AccountRecord, 'service'>): readonly ResourceType[] {
    return correspondentTypesOf(this.deps.registry.get(account.service)?.plugin);
  }

  private levelOf(account: Pick<AccountRecord, 'service'>): UserLabelLevel | null {
    const paths = this.deps.registry.get(account.service)?.plugin.paths;
    return paths?.userLabels.find((u) => u.qualifies === true) ?? null;
  }

  private labelsAt(account: AccountRecord, level: UserLabelLevel): AccountLabelRecord[] {
    return this.deps.store.labels
      .labelsOf(account.id)
      .filter((label) => label.kind === 'user' && label.level === level.level);
  }

  private labelOf(
    account: AccountRecord,
    level: UserLabelLevel,
    labelId: string,
  ): AccountLabelRecord {
    const label = this.labelsAt(account, level).find((l) => l.id === labelId);
    if (!label) throw new ConnectError('not-found');
    return label;
  }

  /** The account's running missions, each with the labels its permission lines name. */
  private async runningMissions(
    account: AccountRecord,
  ): Promise<(NamingMission & { readonly names: ReadonlySet<string> })[]> {
    const missions = await this.deps.store.missions.listForAccount(account.id);
    return missions
      .filter((mission) => mission.status !== 'revoked')
      .map((mission) => {
        const ids = new Set(
          mission.holdings.filter((h) => h.accountId === account.id).map((h) => h.id),
        );
        const names = mission.lines
          .filter((line) => ids.has(line.holdingId))
          .map((line) => parseRiskId(line.riskId)?.env)
          .filter((env): env is string => typeof env === 'string');
        return { id: mission.id, name: mission.name, names: new Set(names) };
      });
  }

  // ── Checks ─────────────────────────────────────────────────────────────────

  /** An SDK 6 account a user may write the correspondents of, or `null` for a 5.x one. */
  private async sortedWritable(
    actor: Actor,
    accountId: string,
  ): Promise<{ account: AccountRecord; types: readonly ResourceType[] } | null> {
    const account = await this.host.requireUser(actor, accountId);
    const types = this.typesOf(account);
    if (types.length === 0) return null;
    if (account.status === 'revoked') throw new ConnectError('account-revoked');
    return { account, types };
  }

  private async writable(
    actor: Actor,
    accountId: string,
  ): Promise<{ account: AccountRecord; level: UserLabelLevel }> {
    const account = await this.host.requireUser(actor, accountId);
    const level = this.levelOf(account);
    if (!level) throw new ConnectError('not-found');
    if (account.status === 'revoked') throw new ConnectError('account-revoked');
    return { account, level };
  }

  /** A label a mission's permissions name keeps its name until those missions change. */
  private async refuseWhileNamed(
    account: AccountRecord,
    label: AccountLabelRecord,
    what: 'rename' | 'delete',
  ): Promise<void> {
    const naming = (await this.runningMissions(account)).filter((m) => m.names.has(label.name));
    if (naming.length === 0) return;
    const missions = naming.map((m) => `"${m.name}"`).join(', ');
    const one = naming.length === 1;
    const those = one ? 'that mission' : 'those missions';
    throw invalid(
      `the permissions of ${missions} are written with "${label.name}": to ${what} the label would rewrite what ${those} may do, not only what ${one ? 'it reaches' : 'they reach'}. Edit ${those} to drop the permissions on "${label.name}" first, then ${what} the label.`,
    );
  }

  private checkName(account: AccountRecord, raw: string): string {
    const name = raw.trim().toLowerCase();
    if (!QUALIFIER_LABEL_NAME_RE.test(name) || name === NOT_LABELLED) {
      throw invalid(
        `a label names permissions: lowercase letters, digits and dashes, starting with a letter, and never "${NOT_LABELLED}"`,
      );
    }
    const service = this.deps.registry.get(account.service)?.plugin.paths?.serviceLabels ?? [];
    if (service.some((label) => label.name === name)) {
      throw invalid(`"${name}" is a word of the service itself: choose another name`);
    }
    return name;
  }

  private checkPattern(
    level: UserLabelLevel,
    raw: string | null,
  ): { readonly glob: string; readonly on: 'identifier' | 'name' } | null {
    const glob = raw?.trim() ?? '';
    if (glob === '') return null;
    if (!level.pattern) throw invalid(`a ${level.level} is labelled by hand only`);
    if (glob.length > LABEL_PATTERN_MAX || hasControl(glob)) {
      throw invalid(
        `a pattern is at most ${LABEL_PATTERN_MAX} characters, without control characters`,
      );
    }
    if (hasExclusion(glob)) {
      throw invalid(
        `leaving names out with "!" is not offered for a ${level.level} yet: list what the label is given to instead`,
      );
    }
    return { glob, on: level.pattern.on };
  }

  /** The identifiers given by hand: lowercased, once each. `null`: an SDK 6 type, always by hand. */
  private checkIdentifiers(level: UserLabelLevel | null, raw: readonly string[]): string[] {
    const identifiers = [...new Set(raw.map((value) => value.trim().toLowerCase()))].filter(
      (value) => value !== '',
    );
    if (identifiers.length === 0) return [];
    if (level !== null && !level.byHand) {
      throw invalid(`a ${level.level} is labelled by pattern only`);
    }
    if (identifiers.length > LABEL_IDENTIFIERS_MAX) {
      throw invalid(`at most ${LABEL_IDENTIFIERS_MAX} given by hand to one label`);
    }
    for (const value of identifiers) {
      if (value.length > IDENTIFIER_MAX || /[\s,*]/.test(value) || hasControl(value)) {
        throw invalid(
          `"${value.slice(0, 60)}" is not one identifier: no space, comma or star, at most ${IDENTIFIER_MAX} characters`,
        );
      }
    }
    return identifiers;
  }

  /** A store refusal in a user's words. */
  private async write<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (err) {
      if (err instanceof LabelWriteError) {
        if (err.reason === 'unknown-label') throw new ConnectError('not-found');
        throw invalid(err.message);
      }
      throw err;
    }
  }

  private async audit(
    actor: Actor,
    account: AccountRecord,
    before: AccountLabelRecord | null,
    after: AccountLabelRecord | null,
  ): Promise<void> {
    const view = (label: AccountLabelRecord | null) =>
      label === null
        ? null
        : {
            name: label.name,
            level: label.level,
            pattern: label.pattern,
            identifiers: label.identifiers ?? [],
          };
    await this.deps.audit.write({
      kind: 'admin',
      ts: this.host.nowIso(),
      user_id: actor.user.id,
      act: 'account-label-changed',
      object: { type: 'account', id: account.id },
      before: { label: view(before) },
      after: { label: view(after) },
    });
  }
}
