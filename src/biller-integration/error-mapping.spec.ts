import { mapElectrocoError, mapAquacoError, mapTopupnetError } from './error-mapping';

// Inputs that none of the three billers has in its table.
// Every mapping function must answer UNKNOWN_BILLER_ERROR for them and must never throw.
// ('E100' is a real AquaCo code ("unknown operation") that we deliberately do not map.)
const UNKNOWN_INPUTS: (string | undefined)[] = ['E100', 'SOMETHING_NEW', '', undefined];

describe('mapElectrocoError()', () => {
    it('maps METER_NOT_FOUND to ACCOUNT_NOT_FOUND', () => {
        const mappedError = mapElectrocoError('METER_NOT_FOUND');
        expect(mappedError.reasonCode).toBe('ACCOUNT_NOT_FOUND');
    });

    it('maps INVALID_AMOUNT to INVALID_AMOUNT', () => {
        const mappedError = mapElectrocoError('INVALID_AMOUNT');
        expect(mappedError.reasonCode).toBe('INVALID_AMOUNT');
    });

    it('maps INVALID_REQUEST to INVALID_REQUEST', () => {
        const mappedError = mapElectrocoError('INVALID_REQUEST');
        expect(mappedError.reasonCode).toBe('INVALID_REQUEST');
    });

    it('always gives a message for a known code', () => {
        const mappedError = mapElectrocoError('METER_NOT_FOUND');
        expect(mappedError.reasonMessage.length).toBeGreaterThan(0);
    });

    it('gives UNKNOWN_BILLER_ERROR, with a message, for unknown input', () => {
        for (const input of UNKNOWN_INPUTS) {
            const mappedError = mapElectrocoError(input);
            expect(mappedError.reasonCode).toBe('UNKNOWN_BILLER_ERROR');
            expect(mappedError.reasonMessage.length).toBeGreaterThan(0);
        }
    });

    it('does not understand the codes of another biller', () => {
        // E101 belongs to AquaCo, so ElectroCo's table does not know it.
        expect(mapElectrocoError('E101').reasonCode).toBe('UNKNOWN_BILLER_ERROR');
    });
});

describe('mapAquacoError()', () => {
    it('maps E101 to ACCOUNT_NOT_FOUND', () => {
        const mappedError = mapAquacoError('E101');
        expect(mappedError.reasonCode).toBe('ACCOUNT_NOT_FOUND');
    });

    it('maps E102 to INVALID_AMOUNT', () => {
        const mappedError = mapAquacoError('E102');
        expect(mappedError.reasonCode).toBe('INVALID_AMOUNT');
    });

    it('maps E103 to BILLER_UNAVAILABLE', () => {
        const mappedError = mapAquacoError('E103');
        expect(mappedError.reasonCode).toBe('BILLER_UNAVAILABLE');
    });

    it('maps E104 to INVALID_REQUEST', () => {
        const mappedError = mapAquacoError('E104');
        expect(mappedError.reasonCode).toBe('INVALID_REQUEST');
    });

    it('always gives a message for a known code', () => {
        const mappedError = mapAquacoError('E103');
        expect(mappedError.reasonMessage.length).toBeGreaterThan(0);
    });

    it('gives UNKNOWN_BILLER_ERROR, with a message, for unknown input', () => {
        for (const input of UNKNOWN_INPUTS) {
            const mappedError = mapAquacoError(input);
            expect(mappedError.reasonCode).toBe('UNKNOWN_BILLER_ERROR');
            expect(mappedError.reasonMessage.length).toBeGreaterThan(0);
        }
    });

    it('does not understand the codes of another biller', () => {
        // METER_NOT_FOUND belongs to ElectroCo, so AquaCo's table does not know it.
        expect(mapAquacoError('METER_NOT_FOUND').reasonCode).toBe('UNKNOWN_BILLER_ERROR');
    });
});

describe('mapTopupnetError()', () => {
    it('maps INVALID_PHONE to ACCOUNT_NOT_FOUND', () => {
        const mappedError = mapTopupnetError('INVALID_PHONE');
        expect(mappedError.reasonCode).toBe('ACCOUNT_NOT_FOUND');
    });

    it('maps REFUSED to REFUSED_BY_BILLER', () => {
        const mappedError = mapTopupnetError('REFUSED');
        expect(mappedError.reasonCode).toBe('REFUSED_BY_BILLER');
    });

    it('maps INVALID_REQUEST to INVALID_REQUEST', () => {
        const mappedError = mapTopupnetError('INVALID_REQUEST');
        expect(mappedError.reasonCode).toBe('INVALID_REQUEST');
    });

    it('always gives a message for a known code', () => {
        const mappedError = mapTopupnetError('REFUSED');
        expect(mappedError.reasonMessage.length).toBeGreaterThan(0);
    });

    it('gives UNKNOWN_BILLER_ERROR, with a message, for unknown input', () => {
        for (const input of UNKNOWN_INPUTS) {
            const mappedError = mapTopupnetError(input);
            expect(mappedError.reasonCode).toBe('UNKNOWN_BILLER_ERROR');
            expect(mappedError.reasonMessage.length).toBeGreaterThan(0);
        }
    });

    it('does not understand the codes of another biller', () => {
        // E101 belongs to AquaCo, so TopUpNet's table does not know it.
        expect(mapTopupnetError('E101').reasonCode).toBe('UNKNOWN_BILLER_ERROR');
    });
});