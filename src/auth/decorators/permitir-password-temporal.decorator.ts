import { SetMetadata } from "@nestjs/common";

export const PEMITIR_PASSWORD_TEMPORAL_KEY = "permitirPasswordTemporal";
export const PermitirPasswordTemporal = () => SetMetadata(PEMITIR_PASSWORD_TEMPORAL_KEY, true);