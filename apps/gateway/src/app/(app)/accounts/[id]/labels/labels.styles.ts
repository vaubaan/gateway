/**
 * The classes of the labels page and the connect flow's two steps (`label-editor.tsx`,
 * `rule-editor.tsx`, `page.tsx`). Each entry starts with a marker class (`vb-…`, no style
 * of its own).
 */
const styles: Readonly<Record<string, string>> = {
  panel: 'vb-labels-panel flex flex-col gap-4 max-w-[760px]',
  block: 'vb-labels-block flex flex-col gap-2',
  head: 'vb-labels-head m-0 text-body font-semibold',
  list: 'vb-labels-list m-0 flex flex-col gap-1.5 p-0 list-none',
  line: 'vb-labels-line flex flex-wrap items-center gap-2 min-w-0',
  lineText:
    'vb-labels-lineText min-w-0 flex-1 basis-48 break-words text-small text-muted-foreground',
  quiet: 'vb-labels-quiet m-0 text-small text-muted-foreground',
  strong: 'vb-labels-strong font-semibold',
  error: 'vb-labels-error m-0 text-small text-refused-fg',
  today: 'vb-labels-today m-0 break-words text-small text-muted-foreground',
  editor: 'vb-labels-editor flex flex-col gap-3 rounded-md border border-border p-4 max-w-[640px]',
  editorTitle: 'vb-labels-editorTitle m-0 text-body font-semibold',
  choices: 'vb-labels-choices flex flex-col gap-1.5',
  ticks: 'vb-labels-ticks flex flex-col gap-1.5',
  readBack: 'vb-labels-readBack m-0 break-words text-small',
  ruleLine: 'vb-labels-ruleLine flex flex-wrap items-center gap-2',
  actions: 'vb-labels-actions flex flex-wrap items-center gap-2',
  suggestion: 'vb-labels-suggestion m-0 flex flex-wrap items-center gap-2 min-w-0 text-small',
  steps: 'vb-labels-steps flex flex-col gap-8',
  rule: 'vb-labels-rule flex flex-col gap-2 rounded-md border border-border p-2',
  labelName: 'vb-labels-labelName w-48',
  noLabelLoud:
    'vb-labels-noLabelLoud m-0 rounded-md border border-approval-border bg-approval-bg p-3 text-approval-fg text-body font-semibold',
  foot: 'vb-labels-foot flex flex-wrap items-center gap-3 border-t border-border pt-4',
  footNote: 'vb-labels-footNote min-w-0 flex-1 basis-60 text-small text-muted-foreground',
};

export default styles;
