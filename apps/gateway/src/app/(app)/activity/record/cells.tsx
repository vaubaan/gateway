/**
 * The cells of a line of the Record (`page.tsx`): who, what they did, where (the path:
 * account › each level the call named), and the permission a call touched. Pure renderers over an `AuditEntryView`.
 */
import { Fragment } from 'react';

import { AgentLabel, Avatar, Mono } from '@/components/ui';
import { ACT_WORDS, ACTIVITY_WORDS, formatNumber } from '@/lib/vocabulary';
import { shortRef } from '@/lib/resource-ref';
import type { CatalogRisk } from '@/lib/missions/model';
import type { AuditEntryView } from '@/server/audit';

import styles from '../activity.styles';

export type Explain = (riskId: string) => CatalogRisk | null;

export function Who({ entry }: { entry: AuditEntryView }) {
  if (entry.kind === 'admin') {
    return (
      <span className={styles.who}>
        <Avatar name={entry.actor.label} size="xs" />
        <span className={styles.whoText}>
          <span>{entry.actor.label}</span>
          {entry.via_mission ? (
            <span className={styles.sub}>
              through mission {entry.via_mission.name ?? <Mono quiet>{entry.via_mission.id}</Mono>}
            </span>
          ) : (
            entry.delegated_client_id && (
              <span className={styles.sub}>
                through an app <Mono quiet>{entry.delegated_client_id}</Mono>
              </span>
            )
          )}
        </span>
      </span>
    );
  }
  if (!entry.token) {
    return (
      <span className={styles.quiet} title="Recorded before a call said whose key it used">
        {ACTIVITY_WORDS.notAttributed}
      </span>
    );
  }
  return (
    <span className={styles.who} data-testid="audit-holder">
      <Avatar name={entry.token.label} kind="machine" size="xs" />
      <span className={styles.whoText}>
        <span>{entry.token.label}</span>
        {entry.agent_label && <AgentLabel>{entry.agent_label}</AgentLabel>}
      </span>
    </span>
  );
}

export function Action({ entry }: { entry: AuditEntryView }) {
  if (entry.kind === 'call') return <Mono>{entry.tool}</Mono>;
  if (entry.act === 'resources-discovered' && causeOf(entry.after) === 'after-a-call') {
    return (
      <span>
        {ACT_WORDS[entry.act]}
        <span className={styles.quiet}> · {ACTIVITY_WORDS.afterCreatingCall}</span>
      </span>
    );
  }
  if (
    entry.act === 'resources-discovered' &&
    (causeOf(entry.after) === 'scheduled' ||
      causeOf(entry.after) === 'on-open' ||
      causeOf(entry.after) === 'at-start')
  ) {
    return (
      <span>
        {ACT_WORDS[entry.act]}
        <span className={styles.quiet}> · {ACTIVITY_WORDS.refreshedOnItsOwn}</span>
      </span>
    );
  }
  if (
    entry.act === 'mission-resources-added' &&
    causeOf(entry.after) === 'created-by-the-mission'
  ) {
    return (
      <span>
        {ACT_WORDS[entry.act]}
        <span className={styles.quiet}> · {ACTIVITY_WORDS.createdByTheMission}</span>
      </span>
    );
  }
  return <span>{ACT_WORDS[entry.act]}</span>;
}

/**
 * `after.cause` of an entry: `by-owner`, `after-a-call`, `check-now`, `scheduled` or
 * `on-open` for `resources-discovered`,
 * `created-by-the-mission` for `mission-resources-added`.
 */
function causeOf(after: unknown): unknown {
  return typeof after === 'object' && after !== null
    ? (after as { cause?: unknown }).cause
    : undefined;
}

export function On({ entry }: { entry: AuditEntryView }) {
  if (entry.kind === 'admin') {
    return (
      <span className={styles.onText}>
        {entry.object.label ?? <Mono quiet>{entry.object.id}</Mono>}
      </span>
    );
  }
  // Where a call landed, as a path: the account, then each level the call named (team ›
  // project › environment); an entry written before the path was kept has the item only.
  const account = entry.account ? (entry.account.display_name ?? entry.account.id) : null;
  const steps = entry.where ?? [];
  if (!account && steps.length === 0 && !entry.resource_ref) {
    return <span className={styles.quiet}>—</span>;
  }
  const parts = [
    ...(account ? [<span key="account">{account}</span>] : []),
    ...(steps.length > 0
      ? steps.map((step) => (
          <span key={step.level} title={`${step.word} ${step.ref}`} data-level={step.level}>
            {step.name ?? <Mono>{shortRef(step.ref)}</Mono>}
          </span>
        ))
      : entry.resource_ref
        ? [
            entry.resource_name ? (
              <span key="ref" title={entry.resource_ref}>
                {entry.resource_name}
              </span>
            ) : (
              <Mono key="ref" title={entry.resource_ref}>
                {shortRef(entry.resource_ref)}
              </Mono>
            ),
          ]
        : []),
  ];
  return (
    <span className={styles.where} data-testid="audit-where">
      {parts.map((part, i) => (
        <Fragment key={part.key}>
          {i > 0 && ' › '}
          {part}
        </Fragment>
      ))}
    </span>
  );
}

export function Permission({ entry, explain }: { entry: AuditEntryView; explain: Explain }) {
  if (entry.kind !== 'call' || entry.risks_touched.length === 0) {
    return <span className={styles.quiet}>—</span>;
  }
  const [firstId, ...others] = entry.risks_touched;
  const label = firstId ? (explain(firstId)?.label ?? firstId) : '';
  return (
    <span className={styles.permission} title={entry.risks_touched.join(', ')}>
      {label}
      {others.length > 0 && <span className={styles.quiet}> +{formatNumber(others.length)}</span>}
    </span>
  );
}
