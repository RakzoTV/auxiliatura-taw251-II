import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { rejects } from 'assert';
import { v2 as cloudinary } from "cloudinary"
import { resolve } from 'path';

@Injectable()
export class CloudinaryService {
    private readonly folder: string

    constructor(config: ConfigService){
        cloudinary.config({
            cloud_name: config.getOrThrow<string>("CLOUDINARY_CLOUD_NAME"),
            api_key: config.getOrThrow<string>("CLOUDINARY_API_KEY"),
            api_secret: config.getOrThrow<string>("CLOUDINARY_API_SECRET")
        })
        this.folder = config.get<string>("CLOUDINARY_FOLDER") ?? "aux_hotel"
    }

    subirImagen(archivo: Express.Multer.File, nombre: string): Promise<string>{
        return new Promise((resolve, reject) => {
            const strem = cloudinary.uploader.upload_stream(
                {public_id: `${this.folder}/${nombre}`, asset_folder: this.folder, overwrite: true, resource_type: "image"},
                (error, result) => {
                    if(error || !result){
                        return reject(new InternalServerErrorException("No se pudo subir la imagen"))
                    }
                    resolve(result.secure_url)
                }
            )
            strem.end(archivo.buffer)
        })
    }

    async eliminarImagen(nombre: string) {
        await cloudinary.uploader.destroy(`${this.folder}/${nombre}`)
    }
}
