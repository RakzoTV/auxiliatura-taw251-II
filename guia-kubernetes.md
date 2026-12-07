# Guía: Kubernetes básico con NestJS

En esta guía vamos a desplegar nuestro backend en Kubernetes, en nuestra propia PC, para ver en la práctica para qué sirve:

- **Escalar**: pasar de 1 a 3 copias del backend con un comando.
- **Repartir**: las peticiones se distribuyen entre las copias.
- **Recuperarse**: si una copia se cae, Kubernetes la reemplaza sola.
- **Conservar los datos**: aunque se borren todas las copias, los datos siguen en la base de datos.

La base de datos PostgreSQL sigue en Docker Compose. Solo el backend va a Kubernetes.

> Antes de empezar, el proyecto debe funcionar con Docker Compose (ver `guia-docker.md`).

## Conceptos básicos

| Concepto | Qué es |
|---|---|
| **Clúster** | Las máquinas donde Kubernetes corre los contenedores. Aquí es una sola: tu PC |
| **Pod** | Donde vive el contenedor del backend |
| **Deployment** | Declara cuántas copias quieres y las mantiene vivas |
| **Service** | Una dirección fija que reparte las peticiones entre los pods |
| **Secret** | Guarda las variables de entorno con claves |

```text
             Kubernetes (Docker Desktop)                           Docker Compose
Cliente ──→ Service :3001 ─┬→ Pod backend 1 ─┐
                           ├→ Pod backend 2 ─┼──→ host.docker.internal:5433 ──→ PostgreSQL
                           └→ Pod backend 3 ─┘                                   volumen pgdata
```

> **Docker ejecuta contenedores. Kubernetes los mantiene vivos, los multiplica y reparte el tráfico entre ellos.**

## Requisitos

- Windows con Docker Desktop, con al menos **4 GB de RAM** para Docker. Si usas WSL2, se ajusta solo.
- El proyecto funcionando con Docker Compose.
- PowerShell.

## Paso 1: Preparar el código

En `src/app.controller.ts`, haz que `/health` muestre el nombre del pod y agrega `/crash`, que solo funciona si `DEMO=true`:

```ts
import { Controller, Get, NotFoundException } from '@nestjs/common';
import { hostname } from 'os';

  @Get("health")
  health() {
    return { status: "ok", pod: hostname() };
  }

  @Get("crash")
  crash() {
    if (process.env.DEMO !== "true") throw new NotFoundException();
    setTimeout(() => process.exit(1), 100);
    return { message: `Apagando ${hostname()}` };
  }
```

- **`hostname()`**: dentro de Kubernetes devuelve el nombre del pod, así se ve quién responde.
- **`setTimeout`**: deja que la respuesta salga antes de apagar el proceso.
- **`DEMO`**: evita que cualquiera pueda tumbar el backend en producción.

## Paso 2: Activar Kubernetes

1. Docker Desktop → **Settings** → **Kubernetes**.
2. Activa **Enable Kubernetes**. Si te deja elegir, usa **kubeadm**.
3. **Apply & restart** y espera a que el ícono de Kubernetes quede en verde. La primera vez tarda unos minutos.

Comprueba:

```powershell
kubectl config use-context docker-desktop
kubectl get nodes
```

- **`use-context`**: hace que `kubectl` hable con el clúster de Docker Desktop.
- **`get nodes`**: debe mostrar `docker-desktop` en estado `Ready`.

## Paso 3: Preparar la base de datos

Los pods no están en la red de Compose, así que **no pueden usar `DB_HOST=db`**. Publicamos PostgreSQL en nuestra PC.

En `docker-compose.yml`, agrega `ports` al servicio `db`:

```yaml
  db:
    # ...lo que ya tienes...
    ports:
      - "127.0.0.1:5433:5432"
```

- **`127.0.0.1`**: solo tu PC puede conectarse.
- **`5433`**: evita chocar con un PostgreSQL instalado en Windows.

Luego:

```powershell
docker compose up -d db
docker compose stop backend
```

- **`up -d db`**: aplica el cambio de puertos a la BD.
- **`stop backend`**: libera el puerto 3001 para Kubernetes. Los datos siguen en PostgreSQL.

### Comprobar que existen las tablas

```powershell
docker compose exec db psql -U <tu_usuario> -d <tu_bd> -c "\dt"
```

Usa el usuario y la BD de tu `.env`. Si aparece la lista de tablas, sigue al paso 4. Si dice `Did not find any relations`, no hay tablas: en el paso 5 usa `DB_SYNC=true` la primera vez.

## Paso 4: Construir la imagen

```powershell
docker compose build backend
docker images aux-backend
```

- **`build`**: construye la imagen `aux-backend:v1` con el código del paso 1.
- **`docker images`**: confirma que existe.

**No hace falta subirla a ningún lado**: con kubeadm, el Kubernetes de Docker Desktop usa las imágenes de tu Docker.

> Cada vez que cambies el código: `docker compose build backend` y luego `kubectl rollout restart deployment backend`.

## Paso 5: Crear el Secret

Crea `.env.k8s` copiando tu `.env` y deja así la conexión a la base de datos:

```dotenv
DB_HOST=host.docker.internal
DB_PORT=5433
DB_SSL=false
DB_SYNC=false
DEMO=true
```

- **`host.docker.internal`**: el nombre que Docker Desktop da a tu PC. Desde un pod, apunta a Windows, donde está publicado PostgreSQL.
- **`DB_PORT=5433`**: el puerto publicado en el paso 3.
- **`DB_SSL=false`**: el PostgreSQL local no usa SSL.
- **`DB_SYNC=false`**: las tablas ya existen, y así 3 pods no intentan modificarlas a la vez.
- **`DEMO=true`**: activa `/api/crash`.

Revisa también:

- **Borra la línea `DATABASE_URL`** si la tienes, por ejemplo con la URL de Neon. Si existe, el backend la usa e ignora `DB_HOST` y `DB_PORT`.
- **Quita las comillas de todos los valores.** A diferencia de Compose, Kubernetes las guarda como parte del valor.
- **Agrega `.env.k8s` al `.gitignore`**, porque tiene claves.

Crea el Secret:

```powershell
kubectl create secret generic backend-env --from-env-file=.env.k8s
```

Convierte cada línea del archivo en una variable dentro del Secret.

> **Si no había tablas:** usa `DB_SYNC=true` y despliega con 1 réplica. Cuando el pod esté `READY`, las tablas ya se crearon. Cambia a `false`, vuelve a crear el Secret (ver "Cambiar el Secret") y recién después escala a 3.

## Paso 6: Crear `k8s/deployment.yaml`

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: backend
spec:
  replicas: 1
  selector:
    matchLabels:
      app: backend
  template:
    metadata:
      labels:
        app: backend
    spec:
      containers:
        - name: backend
          image: aux-backend:v1
          imagePullPolicy: IfNotPresent
          ports:
            - containerPort: 3001
          envFrom:
            - secretRef:
                name: backend-env
          readinessProbe:
            httpGet:
              path: /api/health
              port: 3001
            initialDelaySeconds: 5
            periodSeconds: 5
```

| Parte | Qué hace |
|---|---|
| `apiVersion: apps/v1` | Versión de la API para Deployments |
| `kind: Deployment` | Tipo de recurso |
| `name: backend` | Nombre del Deployment |
| `replicas: 1` | Cuántas copias queremos. Luego escalamos |
| `selector` | Qué pods le pertenecen: los que tienen `app: backend` |
| `template` | El molde con el que se crea cada pod |
| `labels` | Etiqueta del pod. **Debe coincidir** con el `selector` |
| `image` | La imagen construida en el paso 4 |
| `imagePullPolicy: IfNotPresent` | Usa la imagen local y no la busca en internet |
| `containerPort` | Puerto donde escucha Nest |
| `envFrom` | Carga todas las variables del Secret |
| `readinessProbe` | Envía tráfico al pod solo cuando `/api/health` responde |

> **Cuidado con la indentación.** En YAML, `- ` (guion **y espacio**) marca un elemento de lista. `-secretRef:` sin espacio es un error.

## Paso 7: Crear `k8s/service.yaml`

```yaml
apiVersion: v1
kind: Service
metadata:
  name: backend
spec:
  type: LoadBalancer
  selector:
    app: backend
  ports:
    - port: 3001
      targetPort: 3001
```

| Parte | Qué hace |
|---|---|
| `apiVersion: v1` | Versión de la API para Services. **No es `apps/v1`** |
| `kind: Service` | Tipo de recurso |
| `type: LoadBalancer` | En Docker Desktop publica el servicio en `localhost` |
| `selector` | Envía tráfico a los pods con `app: backend` |
| `port` | Puerto por el que se entra |
| `targetPort` | Puerto del contenedor |

## Paso 8: Desplegar

```powershell
kubectl apply -f k8s/
kubectl get pods
kubectl get svc backend
curl.exe localhost:3001/api/health
```

- **`apply -f k8s/`**: crea lo que describen los YAML de la carpeta.
- **`get pods`**: el pod debe quedar `Running` con `READY 1/1`.
- **`get svc`**: la columna `EXTERNAL-IP` debe decir `localhost`.
- **`curl.exe`**: debe responder con el nombre del pod. En PowerShell 5.1, `curl` es otro comando; por eso va con `.exe`.

En el navegador: `http://localhost:3001/docs`.

## Paso 9: La demo

Usa **dos terminales**. En la primera deja corriendo:

```powershell
kubectl get pods -w
```

Muestra en vivo cuándo los pods se crean, mueren o reinician. En la segunda ejecuta lo siguiente.

### 1. Crear réplicas

```powershell
kubectl scale deployment backend --replicas=3
```

Aparecen 2 pods más en segundos.

### 2. Ver el reparto

```powershell
1..10 | ForEach-Object { curl.exe -s localhost:3001/api/health; "" }
```

Responden pods distintos: el Service reparte las peticiones.

### 3. Tumbar un pod

```powershell
curl.exe localhost:3001/api/crash
kubectl delete pod <nombre-de-un-pod>
```

- **`/crash`**: el contenedor se apaga y Kubernetes lo reinicia. Aumenta la columna `RESTARTS`.
- **`delete pod`**: se crea otro pod con un nombre nuevo.
- En ambos casos, los demás pods **siguen respondiendo**.

> Pregunta antes de borrar: *"¿cuántos pods habrá en 10 segundos?"*. Siguen siendo 3, porque el Deployment mantiene la cantidad que declaramos.

### 4. Crear un dato

Desde `/docs`, inicia sesión y crea un registro. Guarda el token.

### 5. Cortar todo

```powershell
kubectl scale deployment backend --replicas=0
curl.exe localhost:3001/api/health
```

No queda ningún pod y la API no responde.

### 6. Levantar todo

```powershell
kubectl scale deployment backend --replicas=3
```

Cuando estén `READY`, consulta el registro:

- **El dato sigue ahí**, porque está en PostgreSQL y no dentro de los pods.
- **El token sigue sirviendo**, porque el JWT no se guarda en ningún pod: cualquiera lo valida con el mismo `JWT_SECRET`.

Por eso un backend que se va a escalar **no debe guardar datos dentro del contenedor**.

## Comandos útiles

| Comando | Qué hace |
|---|---|
| `kubectl get pods -o wide` | Pods con más detalle |
| `kubectl describe pod <nombre>` | Eventos y errores de un pod |
| `kubectl logs <nombre>` | Logs de un pod |
| `kubectl logs -l app=backend --prefix` | Logs de todos los pods del backend |
| `kubectl rollout restart deployment backend` | Recrea los pods, por ejemplo con una imagen nueva |
| `kubectl get secret backend-env -o yaml` | Muestra el Secret. Base64 **no es cifrado** |

### Cambiar el Secret

Kubernetes no actualiza un Secret desde el archivo. Hay que borrarlo, crearlo de nuevo y recrear los pods:

```powershell
kubectl delete secret backend-env
kubectl create secret generic backend-env --from-env-file=.env.k8s
kubectl rollout restart deployment backend
```

## Limpiar

```powershell
kubectl delete -f k8s/
kubectl delete secret backend-env
docker compose up -d backend
```

Elimina los recursos y el Secret, y vuelve a levantar el backend en Compose. Si ya no lo usarás, desactiva Kubernetes en Docker Desktop para liberar RAM.

## Errores comunes

| Error | Causa | Solución |
|---|---|---|
| `no matches for kind "Service" in version "apps/v1"` | `apiVersion` incorrecto en el Service | Usar `apiVersion: v1` |
| `cannot unmarshal object ... envFrom` | Falta el espacio en `- secretRef` o la indentación está mal | Revisar el paso 6 |
| `Unable to connect to the server` | Kubernetes no arrancó o el contexto es otro | Revisar Docker Desktop y `kubectl config use-context docker-desktop` |
| `ErrImageNeverPull` o `ImagePullBackOff` | El clúster no ve la imagen | Usar kubeadm y confirmar con `docker images` que existe `aux-backend:v1` |
| `CrashLoopBackOff` | El backend falla al arrancar | Revisar `kubectl logs <pod>` |
| `ECONNREFUSED` o `ENOTFOUND host.docker.internal` | Los pods no llegan a PostgreSQL | Ver `docker compose ps`. Si sigue, publica `"5433:5432"` sin `127.0.0.1` |
| `The server does not support SSL connections` | `DB_SSL=true` con el PostgreSQL local | Usar `DB_SSL=false` |
| `relation "..." does not exist` | No hay tablas en el PostgreSQL local | Ver "Si no había tablas" en el paso 5 |
| Se conecta a otra BD (por ejemplo Neon) | Quedó `DATABASE_URL` en `.env.k8s` | Borrar la línea y cambiar el Secret |
| Pod en `Running` pero `READY 0/1` | `/api/health` no responde | Ver `kubectl describe pod <pod>` |
| El Service queda en `<pending>` | El 3001 sigue ocupado | `docker compose stop backend` |
| Error de clave o de correo | Comillas en `.env.k8s` | Quitarlas y cambiar el Secret |
| El código nuevo no aparece | Los pods siguen con la imagen anterior | `docker compose build backend` y `kubectl rollout restart deployment backend` |
| `/api/crash` devuelve 404 | Falta `DEMO=true` | Agregarlo y cambiar el Secret |

> Publicar `"5433:5432"` sin `127.0.0.1` deja PostgreSQL accesible desde otras máquinas si el firewall de Windows lo permite. Úsalo solo como plan B.

## Para seguir aprendiendo

- **Actualizaciones sin cortes**: `kubectl set image` y `kubectl rollout undo`.
- **ConfigMap**: para variables que no son secretas.
- **Ingress**: para entrar por un dominio en vez de un puerto.
- **Autoescalado (HPA)**: más pods cuando sube el uso de CPU.
