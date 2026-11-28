import { Controller, Get, Post, Body, Patch, Param, Delete, ParseIntPipe } from '@nestjs/common';
import { UsuarioService } from './usuario.service.js';
import { CreateUsuarioDto } from './dto/create-usuario.dto.js';
import { UpdateUsuarioDto } from './dto/update-usuario.dto.js';
import { Auth } from '../auth/decorators/auth.decorator.js';
import { TipoRol } from '../rol/entities/rol.entity.js';
import { randomBytes } from 'crypto';
import bcrypt from "bcryptjs";

@Controller('usuario')
export class UsuarioController {
  constructor(private readonly usuarioService: UsuarioService) { }

  @Post()
  create(@Body() createUsuarioDto: CreateUsuarioDto) {
    return this.usuarioService.create(createUsuarioDto);
  }

  @Get()
  findAll() {
    return this.usuarioService.findAll();
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.usuarioService.findOne(+id);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() updateUsuarioDto: UpdateUsuarioDto) {
    return this.usuarioService.update(+id, updateUsuarioDto);
  }

  @Patch("reset-password/:id")
  @Auth([TipoRol.ADMIN])
  async resetPassword(@Param("id", ParseIntPipe) id: number) {
    const passwordTemporal = /*"0000"*/ randomBytes(6).toString("base64url");
    const hash = await bcrypt.hash(passwordTemporal, 10);
    await this.usuarioService.updatePassword(id, hash, true);
    return { mensaje: `Contraseña restablecida a ${passwordTemporal}. El usuario debera cambiarla al iniciar sesion.` };
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.usuarioService.remove(+id);
  }
}
