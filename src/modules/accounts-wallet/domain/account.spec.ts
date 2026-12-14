import { transition, assertWalletActive } from './account';
import { WalletBlockedError } from './ports';

describe('account rules', () => {
  const basic = { verificationLevel: 'basic', status: 'active' } as const;

  it('upgrades once without clearing a block', () => {
    const blocked = transition(basic, 'block');
    expect(blocked.status).toBe('blocked');
    const upgraded = transition(blocked, 'verify');
    expect(upgraded).toEqual({ status: 'blocked', verificationLevel: 'verified' });
    expect(transition(upgraded, 'verify')).toBe(upgraded);
    expect(transition(upgraded, 'block')).toBe(upgraded);
    expect(transition(upgraded, 'unblock')).toEqual({ ...basic, verificationLevel: 'verified' });
    expect(transition(basic, 'unblock')).toBe(basic);
  });

  it('rejects movement on blocked wallets with the public domain error', () => {
    expect(() => assertWalletActive('w', 'blocked')).toThrow(WalletBlockedError);
    expect(() => assertWalletActive('w', 'active')).not.toThrow();
  });
});
