import { BadRequestException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { UsuarioService } from '../usuario/usuario.service.js';
import { LoginDto } from './dto/login.dto.js';
import { CreateUsuarioDto } from '../usuario/dto/create-usuario.dto.js';
import * as bcrypt from "bcryptjs"
import { JwtService } from '@nestjs/jwt';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { Usuario } from '../usuario/entities/usuario.entity.js';
import { MailService } from '../mail/mail.service.js';
import { Repository } from 'typeorm';
import { PasswordReset } from './entities/password-reset.entity.js';
import { InjectRepository } from '@nestjs/typeorm';
import { ForgotPasswordDto } from './dto/forgot-password.dto.js';
import { randomInt } from 'crypto';
import { VerifyCodeDto } from './dto/verify-code.dto.js';
import { ResetPasswordDto } from './dto/reset-password.dto.js';

const MINUTOS_EXPIRACION = 5 * 60000;
const MAX_INTENTOS = 3;

@Injectable()
export class AuthService {

    constructor(

        @InjectRepository(PasswordReset)
        private readonly passwordResetRepo: Repository<PasswordReset>,

        private readonly usuarioService: UsuarioService,
        private readonly mailService: MailService,
        private readonly jwtService: JwtService
    ) { }

    async login(loginDto: LoginDto) {
        const MAX_INTENTOS = 3;
        const MIN_BLOQUEO = 10 * 60000 // 10 minutos en milisegundos

        const usuario = await this.usuarioService.findOneByEmailWithRoles(loginDto.email)
        if (!usuario) {
            throw new UnauthorizedException("El email no esta registrado")
        }

        if (usuario.bloqueadoHasta && usuario.bloqueadoHasta > new Date()) {
            const minutos = Math.ceil((usuario.bloqueadoHasta.getTime() - Date.now()) / 60000)
            throw new UnauthorizedException(`Cuenta bloqueada temporalmente. Intente nuevamente en ${minutos} minutos`)
        }

        const contraseñaValida = await bcrypt.compare(loginDto.password, usuario.password)
        if (!contraseñaValida) {
            const intentos = usuario.intentosFallidos + 1

            if (intentos >= MAX_INTENTOS) {
                const bloqueadoHasta = new Date(Date.now() + MIN_BLOQUEO)
                await this.usuarioService.updateTries(usuario.idUsuario, 0, bloqueadoHasta)
                throw new UnauthorizedException(
                    `Superaste los ${MAX_INTENTOS} intentos permitidos. Cuenta bloqueda temporalmete por ${MIN_BLOQUEO / 60000} minutos`
                )
            }

            await this.usuarioService.updateTries(usuario.idUsuario, intentos, null)
            throw new UnauthorizedException(
                `Constraseña Incorrecta. Te quedean ${MAX_INTENTOS - intentos} intentos`
            )
        }

        if (usuario.intentosFallidos > 0 || usuario.bloqueadoHasta) {
            await this.usuarioService.updateTries(usuario?.idUsuario, 0, null)
        }

        return {
            mensaje: "Login exitoso",
            ...(await this.tokenGenerator(usuario))
        }
    }

    async register(registerDto: CreateUsuarioDto) {
        const usuario = await this.usuarioService.findOneByEmail(registerDto.email)
        if (usuario) {
            throw new BadRequestException("El email ya esta registrado")
        }

        const constraseñaHash = await bcrypt.hash(registerDto.password, 10)

        const newUsuario = await this.usuarioService.createLogin({
            ...registerDto,
            password: constraseñaHash
        })

        return {
            mensaje: "Usuario registrado correctamente",
            usuario: newUsuario
        }
    }

    async changePassword(idUsuario: number, email: string, changePasswordDto: ChangePasswordDto) {
        const usuario = await this.usuarioService.findOneWithPassword(idUsuario)
        if (!usuario || !(await bcrypt.compare(changePasswordDto.passwordActual, usuario.password))) {
            throw new BadRequestException("La constraseña actual es incorrecta")
        }
        if (changePasswordDto.passwordActual === changePasswordDto.newPassword) {
            throw new BadRequestException("La constraseña nueva no puede ser igual a la actual")
        }

        await this.usuarioService
            .updatePassword(idUsuario,
                await bcrypt.hash(changePasswordDto.newPassword, 10),
                false)

        const usuarioActualizado = await this.usuarioService.findOneByEmailWithRoles(email)
        if (!usuarioActualizado) {
            throw new BadRequestException("Error al actualizar la contraseña. Usuario no encontrado")
        }

        return {
            mensaje: "Contraseña cambiada correctamente",
            ...(await this.tokenGenerator(usuarioActualizado))
        }
    }

    async sendRecoveryCode(forgotPasswordDto: ForgotPasswordDto) {
        const usuario = await this.usuarioService.findOneByEmail(forgotPasswordDto.email)
        if (!usuario) {
            throw new NotFoundException("Si el email esta registrado se enviara un codigo")
        }

        await this.passwordResetRepo.update(
            { idUsuario: usuario.idUsuario, usado: false },
            { usado: true }
        )

        const codigo = randomInt(0, 1000000).toString().padStart(6, "0")

        const passwordReset = this.passwordResetRepo.create({
            idUsuario: usuario.idUsuario,
            codigoHash: await bcrypt.hash(codigo, 10),
            expiraEn: new Date(Date.now() + MINUTOS_EXPIRACION)
        })

        await this.passwordResetRepo.save(passwordReset)
        await this.mailService.sendRecoveryCode(usuario.email, usuario.username, codigo)
        return {
            mensaje: "Si el email esta registrado se enviara un codigo de recuperacion"
        }
    }

    async resetPassword(resetPasswordDto: ResetPasswordDto) {
        const { usuario, verify } = await this.validateCode(resetPasswordDto.email, resetPasswordDto.codigo)

        await this.usuarioService.updatePasswordFromEmail(usuario.idUsuario,
            await bcrypt.hash(resetPasswordDto.newPassword, 10)
        )

        verify.usado = true
        await this.passwordResetRepo.save(verify)

        return {
            mensaje: "Contraseña restablecida correctamente"
        }
    }

    async verifyCode(verifyCodeDto: VerifyCodeDto) {
        await this.validateCode(verifyCodeDto.email, verifyCodeDto.codigo)
        return {
            mensaje: "Codigo verificado correctamente"
        }
    }

    private async validateCode(email: string, codigo: string) {
        const usuario = await this.usuarioService.findOneByEmail(email)
        if (!usuario) {
            throw new BadRequestException("Codigo Invalido o Expirado")
        }

        const verify = await this.passwordResetRepo.findOne({
            where: {
                idUsuario: usuario.idUsuario,
                usado: false
            },
            order: { creadoEn: "DESC" }
        })

        if (!verify || verify.expiraEn < new Date()) {
            throw new BadRequestException("Codigo Invalido o Expirado")
        }

        if (verify.intentos >= MAX_INTENTOS) {
            throw new BadRequestException("Demasiados intentos. Solicite un nuevo codigo")
        }

        const codigoValido = await bcrypt.compare(codigo, verify.codigoHash)
        if (!codigoValido) {
            verify.intentos++;
            await this.passwordResetRepo.save(verify);
            throw new BadRequestException("Codigo Invalido o Expirado")
        }

        return { usuario, verify }
    }

    private async tokenGenerator(usuario: Usuario) {
        const payload = {
            idUsuario: usuario.idUsuario,
            usuario: usuario.username,
            email: usuario.email,
            roles: usuario.roles.map((rol) => rol.rol.nombreRol),
            debeCambiarPassword: usuario.debeCambiarPassword
        }

        const token = await this.jwtService.signAsync(payload)

        return {
            token: token,
            usuario: usuario.username,
            email: usuario.email,
            roles: usuario.roles.map((rol) => rol.rol.nombreRol),
            debeCambiarPassword: usuario.debeCambiarPassword
        }
    }
}
