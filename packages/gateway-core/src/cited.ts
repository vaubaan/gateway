/**
 * A resource as a call names it (P852, option B): the type and the ref the call gives, nothing
 * the gateway found. The resource stage hands it to the record and to the "reach this resource"
 * request; no refusal carries it.
 */
export interface CitedResource {
  readonly type: string;
  readonly ref: string;
}
