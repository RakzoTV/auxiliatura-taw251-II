import { Module } from '@nestjs/common';
import { HabitacionService } from './habitacion.service.js';
import { HabitacionController } from './habitacion.controller.js';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Habitacion } from './entities/habitacion.entity.js';
import { CloudinaryModule } from '../cloudinary/cloudinary.module.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([Habitacion]),
    CloudinaryModule
  ],
  controllers: [HabitacionController],
  providers: [HabitacionService],
  exports: [HabitacionService]
})
export class HabitacionModule { }
