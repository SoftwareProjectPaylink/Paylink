// Each biller reports errors in its own words (ElectroCo: METER_NOT_FOUND, AquaCo: E101,
// TopUpNet: INVALID_PHONE). The adapters translate them into ONE common set of reason codes,
// so the payments module never has to know the billers' own codes.

// The common reason codes. Each value is the same word as its name.
export const BILLER_REASON_CODES = {
    ACCOUNT_NOT_FOUND: 'ACCOUNT_NOT_FOUND',       // the meter, account or phone does not exist
    INVALID_AMOUNT: 'INVALID_AMOUNT',             // the biller refuses the amount
    BILLER_UNAVAILABLE: 'BILLER_UNAVAILABLE',     // the biller is suspended or cannot serve us
    INVALID_REQUEST: 'INVALID_REQUEST',           // we sent a request the biller considers malformed
    REFUSED_BY_BILLER: 'REFUSED_BY_BILLER',       // the biller refused without saying why
    UNKNOWN_BILLER_ERROR: 'UNKNOWN_BILLER_ERROR', // a code we do not recognise
} as const;

// "One of the words above" as a type (ACCOUNT_NOT_FOUND | INVALID_AMOUNT | ...).
export type BillerReasonCode = (typeof BILLER_REASON_CODES)[keyof typeof BILLER_REASON_CODES];

// A short English sentence for each reason code (shown to support staff).
const REASON_MESSAGES: Record<BillerReasonCode, string> = {
    ACCOUNT_NOT_FOUND: 'The meter, account or phone number does not exist.',
    INVALID_AMOUNT: 'The biller refused the amount.',
    BILLER_UNAVAILABLE: 'The biller is suspended or cannot serve us right now.',
    INVALID_REQUEST: 'We sent a request that the biller considers malformed.',
    REFUSED_BY_BILLER: 'The biller refused the payment without giving a reason.',
    UNKNOWN_BILLER_ERROR: 'The biller returned an error code we do not recognise.',
};

// What every mapping function returns.
export interface MappedBillerError {
    reasonCode: BillerReasonCode;
    reasonMessage: string;
}

// One lookup table per biller: the biller's own code -> our common code.
// A Map is used because reading a missing key simply gives undefined.
const ELECTROCO_ERRORS = new Map<string, BillerReasonCode>([
    ['METER_NOT_FOUND', BILLER_REASON_CODES.ACCOUNT_NOT_FOUND],
    ['INVALID_AMOUNT', BILLER_REASON_CODES.INVALID_AMOUNT],
    ['INVALID_REQUEST', BILLER_REASON_CODES.INVALID_REQUEST],
]);

const AQUACO_ERRORS = new Map<string, BillerReasonCode>([
    ['E101', BILLER_REASON_CODES.ACCOUNT_NOT_FOUND],
    ['E102', BILLER_REASON_CODES.INVALID_AMOUNT],
    ['E103', BILLER_REASON_CODES.BILLER_UNAVAILABLE],
    ['E104', BILLER_REASON_CODES.INVALID_REQUEST],
]);

const TOPUPNET_ERRORS = new Map<string, BillerReasonCode>([
    ['INVALID_PHONE', BILLER_REASON_CODES.ACCOUNT_NOT_FOUND],
    ['REFUSED', BILLER_REASON_CODES.REFUSED_BY_BILLER],
    ['INVALID_REQUEST', BILLER_REASON_CODES.INVALID_REQUEST],
]);

// The shared work: look the code up in a biller's table.
// A missing code (undefined) or an unknown code never throws; it gives UNKNOWN_BILLER_ERROR,
// because a biller can send something new at any time.
function toMappedError(table: Map<string, BillerReasonCode>, billerCode?: string): MappedBillerError {
    const found = billerCode === undefined ? undefined : table.get(billerCode);
    const reasonCode = found ?? BILLER_REASON_CODES.UNKNOWN_BILLER_ERROR;   // ?? = use the right side if the left is undefined
    return { reasonCode, reasonMessage: REASON_MESSAGES[reasonCode] };
}

// The three public functions, one per biller (the adapters call these).
export function mapElectrocoError(billerCode?: string): MappedBillerError {
    return toMappedError(ELECTROCO_ERRORS, billerCode);
}

export function mapAquacoError(billerCode?: string): MappedBillerError {
    return toMappedError(AQUACO_ERRORS, billerCode);
}

export function mapTopupnetError(billerCode?: string): MappedBillerError {
    return toMappedError(TOPUPNET_ERRORS, billerCode);
}