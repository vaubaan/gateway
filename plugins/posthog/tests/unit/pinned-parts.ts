/**
 * The exact parts of every sample of posthog's examples, in the order parts() gives them; `null`
 * for a sample the plugin declines (`expectDenied`). Generated once from the 5.x classifier
 * before its removal (lot 7, step 17b, option A, Refacto 2026-12-23), then read against
 * actions.yaml: the regression test of parts() once classify is gone. A change here is a
 * change of what a call needs, said in its commit.
 */
export const PINNED_PARTS: Readonly<
  Record<
    string,
    readonly (readonly (readonly [type: string, resource: string, action: string])[] | null)[]
  >
> = {
  'posthog__dashboards-get-all': [
    [['project', '12345', 'posthog.read-analytics']],
    [['project', '12345', 'posthog.read-analytics']],
  ],
  'posthog__dashboard-get': [[['project', '12345', 'posthog.read-analytics']], null],
  'posthog__insights-list': [[['project', '12345', 'posthog.read-analytics']]],
  'posthog__insight-get': [[['project', '12345', 'posthog.read-analytics']]],
  'posthog__insight-query': [[['project', '12345', 'posthog.read-analytics']]],
  'posthog__feature-flag-get-all': [[['project', '12345', 'posthog.read-analytics']]],
  'posthog__feature-flag-get-definition': [[['project', '12345', 'posthog.read-analytics']]],
  'posthog__experiment-list': [[['project', '12345', 'posthog.read-analytics']]],
  'posthog__experiment-get': [[['project', '12345', 'posthog.read-analytics']]],
  'posthog__annotations-list': [[['project', '12345', 'posthog.read-analytics']]],
  'posthog__query-error-tracking-issues-list': [[['project', '12345', 'posthog.read-analytics']]],
  'posthog__query-error-tracking-issue': [[['project', '12345', 'posthog.read-analytics']]],
  'posthog__execute-sql': [[['project', '12345', 'posthog.read-events']]],
  'posthog__insight-create': [[['project', '12345', 'posthog.analysis-write']]],
  'posthog__dashboard-create': [[['project', '12345', 'posthog.analysis-write']]],
  'posthog__annotation-create': [[['project', '12345', 'posthog.analysis-write']], null],
  'posthog__create-feature-flag': [[['project', '12345', 'posthog.flag-write']]],
  'posthog__update-feature-flag': [[['project', '12345', 'posthog.flag-write']]],
  'posthog__feature-flag-enable': [[['project', '12345', 'posthog.flag-write']]],
  'posthog__feature-flag-disable': [[['project', '67890', 'posthog.flag-write']]],
  'posthog__delete-feature-flag': [
    [
      ['project', '12345', 'posthog.flag-write'],
      ['project', '12345', 'posthog.flag-delete'],
    ],
  ],
};
