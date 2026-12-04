import { ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

interface TurnstileResponse {
    success: boolean;
    'error-codes': string[],
    hostname?: string,
    action?: string
}

@Injectable()
export class CaptchaService {
    private readonly verifyURL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

    constructor(
        private readonly config: ConfigService
    ){}

    async verify(token: string, ip?: string): Promise<void>{
        const body = new URLSearchParams({
            secret: this.config.getOrThrow<string>("TURNSTILE_SECRET_KEY"),
            response: token,
        });
        if(ip) body.append("remoteip", ip);

        const response = await fetch(this.verifyURL, {method: "POST", body});
        const data = (await response.json()) as TurnstileResponse;

        if(!data.success){
            throw new ForbiddenException({
                mensaje: "Captcha Invalido",
                errores: data['error-codes'],
            })
        }
    }
}
