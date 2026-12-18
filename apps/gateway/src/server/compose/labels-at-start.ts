/**
 * The labels migration run by the server's own start (`store.migrate_labels: run`, handbook
 * labels-migration, "Procedure"): after the schema migrations, before the first request, so
 * no mission call is ever read against an empty labels model.
 *
 * Only the server's boot calls it (`startInstance`): the commands that open the store
 * (`backup.mjs`, `reseal.mjs`, `restore.mjs`, `migrate-labels.mjs`) inherit the variable in
 * the container and never run it.
 *
 * Run once: a store whose `label_migration_runs` holds a row is left alone, so the variable
 * set on a later start does nothing. The same check, pre-labels copy and report as the CLI
 * (`runLabelsMigration`); the report goes to the start log and to a file beside the store.
 * When the check stops, nothing is written and the start fails: the server never serves.
 */
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { labelsMigrationRecorded, runLabelsMigration, tooNewSentence } from '../migrate-labels/cli';
import { MEMORY_PATH, openReadonlyDb } from '../store/db';
import type { GatewayRoot } from './root';

export interface LabelsAtStartDeps {
  readonly now?: () => Date;
  /** Tests: the planner (`runLabelsMigration`). */
  readonly plan?: Parameters<typeof runLabelsMigration>[1]['plan'];
}

/** Thrown when the check stops: the start fails, nothing was written. */
export class LabelsMigrationStopped extends Error {
  override readonly name = 'LabelsMigrationStopped';
}

export function migrateLabelsAtStart(
  root: Pick<GatewayRoot, 'config' | 'logger'>,
  deps: LabelsAtStartDeps = {},
): void {
  const { config, logger } = root;
  if (config.store.migrateLabels !== true) return;
  const path = config.store.path;
  if (path === MEMORY_PATH) {
    logger.warn('store.migrate_labels is set on an in-memory store: nothing to migrate');
    return;
  }
  const reader = openReadonlyDb(path);
  let recorded: boolean;
  try {
    recorded = labelsMigrationRecorded(reader);
  } finally {
    reader.close();
  }
  if (recorded) {
    logger.info('labels migration already recorded: nothing run at this start', {
      remedy: 'remove VAUBAAN_MIGRATE_LABELS (store.migrate_labels)',
    });
    return;
  }
  const now = (deps.now ?? (() => new Date()))();
  const run = runLabelsMigration(path, { dryRun: false, now, plan: deps.plan });
  if (run.kind === 'too-new') {
    throw new LabelsMigrationStopped(`labels migration at start: ${tooNewSentence(run.version)}`);
  }
  if (run.kind === 'too-old') {
    // Not reached from the start: its schema migrations ran just before.
    throw new LabelsMigrationStopped(
      `labels migration at start: the store is at migration ${run.version}; nothing written`,
    );
  }
  // turbopackIgnore: a computed path the bundler would otherwise trace as the whole app.
  const file = join(
    /* turbopackIgnore: true */ dirname(path),
    `labels-migration-${now.toISOString().replace(/[:.]/g, '-')}.txt`,
  );
  writeFileSync(/* turbopackIgnore: true */ file, run.report, { mode: 0o600 });
  if (run.kind === 'stopped') {
    logger.error('labels migration at start STOPPED: nothing written, the gateway does not serve', {
      report_file: file,
      report: run.report,
      remedy: 'read the report, then roll back (restore, previous image) or fix and start again',
    });
    throw new LabelsMigrationStopped(
      `labels migration at start STOPPED: a line would work less well than today; nothing written. Report: ${file}`,
    );
  }
  logger.info('labels migration run at start', {
    report_file: file,
    pre_labels_copy: run.kind === 'written' ? run.copy : null,
    report: run.report,
  });
}
