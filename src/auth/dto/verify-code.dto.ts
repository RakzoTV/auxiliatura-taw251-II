import { IsEmail, IsNumberString, Length } from "class-validator";

export class VerifyCodeDto {
    @IsEmail()
    email: string;

    @IsNumberString()
    @Length(6, 6)
    codigo: string;
}