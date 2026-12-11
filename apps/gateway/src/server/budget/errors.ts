/**
 * Errors of the budget module. None of them is a refusal: a refusal is data the
 * pipeline returns to the agent (`@vaubaan/gateway-core`'s `Refusal`); these are
 * thrown when an upstream invariant the pipeline guarantees does not hold, and the
 * transaction they interrupt rolls back.
 */
import { GatewayError } from '../logging/gateway-error.ts';

export class BudgetInvariantError extends GatewayError {
  override readonly code = 'budget.invariant';

  constructor(message: string) {
    super(message);
    this.name = 'BudgetInvariantError';
  }
}
