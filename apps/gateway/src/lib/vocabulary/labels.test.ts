import { describe, expect, it } from 'vitest';

import { builtinLabelWord } from './labels';

describe('the display name of a built-in label', () => {
  it('reads "whole repository" for GitHub\'s "account", one repository per account', () => {
    expect(builtinLabelWord('account', 'github')).toBe('whole repository');
  });

  it('keeps its key everywhere else, and "open" on GitHub', () => {
    expect(builtinLabelWord('account', 'supabase')).toBe('account');
    expect(builtinLabelWord('open', 'github')).toBe('open');
  });
});
