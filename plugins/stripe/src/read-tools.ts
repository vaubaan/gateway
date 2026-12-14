/**
 * The 14 read tools of the `stripe` service (GET), declared apart from the
 * writes of `tools.ts`, which adds the `account` argument to every tool.
 * Each property declared here is classified in `classify.ts`.
 */

import type { McpToolDeclaration } from '@vaubaan/plugin-sdk';

import { TOOL } from './identity.ts';

// ─── Read tools ─────────────────────────────────────────────────────────────

export const READ_TOOLS: readonly McpToolDeclaration[] = [
  {
    name: TOOL.listProducts,
    description: 'List all products. Backed by GET /v1/products.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'number',
          description: 'Number of results to return (1–100, default 10).',
        },
        starting_after: {
          type: 'string',
          description: 'Cursor for pagination — the id of the last product in the previous page.',
        },
        active: {
          type: 'boolean',
          description: 'Filter by active status.',
        },
      },
    },
  },
  {
    name: TOOL.listPrices,
    description: 'List all prices, optionally filtered by product. Backed by GET /v1/prices.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'number',
          description: 'Number of results to return (1–100, default 10).',
        },
        starting_after: {
          type: 'string',
          description: 'Cursor for pagination — the id of the last price in the previous page.',
        },
        product: {
          type: 'string',
          description: 'Filter prices by product id (prod_xxx).',
        },
        active: {
          type: 'boolean',
          description: 'Filter by active status.',
        },
        type: {
          type: 'string',
          description: 'Filter by price type: "one_time" or "recurring".',
        },
      },
    },
  },
  {
    name: TOOL.listCustomers,
    description:
      'List all customers. Returns PII fields (email, name, address, phone). Backed by GET /v1/customers.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'number',
          description: 'Number of results to return (1–100, default 10).',
        },
        starting_after: {
          type: 'string',
          description: 'Cursor for pagination — the id of the last customer in the previous page.',
        },
        email: {
          type: 'string',
          description: 'Filter by exact email address.',
        },
      },
    },
  },
  {
    name: TOOL.retrieveCustomer,
    description:
      'Retrieve a single customer by id. Returns PII fields (email, name, address, phone, shipping). Backed by GET /v1/customers/:id.',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'The customer id (cus_xxx).',
        },
      },
      required: ['id'],
    },
  },
  {
    name: TOOL.listSubscriptions,
    description:
      'List subscriptions, optionally filtered by customer or status. Backed by GET /v1/subscriptions.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'number',
          description: 'Number of results to return (1–100, default 10).',
        },
        starting_after: {
          type: 'string',
          description:
            'Cursor for pagination — the id of the last subscription in the previous page.',
        },
        customer: {
          type: 'string',
          description: 'Filter by customer id (cus_xxx).',
        },
        status: {
          type: 'string',
          description:
            'Filter by status: "active", "past_due", "unpaid", "canceled", "incomplete", "incomplete_expired", "trialing", "paused", or "all".',
        },
        price: {
          type: 'string',
          description: 'Filter by price id (price_xxx).',
        },
      },
    },
  },
  {
    name: TOOL.listInvoices,
    description:
      'List invoices, optionally filtered by customer or status. Backed by GET /v1/invoices.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'number',
          description: 'Number of results to return (1–100, default 10).',
        },
        starting_after: {
          type: 'string',
          description: 'Cursor for pagination — the id of the last invoice in the previous page.',
        },
        customer: {
          type: 'string',
          description: 'Filter by customer id (cus_xxx).',
        },
        status: {
          type: 'string',
          description: 'Filter by status: "draft", "open", "paid", "uncollectible", or "void".',
        },
        subscription: {
          type: 'string',
          description: 'Filter by subscription id (sub_xxx).',
        },
      },
    },
  },
  {
    name: TOOL.listCharges,
    description: 'List charges, optionally filtered by customer. Backed by GET /v1/charges.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'number',
          description: 'Number of results to return (1–100, default 10).',
        },
        starting_after: {
          type: 'string',
          description: 'Cursor for pagination — the id of the last charge in the previous page.',
        },
        customer: {
          type: 'string',
          description: 'Filter by customer id (cus_xxx).',
        },
        payment_intent: {
          type: 'string',
          description: 'Filter by payment intent id (pi_xxx).',
        },
      },
    },
  },
  {
    name: TOOL.listPaymentIntents,
    description:
      'List payment intents, optionally filtered by customer. Backed by GET /v1/payment_intents.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'number',
          description: 'Number of results to return (1–100, default 10).',
        },
        starting_after: {
          type: 'string',
          description:
            'Cursor for pagination — the id of the last payment intent in the previous page.',
        },
        customer: {
          type: 'string',
          description: 'Filter by customer id (cus_xxx).',
        },
      },
    },
  },
  {
    name: TOOL.getBalance,
    description:
      'Retrieve the current account balance (available, pending, connect_reserved). Backed by GET /v1/balance.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: TOOL.listEvents,
    description: 'List events (webhook delivery log / audit feed). Backed by GET /v1/events.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'number',
          description: 'Number of results to return (1–100, default 10).',
        },
        starting_after: {
          type: 'string',
          description: 'Cursor for pagination — the id of the last event in the previous page.',
        },
        type: {
          type: 'string',
          description:
            'Filter by event type (e.g. "charge.succeeded", "invoice.paid"). Supports wildcards like "charge.*".',
        },
      },
    },
  },
  {
    name: TOOL.listCoupons,
    description:
      'List coupons, each with `applies_to` (the products it is limited to, if any). Backed by GET /v1/coupons.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'number',
          description: 'Number of results to return (1–100, default 10).',
        },
        starting_after: {
          type: 'string',
          description: 'Cursor for pagination — the id of the last coupon in the previous page.',
        },
      },
    },
  },
  {
    name: TOOL.retrieveCoupon,
    description:
      'Retrieve a single coupon by id: its discount, duration, redemptions, `applies_to` (the products it is limited to, if any) and whether it is still valid. Backed by GET /v1/coupons/:id.',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'The coupon id.',
        },
      },
      required: ['id'],
    },
  },
  {
    name: TOOL.listPromotionCodes,
    description:
      'List promotion codes, optionally filtered by coupon, code or active status. Backed by GET /v1/promotion_codes.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'number',
          description: 'Number of results to return (1–100, default 10).',
        },
        starting_after: {
          type: 'string',
          description:
            'Cursor for pagination — the id of the last promotion code in the previous page.',
        },
        coupon: {
          type: 'string',
          description: 'Only the promotion codes of this coupon id.',
        },
        code: {
          type: 'string',
          description: 'Only the promotion code with this customer-facing code (e.g. "SUMMER20").',
        },
        active: {
          type: 'boolean',
          description: 'Filter by active status.',
        },
      },
    },
  },
  {
    name: TOOL.listWebhookEndpoints,
    description:
      'List webhook endpoints: their URL, enabled events and status. No signing secret is returned. Backed by GET /v1/webhook_endpoints.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'number',
          description: 'Number of results to return (1–100, default 10).',
        },
        starting_after: {
          type: 'string',
          description:
            'Cursor for pagination — the id of the last webhook endpoint in the previous page.',
        },
      },
    },
  },
];
