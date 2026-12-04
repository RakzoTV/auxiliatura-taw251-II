# Guía: Cloudflare Turnstile (captcha) en el login y el registro

Esta guía tiene dos partes: el **back** (NestJS), que valida el captcha, y el **front** (React + Vite), que muestra el widget y manda el token.

## Cómo funciona

1. El **front** muestra el widget de Cloudflare. Cuando el usuario pasa la verificación, Cloudflare le da un **token**.
2. El front manda ese token en la cabecera **`cf-turnstile-response`**, junto con el login o el registro.
3. El **back** manda el token y su **clave secreta** a Cloudflare (`siteverify`), y Cloudflare responde si es válido.
4. Si es válido, la petición sigue al controlador. Si no, el back responde con un error.

```
FRONT                                              BACK
PaginaLogin → AppProvider → authService  ──header──▶  CaptchaGuard → CaptchaService ──▶ Cloudflare
 (widget)     (pasa el token)  (lo pone en              (lee el header)   (verifica el token)
                                la cabecera)
```

Cada token:
- dura unos **5 minutos**;
- se puede usar **una sola vez**.

---

## Paso 0: Claves de Cloudflare

En [dash.cloudflare.com](https://dash.cloudflare.com), entra a **Turnstile** y luego a **Add widget**. Agrega los dominios donde vas a usar el widget (`localhost` para desarrollo y el dominio de producción). Cloudflare te da dos claves:

| Clave | Dónde va | ¿Es pública? |
|---|---|---|
| **Site key** | Front (`VITE_TURNSTILE_SITE_KEY`) | Sí |
| **Secret key** | Back (`TURNSTILE_SECRET_KEY`) | **No**, nunca va en el front |

Para desarrollo puedes usar las **claves de prueba** oficiales, que funcionan sin cuenta:

| Comportamiento | Site key (front) | Secret key (back) |
|---|---|---|
| Siempre pasa | `1x00000000000000000000AA` | `1x0000000000000000000000000000000AA` |
| Siempre falla | `2x00000000000000000000AB` | `2x0000000000000000000000000000000AA` |
| Token "ya usado" | — | `3x0000000000000000000000000000000AA` |

> Copia las claves tal cual. Si sobra o falta un `0`, Cloudflare responde `invalid-input-secret`.

---

# Parte 1: Back (NestJS)

```
src/captcha/
├── captcha.module.ts
├── captcha.service.ts
└── captcha.guard.ts
```

## Paso 1: Variable de entorno

En `.env`:

```env
TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA
```

En `.env.example` va la misma variable, pero **sin valor**.

**Qué hace:** saca la clave secreta del código. Como `ConfigModule` es global (`isGlobal: true` en `app.module.ts`), cualquier servicio puede leerla con `ConfigService`.

---

## Paso 2: El servicio que habla con Cloudflare (`src/captcha/captcha.service.ts`)

```ts
import { ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

interface TurnstileResponse {
    success: boolean;
    'error-codes': string[];
    hostname?: string;
    action?: string;
}

@Injectable()
export class CaptchaService {
    private readonly verifyURL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

    constructor(
        private readonly config: ConfigService
    ){}

    async verify(token: string, ip?: string): Promise<void> {
        const body = new URLSearchParams({
            secret: this.config.getOrThrow<string>("TURNSTILE_SECRET_KEY"),
            response: token,
        });
        if (ip) body.append("remoteip", ip);

        const response = await fetch(this.verifyURL, { method: "POST", body });
        const data = (await response.json()) as TurnstileResponse;

        if (!data.success) {
            throw new ForbiddenException({
                mensaje: "Captcha inválido",
                errores: data['error-codes'],
            });
        }
    }
}
```

**Qué hace cada parte:**
- **`TurnstileResponse`:** describe lo que responde Cloudflare. El campo que importa es `success`, y `error-codes` dice por qué falló.
- **`URLSearchParams`:** arma el body como formulario (`secret=...&response=...`), que es el formato que acepta `siteverify`.
- **`getOrThrow` en vez de `get`:** `get()` devuelve `string | undefined`, y `URLSearchParams` solo acepta `string`, así que TypeScript da el error *"No se puede asignar un argumento de tipo `{ secret: string | undefined; ... }`"*. `getOrThrow()` siempre devuelve `string` y, si la variable no existe en el `.env`, lanza un error, así que te das cuenta enseguida.
- **`remoteip`:** es opcional. Le manda a Cloudflare la IP del usuario como dato extra.
- **`fetch`:** viene incluido en Node 18+, así que no hay que instalar axios en el back.
- **`ForbiddenException`:** si el captcha no es válido, responde **403** con los códigos de error.

---

## Paso 3: El guard (`src/captcha/captcha.guard.ts`)

```ts
import { BadRequestException, CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Request } from "express";
import { CaptchaService } from './captcha.service.js';

@Injectable()
export class CaptchaGuard implements CanActivate {

    constructor(
        private readonly captchaService: CaptchaService
    ){}

    async canActivate(context: ExecutionContext): Promise<boolean> {
        const request = context.switchToHttp().getRequest<Request>();
        const token = request.headers['cf-turnstile-response'] as string | undefined;

        if (!token) {
            throw new BadRequestException("Falta el token del captcha");
        }

        await this.captchaService.verify(token, request.ip);
        return true;
    }
}
```

**Qué hace:** funciona igual que el `AuthGuard`, es decir, se ejecuta **antes** del controlador. Lee el token de la cabecera:
- si no viene, responde **400**;
- si viene, lo verifica con el servicio, y si es inválido el servicio responde **403**;
- si todo está bien, devuelve `true` y la petición llega al controlador.

> **¿Por qué en la cabecera y no en el body?** El `ValidationPipe` de `main.ts` tiene `forbidNonWhitelisted: true`. Si mandas `captchaToken` en el body, Nest lo rechaza porque `LoginDto` no tiene esa propiedad. Con la cabecera no hay que tocar los DTOs.

> Node pasa los nombres de las cabeceras a **minúsculas**, así que siempre se lee como `'cf-turnstile-response'`.

---

## Paso 4: El módulo (`src/captcha/captcha.module.ts`)

```ts
import { Module } from '@nestjs/common';
import { CaptchaService } from './captcha.service.js';
import { CaptchaGuard } from './captcha.guard.js';

@Module({
    providers: [CaptchaService, CaptchaGuard],
    exports: [CaptchaService, CaptchaGuard],
})
export class CaptchaModule {}
```

**Qué hace:** registra el servicio y el guard, y los **exporta** para que otros módulos los puedan usar.

---

## Paso 5: Importarlo en `AuthModule` (`src/auth/auth.module.ts`)

```ts
import { CaptchaModule } from '../captcha/captcha.module.js';

@Module({
  imports: [
    // ...lo que ya tenías
    CaptchaModule,
  ],
  // ...
})
export class AuthModule {}
```

**Qué hace:** cuando `AuthController` use `CaptchaGuard`, Nest necesita inyectarle el `CaptchaService`. Si no importas el módulo, aparece el error *"Nest can't resolve dependencies of the CaptchaGuard"*.

---

## Paso 6: Proteger las rutas (`src/auth/auth.controller.ts`)

```ts
import { UseGuards } from '@nestjs/common';
import { ApiHeader } from '@nestjs/swagger';
import { CaptchaGuard } from '../captcha/captcha.guard.js';

@Post("login")
@UseGuards(CaptchaGuard)
@ApiHeader({ name: 'cf-turnstile-response', required: true })
login(@Body() loginDto: LoginDto) {
    return this.authService.login(loginDto);
}

@Post("register")
@UseGuards(CaptchaGuard)
@ApiHeader({ name: 'cf-turnstile-response', required: true })
register(@Body() registerDto: CreateUsuarioDto) {
    return this.authService.register(registerDto);
}
```

**Qué hace:**
- **`@UseGuards(CaptchaGuard)`:** solo estas rutas piden captcha.
- **`@ApiHeader`:** hace que Swagger (`/docs`) y Scalar (`/reference`) muestren un campo para escribir la cabecera y probar desde ahí.

> El `ThrottlerGuard` que está a nivel de clase se ejecuta **antes** que el `CaptchaGuard`. Así, si alguien manda muchas peticiones, se le corta por límite antes de llamar a Cloudflare.

---

## Paso 7: CORS (`src/main.ts`)

```ts
app.enableCors({
    origin: "http://localhost:5173",
    methods: "GET, HEAD, PUT, PATCH, DELETE, POST",
    allowedHeaders: ["Content-Type", "Authorization", "cf-turnstile-response"],
});
```

**Qué hace:** el front (`:5173`) y el back (`:3001`) tienen orígenes distintos, y `cf-turnstile-response` es una cabecera personalizada. Por eso el navegador primero manda una petición *preflight* (`OPTIONS`) para preguntar si esa cabecera está permitida. Si no está en `allowedHeaders`, el navegador bloquea el login con un error de CORS, y la petición ni siquiera llega al guard.

> Si algún controlador usa `@Put`, agrega `PUT` en `methods`, porque si no, el navegador también lo bloquea.

---

## Paso 8: Probar el back

Desde Swagger (`/docs`), Scalar o Postman, llamando a `POST /api/auth/login`:

| Prueba | Resultado esperado |
|---|---|
| Secret `1x...AA` y cualquier texto en la cabecera | Login normal |
| Secret `2x...AA` | **403** `Captcha inválido` |
| Sin la cabecera `cf-turnstile-response` | **400** `Falta el token del captcha` |

**Códigos de error comunes** (vienen en `errores`):
- `invalid-input-secret`: la secret key está mal copiada.
- `invalid-input-response`: el token no es válido.
- `timeout-or-duplicate`: el token venció (más de 5 minutos) o ya se usó.

> Cada vez que cambies el `.env`, reinicia el back.

---

# Parte 2: Front (React + Vite)

El token baja por la misma cadena que ya usa el login:

```
PaginaLogin  →  AppProvider (contexto)  →  authService  →  back
 (widget)        (pasa el token)          (lo pone en la cabecera)
```

## Paso 9: Instalar la librería

```bash
npm install @marsidev/react-turnstile
```

**Qué hace:** trae un componente `<Turnstile />` que carga el script de Cloudflare y dibuja el widget cada vez que el componente se monta. No sirve usar un `<div class="cf-turnstile">` suelto en una SPA con React Router, porque el script solo busca ese div al cargar la página.

---

## Paso 10: Agregar la site key al `.env` del front

```env
VITE_TURNSTILE_SITE_KEY=1x00000000000000000000AA
```

Agrega la misma variable, sin el valor real, en `.env.example`.

**Qué hace:**
- La *site key* es la clave **pública** que identifica al widget.
- Lleva el prefijo `VITE_` porque Vite solo expone al front las variables que empiezan así.
- La *secret key* **nunca** va en el front.

Después de editar el `.env`, reinicia `npm run dev`.

---

## Paso 11: Mandar el token en la cabecera (`src/api/authService.ts`)

```ts
export async function login(email: string, password: string, turnstileToken: string) {
    borranToken()
    const { data } = await api.post<RespuestaLogin>(
        "/auth/login",
        { email, password },
        { headers: { "cf-turnstile-response": turnstileToken } }
    )
    guardarToken(data.token)
}
```

**Qué hace:** en axios, `post` recibe 3 argumentos:
1. **La URL.**
2. **El body**, que lleva solo `email` y `password`.
3. **La config de la petición.** Ahí va `headers`. Esa cabecera se agrega solo en esta llamada, junto con las que ya pone el interceptor de `cliente.ts`.

> El nombre de la cabecera tiene que ser **exactamente el mismo** en tres lugares: este archivo, el `CaptchaGuard` y el `allowedHeaders` del CORS.

---

## Paso 12: Actualizar el tipo del contexto (`src/context/useApp.ts`)

```ts
login: (email: string, password: string, turnstileToken: string) => Promise<Resultado>
```

**Qué hace:** le dice a TypeScript que `login` ahora recibe un tercer parámetro. Aunque el token termine en la cabecera, igual tiene que pasar por el contexto para llegar al service. Si no cambias esto, `PaginaLogin` no compila al llamar a `login` con 3 argumentos.

---

## Paso 13: Pasar el token en el provider (`src/context/AppProvider.tsx`)

```ts
async login(email, password, turnstileToken) {
    try {
        await login(email, password, turnstileToken)
        setUsuarioActual(leerToken())
        return null
    } catch (error) {
        return (error as Error).message
    }
},
```

**Qué hace:** el contexto solo hace de puente: recibe el token de la página y se lo pasa al service. Si cambias el tipo (Paso 12) pero no esto, el token nunca llega al service.

---

## Paso 14: Poner el widget en la página (`src/pages/PaginaLogin.tsx`)

```tsx
import { useRef, useState, type FormEvent } from "react"
import { Link, useNavigate } from "react-router-dom"
import { Turnstile, type TurnstileInstance } from "@marsidev/react-turnstile"
import { estilos } from "../components/estilos"
import { useApp } from "../context/useApp"

function PaginaLogin() {
    const { login } = useApp()
    const navigate = useNavigate()
    const [email, setEmail] = useState("")
    const [password, setPassword] = useState("")
    const [error, setError] = useState<string | null>(null)
    const [turnstileToken, setTurnstileToken] = useState<string | null>(null)
    const turnstileRef = useRef<TurnstileInstance>(null)

    async function handleSubmit(e: FormEvent) {
        e.preventDefault()
        if (!turnstileToken) {
            setError("Completa la verificación de seguridad")
            return
        }
        const resultado = await login(email, password, turnstileToken)
        setError(resultado)
        if (resultado) {
            turnstileRef.current?.reset()
            setTurnstileToken(null)
        } else {
            navigate("/")
        }
    }

    return (
        <form onSubmit={handleSubmit} className={estilos.formAuth}>
            <h1 className="text-xl font-bold text-gray-900">Iniciar sesión</h1>
            <input type="email" required placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} className={estilos.input} />
            <input type="password" required placeholder="Contraseña" value={password} onChange={(e) => setPassword(e.target.value)} className={estilos.input} />

            <Turnstile
                ref={turnstileRef}
                siteKey={import.meta.env.VITE_TURNSTILE_SITE_KEY}
                onSuccess={setTurnstileToken}
                onExpire={() => setTurnstileToken(null)}
                onError={() => setTurnstileToken(null)}
            />

            {error && <p className={estilos.error}>{error}</p>}
            <button type="submit" className={estilos.boton} disabled={!turnstileToken}>Ingresar</button>
            <Link to="/recuperar-password" className="text-sm text-sky-700">¿Olvidaste tu contraseña?</Link>
            <Link to="/registro" className="text-sm text-sky-700">Crear una cuenta</Link>
        </form>
    )
}

export default PaginaLogin
```

**Qué hace cada parte:**
- **Ubicación del widget:** dentro del `<form>`, después de la contraseña y antes del error y del botón.
- **`turnstileToken` (state):** guarda el token que da Cloudflare.
- **`onSuccess={setTurnstileToken}`:** guarda el token cuando el usuario pasa el captcha.
- **`onExpire` / `onError`:** si el token vence (unos 5 minutos) o falla, se borra para no mandar uno inválido.
- **`disabled={!turnstileToken}` y el `if` en `handleSubmit`:** no dejan enviar el formulario sin captcha.
- **`turnstileRef.current?.reset()`:** el token es de **un solo uso**. Si el login falla (por ejemplo, por contraseña incorrecta), se resetea el widget para que genere uno nuevo. Sin esto, el segundo intento falla con `timeout-or-duplicate`.

---

## Paso 15: Lo mismo en el registro

El back también protege `POST /auth/register`, así que la página de registro necesita el mismo widget. Si no lo agregas, el registro responde **400 "Falta el token del captcha"**.

Repite los pasos 11 a 14 para el registro:
- **`authService.register`:** recibe `turnstileToken` y lo manda en `{ headers: { "cf-turnstile-response": turnstileToken } }`.
- **`useApp.ts`:** agrega el tercer parámetro al tipo de `register`.
- **`AppProvider.tsx`:** pasa el token de la página al service.
- **`PaginaRegistro.tsx`:** usa el mismo `<Turnstile />`, el state, el ref y el `reset()` si falla.

---

## Errores comunes

| Síntoma | Causa | Solución |
|---|---|---|
| Error de **CORS** en la consola del navegador | Falta `cf-turnstile-response` en `allowedHeaders` | Paso 7 |
| **400** `Falta el token del captcha` | El front no manda la cabecera, o la manda con otro nombre | Pasos 11 y 15 |
| **403** con `invalid-input-secret` | La secret key está mal copiada en el `.env` del back | Paso 0 / Paso 1 |
| **403** con `timeout-or-duplicate` | El token se reutilizó o venció | `reset()` del Paso 14 |
| `TURNSTILE_SECRET_KEY` does not exist | Falta la variable en `.env`, o no reiniciaste el back | Paso 1 |
| El widget no aparece | Falta `VITE_TURNSTILE_SITE_KEY`, o no reiniciaste `npm run dev` | Paso 10 |
| `Nest can't resolve dependencies of the CaptchaGuard` | Falta importar `CaptchaModule` en `AuthModule` | Paso 5 |
