/**
 * The demo data and use cases of the `axonaut` plugin (SDK 6, `definePluginDemo`): what the
 * test kit replays to size the default limits (risk model §4.6; the rule of the margin is in
 * the handbook). Invented: no real person, company or customer.
 */
import { definePluginDemo } from '@vaubaan/plugin-sdk';

import { COMPANY_FILE_TYPE, TOOL, USER_TYPE } from './identity.ts';

const USER = '20417';
const FILE = '5150';
const CUSTOMER = '311';
const CONTACT = '812';
const DEAL = '124';
const QUOTE = '553';
const INVOICE = '904';
const TICKET = '197';
const PROJECT = '71';
const TASK = '615';
const PRODUCT = '733';
const line = { name: 'Brand workshop, one day', price: 1200, quantity: 1, tax_rate: 20 };

const call = (tool: string, args: Readonly<Record<string, unknown>> = {}) => ({ tool, args });

export const axonautDemo = definePluginDemo({
  resources: [
    { type: USER_TYPE, ref: USER, name: 'Inès Morel' },
    { type: COMPANY_FILE_TYPE, ref: FILE, name: 'Atelier Brume SARL', parent: USER },
  ],
  useCases: [
    {
      id: 'prepare-a-call',
      title: 'Read a customer, its contacts, history and deals before a call, then log the call',
      runsPerBusyDay: 15,
      calls: [
        call(TOOL.getCompany, { company_id: CUSTOMER }),
        call(TOOL.listContacts, { company_id: CUSTOMER }),
        call(TOOL.listEvents, { company_id: CUSTOMER }),
        call(TOOL.listOpportunities, { company_id: CUSTOMER }),
        call(TOOL.createEvent, {
          company_id: CUSTOMER,
          title: 'Call',
          content: 'Wants the workshop in March.',
          nature: 3,
        }),
      ],
    },
    {
      id: 'move-the-pipeline',
      title: 'Update the probability and amount of a deal after news',
      runsPerBusyDay: 8,
      calls: [
        call(TOOL.getOpportunity, { opportunity_id: DEAL }),
        call(TOOL.updateOpportunity, { opportunity_id: DEAL, probability: 70 }),
      ],
    },
    {
      id: 'close-a-deal',
      title: 'Mark a deal won or lost',
      runsPerBusyDay: 3,
      calls: [call(TOOL.setOpportunityOutcome, { opportunity_id: DEAL, outcome: 'won' })],
    },
    {
      id: 'quote-a-customer',
      title: 'Pick products from the catalog and draft a quotation',
      runsPerBusyDay: 4,
      calls: [
        call(TOOL.listProducts, { name: 'workshop' }),
        call(TOOL.getProduct, { product_id: PRODUCT }),
        call(TOOL.createQuotation, { company_id: CUSTOMER, products: [line] }),
      ],
    },
    {
      id: 'record-a-quote-answer',
      title: 'Record that a customer accepted or refused a quotation',
      runsPerBusyDay: 3,
      calls: [
        call(TOOL.getQuotation, { quotation_id: QUOTE }),
        call(TOOL.setQuotationOutcome, { quotation_id: QUOTE, outcome: 'accepted' }),
      ],
    },
    {
      id: 'invoice-a-delivery',
      title: 'Invoice a delivered workshop from its quotation, on a month-end day',
      runsPerBusyDay: 6,
      calls: [
        call(TOOL.getQuotation, { quotation_id: QUOTE }),
        call(TOOL.createInvoice, { company_id: CUSTOMER, products: [line], date: '2027-01-12' }),
      ],
    },
    {
      id: 'record-payments',
      title: 'Match the bank transfers of the day to the unpaid invoices',
      runsPerBusyDay: 5,
      calls: [
        call(TOOL.listInvoices, { is_paid: false }),
        call(TOOL.listPayments, { invoice_id: INVOICE }),
        call(TOOL.recordPayment, {
          invoice_id: INVOICE,
          amount: 1440,
          nature: 2,
          date: '2027-01-20',
          reference: 'VIR-0120',
        }),
      ],
    },
    {
      id: 'onboard-a-customer',
      title: 'Create a new customer and its first contact',
      runsPerBusyDay: 3,
      calls: [
        call(TOOL.createCompany, {
          name: 'Maison Lune',
          address_city: 'Nantes',
          is_prospect: true,
        }),
        call(TOOL.createContact, {
          company_id: CUSTOMER,
          firstname: 'Léa',
          lastname: 'Garnier',
          email: 'lea@maison-lune.example',
        }),
        call(TOOL.updateCompany, { company_id: CUSTOMER, comments: 'Met at the Nantes fair.' }),
      ],
    },
    {
      id: 'handle-a-ticket',
      title: 'Answer a customer ticket and close it',
      runsPerBusyDay: 10,
      calls: [
        call(TOOL.listTickets, { company_id: CUSTOMER, is_closed: false }),
        call(TOOL.getTicket, { ticket_id: TICKET }),
        call(TOOL.addTicketComment, { ticket_id: TICKET, text: 'New invoice sent by mail.' }),
        call(TOOL.updateTicket, { ticket_id: TICKET, is_closed: true }),
      ],
    },
    {
      id: 'plan-project-work',
      title: 'Read a project and its tasks, add one and move another',
      runsPerBusyDay: 4,
      calls: [
        call(TOOL.listProjects, { name: 'Rebrand' }),
        call(TOOL.getProject, { project_id: PROJECT }),
        call(TOOL.listTasks, {}),
        call(TOOL.createTask, { title: 'Send the moodboard', project_id: PROJECT }),
        call(TOOL.updateTask, { task_id: TASK, end_date: '15/01/2027' }),
      ],
    },
    {
      id: 'clean-up-duplicates',
      title: 'Remove a customer entered twice, with its contact, deal and task',
      runsPerBusyDay: 1,
      calls: [
        call(TOOL.listCompanies, { search: 'Maison Lune' }),
        call(TOOL.deleteContact, { contact_id: CONTACT }),
        call(TOOL.deleteOpportunity, { opportunity_id: DEAL }),
        call(TOOL.deleteTask, { task_id: TASK }),
        call(TOOL.deleteCompany, { company_id: CUSTOMER }),
      ],
    },
  ],
});

// The test kit and the catalog check read `src/demo.ts` by its default export.
export default axonautDemo;
