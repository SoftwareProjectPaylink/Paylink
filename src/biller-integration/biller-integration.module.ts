import type { Pool } from 'pg';
import { PG_POOL } from '../common/db/db.tokens';
import { Module } from '@nestjs/common';
import { BILLER_CONFIG, loadBillerConfig, BillerConfig } from './biller.config';
import { createBillerGateway } from './biller-gateway.factory';
import { BILLER_GATEWAY } from './ports/biller-gateway.port';

// The biller gateway for the rest of the app. The callback endpoint is in
// BillerCallbacksModule (see there for why it is separate).
@Module({
    providers: [
        { provide: BILLER_CONFIG, useFactory: loadBillerConfig },
        {
            provide: BILLER_GATEWAY,
            useFactory: (config: BillerConfig, db?: Pool) => createBillerGateway(config, db && (async () => {
                const { rows } = await db.query("SELECT value FROM app_settings WHERE key='biller_timeout_seconds'");
                return Number(rows[0]?.value);
            })),
            inject: [BILLER_CONFIG, { token: PG_POOL, optional: true }],
        },
    ],
    // BILLER_GATEWAY is what M2's payment module injects. It is already wrapped in
    // TimeoutBillerGateway (see createBillerGateway), so callers never handle timeouts themselves.
    exports: [BILLER_GATEWAY, BILLER_CONFIG],
})
export class BillerIntegrationModule { }
