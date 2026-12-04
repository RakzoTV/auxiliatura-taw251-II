import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { UsuarioModule } from '../usuario/usuario.module.js';
import { JwtModule } from '@nestjs/jwt';
import { jwtConstants } from './constants/jwtConstants.js';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PasswordReset } from './entities/password-reset.entity.js';
import { MailModule } from '../mail/mail.module.js';
import { CaptchaModule } from '../captcha/captcha.module.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([PasswordReset]),
    UsuarioModule,
    MailModule,
    CaptchaModule,
    JwtModule.register({
      global: true,
      secret: jwtConstants.secret,
      signOptions: { expiresIn: "1h" }
    })
  ],
  controllers: [AuthController],
  providers: [AuthService]
})
export class AuthModule {}
