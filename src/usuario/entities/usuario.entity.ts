import { Column, Entity, OneToMany, PrimaryGeneratedColumn, type Relation } from "typeorm";
import { UsuarioRol } from "../../usuario_rol/entities/usuario_rol.entity.js";

@Entity()
export class Usuario {
    @PrimaryGeneratedColumn()
    idUsuario: number;

    @Column({length: 16})
    username: string;

    @Column({unique: true})
    email: string;

    @Column({length: 255, nullable: false, select: false})
    password: string;

    @Column({default: 0})
    intentosFallidos: number;

    @Column({type: "timestamptz", nullable: true})
    bloqueadoHasta: Date | null;

    @Column({default: false})
    debeCambiarPassword: boolean;

    @OneToMany(() => UsuarioRol, (usuarioRol) => usuarioRol.usuario)
    roles: Relation<UsuarioRol[]>
}
