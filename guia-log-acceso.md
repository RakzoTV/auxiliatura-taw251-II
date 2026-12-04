# Guía: log de accesos (ingreso y salida del sistema)

Esta guía agrega un **registro de accesos**: cada vez que un usuario inicia o cierra sesión se guarda una fila con **quién** fue, desde qué **IP**, qué **evento** (ingreso o salida), con qué **navegador** y en qué **fecha y hora**.

## Cómo funciona

1. El usuario hace `POST /api/auth/login`. Si la contraseña es correcta, el backend guarda un registro **INGRESO**.
2. El usuario hace clic en "Salir". El front llama a `POST /api/auth/logout` con su token y el backend guarda un registro **SALIDA**. Después el front borra el token.
3. El ADMIN consulta `GET /api/log-acceso` y puede filtrar por usuario, evento y fechas.

```
React ── POST /api/auth/login ──────────────────────────▶ NestJS ── INSERT log_acceso (INGRESO)
React ── POST /api/auth/logout (Bearer eyJ...) ─────────▶ NestJS ── INSERT log_acceso (SALIDA)
React ── GET  /api/log-acceso?idUsuario=1 (token ADMIN) ▶ NestJS ── SELECT ... ORDER BY fechaHora DESC
```

¿De dónde sale cada dato?

| Dato | De dónde lo sacamos |
|---|---|
| Usuario | En el login, del usuario encontrado por email. En el logout, del token (`req.user.idUsuario`) |
| IP | De la petición, con el decorador `@Ip()` de Nest |
| Evento | Lo decidimos nosotros: `INGRESO` en el login, `SALIDA` en el logout |
| Navegador | De la cabecera `User-Agent` que el navegador manda en **cada** petición |
| Fecha y hora | La pone la base de datos sola, con `@CreateDateColumn()` |

Archivos nuevos en el backend:

```
src/log-acceso/
├── dto/filtro-log-acceso.dto.ts   ← filtros del GET (usuario, evento, fechas)
├── entities/log-acceso.entity.ts  ← la tabla
├── utils/acceso.utils.ts          ← limpiar la IP y detectar el navegador
├── log-acceso.controller.ts       ← GET para el ADMIN
├── log-acceso.module.ts
└── log-acceso.service.ts          ← registrar() y findAll()
```

---

## Parte 1: Backend

### Paso 1: Crear el módulo

```bash
nest g resource log-acceso --no-spec
```

Elige **REST API** y responde **No** cuando pregunte si quieres generar el CRUD (no queremos que nadie cree, edite ni borre logs desde la API: solo se crean desde el login y el logout).

Revisa que `LogAccesoModule` se haya agregado a los `imports` de `app.module.ts`. Si no, agrégalo tú.

### Paso 2: La entidad (`src/log-acceso/entities/log-acceso.entity.ts`)

```ts
import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from "typeorm";
import { Usuario } from "../../usuario/entities/usuario.entity.js";

export enum EventoAcceso {
    INGRESO = "INGRESO",
    SALIDA = "SALIDA"
}

@Entity()
export class LogAcceso {
    @PrimaryGeneratedColumn()
    idLogAcceso: number;

    @Column()
    idUsuario: number;

    @Column({ length: 45 })
    ip: string;

    @Column({ type: "enum", enum: EventoAcceso })
    evento: EventoAcceso;

    @Column({ length: 30 })
    navegador: string;

    @Column({ type: "text", nullable: true })
    userAgent: string | null;

    @CreateDateColumn()
    fechaHora: Date;

    @ManyToOne(() => Usuario, { onDelete: "CASCADE" })
    @JoinColumn({ name: "idUsuario", referencedColumnName: "idUsuario" })
    usuario: Relation<Usuario>
}
```

- Es el mismo patrón que `PasswordReset`: una columna `idUsuario` normal **y** la relación `usuario` apuntando a esa columna con `@JoinColumn`. Así, para guardar basta con el número, y para consultar podemos traer el usuario completo.
- `ip` mide **45** porque es el largo máximo de una IPv6 (`ffff:ffff:...`). Una IPv4 cabe de sobra.
- `evento` es un **enum**, igual que `TipoRol`. La base de datos no deja guardar otro valor.
- `navegador` guarda algo corto y fácil de leer (`Chrome`, `Firefox`...). `userAgent` guarda el texto completo, por si después queremos más detalle (sistema operativo, versión). Es `text` porque puede ser largo.
- `@CreateDateColumn()` llena `fechaHora` automáticamente con la fecha y hora del `INSERT`. No hay que mandarla.
- `onDelete: "CASCADE"`: si se borra un usuario, se borran sus logs.

> Como tenemos `synchronize: true`, al reiniciar el backend TypeORM crea la tabla `log_acceso` solo.

### Paso 3: Limpiar la IP y detectar el navegador (`src/log-acceso/utils/acceso.utils.ts`)

```ts
export function limpiarIp(ip?: string): string {
    if (!ip) return "desconocida"
    if (ip === "::1") return "127.0.0.1"
    return ip.replace(/^::ffff:/, "")
}

export function detectarNavegador(userAgent?: string): string {
    if (!userAgent) return "Desconocido"
    if (userAgent.includes("Edg/")) return "Edge"
    if (userAgent.includes("OPR/") || userAgent.includes("Opera")) return "Opera"
    if (userAgent.includes("Firefox/")) return "Firefox"
    if (userAgent.includes("Chrome/")) return "Chrome"
    if (userAgent.includes("Safari/")) return "Safari"
    if (userAgent.includes("PostmanRuntime")) return "Postman"
    return "Otro"
}
```

**La IP.** Node escucha en IPv6, así que las IPs llegan "disfrazadas":

| Llega | Significa | Guardamos |
|---|---|---|
| `::1` | localhost en IPv6 | `127.0.0.1` |
| `::ffff:192.168.0.15` | una IPv4 escrita como IPv6 | `192.168.0.15` |
| `2800:cd0:...` | una IPv6 de verdad | tal cual |

**El navegador.** Cada navegador manda una cabecera `User-Agent` como esta (Chrome en Windows):

```
Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36
```

Es un texto "histórico" y confuso: Chrome también dice `Safari`, y Edge y Opera también dicen `Chrome`. Por eso **el orden de los `if` importa**: primero preguntamos por los más específicos (`Edg/`, `OPR/`) y al final por los más generales (`Chrome/`, `Safari/`).

> Si quieres más detalle (sistema operativo, versión, si es celular) existe la librería `ua-parser-js`. Para este ejercicio alcanza con la función.

### Paso 4: El DTO de filtros (`src/log-acceso/dto/filtro-log-acceso.dto.ts`)

El ADMIN va a filtrar con **query params**: `GET /api/log-acceso?idUsuario=3&evento=INGRESO&desde=2026-12-01`.

```ts
import { Type } from "class-transformer";
import { IsDateString, IsEnum, IsInt, IsOptional } from "class-validator";
import { EventoAcceso } from "../entities/log-acceso.entity.js";

export class FiltroLogAccesoDto {
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    idUsuario?: number;

    @IsOptional()
    @IsEnum(EventoAcceso)
    evento?: EventoAcceso;

    @IsOptional()
    @IsDateString()
    desde?: string;

    @IsOptional()
    @IsDateString()
    hasta?: string;
}
```

- Todos son `@IsOptional()`: si no mandas ningún filtro, trae todo.
- En la URL **todo llega como texto**: `idUsuario=3` llega como `"3"`. `@Type(() => Number)` lo convierte a número antes de validar (funciona porque en `main.ts` tenemos `transform: true`).
- `@IsDateString()` acepta fechas ISO: `2026-12-03` o `2026-12-03T18:30:00`.
- Como en `main.ts` está `forbidNonWhitelisted: true`, si mandas un parámetro que no está en el DTO (por ejemplo `?usuario=juan`), Nest responde 400.

### Paso 5: El servicio (`src/log-acceso/log-acceso.service.ts`)

```ts
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, FindOptionsWhere, LessThanOrEqual, MoreThanOrEqual, Repository } from 'typeorm';
import { EventoAcceso, LogAcceso } from './entities/log-acceso.entity.js';
import { FiltroLogAccesoDto } from './dto/filtro-log-acceso.dto.js';
import { detectarNavegador, limpiarIp } from './utils/acceso.utils.js';

@Injectable()
export class LogAccesoService {

    constructor(
        @InjectRepository(LogAcceso)
        private readonly logAccesoRepo: Repository<LogAcceso>
    ) { }

    async registrar(idUsuario: number, evento: EventoAcceso, ip?: string, userAgent?: string) {
        const log = this.logAccesoRepo.create({
            idUsuario,
            evento,
            ip: limpiarIp(ip),
            navegador: detectarNavegador(userAgent),
            userAgent: userAgent ?? null
        })
        return this.logAccesoRepo.save(log)
    }

    async findAll(filtro: FiltroLogAccesoDto) {
        const where: FindOptionsWhere<LogAcceso> = {}

        if (filtro.idUsuario) where.idUsuario = filtro.idUsuario
        if (filtro.evento) where.evento = filtro.evento

        if (filtro.desde && filtro.hasta) {
            where.fechaHora = Between(new Date(filtro.desde), new Date(filtro.hasta))
        } else if (filtro.desde) {
            where.fechaHora = MoreThanOrEqual(new Date(filtro.desde))
        } else if (filtro.hasta) {
            where.fechaHora = LessThanOrEqual(new Date(filtro.hasta))
        }

        return this.logAccesoRepo.find({
            where,
            relations: { usuario: true },
            order: { fechaHora: "DESC" },
            take: 200
        })
    }
}
```

- **`registrar`** es lo que van a llamar el login y el logout. Recibe los datos "crudos" de la petición y se encarga de limpiarlos.
- **`findAll`** arma el `where` **de a poco**: solo agrega una condición si el filtro vino. Si no vino ninguno, `where` queda `{}` y trae todo.
- `Between`, `MoreThanOrEqual` y `LessThanOrEqual` son operadores de TypeORM. Equivalen a `BETWEEN`, `>=` y `<=` en SQL.
- `relations: { usuario: true }` trae el `username` y el `email` de cada log. La contraseña **no** viene porque en la entidad `Usuario` tiene `select: false`.
- `order: DESC` muestra primero lo más reciente. `take: 200` evita traer miles de filas de golpe (la tabla crece con cada login).

### Paso 6: El controlador (`src/log-acceso/log-acceso.controller.ts`)

```ts
import { Controller, Get, Query, Request, UseGuards } from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { LogAccesoService } from './log-acceso.service.js';
import { FiltroLogAccesoDto } from './dto/filtro-log-acceso.dto.js';
import { Auth } from '../auth/decorators/auth.decorator.js';
import { TipoRol } from '../rol/entities/rol.entity.js';
import { AuthGuard } from '../auth/guards/auth.guard.js';

@ApiBearerAuth()
@Controller('log-acceso')
export class LogAccesoController {

    constructor(private readonly logAccesoService: LogAccesoService) { }

    // Solo el ADMIN ve los accesos de todos
    @Get()
    @Auth([TipoRol.ADMIN])
    findAll(@Query() filtro: FiltroLogAccesoDto) {
        return this.logAccesoService.findAll(filtro)
    }

    // Cualquier usuario logueado ve solo los suyos
    @Get("mis-accesos")
    @UseGuards(AuthGuard)
    misAccesos(@Request() req: any) {
        return this.logAccesoService.findAll({ idUsuario: req.user.idUsuario })
    }
}
```

- `@Query()` junta todos los query params en el DTO del Paso 4 y los valida.
- En `mis-accesos` el `idUsuario` **no** viene de la URL, viene del token. Así nadie puede ver los accesos de otro cambiando un número.
- `@ApiBearerAuth()` hace que Swagger mande el token cuando pruebas estas rutas.

### Paso 7: El módulo (`src/log-acceso/log-acceso.module.ts`)

```ts
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { LogAccesoService } from './log-acceso.service.js';
import { LogAccesoController } from './log-acceso.controller.js';
import { LogAcceso } from './entities/log-acceso.entity.js';

@Module({
  imports: [TypeOrmModule.forFeature([LogAcceso])],
  controllers: [LogAccesoController],
  providers: [LogAccesoService],
  exports: [LogAccesoService],   // para que AuthModule pueda usarlo
})
export class LogAccesoModule {}
```

- `TypeOrmModule.forFeature([LogAcceso])` nos da el repositorio que inyectamos con `@InjectRepository(LogAcceso)`.
- `exports` es lo mismo que hicimos con `HabitacionService` en la guía de reportes: el servicio lo va a usar **otro** módulo (`AuthModule`).

### Paso 8: Importar el módulo en `AuthModule` (`src/auth/auth.module.ts`)

```ts
import { LogAccesoModule } from '../log-acceso/log-acceso.module.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([PasswordReset]),
    UsuarioModule,
    MailModule,
    LogAccesoModule,      // ← nuevo
    JwtModule.register({ ... })
  ],
  ...
})
```

### Paso 9: Registrar el INGRESO en el login

**`src/auth/auth.controller.ts`** — agrega `Headers` e `Ip` al import de `@nestjs/common`:

```ts
import { Body, Controller, Get, Headers, Ip, Patch, Post, Request, UseGuards } from '@nestjs/common';
```

y cambia el método `login`:

```ts
@Throttle({default: {limit: 5, ttl: 60000}})
@Post("login")
login(
    @Body() loginDto: LoginDto,
    @Ip() ip: string,
    @Headers("user-agent") userAgent: string
) {
    return this.authService.login(loginDto, ip, userAgent);
}
```

- `@Ip()` es un decorador de Nest que nos da la IP de quien hizo la petición (por dentro es `req.ip` de Express).
- `@Headers("user-agent")` lee una cabecera de la petición. Sin el nombre, `@Headers()` daría **todas** las cabeceras.
- Los datos de la petición se sacan en el **controlador** y se pasan al servicio. El servicio no debería saber nada de HTTP.

**`src/auth/auth.service.ts`** — importa e inyecta el servicio:

```ts
import { LogAccesoService } from '../log-acceso/log-acceso.service.js';
import { EventoAcceso } from '../log-acceso/entities/log-acceso.entity.js';

    constructor(
        @InjectRepository(PasswordReset)
        private readonly passwordResetRepo: Repository<PasswordReset>,

        private readonly usuarioService: UsuarioService,
        private readonly mailService: MailService,
        private readonly jwtService: JwtService,
        private readonly logAccesoService: LogAccesoService   // ← nuevo
    ) { }
```

Cambia la firma de `login` y registra el ingreso **justo antes del `return`**:

```ts
async login(loginDto: LoginDto, ip?: string, userAgent?: string) {
    // ... todo lo que ya tenías (buscar usuario, bloqueo, bcrypt, intentos) ...

    if (usuario.intentosFallidos > 0 || usuario.bloqueadoHasta) {
        await this.usuarioService.updateTries(usuario?.idUsuario, 0, null)
    }

    await this.logAccesoService.registrar(usuario.idUsuario, EventoAcceso.INGRESO, ip, userAgent)

    return {
        mensaje: "Login exitoso",
        ...(await this.tokenGenerator(usuario))
    }
}
```

> **¿Por qué al final?** Porque antes de esa línea, cualquier error (email no registrado, cuenta bloqueada, contraseña incorrecta) hace un `throw` y la función termina. Si llegamos al final, es porque el login **fue exitoso**. Así solo se registran los ingresos reales.

### Paso 10: El endpoint de logout (SALIDA)

Hasta ahora, cerrar sesión era solo **borrar el token en el front**: el backend nunca se enteraba. Para registrar la salida, el front tiene que **avisarle** al backend.

**`src/auth/auth.controller.ts`**:

```ts
@Post("logout")
@ApiBearerAuth()
@UseGuards(AuthGuard)
@PermitirPasswordTemporal()
logout(
    @Request() req: any,
    @Ip() ip: string,
    @Headers("user-agent") userAgent: string
) {
    return this.authService.logout(req.user.idUsuario, ip, userAgent);
}
```

- `@UseGuards(AuthGuard)`: para saber **quién** sale necesitamos su token. El guard lo verifica y deja los datos en `req.user`.
- `@PermitirPasswordTemporal()`: un usuario con contraseña temporal (que todavía no la cambió) también tiene que poder cerrar sesión. Sin esto, el `AuthGuard` le respondería 403.

**`src/auth/auth.service.ts`**:

```ts
async logout(idUsuario: number, ip?: string, userAgent?: string) {
    await this.logAccesoService.registrar(idUsuario, EventoAcceso.SALIDA, ip, userAgent)
    return {
        mensaje: "Sesion cerrada correctamente"
    }
}
```

> **Ojo: con JWT el logout no "invalida" el token.** El token sigue siendo válido hasta que expire (1 hora), porque el backend no guarda los tokens: solo verifica la firma. Este endpoint **solo registra** la salida; quien realmente cierra la sesión es el front al borrar el token. Si quisieras invalidarlo de verdad, tendrías que guardar los tokens cerrados en una "lista negra" y revisarla en el `AuthGuard` (ver Ejercicios).

### Paso 11 (solo si usas un proxy): la IP real

Si el backend está detrás de **Nginx**, un balanceador o un servicio en la nube, `@Ip()` va a devolver la IP del **proxy**, no la del usuario. Lo mismo pasa con Docker: en vez de tu IP verás algo como `172.18.0.1` (la puerta de enlace de la red de Docker).

Para un proxy, en `main.ts`, después de crear la app:

```ts
app.set("trust proxy", true);
```

Con eso Express lee la IP real de la cabecera `X-Forwarded-For` que pone el proxy.

> **No lo actives si no tienes proxy.** `X-Forwarded-For` es una cabecera como cualquier otra: si el backend está expuesto directo, cualquiera puede mandarla con una IP falsa y la guardarías en el log.

---

## Parte 2: Frontend

### Paso 12: Avisar al backend al cerrar sesión (`src/api/authService.ts`)

Agrega al final del archivo:

```ts
export async function logout() {
    try {
        await api.post("/auth/logout")
    } catch {
        // Si el token ya expiró, el backend responde 401: igual cerramos sesión en el front
    } finally {
        borranToken()
    }
}
```

- La petición **tiene que salir antes de borrar el token**: el interceptor de `cliente.ts` lo agrega a la cabecera, y el `AuthGuard` lo necesita para saber quién sale.
- `finally` se ejecuta siempre, salga bien o mal. Así, aunque el backend esté apagado, el usuario igual sale.

### Paso 13: El contexto espera al logout

Como ahora `logout` va al servidor, pasa a ser `async` (igual que hicimos con `login`).

**`src/context/useApp.ts`**, dentro de `AppContextValue`:

```ts
logout: () => Promise<void>
```

**`src/context/AppProvider.tsx`**:

1. Cambia los imports (el `borranToken` ya no se usa aquí; si lo dejas, TypeScript dará el error `'borranToken' is declared but its value is never read`):

   ```ts
   import { leerToken } from "../api/token"
   import { login, logout as logoutApi } from "../api/authService"
   ```

   Lo importamos como `logoutApi` para no confundirlo con la función `logout` del contexto.

2. Reemplaza la función `logout`:

   ```ts
   async logout() {
       await logoutApi()
       setUsuarioActual(null)
   },
   ```

**`src/components/Navbar.tsx`**:

```tsx
async function handleLogout() {
    await logout()
    navigate("/")
}
```

### Paso 14: El servicio de accesos (`src/api/logAccesoService.ts`)

```ts
import { api } from "./cliente"

export type EventoAcceso = "INGRESO" | "SALIDA"

export interface LogAcceso {
    idLogAcceso: number
    idUsuario: number
    ip: string
    evento: EventoAcceso
    navegador: string
    userAgent: string | null
    fechaHora: string
    usuario: { username: string; email: string }
}

export interface FiltroAccesos {
    idUsuario?: number
    evento?: EventoAcceso
    desde?: string
    hasta?: string
}

export async function listarAccesos(filtro: FiltroAccesos = {}) {
    const { data } = await api.get<LogAcceso[]>("/log-acceso", { params: filtro })
    return data
}
```

- Con `params`, axios arma la URL por nosotros: `{ idUsuario: 3, evento: "INGRESO" }` → `/log-acceso?idUsuario=3&evento=INGRESO`. Los valores `undefined` **no** se mandan.
- `fechaHora` es `string` porque JSON no tiene fechas: el backend manda algo como `"2026-12-03T22:15:30.000Z"`. Para mostrarla la convertimos con `new Date(...)`.

### Paso 15: La página de accesos (`src/pages/admin/AdminAccesos.tsx`)

```tsx
import { useEffect, useState, type FormEvent } from "react"
import { estilos } from "../../components/estilos"
import { listarAccesos, type EventoAcceso, type LogAcceso } from "../../api/logAccesoService"

function AdminAccesos() {
    const [accesos, setAccesos] = useState<LogAcceso[]>([])
    const [idUsuario, setIdUsuario] = useState("")
    const [evento, setEvento] = useState("")
    const [desde, setDesde] = useState("")
    const [hasta, setHasta] = useState("")
    const [error, setError] = useState<string | null>(null)

    // Al abrir la página, trae los últimos accesos sin filtros
    useEffect(() => {
        listarAccesos()
            .then(setAccesos)
            .catch((e: Error) => setError(e.message))
    }, [])

    async function buscar(e?: FormEvent) {
        e?.preventDefault()
        setError(null)
        try {
            const datos = await listarAccesos({
                idUsuario: idUsuario ? Number(idUsuario) : undefined,
                evento: (evento || undefined) as EventoAcceso | undefined,
                desde: desde ? `${desde}T00:00:00` : undefined,
                hasta: hasta ? `${hasta}T23:59:59` : undefined,
            })
            setAccesos(datos)
        } catch (e) {
            setError((e as Error).message)
        }
    }

    function limpiar() {
        setIdUsuario("")
        setEvento("")
        setDesde("")
        setHasta("")
        listarAccesos().then(setAccesos).catch((e: Error) => setError(e.message))
    }

    return (
        <div className={estilos.pagina}>
            <h1 className={estilos.titulo}>Log de accesos</h1>

            <form onSubmit={buscar} className="mb-4 flex flex-wrap items-end gap-3">
                <label className="flex flex-col text-xs font-semibold text-gray-500">
                    ID usuario
                    <input type="number" min={1} value={idUsuario} onChange={(e) => setIdUsuario(e.target.value)} className={estilos.input} />
                </label>
                <label className="flex flex-col text-xs font-semibold text-gray-500">
                    Evento
                    <select value={evento} onChange={(e) => setEvento(e.target.value)} className={estilos.input}>
                        <option value="">Todos</option>
                        <option value="INGRESO">Ingreso</option>
                        <option value="SALIDA">Salida</option>
                    </select>
                </label>
                <label className="flex flex-col text-xs font-semibold text-gray-500">
                    Desde
                    <input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} className={estilos.input} />
                </label>
                <label className="flex flex-col text-xs font-semibold text-gray-500">
                    Hasta
                    <input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} className={estilos.input} />
                </label>
                <button type="submit" className={estilos.boton}>Buscar</button>
                <button type="button" onClick={limpiar} className={estilos.botonSecundario}>Limpiar</button>
            </form>

            {error && <p className={estilos.error}>{error}</p>}

            <div className="overflow-x-auto rounded-xl bg-white shadow-md">
                <table className={estilos.tabla}>
                    <thead>
                        <tr className={estilos.filaCabecera}>
                            {["Fecha y hora", "Usuario", "Evento", "IP", "Navegador"].map((c) => <th key={c} className={estilos.celda}>{c}</th>)}
                        </tr>
                    </thead>
                    <tbody>
                        {accesos.map((a) => (
                            <tr key={a.idLogAcceso} className="border-b border-gray-100">
                                <td className={estilos.celda}>{new Date(a.fechaHora).toLocaleString("es-BO")}</td>
                                <td className={estilos.celda}>
                                    <button onClick={() => setIdUsuario(String(a.idUsuario))} className="text-sky-700 hover:underline" title="Filtrar por este usuario">
                                        {a.usuario.username}
                                    </button>
                                    <div className="text-xs text-gray-400">{a.usuario.email}</div>
                                </td>
                                <td className={estilos.celda}>
                                    <span className={a.evento === "INGRESO" ? "font-semibold text-emerald-700" : "font-semibold text-red-600"}>{a.evento}</span>
                                </td>
                                <td className={estilos.celda}>{a.ip}</td>
                                <td className={estilos.celda} title={a.userAgent ?? ""}>{a.navegador}</td>
                            </tr>
                        ))}
                        {accesos.length === 0 && (
                            <tr><td colSpan={5} className={`${estilos.celda} text-center text-gray-400`}>No hay registros</td></tr>
                        )}
                    </tbody>
                </table>
            </div>
        </div>
    )
}

export default AdminAccesos
```

- **Los filtros vacíos se mandan como `undefined`**, no como `""`. Si mandaras `evento=` (texto vacío), el `@IsEnum` del backend respondería 400, porque `""` no es `INGRESO` ni `SALIDA`.
- El `<input type="date">` da solo el día (`2026-12-03`). Para "hasta" le agregamos `T23:59:59`; si no, `hasta=2026-12-03` significaría "hasta las 00:00 del día 3" y no saldría nada de ese día.
- Al hacer clic en el nombre de un usuario se llena el filtro con su id. Después presiona **Buscar** para ver solo sus accesos.
- `toLocaleString("es-BO")` muestra la fecha en formato boliviano (`3/12/2026, 18:15:30`) y en la hora local del navegador.
- Al pasar el mouse sobre el navegador (`title`) se ve el `User-Agent` completo.

### Paso 16: Ruta y enlace

**`src/App.tsx`**:

```tsx
import AdminAccesos from './pages/admin/AdminAccesos'

// junto a las otras rutas de admin:
<Route path='/admin/accesos' element={<RutaProtegida rol="ADMIN"><AdminAccesos /></RutaProtegida>} />
```

**`src/components/Navbar.tsx`**, dentro del bloque `esAdmin`:

```tsx
<Link to="/admin/accesos" className={enlace}>Accesos</Link>
```

---

## Parte 3: Probar

### Con Swagger (`http://localhost:3001/docs`)

1. `POST /api/auth/login` con tu usuario ADMIN. Copia el `token`.
2. Arriba a la derecha, **Authorize** → pega el token.
3. `GET /api/log-acceso` → debe salir tu INGRESO, con navegador `Chrome` (o el que uses) e IP `127.0.0.1`.
4. `POST /api/auth/logout` → responde `{ "mensaje": "Sesion cerrada correctamente" }`.
5. `GET /api/log-acceso?evento=SALIDA` → debe salir tu SALIDA.

### Directo en la base de datos

```sql
SELECT l.idLogAcceso, u.username, l.evento, l.ip, l.navegador, l.fechaHora
FROM log_acceso l
JOIN usuario u ON u.idUsuario = l.idUsuario
ORDER BY l.fechaHora DESC;
```

### Con el front

| Prueba | Qué debería pasar |
|---|---|
| Iniciar sesión como ADMIN | Aparece el enlace "Accesos" y la tabla muestra tu INGRESO |
| Login con contraseña incorrecta | **No** se registra nada (solo se registran ingresos exitosos) |
| Salir y volver a entrar | Aparecen una SALIDA y un INGRESO nuevos |
| Entrar desde otro navegador (Firefox, Edge) | La columna Navegador cambia |
| Entrar desde el celular en la misma red (`http://<IP-de-tu-PC>:5173`) | Aparece la IP del celular (ej. `192.168.0.20`) |
| Filtrar por evento SALIDA | Solo salen las salidas |
| Filtrar con desde y hasta = hoy | Solo salen los accesos de hoy |
| Entrar con un usuario sin rol ADMIN y abrir `/admin/accesos` | `RutaProtegida` no lo deja entrar |
| Llamar a `GET /api/log-acceso` con token de un usuario normal | `403 Forbidden` |

> Para probar desde el celular: en `.env` del front pon `VITE_API_URL=http://<IP-de-tu-PC>:3001`, arranca Vite con `npm run dev -- --host`, y agrega `http://<IP-de-tu-PC>:5173` al `origin` del CORS en `main.ts`.

## Limitaciones (y por qué)

- **Si el usuario cierra la pestaña sin hacer clic en "Salir", no se registra la SALIDA.** El backend no tiene forma de enterarse: con JWT no hay una "sesión abierta" en el servidor. Lo mismo pasa si el token expira solo.
- **El logout no invalida el token** (ver la nota del Paso 10).
- **La IP no siempre es la del usuario.** Detrás de un proxy o de Docker verás la IP intermedia (ver Paso 11). Y si varios usuarios salen a internet por el mismo router, todos tendrán la misma IP pública.
- **El `User-Agent` se puede falsificar.** Lo manda el cliente; Postman o `curl` pueden poner cualquier texto. Sirve para auditoría, no como seguridad.

## Errores comunes

| Error | Causa | Solución |
|---|---|---|
| `Nest can't resolve dependencies of the AuthService (..., ?)` | `AuthModule` no importa `LogAccesoModule`, o `LogAccesoModule` no exporta el servicio | Revisa los Pasos 7 y 8 |
| `No repository for "LogAcceso" was found` | Falta `TypeOrmModule.forFeature([LogAcceso])` | Revisa el Paso 7 |
| La tabla `log_acceso` no aparece | El módulo no está en `app.module.ts` o no reiniciaste el backend | Revisa el Paso 1 y reinicia `npm run start:dev` |
| `401` al hacer logout | El token ya expiró o no se mandó | Es normal si pasó más de 1 hora; el `finally` del Paso 12 igual cierra la sesión en el front |
| No se registra la SALIDA | El front borra el token **antes** de llamar al backend | En el Paso 12, `borranToken()` debe ir en el `finally`, después del `post` |
| `400: evento must be one of the following values` | Se mandó `evento=` vacío | Manda `undefined` cuando el filtro esté vacío (Paso 15) |
| `400: property usuario should not exist` | Se mandó un query param que no está en el DTO | Usa solo `idUsuario`, `evento`, `desde`, `hasta` |
| La IP sale `172.x.x.x` | El backend corre en Docker | Es la IP de la red de Docker; ver Paso 11 |
| La hora sale corrida (4 horas) | La base de datos y el backend usan zonas horarias distintas | Usa la misma zona en los dos (en el `docker-compose.yml` ya está `TZ: America/La_Paz`) |

## Ideas que pueden poner en su proyecto

1. **Intentos fallidos**: agrega `LOGIN_FALLIDO` y `BLOQUEO` al enum y regístralos en los `throw` del login (contraseña incorrecta y cuenta bloqueada). Ojo: si el email no existe, no hay `idUsuario`; ¿qué harías en ese caso?
2. **Mis accesos**: crea una página `PaginaMisAccesos` que use `GET /api/log-acceso/mis-accesos`, para que cada usuario vea desde dónde y cuándo entró.
3. **Duración de la sesión**: para un usuario, empareja cada INGRESO con la SALIDA siguiente y muestra cuánto tiempo estuvo conectado.
4. **Reporte PDF**: con lo de la guía de reportes, genera un PDF de los accesos de un usuario entre dos fechas.
5. **Logout de verdad**: crea una tabla `token_revocado`, guarda ahí el token en el logout, y en el `AuthGuard` rechaza los tokens que estén en esa tabla.
