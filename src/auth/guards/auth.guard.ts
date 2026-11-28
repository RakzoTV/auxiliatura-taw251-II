import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Request } from "express";
import { jwtConstants } from '../constants/jwtConstants.js';
import { Reflector } from '@nestjs/core';
import { PEMITIR_PASSWORD_TEMPORAL_KEY } from '../decorators/permitir-password-temporal.decorator.js';

@Injectable()
export class AuthGuard implements CanActivate {

  constructor(
    private readonly jwtService: JwtService,
    private reflector: Reflector
  ){}

  async canActivate(
    context: ExecutionContext,
  ): Promise<boolean> {

    const request = context.switchToHttp().getRequest();
    const token = this.extractTokenFromHeader(request);

    if(!token){
      throw new UnauthorizedException();
    }

    try{
      const payload = await this.jwtService.verifyAsync(token, {
        secret: jwtConstants.secret
      })
      request.user = payload;
    }
    catch(error){
      throw new UnauthorizedException();
    }

    const permitido = this.reflector.getAllAndOverride<boolean>(PEMITIR_PASSWORD_TEMPORAL_KEY, [
      context.getHandler(),
      context.getClass()
    ])
    if(request.user.debeCambiarPassword && !permitido){
      throw new ForbiddenException("Debes actualizar tu contraseña antes de continuar")
    }

    return true;
  }

  private extractTokenFromHeader(request: Request){
    const [type, token] = request.headers.authorization?.split(" ") ?? [];
    return type === "Bearer" ? token : undefined
  }
}
