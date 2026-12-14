import { VerificationLevel, WalletBlockedError } from './ports';

export type Change = 'verify' | 'block' | 'unblock';
export interface State {
  status: 'active' | 'blocked';
  verificationLevel: VerificationLevel;
}

// Preserve object identity on retries, so we don't duplicate audits or block intervals.
export function transition(state: State, action: Change): State {
  if (action === 'verify') {
    return state.verificationLevel === 'verified' ? state : { ...state, verificationLevel: 'verified' };
  }
  const status = action === 'block' ? 'blocked' : 'active';
  return state.status === status ? state : { ...state, status };
}

export function assertWalletActive(walletId: string, status: State['status']) {
  if (status === 'blocked') throw new WalletBlockedError(walletId);
}
