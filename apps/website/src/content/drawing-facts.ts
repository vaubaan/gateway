/**
 * The facts the site's drawings are drawn from (`apps/website/drawings/`): for the services
 * of the two worked projects, every macro-action with its permissions, their row, base
 * budget and gates by trust level; for the whole catalog, the counts. `drawings/gen.py`
 * reads them from `drawings/facts.json`.
 *
 * Frozen from SDK 5.x until the intent "Show the drawings' figures from the SDK 6 plugins
 * (actions, types)": SDK 6 plugins declare no risk catalog to read them from, so nothing
 * regenerates `facts.json` and no test compares it with the plugins. These types say its
 * shape.
 */

/** The services the two worked projects use (website spec §2.1). */
export const DRAWN_SERVICES = ['github', 'supabase', 'gmail', 'notion', 'google-calendar'] as const;

export const DRAWING_FACTS_FILE = 'apps/website/drawings/facts.json';

export interface DrawnEntry {
  readonly id: string;
  readonly row: number;
  /** The branch of the tree that put it on its row; null in row 1. */
  readonly reason: string | null;
  readonly quota: number;
  readonly careful: string | null;
  readonly trusting: string | null;
  readonly autonomous: string | null;
  readonly envs: readonly string[] | null;
  /**
   * The labels whose own vector (`vector_overrides`) puts the permission on
   * another row, with that row and its gates (`gmail[unlabelled].draft-to`);
   * null when none does.
   */
  readonly byLabel: Readonly<Record<string, DrawnRow>> | null;
}

/** A row and the gate each trust level gives it. */
export interface DrawnRow {
  readonly row: number;
  readonly reason: string | null;
  readonly careful: string | null;
  readonly trusting: string | null;
  readonly autonomous: string | null;
}

export interface DrawnService {
  readonly name: string;
  readonly permissions: number;
  readonly planes: readonly string[];
  readonly macroActions: readonly {
    readonly id: string;
    readonly label: string;
    readonly description: string;
    readonly entries: readonly DrawnEntry[];
  }[];
}

export interface DrawingFacts {
  readonly totals: {
    readonly services: number;
    readonly planes: number;
    readonly permissions: number;
    readonly macroActions: number;
  };
  readonly services: Readonly<Record<string, DrawnService>>;
}
