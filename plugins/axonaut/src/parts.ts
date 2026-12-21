/**
 * How the `axonaut` plugin splits a call into parts (SDK 6.0, ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts).
 *
 * Spec     : docs/spec/gateway-risk-model.md §3, §7.
 * Handbook : docs/handbook/services/axonaut.md.
 *
 * Pure: no IO, no credential. `readCall` (`call.ts`) is the one reader, the one `execute`
 * sends from: it resolves the company file and reads what the call touches, record kind by
 * record kind. Every part sits on the company file; its action is named by the kind of
 * record and what is done to it:
 *
 *   read  company, contact, opportunity, event        axonaut.read-crm
 *         quotation, invoice, payment                 axonaut.read-sales
 *         project, task, ticket                       axonaut.read-work
 *         product                                     axonaut.read-catalog
 *   write company, contact, event                     axonaut.crm-write
 *         opportunity  /  its outcome                 axonaut.opportunity-write / -outcome
 *         task, ticket, a ticket's comment            axonaut.work-write
 *         a new quotation  /  its outcome             axonaut.quotation-create / -outcome
 *         a new invoice, a payment                    axonaut.invoice-create, payment-record
 *         a deletion                                  the record's write + axonaut.delete-record
 *
 * A list narrowed to one customer also reads that customer (`read-crm`). A deletion keeps
 * its 5.x layer (the record's write too): a label that held a deletion alone could not
 * delete under 5.x, and must not through the port.
 */

import { declinedOf, type PartsOutcome, type Resource, type Slice } from '@vaubaan/plugin-sdk';

import { readCall } from './call.ts';
import { COMPANY_FILE_TYPE, SERVICE_ID, TOOL } from './identity.ts';

const a = (name: string) => `${SERVICE_ID}.${name}`;

export const ACTION = {
  readCrm: a('read-crm'),
  readSales: a('read-sales'),
  readWork: a('read-work'),
  readCatalog: a('read-catalog'),
  crmWrite: a('crm-write'),
  opportunityWrite: a('opportunity-write'),
  opportunityOutcome: a('opportunity-outcome'),
  workWrite: a('work-write'),
  quotationCreate: a('quotation-create'),
  quotationOutcome: a('quotation-outcome'),
  invoiceCreate: a('invoice-create'),
  paymentRecord: a('payment-record'),
  deleteRecord: a('delete-record'),
} as const;

const READ_OF: Readonly<Record<string, string>> = {
  company: ACTION.readCrm,
  contact: ACTION.readCrm,
  opportunity: ACTION.readCrm,
  event: ACTION.readCrm,
  quotation: ACTION.readSales,
  invoice: ACTION.readSales,
  payment: ACTION.readSales,
  project: ACTION.readWork,
  task: ACTION.readWork,
  ticket: ACTION.readWork,
  product: ACTION.readCatalog,
};

/** A write on a record kind, created (no id) or changed (an id). */
const WRITE_OF: Readonly<Record<string, { readonly create?: string; readonly change?: string }>> = {
  company: { create: ACTION.crmWrite, change: ACTION.crmWrite },
  contact: { create: ACTION.crmWrite, change: ACTION.crmWrite },
  event: { create: ACTION.crmWrite },
  opportunity: { create: ACTION.opportunityWrite, change: ACTION.opportunityWrite },
  task: { create: ACTION.workWrite, change: ACTION.workWrite },
  ticket: { create: ACTION.workWrite, change: ACTION.workWrite },
  quotation: { create: ACTION.quotationCreate },
  invoice: { create: ACTION.invoiceCreate },
  payment: { create: ACTION.paymentRecord },
};

/** The leaf acts under one record: `<kind>[id].<leaf>`. */
const LEAF_OF: Readonly<Record<string, string>> = {
  'opportunity.outcome': ACTION.opportunityOutcome,
  'quotation.outcome': ACTION.quotationOutcome,
  'ticket.comment': ACTION.workWrite,
};

/**
 * The action of one thing the call touches, read from `readCall`'s path below the account
 * (`<kind>`, `<kind>[id]`, `<kind>[id].<leaf>`); `undefined` for a shape no action names.
 */
export function actionOfTouch(touch: Slice): string | undefined {
  const [kind, id, leaf, ...more] = touch.path.slice(2);
  if (kind?.kind !== 'name' || more.length > 0) return undefined;
  if (touch.action === 'R') return leaf === undefined ? READ_OF[kind.value] : undefined;
  if (id === undefined) return WRITE_OF[kind.value]?.create;
  if (leaf === undefined) return WRITE_OF[kind.value]?.change;
  if (leaf.kind !== 'name') return undefined;
  return leaf.value === 'delete' ? ACTION.deleteRecord : LEAF_OF[`${kind.value}.${leaf.value}`];
}

export function partsOfAxonaut(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  resources: readonly Resource[],
): PartsOutcome {
  const call = readCall(tool, args, resources);
  if ('denied' in call) return declinedOf(call);
  const actions: string[] = [];
  for (const touch of call.slices) {
    const action = actionOfTouch(touch);
    if (action === undefined) return { declined: `${tool}: an act no action of Axonaut names` };
    if (!actions.includes(action)) actions.push(action);
  }
  return {
    parts: actions.map((action) => ({ type: COMPANY_FILE_TYPE, resource: call.account, action })),
  };
}

const READS: Readonly<Record<string, readonly string[]>> = {
  [TOOL.listCompanies]: [ACTION.readCrm],
  [TOOL.getCompany]: [ACTION.readCrm],
  [TOOL.listContacts]: [ACTION.readCrm],
  [TOOL.getContact]: [ACTION.readCrm],
  [TOOL.listEvents]: [ACTION.readCrm],
  [TOOL.listOpportunities]: [ACTION.readCrm],
  [TOOL.getOpportunity]: [ACTION.readCrm],
  [TOOL.listQuotations]: [ACTION.readSales, ACTION.readCrm],
  [TOOL.getQuotation]: [ACTION.readSales],
  [TOOL.listInvoices]: [ACTION.readSales, ACTION.readCrm],
  [TOOL.getInvoice]: [ACTION.readSales],
  [TOOL.listPayments]: [ACTION.readSales],
  [TOOL.listProjects]: [ACTION.readWork],
  [TOOL.getProject]: [ACTION.readWork],
  [TOOL.listTasks]: [ACTION.readWork],
  [TOOL.getTask]: [ACTION.readWork],
  [TOOL.listTickets]: [ACTION.readWork, ACTION.readCrm],
  [TOOL.getTicket]: [ACTION.readWork],
  [TOOL.listProducts]: [ACTION.readCatalog],
  [TOOL.getProduct]: [ACTION.readCatalog],
};

/** The actions each tool's parts may carry (`ServicePlugin.toolActions`). */
export const axonautToolActions: Readonly<Record<string, readonly string[]>> = {
  ...READS,
  [TOOL.createCompany]: [ACTION.crmWrite],
  [TOOL.updateCompany]: [ACTION.crmWrite],
  [TOOL.createContact]: [ACTION.crmWrite],
  [TOOL.updateContact]: [ACTION.crmWrite],
  [TOOL.createEvent]: [ACTION.crmWrite],
  [TOOL.createOpportunity]: [ACTION.opportunityWrite],
  [TOOL.updateOpportunity]: [ACTION.opportunityWrite],
  [TOOL.setOpportunityOutcome]: [ACTION.opportunityOutcome],
  [TOOL.createTask]: [ACTION.workWrite],
  [TOOL.updateTask]: [ACTION.workWrite],
  [TOOL.createTicket]: [ACTION.workWrite],
  [TOOL.updateTicket]: [ACTION.workWrite],
  [TOOL.addTicketComment]: [ACTION.workWrite],
  [TOOL.createQuotation]: [ACTION.quotationCreate],
  [TOOL.setQuotationOutcome]: [ACTION.quotationOutcome],
  [TOOL.createInvoice]: [ACTION.invoiceCreate],
  [TOOL.recordPayment]: [ACTION.paymentRecord],
  [TOOL.deleteCompany]: [ACTION.crmWrite, ACTION.deleteRecord],
  [TOOL.deleteContact]: [ACTION.crmWrite, ACTION.deleteRecord],
  [TOOL.deleteOpportunity]: [ACTION.opportunityWrite, ACTION.deleteRecord],
  [TOOL.deleteTask]: [ACTION.workWrite, ACTION.deleteRecord],
};
