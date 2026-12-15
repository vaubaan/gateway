/**
 * The classes of `RightsGroups`, on the shared tokens (ADR
 * design-system-on-shadcn-shared-by-the-app-and-the-site): a row per group, its arrow, its
 * 14px bold name, its 11px summary chip and its 12px grey description; opened, its permissions
 * in a 13px table. The same sizes in both modes.
 */
const styles = {
  groups: 'vb-rights-groups flex flex-col',
  // The head is drawn in edit mode only: the edit columns.
  head: 'vb-rights-head grid [grid-template-columns:28px_minmax(0,_1fr)_minmax(0,_22rem)] max-[721px]:[grid-template-columns:28px_minmax(0,_1fr)] items-center gap-3 border-b border-b-border bg-muted [padding:6px_16px] text-caption text-muted-foreground',
  group: 'vb-rights-group border-b border-b-border last:border-b-0',
  // Edit: tick, what, preset. Read: what alone.
  rowEdit:
    'vb-rights-rowEdit grid [grid-template-columns:28px_minmax(0,_1fr)_minmax(0,_22rem)] max-[721px]:[grid-template-columns:28px_minmax(0,_1fr)] items-center gap-3 [padding:10px_16px]',
  rowRead:
    'vb-rights-rowRead grid grid-cols-[minmax(0,1fr)] items-center gap-3 [padding:10px_16px]',
  permission: 'vb-rights-permission [overflow-wrap:anywhere]',
  off: 'vb-rights-off',
  toggle:
    'vb-rights-toggle min-w-0 cursor-pointer border-0 bg-transparent p-0 text-left text-body text-foreground [font:inherit] [.vb-rights-off_&]:opacity-45',
  toggleLine: 'vb-rights-toggleLine flex flex-wrap items-center gap-1.5',
  arrow: 'vb-rights-arrow inline-flex w-3.5 shrink-0 text-muted-foreground',
  name: 'vb-rights-name text-body font-semibold',
  chip: 'vb-rights-chip inline-flex rounded-full [padding:1px_7px] text-[0.6875rem] leading-4 font-normal',
  chipFree: 'vb-rights-chipFree bg-allowed-bg text-allowed-fg',
  chipAsk: 'vb-rights-chipAsk bg-approval-bg text-approval-fg',
  chipMixed: 'vb-rights-chipMixed bg-muted text-foreground',
  chipClosed: 'vb-rights-chipClosed bg-muted text-muted-foreground',
  description:
    'vb-rights-description block pl-[18px] text-caption text-muted-foreground [overflow-wrap:anywhere]',
  preset: 'vb-rights-preset flex items-center gap-2 max-[721px]:[grid-column:2]',
  segments:
    'vb-rights-segments m-0 flex flex-1 overflow-hidden rounded-md border border-border-strong p-0',
  segment:
    'vb-rights-segment relative inline-flex min-h-[30px] flex-1 cursor-pointer items-center justify-center border-l border-l-border [padding:0_8px] text-caption text-foreground first-of-type:border-l-0 [&_input]:absolute [&_input]:inset-0 [&_input]:m-0 [&_input]:h-full [&_input]:w-full [&_input]:cursor-[inherit] [&_input]:opacity-0 focus-within:[box-shadow:0_0_0_2px_var(--background),_0_0_0_4px_var(--ring)]',
  segmentOn:
    'vb-rights-segmentOn bg-foreground font-medium [&.vb-rights-segmentOn]:text-background',
  custom: 'vb-rights-custom w-14 text-caption text-row-3-fg',
  customHidden: 'vb-rights-customHidden invisible',
  lines: 'vb-rights-lines [padding:0_16px_12px_56px] max-[721px]:[padding:0_16px_12px]',
  linesRead: 'vb-rights-linesRead [padding:0_16px_12px_34px] max-[721px]:[padding:0_16px_12px]',
  table:
    'vb-rights-table w-full overflow-hidden rounded-md border border-border [border-collapse:separate] [border-spacing:0] text-small [&_th]:[padding:6px_12px] [&_th]:bg-muted [&_th]:text-left [&_th]:text-caption [&_th]:font-normal [&_th]:text-muted-foreground [&_td]:[padding:6px_12px] [&_td]:border-t [&_td]:border-t-border [&_td]:align-middle',
  colBehaviour: 'vb-rights-colBehaviour w-36',
  colLimit: 'vb-rights-colLimit w-40',
  gate: 'vb-rights-gate inline-flex rounded-md border [padding:2px_8px] text-caption',
  gateFree: 'vb-rights-gateFree border-allowed-border bg-allowed-bg text-allowed-fg',
  gateAsk: 'vb-rights-gateAsk border-approval-border bg-approval-bg text-approval-fg',
  gateOut: 'vb-rights-gateOut border-border bg-muted text-muted-foreground',
  select: 'vb-rights-select w-36',
  limit: 'vb-rights-limit flex items-center gap-1.5 text-caption text-muted-foreground',
  limitText:
    'vb-rights-limitText text-caption text-muted-foreground [font-family:var(--font-mono)]',
  quota: 'vb-rights-quota w-20',
  nothing: 'vb-rights-nothing [padding:10px_16px] text-small text-muted-foreground',
} as const;

export default styles;
