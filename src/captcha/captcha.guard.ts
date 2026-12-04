import { BadRequestException, CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Request} from "express"
import { CaptchaService } from './captcha.service.js';

@Injectable()
export class CaptchaGuard implements CanActivate {

  constructor(
    private readonly captchaService: CaptchaService
  ){}

  async canActivate(
    context: ExecutionContext,
  ): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const token = request.headers['cf-turnstile-response'] as string | undefined;

    if(!token){
      throw new BadRequestException("Falta el token del captcha");
    }

    await this.captchaService.verify(token, request.ip)

    return true;
  }
}
