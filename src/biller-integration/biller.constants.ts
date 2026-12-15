// The official names of the three billers.
// The rest of the system (catalog, payments, the factory) uses these instead of retyping the words.
// "as const" tells TypeScript the values are exactly these words, not just any text,
// so a typo such as 'ELECTRCO' is caught when the code is compiled.
export const BILLER_CODES = {
    ELECTROCO: 'ELECTROCO',
    AQUACO: 'AQUACO',
    TOPUPNET: 'TOPUPNET',
} as const;
