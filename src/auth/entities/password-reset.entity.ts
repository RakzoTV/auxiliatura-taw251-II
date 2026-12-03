import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from "typeorm";
import { Usuario } from "../../usuario/entities/usuario.entity.js";

@Entity()
export class PasswordReset {
    @PrimaryGeneratedColumn()
    idPasswordReset: number;

    @Column()
    idUsuario: number;

    @Column()
    codigoHash: string;

    @Column({type: "timestamptz"})
    expiraEn: Date;

    @Column({default: 0})
    intentos: number;

    @Column({default: false})
    usado: boolean;

    @CreateDateColumn()
    creadoEn: Date;

    @ManyToOne(() => Usuario, {onDelete: "CASCADE"})
    @JoinColumn({name: "idUsuario", referencedColumnName: "idUsuario"})
    usuario: Relation<Usuario>
}