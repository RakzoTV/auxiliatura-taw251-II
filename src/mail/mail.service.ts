import { Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';


@Injectable()
export class MailService {
    private readonly logger = new Logger(MailService.name)
    private readonly apiUrl = "https://api.brevo.com/v3/smtp/email"

    constructor(private readonly config: ConfigService) { }

    async sendRecoveryCode(email: string, username: string, codigo: string) {

        const response = await fetch(this.apiUrl, {
            method: "POST",
            headers: {
                "api-key": this.config.getOrThrow<string>("BREVO_API_KEY"),
                "Content-Type": "application/json",
                accept: "application/json"
            },
            body: JSON.stringify({
                sender: {
                    name: this.config.get<string>("BREVO_FROM_NAME") ?? "HOTEL AUX",
                    email: this.config.getOrThrow<string>("BREVO_FROM_MAIL")
                },
                to: [{ email: email, name: username }],
                subject: "Codigo para restablecer tu contraseña",
                htmlContent: `
            <p>Hola <b>${username}</b></p>
            <p>tu codigo para restablecer tu contraseña es: </p>
            <h1 style="letter-spacing: 6px;">${codigo}</h1>
            <p>Expira en 5 minutos. Si no lo solicitaste, ignora este correo.</p>
            `
            })
        })
        if(!response.ok){
            this.logger.error(`Brevo respondio ${response.status}: ${await response.text()}`)
            throw new InternalServerErrorException("no se pudo enviar el correo")
        }
    }
}
