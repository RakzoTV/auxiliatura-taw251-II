import { Module } from '@nestjs/common';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { HabitacionModule } from './habitacion/habitacion.module.js';
import { ReservaModule } from './reserva/reserva.module.js';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { DatabaseModule } from './database/database.module.js';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DetalleHabitacionModule } from './detalle_habitacion/detalle_habitacion.module.js';
import { ProductoModule } from './producto/producto.module.js';
import { CategoriaModule } from './categoria/categoria.module.js';
import { PedidoModule } from './pedido/pedido.module.js';
import { DetallePedidoModule } from './detalle_pedido/detalle_pedido.module.js';
import { UsuarioModule } from './usuario/usuario.module.js';
import { AuthModule } from './auth/auth.module.js';
import { RolModule } from './rol/rol.module.js';
import { UsuarioRolModule } from './usuario_rol/usuario_rol.module.js';
import { ReporteModule } from './reporte/reporte.module.js';
import { ThrottlerModule } from '@nestjs/throttler';
import { MailService } from './mail/mail.service.js';
import { MailModule } from './mail/mail.module.js';
import { CaptchaService } from './captcha/captcha.service.js';
import { CaptchaModule } from './captcha/captcha.module.js';
import { CloudinaryModule } from './cloudinary/cloudinary.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true
    }),
    ThrottlerModule.forRoot([{
      ttl: 60000,
      limit: 10
    }]),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const url = config.get<string>("DATABASE_URL");
        return {
          type: "postgres" as const,
          ...(url ? { url } : {
            host: config.get<string>("DB_HOST"),
            port: Number(config.get("DB_PORT")),
            username: config.get<string>("DB_USER"),
            password: config.get<string>("DB_PASSWORD"),
            database: config.get<string>("DB_NAME"),
          }),
          ssl: config.get<string>("DB_SSL") === "true",
          autoLoadEntities: true,
          synchronize: config.get<string>("DB_SYNC") === "true", //solo en desarrollo, en produccion falso
        }
      }
    }),
    //DatabaseModule,
    HabitacionModule,
    ReservaModule,
    DetalleHabitacionModule,
    ProductoModule,
    CategoriaModule,
    PedidoModule,
    DetallePedidoModule,
    UsuarioModule,
    AuthModule,
    RolModule,
    UsuarioRolModule,
    ReporteModule,
    MailModule,
    CaptchaModule,
    CloudinaryModule],
  controllers: [AppController],
  providers: [AppService, MailService, CaptchaService],
})
export class AppModule { }
