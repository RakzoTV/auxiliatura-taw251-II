# Guía: Docker y Docker Compose con NestJS y MySQL

En esta guía vamos a crear la imagen Docker de nuestro backend y a levantarlo junto con MySQL usando Docker Compose.

## Conceptos básicos

| Concepto | Qué es |
|---|---|
| **Dockerfile** | La receta para construir una imagen |
| **Imagen** | Un paquete con la aplicación y todo lo que necesita para correr |
| **Contenedor** | Una imagen en ejecución |
| **Volumen** | Un espacio donde los datos se conservan aunque se borre el contenedor |
| **Docker Compose** | Una herramienta para levantar varios contenedores juntos |

```text
                       Docker Compose
            ┌────────────────────────────────────┐
Cliente ──→ │ backend (3001) ──→ db (3306)       │
            │       │                 │          │
            │ volumen uploads  volumen mysqldata │
            └────────────────────────────────────┘
```

## Requisitos

- Docker y Docker Compose v2. Compruébalo con:

  ```bash
  docker --version
  docker compose version
  ```

- Node.js y npm, solo para preparar el proyecto (paso 0).

## Paso 0: Preparar el proyecto

### Dejar solo npm

Los comandos son para Linux o Git Bash:

```bash
rm -rf node_modules pnpm-lock.yaml pnpm-workspace.yaml
npm install
```

- **`rm -rf ...`**: borra lo instalado con pnpm y sus archivos.
- **`npm install`**: instala las dependencias y actualiza `package-lock.json`. Este archivo **se sube a git**, porque Docker lo necesita.

### Revisar la conexión a MySQL

El backend ya usa MySQL, así que en `src/app.module.ts` debe estar:

```ts
type: "mysql",
```

No hace falta cambiar las entidades: los tipos como `datetime` y `enum` son de MySQL.

## Paso 1: Crear el `.dockerignore`

Indica qué archivos **no** se copian a la imagen.

```text
node_modules
dist
*.tsbuildinfo
.git
.env
.env.*
uploads
```

- **`node_modules` y `dist`**: se generan dentro de la imagen.
- **`*.tsbuildinfo`**: caché de TypeScript que puede hacer que no se genere `dist`.
- **`.git`**: el historial no hace falta.
- **`.env` y `.env.*`**: las claves no deben quedar dentro de la imagen.
- **`uploads`**: las imágenes subidas se guardan en un volumen.

## Paso 2: Crear el `Dockerfile`

Tiene dos etapas: una compila el proyecto y la otra solo lo ejecuta. Así la imagen final no lleva el código fuente ni las dependencias de desarrollo.

```dockerfile
# Etapa 1: compilar
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# Etapa 2: ejecutar
FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
RUN mkdir -p uploads && chown node:node uploads
USER node
EXPOSE 3001
CMD ["node", "dist/main.js"]
```

| Línea | Qué hace |
|---|---|
| `FROM node:24-slim AS build` | Parte de una imagen con Node y llama `build` a la etapa |
| `WORKDIR /app` | Crea la carpeta de trabajo y entra en ella |
| `COPY package.json package-lock.json ./` | Copia primero los archivos de dependencias, para aprovechar la caché si solo cambia el código |
| `RUN npm ci` | Instala las versiones exactas del lockfile, o falla si no coincide con `package.json` |
| `COPY . .` | Copia el resto del código |
| `RUN npm run build` | Compila TypeScript y genera `dist` |
| Segundo `FROM` | Empieza una imagen limpia |
| `ENV NODE_ENV=production` | Indica modo producción |
| `RUN npm ci --omit=dev` | Instala sin las dependencias de desarrollo |
| `COPY --from=build ...` | Trae solo `dist` de la etapa 1 |
| `RUN mkdir ... chown ...` | Crea `uploads` y le da permisos al usuario `node` |
| `USER node` | Ejecuta la aplicación sin ser root |
| `EXPOSE 3001` | Documenta el puerto, pero **no lo publica** |
| `CMD [...]` | Comando que corre al iniciar el contenedor |

> `RUN` se ejecuta al **construir** la imagen. `CMD` se ejecuta al **iniciar** el contenedor.

## Paso 3: Crear el `.env`

Guarda la configuración y las claves. **No se sube a git.**

```dotenv
# Base de datos
DB_HOST=db
DB_PORT=3306
DB_USER=aux
DB_PASSWORD=pon_una_clave_fuerte
DB_ROOT_PASSWORD=otra_clave_fuerte
DB_NAME=aux_db

# JWT
JWT_SECRET=pon_un_secreto_largo

# Correo
MAIL_HOST=smtp.ejemplo.com
MAIL_PORT=587
MAIL_USER=usuario
MAIL_PASS='clave'
MAIL_FROM='Aux II <correo@ejemplo.com>'
```

- **`DB_HOST=db`**: es el nombre del servicio de MySQL en Compose. Docker lo convierte en la IP del contenedor.
- **`DB_USER`**: no puede ser `root`. El usuario root ya existe y usa `DB_ROOT_PASSWORD`.
- **Comentarios**: se escriben con `#`, no con `//`. Corrígelos también en `.env.example`.
- **Comillas simples**: evitan problemas con espacios y con el símbolo `$`.

## Paso 4: Crear el `docker-compose.yml`

Describe los contenedores y cómo se conectan.

```yaml
services:
  db:
    image: mysql:8.4
    environment:
      MYSQL_ROOT_PASSWORD: ${DB_ROOT_PASSWORD}
      MYSQL_DATABASE: ${DB_NAME}
      MYSQL_USER: ${DB_USER}
      MYSQL_PASSWORD: ${DB_PASSWORD}
    volumes:
      - mysqldata:/var/lib/mysql
    healthcheck:
      test: ["CMD", "mysqladmin", "ping", "-h", "127.0.0.1"]
      interval: 5s
      timeout: 3s
      retries: 20

  backend:
    build: .
    image: aux-backend:v1
    init: true
    env_file: .env
    ports:
      - "3001:3001"
    volumes:
      - uploads:/app/uploads
    depends_on:
      db:
        condition: service_healthy

volumes:
  mysqldata:
  uploads:
```

| Parte | Qué hace |
|---|---|
| `services` | Los contenedores de la aplicación |
| `image: mysql:8.4` | Usa una imagen ya hecha |
| `environment` | Crea la clave de root, la BD y el usuario **solo si el volumen está vacío**. Los valores `${...}` salen del `.env` |
| `mysqldata:/var/lib/mysql` | Guarda los datos fuera del contenedor |
| `healthcheck` | Revisa cada 5 segundos si MySQL acepta conexiones |
| `-h 127.0.0.1` | Hace que el check espere al servidor definitivo y no al temporal que MySQL usa la primera vez |
| `build: .` | Construye la imagen con nuestro Dockerfile |
| `image: aux-backend:v1` | Nombre y versión de nuestra imagen |
| `init: true` | Ayuda a detener bien el contenedor |
| `env_file: .env` | Pasa las variables al backend |
| `"3001:3001"` | Puerto de la máquina : puerto del contenedor |
| `uploads:/app/uploads` | Conserva las imágenes subidas |
| `depends_on` | El backend espera a que la BD esté lista |
| `volumes` (al final) | Declara los volúmenes |

> `db` no publica puertos porque el backend llega a ella por la red interna que Compose crea automáticamente.

> La primera vez, MySQL tarda entre 20 y 60 segundos en estar listo. Por eso `retries` está en 20.

## Paso 5: Levantar todo

| Comando | Qué hace |
|---|---|
| `git clone <repo>` | Descarga el proyecto |
| `cd aux_ii_backend` | Entra en la carpeta |
| `cp .env.example .env` | Crea el `.env`, si todavía no existe. Luego complétalo como en el paso 3 |
| `docker compose config --quiet` | Valida la configuración. Si no muestra nada, está bien |
| `docker compose up -d --build` | Construye la imagen y levanta todo en segundo plano |
| `docker compose ps` | Muestra el estado. `db` debe decir `healthy` |
| `docker compose logs -f backend` | Muestra los logs en vivo. Se sale con `Ctrl+C` |
| `curl localhost:3001/api` | Prueba el backend |

Luego abre la documentación en el navegador:

- **En tu PC:** `http://localhost:3001/docs`
- **En una VM:** `http://IP_PUBLICA:3001/docs`, con el puerto 3001 abierto en el firewall o en la red de la nube.

## Paso 6: Probar que los datos persisten

1. Crea un registro desde `/docs`.
2. Ejecuta `docker compose down`. Borra los contenedores, **pero no los volúmenes**.
3. Ejecuta `docker compose up -d`. Crea contenedores nuevos.
4. Consulta el registro: **sigue ahí**.

> **Cuidado:** `docker compose down -v` también elimina los volúmenes, así que **borra los datos**.

## Comandos útiles

| Comando | Qué hace |
|---|---|
| `docker compose stop` | Detiene los contenedores sin borrarlos |
| `docker compose start` | Los vuelve a iniciar |
| `docker compose restart backend` | Reinicia solo el backend |
| `docker compose up -d` | Aplica cambios del `.env` o del Compose |
| `docker compose up -d --build` | Reconstruye la imagen si cambió el código |
| `docker compose exec backend sh` | Entra al contenedor del backend |
| `docker compose exec db mysql -u aux -p aux_db` | Entra a MySQL (usa tu usuario y tu BD; pide la clave) |
| `docker images` | Lista las imágenes |
| `docker volume ls` | Lista los volúmenes |

## Errores comunes

| Error | Causa | Solución |
|---|---|---|
| `npm ci` dice que los archivos no están sincronizados | `package-lock.json` está desactualizado | Ejecutar `npm install` y subir el lockfile a git |
| `ERESOLVE` | Conflicto entre versiones de dependencias | Ajustar los paquetes que indica el mensaje |
| `ECONNREFUSED 127.0.0.1:3306` | `DB_HOST` apunta a `localhost` | Usar `DB_HOST=db` |
| `MYSQL_USER="root"` en los logs de `db` | Se usó `root` como `DB_USER` | Usar otro usuario, por ejemplo `aux` |
| `Access denied for user` | Se cambió la clave en el `.env`, pero el volumen conserva la anterior | Volver a la clave anterior o, si los datos no importan, usar `docker compose down -v` |
| `db` se queda en `starting` | MySQL todavía se está configurando la primera vez | Esperar y revisar con `docker compose logs -f db` |
| `port is already allocated` o `address already in use` | Otro programa usa el puerto 3001 | Cerrarlo o publicar otro puerto, por ejemplo `"3002:3001"` |
| Error al leer el `.env` | Tiene comentarios con `//` | Cambiarlos por `#` |
