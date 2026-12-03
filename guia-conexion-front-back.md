# Guía: conectar el front (React) con el back (NestJS) usando axios

Esta guía conecta **un solo módulo, Habitaciones**, y el **login con JWT**. El resto del front (reservas, pedidos, productos, usuarios) sigue con datos simulados; cuando termines, puedes conectar esos módulos con el mismo patrón.

## Cómo funciona

1. React hace peticiones HTTP con **axios** a `http://localhost:3001/api/...`.
2. NestJS responde con JSON.
3. Al iniciar sesión, el backend devuelve un **token JWT**. El front lo guarda en `localStorage`.
4. En cada petición, el front manda el token en la cabecera `Authorization: Bearer <token>`. Así el `AuthGuard` sabe quién es el usuario.

```
React  ── GET /api/habitacion ──────────────────────▶  NestJS
React  ◀─ [ { idHabitacion: 1, nombre: ... } ] ─────  NestJS

React  ── POST /api/habitacion  (Authorization: Bearer eyJ...) ─▶  NestJS (revisa el token)
```

Archivos que vamos a crear en el front:

```
src/
├── api/
│   ├── token.ts               ← guardar, leer y borrar el token
│   ├── cliente.ts             ← instancia de axios que usan todos los servicios
│   ├── authService.ts         ← login
│   └── habitacionService.ts   ← CRUD de habitaciones
└── .env (en la raíz del proyecto, no en src)
```

---

## Parte 1: Backend

### Paso 1: Habilitar CORS

Por seguridad, el navegador bloquea las peticiones a otro origen (el front está en `localhost:5173` y el back en `localhost:3001`). Con **CORS** el backend le dice al navegador: "acepto peticiones de este origen".

En `src/main.ts`, debajo de `app.setGlobalPrefix("api");`:

```ts
app.enableCors({
  origin: "http://localhost:5173", // la URL donde corre Vite
});
```

> Si no haces este paso, en la consola del navegador verás un error que dice `blocked by CORS policy`.

### Paso 2: Traer el detalle en `findOne`

La página de detalle del front muestra el tipo de cama, la vista y el wifi. `findAll` ya trae `detalleHabitacion`, pero `findOne` no. En `habitacion.service.ts`:

```ts
async findOne(id: number) {
  const habitacion = await this.habitacionRepository.findOne({
    where: { idHabitacion: id },
    relations: { detalleHabitacion: true },
  });
  if (!habitacion) {
    throw new NotFoundException("habitacion no encontrada");
  }
  return habitacion;
}
```

### Paso 3: Proteger crear, editar y eliminar

Ver las habitaciones es público, pero crear, editar o eliminar debería ser solo para el ADMIN. En `habitacion.controller.ts`, agrega `@Auth([TipoRol.ADMIN])` (ya está importado) a `create`, `update` y `remove`:

```ts
@Post()
@Auth([TipoRol.ADMIN])
@UseInterceptors(FileInterceptor("imagen", imagenMulterOptions))
...

@Patch(':id')
@Auth([TipoRol.ADMIN])
update(...)

@Delete(':id')
@Auth([TipoRol.ADMIN])
remove(...)
```

Desde ahora, si no mandas un token válido de ADMIN, el backend responde `401 Unauthorized` o `403 Forbidden`.

### Paso 4: Tener un usuario ADMIN

`/auth/register` crea usuarios **sin rol**. Para tener un admin, usa Swagger (`http://localhost:3001/docs`) o Scalar (`http://localhost:3001/reference`):

1. `POST /api/auth/register` → crea tu usuario y anota su `idUsuario`.
2. `POST /api/rol` con `{ "nombreRol": "ADMIN" }` → anota el `idRol` (si ya existe, usa `GET /api/rol`).
3. `POST /api/usuario-rol` con `{ "idUsuario": 1, "idRol": 1 }`.

---

## Parte 2: Frontend

### Paso 5: Instalar axios

```bash
npm i axios
```

**axios** es una librería para hacer peticiones HTTP. El navegador ya trae `fetch`, pero axios nos ahorra trabajo:

| | `fetch` | `axios` |
|---|---|---|
| Convertir la respuesta a JSON | a mano, con `await respuesta.json()` | automático, viene en `respuesta.data` |
| Mandar un objeto como JSON | a mano, con `JSON.stringify` y la cabecera `Content-Type` | automático, le pasas el objeto |
| Errores 400 / 500 | **no** lanza error, hay que revisar `respuesta.ok` | lanza error solo |
| Agregar el token en todas las peticiones | en cada llamada | una sola vez, con un **interceptor** |

### Paso 6: La URL del backend en `.env`

Crea el archivo `.env` en la **raíz** de `repaso_react` (al lado de `package.json`):

```
VITE_API_URL=http://localhost:3001
```

- Así la URL está en un solo lugar. Si mañana el backend cambia de puerto o de servidor, solo cambias esta línea.
- En Vite, las variables **deben empezar con `VITE_`**, si no, React no las puede leer.
- Se leen con `import.meta.env.VITE_API_URL`.
- **Reinicia `npm run dev`** después de crear o cambiar el `.env`.

### Paso 7: Manejar el token (`src/api/token.ts`)

Un JWT tiene 3 partes separadas por puntos: `cabecera.payload.firma`. El **payload** es un JSON en base64 con los datos que el backend puso en `tokenGenerator` (`auth.service.ts`): `idUsuario`, `usuario`, `email`, `roles`, `debeCambiarPassword` y `exp` (cuándo expira).

> El payload **no está cifrado**, cualquiera puede leerlo. Por eso nunca se pone la contraseña en el token. Lo que protege al token es la **firma**: si alguien cambia el payload, el backend lo detecta y lo rechaza.

```ts
import type { TipoRol } from "../types/types"

const CLAVE_TOKEN = "token"

// Lo que el backend mete dentro del token (ver tokenGenerator en auth.service.ts)
export interface UsuarioSesion {
    idUsuario: number
    username: string
    email: string
    roles: TipoRol[]
    debeCambiarPassword: boolean
}

export function guardarToken(token: string) {
    localStorage.setItem(CLAVE_TOKEN, token)
}

export function obtenerToken() {
    return localStorage.getItem(CLAVE_TOKEN)
}

export function borrarToken() {
    localStorage.removeItem(CLAVE_TOKEN)
}

// Lee los datos del usuario que vienen dentro del token.
// Devuelve null si no hay token o si ya expiró.
export function leerToken(): UsuarioSesion | null {
    const token = obtenerToken()
    if (!token) return null

    try {
        // Un JWT tiene 3 partes separadas por puntos: cabecera.payload.firma
        const base64 = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")
        // atob decodifica el base64; TextDecoder hace que funcionen tildes y ñ
        const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
        const payload = JSON.parse(new TextDecoder().decode(bytes))

        // exp viene en segundos y Date.now() en milisegundos
        if (payload.exp * 1000 < Date.now()) {
            borrarToken()
            return null
        }

        return {
            idUsuario: payload.idUsuario,
            username: payload.usuario,
            email: payload.email,
            roles: payload.roles,
            debeCambiarPassword: payload.debeCambiarPassword,
        }
    } catch {
        borrarToken() // token roto o modificado a mano
        return null
    }
}
```

- `guardarToken`, `obtenerToken` y `borrarToken` solo envuelven a `localStorage`, para no repetir la clave `"token"` por todo el proyecto.
- `leerToken` sirve para saber **en el front** quién inició sesión y qué roles tiene (para mostrar el menú de admin, por ejemplo). Leer el token en el front es solo para la interfaz: **la seguridad real la pone el backend**, que verifica la firma en cada petición.
- El token dura 1 hora (`expiresIn: "1h"` en `auth.module.ts`). Si ya expiró, lo borramos.

### Paso 8: El cliente de axios con interceptores (`src/api/cliente.ts`)

Todas las peticiones necesitan lo mismo: la URL base, el token y el manejo de errores. En vez de repetirlo en cada servicio, creamos **una instancia de axios** configurada una sola vez.

```ts
import axios, { AxiosError } from "axios"
import { borrarToken, obtenerToken } from "./token"

export const API_URL = import.meta.env.VITE_API_URL

// Una instancia de axios con la URL base del backend.
// Así en los servicios solo escribimos "/habitacion" y no la URL completa.
export const api = axios.create({
    baseURL: `${API_URL}/api`,
})

// Interceptor de petición: se ejecuta ANTES de que salga cada petición
api.interceptors.request.use((config) => {
    const token = obtenerToken()
    if (token) {
        config.headers.Authorization = `Bearer ${token}`
    }
    return config
})

// Interceptor de respuesta: se ejecuta DESPUÉS de recibir cada respuesta
api.interceptors.response.use(
    // Si salió bien (2xx), la dejamos pasar tal cual
    (respuesta) => respuesta,

    // Si salió mal (4xx, 5xx o sin conexión)
    (error: AxiosError<{ message?: string | string[] }>) => {
        // 401 y habíamos mandado token = el token expiró o no es válido
        if (error.response?.status === 401 && error.config?.headers.Authorization) {
            borrarToken()
            window.location.href = "/login"
        }

        // Nest manda los errores como { statusCode, message, error }
        const mensaje = error.response?.data?.message ?? "Error al conectar con el servidor"
        return Promise.reject(new Error(Array.isArray(mensaje) ? mensaje.join(", ") : mensaje))
    }
)
```

- **`axios.create`** crea un axios propio con configuración por defecto. Con `baseURL`, `api.get("/habitacion")` va a `http://localhost:3001/api/habitacion`.
- Un **interceptor** es una función que axios ejecuta automáticamente en **todas** las peticiones. Es parecido a un guard o un middleware de Nest, pero del lado del front.
- **Interceptor de petición**: le pone el token a cada petición. El `AuthGuard` del backend lo busca exactamente con el formato `Bearer <token>` (ver `extractTokenFromHeader`). Siempre hay que hacer `return config`, si no, la petición no sale.
- **Interceptor de respuesta**: recibe dos funciones, una para cuando sale bien y otra para cuando sale mal.
  - Si el backend dice 401 y habíamos mandado un token, ese token ya no sirve: lo borramos y mandamos al login.
  - Convertimos el error de axios en un `Error` simple con el mensaje de Nest. Así, en las páginas, `error.message` ya es el texto para mostrar (por ejemplo `"habitacion no encontrada"`). El `message` de Nest puede ser un texto o un arreglo (los errores del `ValidationPipe` vienen como arreglo).
  - `Promise.reject` hace que el error siga hasta el `catch` de quien llamó.

### Paso 9: El servicio de habitaciones (`src/api/habitacionService.ts`)

Un **servicio** agrupa todas las peticiones de un módulo, igual que el `HabitacionService` del backend agrupa las consultas a la base de datos. Las páginas solo llaman a estas funciones y no saben nada de URLs ni de axios.

```ts
import type { Habitacion, TipoHabitacion } from "../types/types"
import { api } from "./cliente"

export interface DatosHabitacion {
    nombre: string
    tipo: TipoHabitacion
    precioPorNoche: number
    capacidad: number
    descripcion: string
}

// MySQL devuelve las columnas decimal como texto ("250.00"): lo pasamos a número
function convertir(habitacion: Habitacion): Habitacion {
    return { ...habitacion, precioPorNoche: Number(habitacion.precioPorNoche) }
}

// GET /api/habitacion
export async function obtenerHabitaciones() {
    const { data } = await api.get<Habitacion[]>("/habitacion")
    return data.map(convertir)
}

// GET /api/habitacion/:id
export async function obtenerHabitacion(id: number) {
    const { data } = await api.get<Habitacion>(`/habitacion/${id}`)
    return convertir(data)
}

// POST /api/habitacion (multipart/form-data, porque puede llevar imagen)
export async function crearHabitacion(datos: DatosHabitacion, imagen: File | null) {
    const formData = new FormData()
    formData.append("nombre", datos.nombre)
    formData.append("tipo", datos.tipo)
    formData.append("precioPorNoche", String(datos.precioPorNoche))
    formData.append("capacidad", String(datos.capacidad))
    formData.append("descripcion", datos.descripcion)
    if (imagen) formData.append("imagen", imagen) // mismo nombre que FileInterceptor("imagen")

    const { data } = await api.post<Habitacion>("/habitacion", formData)
    return data
}

// PATCH /api/habitacion/:id (JSON, solo los campos que cambian)
export async function actualizarHabitacion(id: number, datos: Partial<DatosHabitacion>) {
    const { data } = await api.patch(`/habitacion/${id}`, datos)
    return data
}

// DELETE /api/habitacion/:id
export async function eliminarHabitacion(id: number) {
    await api.delete(`/habitacion/${id}`)
}
```

- **`api.get`, `api.post`, `api.patch`, `api.delete`**: un método por cada verbo HTTP, igual que `@Get`, `@Post`, `@Patch` y `@Delete` del controlador.
- **`const { data } = await ...`**: axios devuelve un objeto con `data` (el JSON que mandó el backend), `status`, `headers`, etc. Con `{ data }` sacamos solo lo que nos interesa.
- **`<Habitacion[]>`** le dice a TypeScript qué tipo de dato viene en `data`.
- **`convertir`**: la columna `precioPorNoche` es `decimal`, y el driver de MySQL la devuelve como string para no perder precisión. Si no la convertimos, el filtro de precio del catálogo compararía texto con número.
- **`FormData`**: es el formato para mandar archivos. Cuando le pasas un `FormData`, axios lo manda como `multipart/form-data` solo. En FormData todo viaja como texto, por eso usamos `String(...)` en los números; el backend los vuelve a convertir gracias a `@Type(() => Number)` en `CreateHabitacionDto`.
- El campo del archivo se llama `"imagen"` porque así lo espera `FileInterceptor("imagen", ...)` en el controlador.
- En `actualizarHabitacion` pasamos el objeto directamente y axios lo manda como JSON. El `PATCH` del backend no recibe archivos.

#### Alternativa: si el `create` no recibe imagen (JSON en vez de `multipart/form-data`)

Si en tu backend el `POST` **no** usa `FileInterceptor` (es decir, la habitación se crea sin imagen), el controlador se ve así:

```ts
@Post()
@Auth([TipoRol.ADMIN])
create(@Body() createHabitacionDto: CreateHabitacionDto) {
  return this.habitacionService.create(createHabitacionDto);
}
```

En ese caso no hace falta `FormData`. Se manda el objeto tal cual, igual que en el `PATCH`:

```ts
// POST /api/habitacion (JSON, sin imagen)
export async function crearHabitacion(datos: DatosHabitacion) {
    const { data } = await api.post<Habitacion>("/habitacion", datos)
    return data
}
```

- axios convierte `datos` en JSON y pone solo la cabecera `Content-Type: application/json`.
- Los números viajan como números (no como texto), así que en el DTO ya no se necesita `@Type(() => Number)`, aunque dejarlo no molesta.
- **¿Cuándo usar cada uno?** Si hay un archivo, `FormData`. Si solo hay texto, números o booleanos, JSON.

Con esta versión, en el formulario del Paso 13 hay que hacer 3 cambios:

1. Borrar el estado de la imagen: `const [imagen, setImagen] = useState<File | null>(null)`.
2. Borrar el `<label>` con el `<input type="file">`.
3. Llamar al servicio sin la imagen: `await crearHabitacion(form)`.

El formulario completo de esta versión está al final del Paso 13.

También hay que agregar el detalle a la interfaz `Habitacion` en `src/types/types.ts`:

```ts
export interface Habitacion {
  // ...los campos que ya tenías
  imagen: string | null
  detalleHabitacion?: DetalleHabitacion | null   // ← nuevo
}
```

### Paso 10: Mostrar las imágenes del backend (`src/data/imagenes.ts`)

En la base de datos solo se guarda el **nombre** del archivo (por ejemplo `habitacion_3_suite_1795...jpg`). El backend sirve la carpeta `uploads` en `http://localhost:3001/uploads/<nombre>`. Ojo: esa ruta **no** lleva `/api`.

Reemplaza el archivo completo:

```ts
import hab1 from "../assets/habitaciones/hab1.jpg"
import { API_URL } from "../api/cliente"
import type { Habitacion } from "../types/types"

// En la base de datos solo se guarda el nombre del archivo.
// El backend sirve la carpeta uploads en http://localhost:3001/uploads/<nombre>
export function imagenDe(habitacion: Habitacion): string {
    return habitacion.imagen ? `${API_URL}/uploads/${habitacion.imagen}` : hab1
}
```

Si la habitación no tiene imagen, se muestra `hab1.jpg` como imagen por defecto.

### Paso 11: El catálogo pide los datos al backend (`src/pages/PaginaCatalogo.tsx`)

Antes las habitaciones venían de `useApp()`. Ahora vienen del backend. El patrón es siempre el mismo, con **3 estados**:

| Estado | Para qué |
|---|---|
| `habitaciones` | los datos que llegaron |
| `cargando` | mostrar "Cargando..." mientras llega la respuesta |
| `error` | mostrar el mensaje si algo falló |

```tsx
import { useEffect, useState } from "react";
import CatalogoHabitaciones from "../components/CatalogoHabitaciones";
import FiltrosCatalogo from "../components/FiltrosCatalogo";
import { obtenerHabitaciones } from "../api/habitacionService";
import type { Habitacion } from "../types/types";

function PaginaCatalogo(){
    const [habitaciones, setHabitaciones] = useState<Habitacion[]>([])
    const [cargando, setCargando] = useState(true)
    const [error, setError] = useState<string | null>(null)

    const [filtro, setFiltro] = useState<{
        tipo: "todos" | "individual" | "doble" | "suite"
        precioMax: number
        capacidadMin: number
    }>({
        tipo: "todos",
        precioMax: 10000,
        capacidadMin: 1
    })

    // Se ejecuta una sola vez, cuando se abre la página
    useEffect(() => {
        obtenerHabitaciones()
            .then((datos) => setHabitaciones(datos))
            .catch((e: Error) => setError(e.message))
            .finally(() => setCargando(false))
    }, [])

    const habitacionesFiltradas = habitaciones.filter((h) =>
        (filtro.tipo === "todos" || h.tipo === filtro.tipo) &&
        (h.precioPorNoche <= filtro.precioMax) &&
        (h.capacidad >= filtro.capacidadMin)
    )

    if (cargando) return <p className="py-12 text-center text-gray-500">Cargando habitaciones...</p>
    if (error) return <p className="py-12 text-center text-red-600">{error}</p>

    return(
        <>
        <h1 className="pt-8 text-center text-2xl font-bold text-gray-900">Catálogo de Habitaciones</h1>
        <FiltrosCatalogo onFiltrar={setFiltro}/>
        {habitacionesFiltradas.length === 0 ? (
            <p className="py-12 text-center text-gray-500">No hay habitaciones que coincidan con los filtros.</p>
        ) : (
            <CatalogoHabitaciones habitaciones={habitacionesFiltradas} />
        )}
        </>
    )
}

export default PaginaCatalogo;
```

- **¿Por qué `useEffect`?** Pedir datos al servidor es un efecto secundario (como leer `localStorage` en la Etapa 3). Si llamaras a `obtenerHabitaciones()` directo en el cuerpo del componente, se haría una petición en **cada** render, y como `setHabitaciones` provoca otro render, quedaría en un bucle infinito.
- **`[]`** al final: el efecto corre una sola vez, al abrir la página.
- **`.then` / `.catch` / `.finally`**: `then` recibe los datos si todo salió bien, `catch` recibe el error que armó el interceptor, y `finally` corre siempre, salga bien o mal (por eso ahí apagamos `cargando`).
- En modo desarrollo verás **dos** peticiones en la pestaña Network. Es normal: `StrictMode` monta los componentes dos veces para ayudarte a encontrar errores. En producción es una sola.

### Paso 12: La página de detalle (`src/pages/PaginaDetalleHabitacion.tsx`)

Mismo patrón, pero ahora el efecto depende del `id` de la URL. Reemplaza **la parte de arriba** del archivo, desde los `import` hasta antes del `if (!habitacion)`:

```tsx
import { useNavigate, useParams } from "react-router-dom";
import { useApp } from "../context/useApp";
import { imagenDe } from "../data/imagenes";
import FormularioReserva from "../components/FormularioReserva";
import { useEffect, useState } from "react";
import type { Habitacion, Reserva } from "../types/types";
import { obtenerHabitacion } from "../api/habitacionService";

function PaginaDetalleHabitacion() {
    const { agregarReserva } = useApp() // las reservas siguen simuladas

    const { id } = useParams<{ id: string }>()
    const navigate = useNavigate();

    const [habitacion, setHabitacion] = useState<Habitacion | null>(null)
    const [cargando, setCargando] = useState(true)
    const [mostrarFormulario, setMostrarFormulario] = useState<boolean>(false);

    // Se vuelve a ejecutar si cambia el id de la URL
    useEffect(() => {
        obtenerHabitacion(Number(id))
            .then((datos) => setHabitacion(datos))
            .catch(() => setHabitacion(null))
            .finally(() => setCargando(false))
    }, [id])

    const detalle = habitacion?.detalleHabitacion

    function handleReservaConfirmada(nuevaReserva: Omit<Reserva, "idReserva">) {
        agregarReserva(nuevaReserva)
        navigate("/mis-reservas")
    }

    if (cargando) {
        return <p className="py-12 text-center text-gray-500">Cargando...</p>
    }

    // ...de aquí para abajo queda igual (if (!habitacion) ... return ...)
```

- **`[id]`**: el efecto se repite cada vez que cambia el `id`. Si pusieras `[]`, al navegar de `/habitacion/1` a `/habitacion/2` seguirías viendo la habitación 1.
- Si el backend responde 404 (`NotFoundException`), el `catch` deja `habitacion` en `null` y se muestra "Habitación no encontrada".
- El detalle ahora viene dentro de la habitación (`habitacion.detalleHabitacion`) gracias al Paso 2.

### Paso 13: Crear habitaciones con imagen (`src/components/FormularioHabitacion.tsx`)

Reemplaza el archivo completo. Esta versión solo **crea** (editar queda como ejercicio al final):

```tsx
import { useState, type FormEvent } from "react"
import { crearHabitacion, type DatosHabitacion } from "../api/habitacionService"
import { estilos } from "./estilos"

const etiqueta = "flex flex-col gap-1 text-sm text-gray-600"

function FormularioHabitacion({ onCreada }: { onCreada: () => void }) {
    const [form, setForm] = useState<DatosHabitacion>({
        nombre: "",
        tipo: "individual",
        precioPorNoche: 100,
        capacidad: 1,
        descripcion: "",
    })
    const [imagen, setImagen] = useState<File | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [enviando, setEnviando] = useState(false)

    async function handleSubmit(e: FormEvent) {
        e.preventDefault()
        setEnviando(true)
        setError(null)
        try {
            await crearHabitacion(form, imagen)
            onCreada()
        } catch (err) {
            setError((err as Error).message) // ej: "Solamente se permiten archivos de imagen"
        } finally {
            setEnviando(false)
        }
    }

    return (
        <form onSubmit={handleSubmit} className={`mb-6 grid gap-3 sm:grid-cols-2 ${estilos.tarjeta}`}>
            <h2 className="text-lg font-bold sm:col-span-2">Nueva habitación</h2>

            <label className={etiqueta}>Nombre
                <input required value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} className={estilos.input} />
            </label>
            <label className={etiqueta}>Tipo
                <select value={form.tipo} onChange={(e) => setForm({ ...form, tipo: e.target.value as DatosHabitacion["tipo"] })} className={estilos.input}>
                    <option value="individual">Individual</option>
                    <option value="doble">Doble</option>
                    <option value="suite">Suite</option>
                </select>
            </label>
            <label className={etiqueta}>Precio por noche (Bs.)
                <input type="number" step="0.01" value={form.precioPorNoche} onChange={(e) => setForm({ ...form, precioPorNoche: Number(e.target.value) })} className={estilos.input} />
            </label>
            <label className={etiqueta}>Capacidad
                <input type="number" value={form.capacidad} onChange={(e) => setForm({ ...form, capacidad: Number(e.target.value) })} className={estilos.input} />
            </label>
            <label className={`sm:col-span-2 ${etiqueta}`}>Descripción
                <textarea required value={form.descripcion} onChange={(e) => setForm({ ...form, descripcion: e.target.value })} className={estilos.input} />
            </label>
            <label className={`sm:col-span-2 ${etiqueta}`}>Imagen (jpg o png, máx. 2 MB)
                <input type="file" accept="image/jpeg,image/png" onChange={(e) => setImagen(e.target.files?.[0] ?? null)} className={estilos.input} />
            </label>

            {error && <p className={`sm:col-span-2 ${estilos.error}`}>{error}</p>}
            <button type="submit" disabled={enviando} className={`sm:col-span-2 ${estilos.boton} disabled:opacity-50`}>
                {enviando ? "Guardando..." : "Guardar"}
            </button>
        </form>
    )
}

export default FormularioHabitacion
```

- **`async` / `await`**: otra forma de escribir `.then` / `.catch`. `await` espera la respuesta del backend antes de seguir a la línea de abajo. Se usa con `try / catch` para atrapar el error.
- **El archivo** se guarda en un estado aparte (`imagen`) de tipo `File`. `e.target.files?.[0]` es el archivo que eligió el usuario.
- **`enviando`** desactiva el botón mientras espera, para que no se cree la habitación dos veces por un doble clic.
- **Las validaciones las hace el backend**: si mandas un nombre de 2 letras o un `.gif`, el `ValidationPipe` o Multer responden 400 y el mensaje se muestra en rojo. Puedes agregar `minLength`, `min`, etc. en los inputs para avisar antes, pero el backend siempre tiene la última palabra.

#### Alternativa: formulario sin imagen (si usaste el `crearHabitacion` con JSON del Paso 9)

Si tu `create` no recibe `multipart/form-data`, el formulario queda igual pero **sin nada de la imagen**. Los cambios están marcados con `// ←`:

```tsx
import { useState, type FormEvent } from "react"
import { crearHabitacion, type DatosHabitacion } from "../api/habitacionService"
import { estilos } from "./estilos"

const etiqueta = "flex flex-col gap-1 text-sm text-gray-600"

function FormularioHabitacion({ onCreada }: { onCreada: () => void }) {
    const [form, setForm] = useState<DatosHabitacion>({
        nombre: "",
        tipo: "individual",
        precioPorNoche: 100,
        capacidad: 1,
        descripcion: "",
    })
    // ← ya no existe el estado "imagen"
    const [error, setError] = useState<string | null>(null)
    const [enviando, setEnviando] = useState(false)

    async function handleSubmit(e: FormEvent) {
        e.preventDefault()
        setEnviando(true)
        setError(null)
        try {
            await crearHabitacion(form) // ← solo el objeto, axios lo manda como JSON
            onCreada()
        } catch (err) {
            setError((err as Error).message) // ej: "nombre must be longer than or equal to 3 characters"
        } finally {
            setEnviando(false)
        }
    }

    return (
        <form onSubmit={handleSubmit} className={`mb-6 grid gap-3 sm:grid-cols-2 ${estilos.tarjeta}`}>
            <h2 className="text-lg font-bold sm:col-span-2">Nueva habitación</h2>

            <label className={etiqueta}>Nombre
                <input required value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} className={estilos.input} />
            </label>
            <label className={etiqueta}>Tipo
                <select value={form.tipo} onChange={(e) => setForm({ ...form, tipo: e.target.value as DatosHabitacion["tipo"] })} className={estilos.input}>
                    <option value="individual">Individual</option>
                    <option value="doble">Doble</option>
                    <option value="suite">Suite</option>
                </select>
            </label>
            <label className={etiqueta}>Precio por noche (Bs.)
                <input type="number" step="0.01" value={form.precioPorNoche} onChange={(e) => setForm({ ...form, precioPorNoche: Number(e.target.value) })} className={estilos.input} />
            </label>
            <label className={etiqueta}>Capacidad
                <input type="number" value={form.capacidad} onChange={(e) => setForm({ ...form, capacidad: Number(e.target.value) })} className={estilos.input} />
            </label>
            <label className={`sm:col-span-2 ${etiqueta}`}>Descripción
                <textarea required value={form.descripcion} onChange={(e) => setForm({ ...form, descripcion: e.target.value })} className={estilos.input} />
            </label>
            {/* ← ya no está el <input type="file"> */}

            {error && <p className={`sm:col-span-2 ${estilos.error}`}>{error}</p>}
            <button type="submit" disabled={enviando} className={`sm:col-span-2 ${estilos.boton} disabled:opacity-50`}>
                {enviando ? "Guardando..." : "Guardar"}
            </button>
        </form>
    )
}

export default FormularioHabitacion
```

| | Con imagen (`multipart/form-data`) | Sin imagen (JSON) |
|---|---|---|
| Estado extra | `imagen: File \| null` | ninguno |
| Input de archivo | sí | no |
| Llamada al servicio | `crearHabitacion(form, imagen)` | `crearHabitacion(form)` |
| Qué manda axios | `FormData` (todo como texto) | el objeto como JSON (números como números) |

- El resto (`async/await`, `enviando`, mostrar el error) funciona igual en las dos versiones.
- Las habitaciones creadas así no tienen imagen (`imagen` queda en `null`), y el catálogo muestra la imagen por defecto gracias al Paso 10.

### Paso 14: La página de administración (`src/pages/admin/AdminHabitaciones.tsx`)

Reemplaza el archivo completo:

```tsx
import { useEffect, useState } from "react"
import { estilos } from "../../components/estilos"
import FormularioHabitacion from "../../components/FormularioHabitacion"
import { eliminarHabitacion, obtenerHabitaciones } from "../../api/habitacionService"
import { imagenDe } from "../../data/imagenes"
import type { Habitacion } from "../../types/types"

function AdminHabitaciones() {
    const [habitaciones, setHabitaciones] = useState<Habitacion[]>([])
    const [mostrarFormulario, setMostrarFormulario] = useState(false)
    const [error, setError] = useState<string | null>(null)

    // Pide la lista al backend. La usamos al abrir la página y después de cada cambio
    function cargar() {
        obtenerHabitaciones()
            .then((datos) => setHabitaciones(datos))
            .catch((e: Error) => setError(e.message))
    }

    useEffect(() => {
        cargar()
    }, [])

    async function handleEliminar(id: number) {
        if (!confirm("¿Eliminar esta habitación?")) return
        try {
            await eliminarHabitacion(id)
            cargar()
        } catch (e) {
            setError((e as Error).message)
        }
    }

    function handleCreada() {
        setMostrarFormulario(false)
        cargar()
    }

    return (
        <div className={estilos.pagina}>
            <div className="flex items-center justify-between">
                <h1 className={estilos.titulo}>Habitaciones</h1>
                <button onClick={() => setMostrarFormulario(!mostrarFormulario)} className={estilos.boton}>
                    {mostrarFormulario ? "Cancelar" : "+ Nueva"}
                </button>
            </div>

            {mostrarFormulario && <FormularioHabitacion onCreada={handleCreada} />}
            {error && <p className={estilos.error}>{error}</p>}

            <div className="overflow-x-auto rounded-xl bg-white shadow-md">
                <table className={estilos.tabla}>
                    <thead>
                        <tr className={estilos.filaCabecera}>
                            {["Imagen", "Nombre", "Tipo", "Precio", "Capacidad", "Acciones"].map((c) => <th key={c} className={estilos.celda}>{c}</th>)}
                        </tr>
                    </thead>
                    <tbody>
                        {habitaciones.map((h) => (
                            <tr key={h.idHabitacion} className="border-b border-gray-100">
                                <td className={estilos.celda}><img src={imagenDe(h)} alt={h.nombre} className="h-12 w-16 rounded object-cover" /></td>
                                <td className={estilos.celda}>{h.nombre}</td>
                                <td className={estilos.celda}>{h.tipo}</td>
                                <td className={estilos.celda}>Bs. {h.precioPorNoche}</td>
                                <td className={estilos.celda}>{h.capacidad}</td>
                                <td className={estilos.celda}>
                                    <button onClick={() => handleEliminar(h.idHabitacion)} className={estilos.botonPeligro}>Eliminar</button>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    )
}

export default AdminHabitaciones
```

- Después de crear o eliminar, llamamos a `cargar()` para volver a pedir la lista. Así lo que ves siempre es lo que hay en la base de datos.
- Fíjate que aquí **no hay nada del token**: el interceptor lo agrega solo. Esa es la ventaja de haberlo centralizado en el Paso 8.

---

## Parte 3: Login con JWT

### Paso 15: El servicio de login (`src/api/authService.ts`)

```ts
import { api } from "./cliente"
import { borrarToken, guardarToken } from "./token"

interface RespuestaLogin {
    mensaje: string
    token: string
}

export async function login(email: string, password: string) {
    borrarToken() // por si quedó un token viejo
    const { data } = await api.post<RespuestaLogin>("/auth/login", { email, password })
    guardarToken(data.token)
}
```

- A `api.post` le pasamos la ruta y el **body**. axios convierte `{ email, password }` en JSON, que es lo que el backend espera en el `@Body()`.
- Si la contraseña es incorrecta, el backend responde 401 con un mensaje como `"Contraseña incorrecta. Te quedan 2 intentos"`. El interceptor convierte eso en un error y **no** se guarda nada.
- Borramos el token viejo antes, para que el interceptor no confunda el 401 de "contraseña incorrecta" con un 401 de "token expirado".
- El backend limita el login a 5 intentos por minuto (`@Throttle`). Si te pasas, responde `429 Too Many Requests`.

### Paso 16: Usar el token como sesión en el contexto

El resto de la app (Navbar, `RutaProtegida`) ya lee `usuarioActual` del contexto. Solo cambiamos **de dónde sale**: antes de la lista de usuarios simulada, ahora del token.

**`src/context/useApp.ts`**

```ts
// 1. Cambia el import: quita Usuario y agrega UsuarioSesion
import type { DetalleHabitacion, EstadoPedido, Habitacion, Producto, Reserva, TipoRol } from "../types/types"
import type { UsuarioSesion } from "../api/token"

// 2. Dentro de AppContextValue cambia estas dos líneas:
usuarioActual: UsuarioSesion | null
login: (email: string, password: string) => Promise<Resultado>   // ahora es async
```

**`src/context/AppProvider.tsx`**

1. Agrega los imports:

   ```ts
   import { login as loginApi } from "../api/authService"
   import { borrarToken, leerToken } from "../api/token"
   ```

2. Borra las constantes `CLAVE_SESION` y `MIN_BLOQUEO` (el bloqueo ahora lo hace el backend).

3. Reemplaza el estado `idSesion`, su `useEffect` y la línea `const usuarioActual = datos.usuarios.find(...)` por **una sola línea**:

   ```ts
   const [usuarioActual, setUsuarioActual] = useState(() => leerToken())
   ```

   Al recargar la página, `leerToken()` lee el token de `localStorage`, así la sesión no se pierde con F5.

4. Reemplaza las funciones `login` y `logout`:

   ```ts
   async login(email, password) {
       try {
           await loginApi(email, password)
           setUsuarioActual(leerToken())
           return null
       } catch (error) {
           return (error as Error).message
       }
   },

   logout() {
       borrarToken()
       setUsuarioActual(null)
   },
   ```

   Cerrar sesión con JWT es simplemente **borrar el token** del navegador.

5. En `changePassword` (que sigue simulado), `usuarioActual` ya no tiene `password`. Cambia la primera línea por:

   ```ts
   const yo = datos.usuarios.find((u) => u.idUsuario === usuarioActual?.idUsuario)
   if (!usuarioActual || yo?.password !== passwordActual) return "La contraseña actual es incorrecta"
   ```

### Paso 17: La página de login espera la respuesta (`src/pages/PaginaLogin.tsx`)

Como ahora `login` va al servidor, hay que **esperarlo** con `async` / `await`:

```tsx
async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    const resultado = await login(email, password)
    setError(resultado)
    if (!resultado) navigate("/")
}
```

Y borra el párrafo de "Cuentas de prueba", porque esas cuentas eran simuladas.

---

## Parte 4: Probar

Levanta los dos proyectos:

```bash
# Terminal 1 — aux_ii_backend
npm run start:dev

# Terminal 2 — repaso_react
npm run dev
```

| Prueba | Qué debería pasar |
|---|---|
| Abrir el catálogo | Se ven las habitaciones de la base de datos |
| Apagar el backend y recargar | Aparece el mensaje de error en rojo |
| Abrir una habitación | Se ve el detalle (cama, vista, wifi), si tiene |
| Login con contraseña mal | Aparece el mensaje del backend con los intentos restantes |
| Login con el ADMIN | Aparece el menú de admin y tu nombre arriba a la derecha |
| Crear una habitación con imagen | Aparece en la tabla con su foto |
| Subir un `.gif` o un archivo de más de 2 MB | Aparece el error de Multer |
| Borrar el token en DevTools y luego eliminar | El backend responde 401 y aparece el error |

Para ver el token: **F12 → Application → Local Storage → localhost:5173**. Puedes pegarlo en [jwt.io](https://jwt.io) para ver su payload. En la pestaña **Network** puedes revisar cada petición: abre una y, en **Headers**, busca `Authorization: Bearer ...`.

## Errores comunes

| Error | Causa | Solución |
|---|---|---|
| `blocked by CORS policy` | Falta el Paso 1, o el `origin` no coincide con la URL de Vite | Revisa `app.enableCors` y que el puerto sea el mismo |
| `Network Error` / "Error al conectar con el servidor" | El backend no está corriendo o la URL está mal | Revisa el `.env` y reinicia `npm run dev` |
| La URL sale `undefined/api/...` | El `.env` no se leyó | Debe estar en la raíz, empezar con `VITE_`, y hay que reiniciar Vite |
| `401 Unauthorized` | No hay token o expiró (dura 1 hora) | Inicia sesión otra vez |
| `403 Forbidden` | El usuario no tiene rol ADMIN | Asigna el rol con el Paso 4 y vuelve a iniciar sesión (el token guarda los roles del momento del login) |
| Las imágenes no se ven | La URL lleva `/api` o el nombre está mal | Debe ser `http://localhost:3001/uploads/<nombre>` |
| `Cannot find module 'axios'` | No instalaste axios | `npm i axios` dentro de `repaso_react` |
| El filtro de precio no funciona | `precioPorNoche` llegó como texto | Revisa que uses `convertir` en el servicio |

## Qué sigue simulado

Reservas, pedidos, productos, categorías, usuarios, registro, cambio y recuperación de contraseña siguen usando `AppProvider` y `localStorage`. Además, las reservas simuladas todavía no ven las habitaciones del backend, por eso la columna "Habitación" de "Mis Reservas" puede salir vacía hasta que conectes ese módulo.

## Ejercicios

1. **Editar habitación**: agrega un botón "Editar" en `AdminHabitaciones` que llene el formulario y llame a `actualizarHabitacion` (ya está en el servicio).
2. **Registro**: crea `register` en `authService.ts` con `POST /auth/register` y úsalo en `PaginaRegistro`.
3. **Reservas**: crea `reservaService.ts` siguiendo el mismo patrón que `habitacionService.ts`.
