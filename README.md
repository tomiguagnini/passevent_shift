# PassEvent Shift

Piloto para clubes. Un jugador elige una cancha, retiene un turno y lo confirma para pagar en efectivo. Recepción administra reservas, cobros en cancha, bloqueos y turnos fijos en la misma agenda.

## Arranque local

Requiere Node.js 24 LTS o posterior, npm y PostgreSQL 18.

```sh
npm ci
```

El Compose publica PostgreSQL en `127.0.0.1:55487`. Si ya tenés PostgreSQL, creá una base dedicada y usá los datos de esa conexión en `DATABASE_URL`.

```sh
docker compose up -d --wait db
```

Copiá `apps/api/.env.example` a `apps/api/.env`, ajustá `DATABASE_URL` si corresponde y cargá `DEMO_ADMIN_PASSWORD` con una clave local de al menos 12 caracteres.

```sh
npm run db:migrate
npm run db:seed
```

En dos terminales:

```sh
npm run dev:api
npm run dev:web
```

- [Reserva pública](http://localhost:5173/club/club-demo)
- [Agenda de recepción](http://localhost:5173/recepcion), con `recepcion@example.test` y la clave elegida.
- [Configuración del club](http://localhost:5173/recepcion/configuracion).

`db:seed` crea dos canchas de 90 minutos con disponibilidad todos los días de 17 a 23. Se puede repetir y conserva la configuración y la clave que ya existen.

## Recorrido de prueba

1. Abrí la reserva pública y elegí mañana. Las dos canchas ofrecen 17:00, 18:30, 20:00 y 21:30.
2. Elegí Cancha 1 a las 20:00, completá los datos del jugador y confirmá el pago en efectivo.
3. En recepción, elegí la misma fecha y comprobá que el turno figura como **Confirmada · A cobrar en cancha**.
4. Volvé a la reserva pública. Cancha 2 conserva su turno de las 20:00.

### Operación diaria

- Desde **Agenda**, elegí la fecha y cargá una reserva manual con nombre, celular y email. El sistema aplica la duración y el precio de la cancha.
- Al recibir efectivo, abrí las acciones de la reserva y registrá el cobro. Si después cancelás el turno, la cancha se libera y el recibo sigue en la caja del club.
- Creá un bloqueo para un mantenimiento o un fijo para un horario que se repite cada semana. Revisá los choques por cancha, fecha y hora antes de confirmar. Desde un turno fijo podés editar o liberar esa fecha, o aplicar el cambio desde esa fecha en adelante.

La disponibilidad pública y las altas o ediciones de horarios en recepción usan una ventana de 14 fechas en la zona horaria del club. Las series se mantienen semana a semana hasta que recepción las cierre. Se puede configurar el WhatsApp del club desde recepción. Para mostrar el enlace general de reclamos, definí `VITE_PASSEVENT_WHATSAPP` en `apps/web/.env` con un número internacional.

## Pruebas

Las pruebas de integración aplican las migraciones a una base PostgreSQL dedicada cuyo nombre termina en `_test`. Con Compose:

```sh
docker compose exec db createdb -U shift shift_test
```

En PowerShell:

```powershell
$env:TEST_DATABASE_URL = 'postgresql://shift:shift_local@127.0.0.1:55487/shift_test'
npm test
npm run typecheck
npm run build
```

La aplicación usa la misma procedencia para la web y la API. En desarrollo Vite hace de proxy para `/api`. Para un despliegue posterior, dirigir `/api` desde la procedencia pública a la API y configurar `APP_ORIGIN`. Si hay un proxy confiable delante de la API, ajustar `TRUST_PROXY_HOPS` a la topología real.

## Estructura y alcance

- `apps/api` contiene Express, los módulos de dominio, las migraciones SQL y las pruebas de integración.
- `apps/web` contiene React, la reserva pública, la agenda y la configuración.
- `AGENTS.md` registra la división de responsabilidades del repositorio.

Quedan por desarrollar los avisos por email, la gestión del turno por enlace y las liquidaciones. La integración con Nave queda al final del plan, incluida la validación del cobro centralizado y del reporte de acreditaciones.
