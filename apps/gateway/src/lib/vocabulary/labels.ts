/**
 * The words of labels and "Never in the same mission" rules (intent
 * scope-a-mission-with-my-own-labels): the account page's Label column and read-back,
 * the "+ New label" and rule editors, the connect flow's two steps, the mission picker.
 * Every noun of a level comes from the plugin's declaration (`ServiceWord`), never from
 * here: these are the gateway's own words around it.
 */
import { formatNumber } from './common';

export const LABEL_WORDS = {
  /** The end of the read-back line on the account page, and of the picker's rule line. */
  changeTheRules: 'Change the rules',
  addARule: 'Add a rule',
  /** "From Vercel:" before the service's own labels. */
  fromService: (service: string): string => `From ${service}:`,
  /** After the service's labels read on the path: "on every project, as Vercel names them". */
  onEvery: (one: string, service: string): string => `on every ${one}, as ${service} names them.`,
  fromServiceTitle: (service: string): string => `From ${service}`,
  /** A service label read on the path: "an environment of every project, as Vercel names it". */
  onEveryLevel: (level: string, one: string, service: string): string =>
    `${/^[aeiou]/i.test(level) ? 'an' : 'a'} ${level} of every ${one}, as ${service} names it`,
  givenBy: (service: string): string => `given by ${service}`,
  givenByService: (service: string): string => `Given by ${service}; it is not changed here.`,
  noLabel: 'none',
  labelItem: (ref: string): string => `Label ${ref}`,
  byHandHint:
    'A label of your own, given to this one by hand: type a new name or one you have. Blank takes it away.',
  // ── The labels page ────────────────────────────────────────────────────────
  pageTitle: 'Labels and rules',
  yourLabels: 'Your labels',
  noLabelYet: 'No label of yours yet.',
  /** The lede of the labels step: "Your labels for these projects." */
  labelsLede: (other: string, service: string, has: boolean): string =>
    has
      ? `Your labels for these ${other}. ${service}'s own words come as they are; yours add to them.`
      : `Your labels for these ${other}. ${service} has no word for this, so the names are yours.`,
  rulesLede: 'Mission exclusion rules, built on your labels: what never goes in the same mission.',
  later: 'You can change these rules later, on the account page.',
  next: 'Next',
  connect: 'Connect',
  done: 'Done',
  newLabel: '+ New label',
  /** The editor's title: "New label, on projects." */
  newLabelOn: (other: string): string => `New label, on ${other}.`,
  name: 'Name',
  howGiven: 'How it is given',
  byPattern: (one: string): string => `To every ${one} matching a pattern`,
  byHand: (other: string): string => `By hand, to the ${other} I tick`,
  pattern: 'Pattern',
  patternShape: '* stands for any run of characters',
  /** At a level whose items are never listed (Gmail's correspondents). */
  patternsShape: '* stands for any run of characters; separate several patterns with commas',
  /** "By hand, to the correspondents I write" */
  byHandWritten: (other: string): string => `By hand, to the ${other} I write`,
  /** The field of a label given by hand at such a level: "The correspondents, one per line". */
  written: (other: string): string => `The ${other}, one per line`,
  /** The lede of such a level: what the labels are for. */
  qualifierLede: (other: string, service: string): string =>
    `Your labels for the ${other}. ${service} lists none of them: a call names them, and a mission's permissions are written with your labels.`,
  /** After a label at such a level is saved: a permission names it. */
  qualifierLater: (one: string): string =>
    `A ${one} a call names gets every label whose pattern or list it is in; a mission's permissions name the label.`,
  notLabelled: 'not labelled',
  anyoneElse: 'anyone else',
  /** "Who": the line listing each label of such a level and who it is given to. */
  who: 'Who',
  /** "Reads: customer = web, by hand." */
  reads: 'Reads:',
  /** After a label given by hand: a new item does not get it by itself. */
  byHandLater: (one: string): string =>
    `A new ${one} gets no label until you give it one, here or on the account page.`,
  byPatternLater: (one: string): string => `A new ${one} matching it gets it.`,
  saveLabel: 'Save the label',
  remove: 'Remove',
  matching: 'matching',
  byHandWord: 'by hand',
  nothingYet: 'nothing yet',
  /** The "Today" line: what each item carries now. */
  today: 'Today',
  unlabelled: 'unlabelled',
  none: 'none',
  /** Before what the plugin suggests: shown, never applied. */
  suggested: 'Suggested by the plugin:',
  /** After a suggestion given by hand to what the service marks: "Today: main, release-2." */
  markedToday: (names: readonly string[]): string =>
    `Today: ${names.length > 0 ? names.join(', ') : 'none'}.`,
  add: 'Add',
  /** A suggested rule on a label the account does not have yet. */
  addLabelFirst: (names: readonly string[]): string => `add the label ${names.join(' and ')} first`,
  // ── Rules ──────────────────────────────────────────────────────────────────
  rulesTitle: 'Never in the same mission',
  noRuleYet: 'No rule yet.',
  addRule: '+ Add a rule',
  never: 'Never',
  with: 'with',
  choose: 'choose a label',
  saveRule: 'Add the rule',
  /** "What a rule can name, as the plugin declares it: one of your project labels, or preview." */
  canName: (what: string): string => `What a rule can name, as the plugin declares it: ${what}.`,
  noRuleHere: (service: string): string =>
    `None: ${service} declares nothing a rule could keep apart.`,
  /** "Today: web on one side, api on the other." */
  todaySides: (one: string, other: string): string =>
    `Today: ${one} on one side, ${other} on the other.`,
  /** The answer of a rule that running missions break. */
  breaksTitle: (n: number): string =>
    `${formatNumber(n)} ${n === 1 ? 'mission holds' : 'missions hold'} both today`,
  breaksBody:
    'Nothing is changed in them. Once the rule is written, each of their calls on this account is refused until the mission is changed.',
  breaksKeep: 'Add the rule anyway',
  // ── The mission picker ─────────────────────────────────────────────────────
  /** "Which branches may the agent touch?" */
  whichItems: (other: string): string => `Which ${other} may the agent touch?`,
  /** "Every dev branch, now and later" */
  everyLabel: (word: string, one: string): string => `Every ${word} ${one}, now and later`,
  orByName: 'Or by name',
  includedAbove: 'included above',
  /** "Rules of this account: you cannot mix stable and dev; nor test and preview" */
  rulesOfAccount: (sentences: readonly string[]): string =>
    `${sentences.length === 1 ? 'Rule' : 'Rules'} of this account: ${sentences.join('; nor ')}`,
  noRuleOnAccount: (other: string): string =>
    `No rule on this account: any ${other} can go together`,
  /** The footer: "2 branches today". */
  itemsToday: (count: string): string => `${count} today`,
} as const;
