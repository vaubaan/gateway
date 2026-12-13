/**
 * The checks of `ServicePlugin.paths` (`paths.ts`), run by `definePlugin` and by a host on
 * every build it loads: each issue names the field and the reason, as the other issue
 * functions do. Pure.
 *
 * ADR : docs/decisions/a-plugin-declares-levels-labels-and-rule-names-on-its-paths.md.
 */

import { ENV_LABEL_PATTERN, type DataModel, type DataModelEntity } from '@vaubaan/shared';

import { isList, isRecord } from './guards.ts';
import type { ServicePlugin } from './plugin.ts';
import { ruleDeclarationIssues } from './rule-declaration.ts';

/** Upper bound of each form of a word (`PathLevel.word`, `PathServiceLabel.word`): a word or two. */
export const SERVICE_WORD_MAX_LENGTH = 40;

/** Upper bound of a one-sentence reason (`PathServiceLabel.effect`, a suggestion's `why`). */
export const PATHS_SENTENCE_MAX_LENGTH = 300;

/** Upper bound of a pattern (`UserLabelLevel.pattern.example`, a suggested label's `pattern`). */
export const LABEL_PATTERN_MAX_LENGTH = 100;

const WORD_PART = /^[a-z0-9]+$/;

/** A key of `Resource.metadata` a suggested label reads (`LabelSuggestion.label.marked`). */
const METADATA_KEY = /^[a-z][A-Za-z0-9_]{0,39}$/;

/** A lowercase noun: letters and digits, words joined by one space or a hyphen. */
function isWord(word: string): boolean {
  return word.split(/[ -]/).every((part) => WORD_PART.test(part));
}

/** The issue of one word, or `null`: non-empty, lowercase, at most `SERVICE_WORD_MAX_LENGTH`. */
function wordIssue(at: string, word: unknown): string | null {
  if (typeof word !== 'string' || word.trim() === '') return `${at}: expected a non-empty string`;
  if (word.length > SERVICE_WORD_MAX_LENGTH) {
    return `${at}: expected at most ${SERVICE_WORD_MAX_LENGTH} characters`;
  }
  if (!isWord(word)) {
    return `${at}: expected a lowercase word (letters, digits, single spaces, hyphens), got '${word}'`;
  }
  return null;
}

function sentenceIssue(at: string, text: unknown): string | null {
  if (typeof text !== 'string' || text.trim() === '') return `${at}: expected one sentence`;
  if (text.length > PATHS_SENTENCE_MAX_LENGTH) {
    return `${at}: expected at most ${PATHS_SENTENCE_MAX_LENGTH} characters`;
  }
  return null;
}

function patternIssue(at: string, pattern: unknown): string | null {
  if (typeof pattern !== 'string' || pattern.trim() === '' || /\s/.test(pattern)) {
    return `${at}: expected a pattern without spaces ('web-*', '*@acme.com')`;
  }
  if (pattern.length > LABEL_PATTERN_MAX_LENGTH) {
    return `${at}: expected at most ${LABEL_PATTERN_MAX_LENGTH} characters`;
  }
  return null;
}

/** Whether `ancestor` contains `entity` in the model, at any depth, in some plane. */
function contains(model: DataModel, ancestor: string, entity: string): boolean {
  return model.planes.some((plane) => {
    const byName = new Map<string, DataModelEntity>(plane.entities.map((e) => [e.name, e]));
    const seen = new Set<string>();
    let parent = byName.get(entity)?.parent ?? null;
    while (parent !== null && !seen.has(parent)) {
      if (parent === ancestor) return true;
      seen.add(parent);
      parent = byName.get(parent)?.parent ?? null;
    }
    return false;
  });
}

/** Names of a list of strings, each a declared level, once: the issues, with `at` in each. */
function levelListIssues(
  at: string,
  raw: unknown,
  levels: ReadonlySet<string>,
  options: { readonly nonEmpty: boolean },
): string[] {
  if (!isList(raw) || (options.nonEmpty && raw.length === 0)) {
    return [`${at}: expected ${options.nonEmpty ? 'a non-empty' : 'a'} list of levels`];
  }
  const issues: string[] = [];
  const seen = new Set<unknown>();
  raw.forEach((level: unknown, i) => {
    if (typeof level !== 'string' || !levels.has(level)) {
      issues.push(`${at}[${i}]: '${String(level)}' is not one of paths.levels`);
    } else if (seen.has(level)) issues.push(`${at}[${i}]: '${level}' is listed twice`);
    seen.add(level);
  });
  return issues;
}

/**
 * Every issue of `plugin.paths`, against the plugin's data model. Empty: well-formed. A
 * model with issues of its own is not walked: `dataModelIssues` reports it.
 */
export function pathsIssues(plugin: Pick<ServicePlugin, 'paths' | 'dataModel'>): string[] {
  const paths: unknown = plugin.paths;
  if (!isRecord(paths)) {
    return [
      'paths: expected { levels, grant, userLabels, ruleCanName } (SDK 3.0: it replaces resourceNoun and envOf)',
    ];
  }
  const model = plugin.dataModel;
  const entities = new Set(
    isRecord(model) && isList(model.planes)
      ? model.planes.flatMap((plane) => plane.entities.map((e) => e.name))
      : [],
  );
  const issues: string[] = [];
  const levels = new Set<string>();

  // levels — entities of the model, each once, in the service's word, from the top down.
  if (!isList(paths.levels) || paths.levels.length === 0) {
    issues.push('paths.levels: expected a non-empty list of { entity, word }');
  } else {
    const listed: string[] = [];
    paths.levels.forEach((level: unknown, i) => {
      const at = `paths.levels[${i}]`;
      if (!isRecord(level) || typeof level.entity !== 'string') {
        issues.push(`${at}.entity: expected the name of an entity of the data model`);
        return;
      }
      const entity = level.entity;
      if (!entities.has(entity)) {
        issues.push(`${at}.entity: '${entity}' is not an entity of the data model`);
      } else if (levels.has(entity)) {
        issues.push(`${at}.entity: '${entity}' is listed twice`);
      } else {
        const below = listed.find((earlier) => contains(model, entity, earlier));
        if (below !== undefined) {
          issues.push(
            `${at}.entity: '${entity}' contains '${below}', listed before it; list the levels from the top down`,
          );
        }
      }
      if (level.qualifiedBy !== undefined) {
        const parent = level.qualifiedBy;
        if (typeof parent !== 'string' || !listed.includes(parent)) {
          issues.push(`${at}.qualifiedBy: '${String(parent)}' is not one of the levels above`);
        } else if (!contains(model, parent, entity)) {
          issues.push(
            `${at}.qualifiedBy: '${parent}' does not contain '${entity}' in the data model`,
          );
        }
      }
      levels.add(entity);
      listed.push(entity);
      if (!isRecord(level.word)) {
        issues.push(`${at}.word: expected { one, other }`);
        return;
      }
      for (const form of ['one', 'other'] as const) {
        const issue = wordIssue(`${at}.word.${form}`, level.word[form]);
        if (issue) issues.push(issue);
      }
    });
  }

  // grant — the levels a mission ticks.
  issues.push(...levelListIssues('paths.grant', paths.grant, levels, { nonEmpty: true }));

  // serviceLabels — words of the service, on a level, read from the path or the discovery.
  const serviceNames = new Map<string, string>();
  const labelled = new Set<string>();
  if (paths.serviceLabels !== undefined) {
    if (!isList(paths.serviceLabels)) {
      issues.push('paths.serviceLabels: expected a list when present');
    } else {
      paths.serviceLabels.forEach((label: unknown, i) => {
        const at = `paths.serviceLabels[${i}]`;
        if (!isRecord(label)) {
          issues.push(`${at}: expected { name, level, readFrom, effect }`);
          return;
        }
        if (typeof label.name !== 'string' || !ENV_LABEL_PATTERN.test(label.name)) {
          issues.push(
            `${at}.name: expected a lowercase label (a letter, then letters, digits, hyphens), got '${String(label.name)}'`,
          );
        } else if (serviceNames.has(label.name)) {
          issues.push(`${at}.name: '${label.name}' is declared twice`);
        } else serviceNames.set(label.name, typeof label.level === 'string' ? label.level : '');
        if (label.word !== undefined) {
          const issue = wordIssue(`${at}.word`, label.word);
          if (issue) issues.push(issue);
        }
        if (typeof label.level !== 'string' || !levels.has(label.level)) {
          issues.push(`${at}.level: '${String(label.level)}' is not one of paths.levels`);
        } else labelled.add(label.level);
        if (label.readFrom !== 'path' && label.readFrom !== 'discovery') {
          issues.push(`${at}.readFrom: expected 'path' or 'discovery'`);
        }
        const effect = sentenceIssue(`${at}.effect`, label.effect);
        if (effect) issues.push(effect);
      });
    }
  }

  // userLabels — where a person labels items, by pattern and/or by hand.
  const userLevels = new Set<string>();
  const qualifying = new Set<string>();
  if (!isList(paths.userLabels) || paths.userLabels.length === 0) {
    issues.push(
      'paths.userLabels: expected a non-empty list of { level, pattern?, byHand }: a person labels some level of every service',
    );
  } else {
    paths.userLabels.forEach((user: unknown, i) => {
      const at = `paths.userLabels[${i}]`;
      if (!isRecord(user)) {
        issues.push(`${at}: expected { level, pattern?, byHand }`);
        return;
      }
      if (typeof user.level !== 'string' || !levels.has(user.level)) {
        issues.push(`${at}.level: '${String(user.level)}' is not one of paths.levels`);
      } else if (userLevels.has(user.level)) {
        issues.push(`${at}.level: '${user.level}' is listed twice`);
      } else {
        userLevels.add(user.level);
        labelled.add(user.level);
      }
      if (typeof user.byHand !== 'boolean') issues.push(`${at}.byHand: expected a boolean`);
      if (user.qualifies !== undefined && typeof user.qualifies !== 'boolean') {
        issues.push(`${at}.qualifies: expected a boolean when present`);
      }
      if (user.qualifies === true) {
        if (typeof user.level === 'string') qualifying.add(user.level);
        if (isRecord(user.pattern) && user.pattern.on !== 'identifier') {
          issues.push(
            `${at}.pattern.on: a level that qualifies permissions lists no item, so its pattern is matched on the identifier`,
          );
        }
      }
      if (user.pattern === undefined) {
        if (user.byHand === false) {
          issues.push(
            `${at}: a label is given by pattern, by hand, or both; this level has neither`,
          );
        }
        return;
      }
      if (!isRecord(user.pattern)) {
        issues.push(`${at}.pattern: expected { on, example } when present`);
        return;
      }
      if (user.pattern.on !== 'identifier' && user.pattern.on !== 'name') {
        issues.push(`${at}.pattern.on: expected 'identifier' or 'name'`);
      }
      const example = patternIssue(`${at}.pattern.example`, user.pattern.example);
      if (example) issues.push(example);
    });
  }

  // ruleCanName — levels whose labels a rule may name; each must carry labels.
  issues.push(
    ...levelListIssues('paths.ruleCanName', paths.ruleCanName, levels, { nonEmpty: false }),
  );
  const ruleLevels = new Set<string>();
  if (isList(paths.ruleCanName)) {
    paths.ruleCanName.forEach((level: unknown, i) => {
      if (typeof level !== 'string' || !levels.has(level)) return;
      ruleLevels.add(level);
      if (!labelled.has(level)) {
        issues.push(
          `paths.ruleCanName[${i}]: '${level}' carries no label; a rule names labels, so declare serviceLabels or userLabels on it`,
        );
      }
    });
  }

  // A level that qualifies permissions is never granted nor named by a rule (SDK 3.3.0).
  for (const level of qualifying) {
    if (isList(paths.grant) && paths.grant.includes(level)) {
      issues.push(
        `paths.grant: '${level}' qualifies permissions; a mission is granted what holds it, never it`,
      );
    }
    if (ruleLevels.has(level)) {
      issues.push(
        `paths.ruleCanName: '${level}' qualifies permissions; a mission holds no label of it, so no rule keeps two apart`,
      );
    }
  }

  issues.push(...suggestionIssues(paths.suggest, { serviceNames, userLevels, ruleLevels }));
  issues.push(...ruleDeclarationIssues(paths));
  return issues;
}

/** The suggestions: labels on a user level, rules on known labels a rule may name. */
function suggestionIssues(
  raw: unknown,
  known: {
    /** Each service label, with its level. */
    readonly serviceNames: ReadonlyMap<string, string>;
    readonly userLevels: ReadonlySet<string>;
    readonly ruleLevels: ReadonlySet<string>;
  },
): string[] {
  if (raw === undefined) return [];
  if (!isList(raw)) return ['paths.suggest: expected a list when present'];
  const issues: string[] = [];
  // The labels a rule may be suggested on, with their level: the service's, then the suggested ones.
  const labelLevel = new Map<string, string>(known.serviceNames);
  const suggestedLabels = raw.filter((s) => isRecord(s) && isRecord(s.label));
  for (const s of suggestedLabels as { label: { name?: unknown; level?: unknown } }[]) {
    const name = s.label.name;
    if (typeof name === 'string' && typeof s.label.level === 'string' && !labelLevel.has(name)) {
      labelLevel.set(name, s.label.level);
    }
  }
  raw.forEach((suggestion: unknown, i) => {
    const at = `paths.suggest[${i}]`;
    if (!isRecord(suggestion) || isRecord(suggestion.label) === isRecord(suggestion.rule)) {
      issues.push(`${at}: expected { label, why } or { rule, why }`);
      return;
    }
    const why = sentenceIssue(`${at}.why`, suggestion.why);
    if (why) issues.push(why);
    if (isRecord(suggestion.label)) {
      const label = suggestion.label;
      if (typeof label.name !== 'string' || !ENV_LABEL_PATTERN.test(label.name)) {
        issues.push(`${at}.label.name: expected a lowercase label, got '${String(label.name)}'`);
      } else if (known.serviceNames.has(label.name)) {
        issues.push(`${at}.label.name: '${label.name}' is a service label already`);
      }
      if (typeof label.level !== 'string' || !known.userLevels.has(label.level)) {
        issues.push(
          `${at}.label.level: '${String(label.level)}' is not a level of paths.userLabels`,
        );
      }
      if (label.pattern !== undefined) {
        const pattern = patternIssue(`${at}.label.pattern`, label.pattern);
        if (pattern) issues.push(pattern);
      }
      if (label.marked !== undefined) {
        if (typeof label.marked !== 'string' || !METADATA_KEY.test(label.marked)) {
          issues.push(`${at}.label.marked: expected a key of Resource.metadata ('protected')`);
        } else if (label.pattern !== undefined) {
          issues.push(`${at}.label.marked: a label given by its pattern marks nothing by hand`);
        }
      }
      return;
    }
    const rule = suggestion.rule as Record<string, unknown>;
    const apart = rule.apart;
    if (!isList(apart) || apart.length !== 2 || apart[0] === apart[1]) {
      issues.push(`${at}.rule.apart: expected two different labels`);
      return;
    }
    apart.forEach((name: unknown, j) => {
      const level = typeof name === 'string' ? labelLevel.get(name) : undefined;
      if (level === undefined) {
        issues.push(
          `${at}.rule.apart[${j}]: '${String(name)}' is neither a service label nor a suggested label; a plugin cannot know a person's words`,
        );
      } else if (!known.ruleLevels.has(level)) {
        issues.push(
          `${at}.rule.apart[${j}]: '${String(name)}' sits on '${level}', which paths.ruleCanName does not list`,
        );
      }
    });
  });
  return issues;
}

/**
 * The catalog entries qualified by a word that is not one of the plugin's service labels
 * (`paths.serviceLabels`): only a service label qualifies a risk (risk model §4.4). One
 * line per entry, naming the stray words. `definePlugin` refuses such a catalog, and a
 * host never runs an installed or pinned build that has one: it was built before labels,
 * and is replaced from the catalog or left unserved (handbook plugin-loading). Pure; reads
 * a definition of any shape.
 */
export function strayQualifiers(plugin: {
  readonly paths?: unknown;
  readonly catalog?: unknown;
}): string[] {
  const declared = declaredLabelNames(plugin);
  const catalog = plugin.catalog;
  const risks = isRecord(catalog) && isList(catalog.risks) ? catalog.risks : [];
  return risks.flatMap((risk: unknown) => {
    if (!isRecord(risk) || !isList(risk.acceptable_in_envs)) return [];
    const stray = risk.acceptable_in_envs.filter(
      (word: unknown) => typeof word !== 'string' || !declared.has(word),
    );
    return stray.length === 0 ? [] : [`${String(risk.id)}: ${stray.map(String).join(', ')}`];
  });
}

function declaredLabelNames(plugin: { readonly paths?: unknown }): Set<string> {
  const paths = plugin.paths;
  const labels = isRecord(paths) ? paths.serviceLabels : undefined;
  return new Set(
    (isList(labels) ? labels : []).flatMap((label: unknown) =>
      isRecord(label) && typeof label.name === 'string' ? [label.name] : [],
    ),
  );
}

/**
 * The catalog's risks qualified by a person's labels (`qualified_by`, SDK 3.3.0), read
 * against `paths`: each names a level `paths.userLabels` declares `qualifies`, and each of
 * its patterns names that level (`mailbox.correspondent[*]…`), so the host reads the label
 * there; a macro-action holding such risks holds them on one level only and says what it
 * is called per label (`per_label`). One line per issue. Pure; reads a definition of any
 * shape.
 */
export function qualifierIssues(plugin: {
  readonly paths?: unknown;
  readonly catalog?: unknown;
}): string[] {
  const paths = plugin.paths;
  const users = isRecord(paths) && isList(paths.userLabels) ? paths.userLabels : [];
  const qualifying = new Set(
    users.flatMap((user: unknown) =>
      isRecord(user) && user.qualifies === true && typeof user.level === 'string'
        ? [user.level]
        : [],
    ),
  );
  const catalog = plugin.catalog;
  const risks = isRecord(catalog) && isList(catalog.risks) ? catalog.risks : [];
  const issues: string[] = [];
  const levelOf = new Map<string, string>();
  for (const risk of risks) {
    if (!isRecord(risk) || risk.qualified_by === undefined) continue;
    const id = String(risk.id);
    const level = risk.qualified_by;
    if (typeof level !== 'string' || !qualifying.has(level)) {
      issues.push(
        `${id}: qualified_by '${String(level)}' is not a level paths.userLabels declares 'qualifies'`,
      );
      continue;
    }
    levelOf.set(id, level);
    const patterns = typeof risk.matches === 'string' ? [risk.matches] : risk.matches;
    for (const pattern of isList(patterns) ? patterns : []) {
      if (typeof pattern !== 'string' || !pattern.includes(`.${level}[`)) {
        issues.push(
          `${id}: the pattern '${String(pattern)}' names no '${level}[…]', where its label is read`,
        );
      }
    }
  }
  const actions = isRecord(catalog) && isList(catalog.macro_actions) ? catalog.macro_actions : [];
  for (const action of actions) {
    if (!isRecord(action) || !isList(action.entries)) continue;
    const levels = new Set(
      action.entries.flatMap((entry: unknown) => {
        const level = isRecord(entry) ? levelOf.get(String(entry.risk_id)) : undefined;
        return level === undefined ? [] : [level];
      }),
    );
    if (levels.size === 0) continue;
    if (levels.size > 1) {
      issues.push(`macro-action ${String(action.id)}: its qualified risks sit on several levels`);
    }
    if (typeof action.per_label !== 'string') {
      issues.push(
        `macro-action ${String(action.id)}: it holds qualified risks, so per_label names it per label ('Draft to {label}')`,
      );
    }
  }
  return issues;
}
