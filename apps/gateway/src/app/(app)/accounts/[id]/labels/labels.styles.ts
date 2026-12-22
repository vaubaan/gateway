/**
 * The classes of the account page's labels, rules and rights (`sorting-editor.tsx`,
 * `label-rights.tsx`) and of its correspondents (`correspondents-section.tsx`). The rights
 * cards take the look of the mission card of 2.0.0-alpha.47 (`missions/cards/cards.styles.ts`
 * at that tag): a row per group, a tick, a segmented trust level. No control spans the whole
 * width: the shared control class is `w-full`, so every select and field here is given its own.
 * Each entry starts with a marker class (`vb-…`, no style of its own).
 */
const styles: Readonly<Record<string, string>> = {
  // Shared with the correspondents section.
  panel: 'vb-labels-panel flex flex-col gap-4 max-w-[760px]',
  list: 'vb-labels-list m-0 flex flex-col gap-1.5 p-0 list-none',
  line: 'vb-labels-line flex flex-wrap items-center gap-2 min-w-0',
  lineText:
    'vb-labels-lineText min-w-0 flex-1 basis-48 break-words text-small text-muted-foreground',
  quiet: 'vb-labels-quiet m-0 text-small text-muted-foreground',
  strong: 'vb-labels-strong font-semibold',
  error: 'vb-labels-error m-0 text-small text-refused-fg',
  editor: 'vb-labels-editor flex flex-col gap-3 rounded-md border border-border p-4 max-w-[640px]',
  actions: 'vb-labels-actions flex flex-wrap items-center gap-2',

  // The page: its two sections, then the save bar.
  page: 'vb-labels-page flex flex-col gap-7 max-w-[1060px]',
  section: 'vb-labels-section flex flex-col gap-3',
  sectionHead: 'vb-labels-sectionHead flex flex-wrap items-baseline justify-between gap-3',
  sectionTitle: 'vb-labels-sectionTitle m-0 text-body font-semibold',
  box: 'vb-labels-box overflow-hidden rounded-lg border border-border-strong bg-card',
  choices: 'vb-labels-choices flex flex-col gap-1.5',

  // The labels table: one row per label, in the order of its rules.
  grid: 'vb-labels-grid grid [grid-template-columns:130px_minmax(0,1fr)_220px_150px_64px] gap-3 max-[900px]:[grid-template-columns:minmax(0,1fr)]',
  tableHead:
    'vb-labels-tableHead [padding:8px_16px] border-b border-b-border bg-muted text-caption text-muted-foreground',
  row: 'vb-labels-row [padding:10px_16px] items-start border-b border-b-border last:border-b-0',
  ruleText: 'vb-labels-ruleText block min-w-0 break-words',
  ruleMeta: 'vb-labels-ruleMeta block text-caption text-muted-foreground',
  ruleMetaBad: 'vb-labels-ruleMetaBad block text-caption text-refused-fg',
  holds:
    'vb-labels-holds min-w-0 font-mono text-caption leading-[18px] text-foreground [overflow-wrap:anywhere]',
  missions: 'vb-labels-missions min-w-0 text-small',
  rowEnd: 'vb-labels-rowEnd flex justify-end',
  rowEditor:
    'vb-labels-rowEditor flex flex-col gap-3 [padding:12px_16px_16px] border-b border-b-border bg-background',
  tableFoot:
    'vb-labels-tableFoot flex flex-wrap items-center gap-2 [padding:10px_16px] border-t border-t-border bg-background',
  noLabel: 'vb-labels-noLabel ml-auto min-w-0 text-small text-refused-fg [overflow-wrap:anywhere]',
  everyPlaced: 'vb-labels-everyPlaced ml-auto text-small text-muted-foreground',
  held: 'vb-labels-held flex flex-wrap items-center gap-2 [padding:8px_16px] border-t border-t-border text-small',
  reorder: 'vb-labels-reorder flex flex-col gap-2 [padding:12px_16px] border-t border-t-border',
  reorderItem:
    'vb-labels-reorderItem flex flex-wrap items-center gap-2 rounded-md border border-border bg-card [padding:6px_10px] text-small',
  byHand:
    'vb-labels-byHand flex flex-wrap items-center gap-2 [padding:10px_16px] border-t border-t-border text-small',
  labelName: 'vb-labels-labelName w-48',
  ruleForm: 'vb-labels-ruleForm flex flex-col gap-2 rounded-md border border-border bg-card p-3',
  ruleLine: 'vb-labels-ruleLine flex flex-wrap items-center gap-2',
  select: 'vb-labels-select w-auto max-w-full',
  glob: 'vb-labels-glob w-56',
  search: 'vb-labels-search w-64',

  // A label's rights: the card, its rows, its foot.
  card: 'vb-labels-card overflow-hidden rounded-lg border border-border-strong bg-card',
  cardHead:
    'vb-labels-cardHead flex w-full cursor-pointer items-center justify-between gap-3 border-0 bg-card [padding:12px_16px] text-left text-body text-foreground [font:inherit]',
  cardWhat:
    'vb-labels-cardWhat flex min-w-0 flex-1 flex-wrap items-center gap-2 [overflow-wrap:anywhere]',
  cardHolds:
    'vb-labels-cardHolds min-w-0 text-small text-muted-foreground [overflow-wrap:anywhere]',
  cardBadges: 'vb-labels-cardBadges flex flex-none items-center gap-1.5 text-caption',
  badgeFree: 'vb-labels-badgeFree rounded-full bg-allowed-bg [padding:2px_8px] text-allowed-fg',
  badgeAsk: 'vb-labels-badgeAsk rounded-full bg-approval-bg [padding:2px_8px] text-approval-fg',
  arrow: 'vb-labels-arrow ml-1 text-body text-muted-foreground',
  table:
    'vb-labels-table w-full border-t border-t-border [border-collapse:collapse] [&_th]:[padding:6px_16px] [&_th]:bg-muted [&_th]:text-left [&_th]:text-caption [&_th]:font-normal [&_th]:text-muted-foreground',
  groupRow:
    'vb-labels-groupRow [&>td]:[padding:10px_16px] [&>td]:border-t [&>td]:border-t-border [&>td]:align-middle',
  groupOff: 'vb-labels-groupOff',
  tick: 'vb-labels-tick w-[1px] pr-0!',
  what: 'vb-labels-what min-w-0 [.vb-labels-groupOff_&]:opacity-45',
  groupName: 'vb-labels-groupName block font-semibold',
  groupDescription: 'vb-labels-groupDescription block text-caption text-muted-foreground',
  trust: 'vb-labels-trust w-[1px]',
  segments:
    'vb-labels-segments m-0 inline-flex overflow-hidden rounded-md border border-border-strong p-0 align-middle',
  segment:
    'vb-labels-segment relative inline-flex min-h-[var(--control-sm)] cursor-pointer items-center border-l border-l-border [padding:0_10px] text-caption text-foreground first-of-type:border-l-0 [&_input]:absolute [&_input]:inset-0 [&_input]:m-0 [&_input]:h-full [&_input]:w-full [&_input]:cursor-[inherit] [&_input]:opacity-0 focus-within:[box-shadow:0_0_0_2px_var(--background),_0_0_0_4px_var(--ring)]',
  segmentOn:
    'vb-labels-segmentOn bg-foreground font-medium [&.vb-labels-segmentOn]:text-background',
  customCell: 'vb-labels-customCell [padding:0_16px_12px_52px]!',
  custom:
    'vb-labels-custom w-full overflow-hidden rounded-md border border-border [border-collapse:separate] [border-spacing:0] text-small [&_th]:[padding:6px_12px] [&_th]:bg-muted [&_th]:text-left [&_th]:text-caption [&_th]:font-normal [&_th]:text-muted-foreground [&_td]:[padding:6px_12px] [&_td]:border-t [&_td]:border-t-border [&_td]:align-middle',
  behaviour: 'vb-labels-behaviour w-36',
  behaviourFree: 'vb-labels-behaviourFree w-36 bg-allowed-bg text-allowed-fg border-allowed-border',
  behaviourAsk:
    'vb-labels-behaviourAsk w-36 bg-approval-bg text-approval-fg border-approval-border',
  limit: 'vb-labels-limit flex items-center gap-1.5 text-muted-foreground',
  quota: 'vb-labels-quota w-20',
  cardBody: 'vb-labels-cardBody border-t border-t-border',
  cardEmpty:
    'vb-labels-cardEmpty m-0 border-t border-t-border [padding:10px_16px] text-small text-muted-foreground',
  cardFoot:
    'vb-labels-cardFoot flex flex-wrap items-center justify-between gap-3 border-t border-t-border bg-background [padding:10px_16px] text-small text-muted-foreground',
  setAll: 'vb-labels-setAll inline-flex flex-wrap items-center gap-1',

  // The save bar: in view while a user edits.
  bar: 'vb-labels-bar sticky bottom-4 z-10 flex flex-col gap-2 rounded-lg border border-border-strong bg-card [padding:10px_16px] [box-shadow:var(--shadow-overlay)]',
  barLine: 'vb-labels-barLine flex flex-wrap items-center justify-between gap-3',
  barText: 'vb-labels-barText min-w-0 flex-1 basis-64 text-small',
  barReach: 'vb-labels-barReach text-muted-foreground',
  readBack: 'vb-labels-readBack m-0 break-words text-small',

  // The connect flow's end.
  foot: 'vb-labels-foot flex flex-wrap items-center gap-3 border-t border-border pt-4',
  footNote: 'vb-labels-footNote min-w-0 flex-1 basis-60 text-small text-muted-foreground',
};

export default styles;
