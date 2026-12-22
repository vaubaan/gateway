/**
 * The exact parts of every sample of brevo's examples, in the order parts() gives them; `null`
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
  brevo__list_domains: [[['account', 'account', 'brevo.read-domains']]],
  brevo__describe_zones: [[['account', 'account', 'brevo.read-domains']]],
  brevo__send_email: [
    [
      ['sending-domain', 'mail.acme.com', 'brevo.send-from'],
      ['recipient', 'mail.acme.com:bob@acme.com', 'brevo.send-to'],
    ],
    [
      ['sending-domain', 'mail.acme.com', 'brevo.send-from'],
      ['recipient', 'mail.acme.com:ann@partner.example', 'brevo.send-to'],
    ],
    [
      ['sending-domain', 'staging.acme.com', 'brevo.send-from'],
      ['recipient', 'staging.acme.com:x@anyone.example', 'brevo.send-to'],
    ],
    null,
  ],
  brevo__send_batch_email: [
    [
      ['sending-domain', 'mail.acme.com', 'brevo.send-from'],
      ['recipient', 'mail.acme.com:bob@acme.com', 'brevo.send-to'],
      ['recipient', 'mail.acme.com:eve@acme.com', 'brevo.send-to'],
      ['sending-domain', 'mail.acme.com', 'brevo.send-batch'],
    ],
  ],
  brevo__get_email_events: [[['account', 'account', 'brevo.read-email-events']]],
  brevo__list_lists: [[['account', 'account', 'brevo.list-lists']]],
  brevo__get_list_contacts: [[['list', '12', 'brevo.read-lists']], null],
  brevo__create_contact: [
    [
      ['account', 'account', 'brevo.contact-write'],
      ['list', '12', 'brevo.list-member-write'],
    ],
    [['account', 'account', 'brevo.contact-write']],
  ],
  brevo__add_contacts_to_list: [[['list', '12', 'brevo.list-member-write']]],
  brevo__remove_contacts_from_list: [[['list', '12', 'brevo.list-member-write']]],
  brevo__list_campaigns: [[['account', 'account', 'brevo.list-campaigns']]],
  brevo__get_campaign: [[['list', '12', 'brevo.read-campaigns']]],
  brevo__create_campaign: [
    [
      ['list', '12', 'brevo.campaign-draft'],
      ['sending-domain', 'mail.acme.com', 'brevo.campaign-from'],
    ],
  ],
  brevo__send_campaign: [
    [
      ['list', '12', 'brevo.campaign-send'],
      ['sending-domain', 'mail.acme.com', 'brevo.campaign-from'],
    ],
    null,
  ],
  brevo__list_templates: [[['account', 'account', 'brevo.list-templates']]],
  brevo__get_template: [[['sending-domain', 'mail.acme.com', 'brevo.read-templates']], null],
  brevo__create_template: [[['sending-domain', 'mail.acme.com', 'brevo.template-write']]],
  brevo__update_template: [[['sending-domain', 'mail.acme.com', 'brevo.template-write']], null],
};
