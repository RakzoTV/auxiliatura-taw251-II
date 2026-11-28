import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from "nodemailer";

@Injectable()
export class MailService {
    private transporter: nodemailer.Transporter;

    constructor(private readonly config: ConfigService) {
        this.transporter = nodemailer.createTransport({
            host: this.config.get<string>("MAIL_HOST"),
            port: Number(this.config.get("MAIL_PORT")),
            secure: Number(this.config.get("MAIL_PORT")) === 465,
            auth: {
                user: this.config.get<string>("MAIL_USER"),
                pass: this.config.get<string>("MAIL_PASS")
            }
        })
    }

    async sendRecoveryCode(email: string, username: string, codigo: string) {
        await this.transporter.sendMail({
            from: this.config.get<string>("MAIL_FROM"),
            to: email,
            subject: "Codigo para restablecer tu contraseña",
            html: `
            <p>Hola <b>${username}</b></p>
            <p>tu codigo para restablecer tu contraseña es: </p>
            <h1 style="letter-spacing: 6px;">${codigo}</h1>
            <p>Expira en 5 minutos. Si no lo solicitaste, ignora este correo.</p>
            `
        })
    }
}
