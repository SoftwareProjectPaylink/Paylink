// Builds the AbortSignal passed to fetch().
// fetch must stop when EITHER happens:
//  - the adapter's own timeout expires, or
//  - the caller cancels (TimeoutBillerGateway aborts request.signal when ITS timeout fires).
// Without the second part, the HTTP call keeps running after the wrapper has given up.
export function requestSignal(timeoutMs: number, callerSignal?: AbortSignal): AbortSignal {
    const timeout = AbortSignal.timeout(timeoutMs);
    return callerSignal ? AbortSignal.any([timeout, callerSignal]) : timeout;
}
