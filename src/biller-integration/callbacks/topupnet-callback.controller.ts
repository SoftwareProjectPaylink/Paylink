import {
    BadRequestException,
    Controller,
    Headers,
    HttpCode,
    Post,
    Req,
    UnauthorizedException,
} from '@nestjs/common';
import { CallbackHandling, TopupnetCallbackHandler } from './topupnet-callback.handler';

// Only the part of the request we need. Nest fills rawBody when main.ts
// uses { rawBody: true }. Defining it here avoids needing @types/express.
interface RequestWithRawBody {
    rawBody?: Buffer;
}

// The address TopUpNet calls. The adapter sends it to TopUpNet from the setting
// TOPUPNET_CALLBACK_URL (in Docker: http://app:3000/biller-callbacks/topupnet).
@Controller('biller-callbacks')
export class TopupnetCallbackController {
    constructor(private readonly handler: TopupnetCallbackHandler) {}

    @Post('topupnet')
    @HttpCode(200) // Nest answers 201 to a POST by default; the contract says 200
    async receive(
        @Req() req: RequestWithRawBody,
        @Headers('x-signature') signature: string | undefined,
    ): Promise<{ status: string }> {
        // rawBody is the original bytes (needs rawBody: true in main.ts).
        // The signature must be checked on this text, not on a re-created JSON.
        const rawBody = req.rawBody ? req.rawBody.toString('utf8') : '';

        const handling = await this.handler.handle(rawBody, signature);

        if (handling === CallbackHandling.INVALID_SIGNATURE) {
            throw new UnauthorizedException('Invalid signature');
        }
        if (handling === CallbackHandling.INVALID_BODY) {
            throw new BadRequestException('Invalid callback body');
        }
        // ACCEPTED and DUPLICATE both answer 200, so TopUpNet does not retry.
        return { status: handling };
    }
}
