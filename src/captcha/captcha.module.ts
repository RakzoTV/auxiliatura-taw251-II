import { Module } from '@nestjs/common';
import { CaptchaService } from './captcha.service.js';
import { CaptchaGuard } from './captcha.guard.js';

@Module({
    providers: [CaptchaService, CaptchaGuard],
    exports: [CaptchaService, CaptchaGuard]
})
export class CaptchaModule {}
