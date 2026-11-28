import { IsNotEmpty, IsString, MaxLength, MinLength } from "class-validator";

export class ChangePasswordDto {
    
    @IsString()
    @IsNotEmpty()
    passwordActual: string;

    @IsString()
    @IsNotEmpty()
    @MaxLength(20)
    @MinLength(6)
    newPassword: string;
}