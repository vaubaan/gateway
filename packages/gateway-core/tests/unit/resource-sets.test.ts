/**
 * The name of a call's holdings in a refusal (risk model §4.7). Where a call's parts go is
 * `parts-gateway.test.ts`; the 5.x placement of slices (`candidateHoldings`) left at step 17a.
 */
import { describe, expect, it } from 'vitest';

import { holdingsLabel } from '../../src/risk-gateway.ts';

describe('holdingsLabel', () => {
  it('names one holding, two holdings and more', () => {
    expect(holdingsLabel([{ position: 2 }])).toBe('holding 2');
    expect(holdingsLabel([{ position: 1 }, { position: 2 }])).toBe('holdings 1 and 2');
    expect(holdingsLabel([{ position: 1 }, { position: 2 }, { position: 4 }])).toBe(
      'holdings 1, 2 and 4',
    );
  });
});
