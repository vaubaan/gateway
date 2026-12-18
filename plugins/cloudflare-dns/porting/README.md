# Porting notes of the `cloudflare-dns` plugin (SDK 6)

Read by the lot that removes 5.x, never by a gateway
([porting guide](../../../docs/handbook/plugin-sdk-6-porting.md)).

- `action-ids.yaml`: each 5.x risk id that is no SDK 6 action id any more, and what takes its
  place, or `tombe`.
- Root: constant ref (`account`), the real id when 5.x is removed. The real id is the account id when every zone of the token belongs to one account; a constant, with its reason in the handbook, when the token reaches several. Until
  then 5.x's level check (`level-proof.ts`, run by `definePlugin`) would read a root whose ref is
  the service's id as a child resource of the slices that name it, and it still guards the
  gateway's decisions (lot 7, 2026-12-18).
