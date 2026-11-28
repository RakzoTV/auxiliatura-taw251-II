import { IsNotEmpty, IsString, MaxLength, MinLength } from "class-validator";
import { VerifyCodeDto } from "./verify-code.dto.js";

export class ResetPasswordDto extends VerifyCodeDto {
    @IsString()
    @IsNotEmpty()
    @MaxLength(20)
    @MinLength(6)
    newPassword: string
}