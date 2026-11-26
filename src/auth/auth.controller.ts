import { Body, Controller, Get, Post, Request, UseGuards } from '@nestjs/common';
import { UsuarioService } from '../usuario/usuario.service.js';
import { AuthService } from './auth.service.js';
import { LoginDto } from './dto/login.dto.js';
import { CreateUsuarioDto } from '../usuario/dto/create-usuario.dto.js';
import { AuthGuard } from './guards/auth.guard.js';
import { ApiBearerAuth } from '@nestjs/swagger';
import { Roles } from './decorators/roles.decorator.js';
import { TipoRol } from '../rol/entities/rol.entity.js';
import { RolesGuard } from './guards/roles.guard.js';
import { Auth } from './decorators/auth.decorator.js';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';

@UseGuards(ThrottlerGuard)
@Throttle({default: {limit: 8, ttl: 60000}})
@Controller('auth')
export class AuthController {

    constructor(
        private readonly authService: AuthService
    ){}

    @Throttle({default: {limit: 5, ttl: 60000}})
    @Post("login")
    login(@Body() loginDto: LoginDto ) {
        return this.authService.login(loginDto);
    }

    @Post("register")
    register(@Body() registerDto: CreateUsuarioDto){
        return this.authService.register(registerDto);
    }

    @Get("prueba")
    @Auth([TipoRol.ADMIN])
    prueba(@Request() req: any ){
        return req.user
    }
}
