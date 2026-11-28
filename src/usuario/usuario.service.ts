import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { CreateUsuarioDto } from './dto/create-usuario.dto.js';
import { UpdateUsuarioDto } from './dto/update-usuario.dto.js';
import { Repository } from 'typeorm';
import { Usuario } from './entities/usuario.entity.js';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from "bcryptjs"

@Injectable()
export class UsuarioService {

  constructor(
    @InjectRepository(Usuario)
    private readonly usuarioRepository: Repository<Usuario>
  ){}

  async create(createUsuarioDto: CreateUsuarioDto) {

    const existeUsuario = await this.findOneByEmail(createUsuarioDto.email)
    if(existeUsuario){
      throw new BadRequestException("El email ya esta registrado")
    }

    const constraseñaHash = await bcrypt.hash(createUsuarioDto.password, 10)

    const usuario = this.usuarioRepository.create({
      ...createUsuarioDto,
      password: constraseñaHash
    });
    return await this.usuarioRepository.save(usuario);
  }

  async createLogin(createUsuarioDto: CreateUsuarioDto) {
    const usuario = this.usuarioRepository.create(createUsuarioDto);
    return await this.usuarioRepository.save(usuario);
  }

  async findOneByEmail(email: string) : Promise<Usuario | null> {
    return await this.usuarioRepository.findOneBy({email})
    // por atras el findOneBy hace un Select * from usuario where email = email
  }

  async findOneByEmailWithRoles(email: string){
    return await this.usuarioRepository.findOne({
      where: {email},
      relations: {roles: {rol: true}},
      select: {
        email: true,
        idUsuario: true,
        password: true,
        username: true,
        intentosFallidos: true,
        bloqueadoHasta: true,
        debeCambiarPassword: true,
        roles: {
          idUsuarioRol: true,
          rol: {
            idRol: true,
            nombreRol: true
          }
        }
      }
    })
  }

  async findOneWithPassword(idUsuario: number){
    return await this.usuarioRepository.findOne({
      where: {idUsuario},
      select: { idUsuario: true, password: true }
    })
  }


  async findAll() {
    const usuarios = await this.usuarioRepository.find({
      relations: {roles: {rol: true}}
    });

    return usuarios.map(
      ({roles, ...u}) => ({
        ...u,
        roles: roles.map((rol) => rol.rol.nombreRol)
      })
    )
  }

  findOne(id: number) {
    return `This action returns a #${id} usuario`;
  }

  update(id: number, updateUsuarioDto: UpdateUsuarioDto) {
    return `This action updates a #${id} usuario`;
  }

  async updateTries(idUsuario: number, intentos: number, bloqueadoHasta: Date | null){
    await this.usuarioRepository.update(idUsuario, {
      intentosFallidos: intentos,
      bloqueadoHasta: bloqueadoHasta
    })
  }

  async updatePasswordFromEmail(idUsuario: number, passwordHash: string){
    await this.usuarioRepository.update(idUsuario, {
      password: passwordHash
    })
  }

  async updatePassword(idUsuario: number, passwordHash: string, debeCambiarPassword: boolean){
    const result = await this.usuarioRepository.update(idUsuario, {
      password: passwordHash,
      debeCambiarPassword,
      intentosFallidos: 0,
      bloqueadoHasta: null
    })

    if(result.affected === 0){
      throw new NotFoundException("El usuario no existe")
    }
  }

  remove(id: number) {
    return `This action removes a #${id} usuario`;
  }
}
