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

Definí también `BOOKING_LINK_SECRET` para conservar los enlaces de turno entre reinicios. Generá un valor y guardalo en el mismo archivo.

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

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

### Gestión del turno

- Después de confirmar, **Ver mi turno** abre la ficha privada del jugador. El email de confirmación incluye el mismo enlace, el código de turno y los datos del club, la cancha y el horario.
- En **Configuración**, habilitá la cancelación desde el enlace y fijá la anticipación mínima. Los clubes existentes conservan la gestión por recepción hasta que activen la opción. El Club Demo se crea con cancelación habilitada hasta el inicio. Los turnos ya cobrados se gestionan en recepción.
- En **Buscar reservas**, ingresá código, nombre, email o celular. También podés filtrar por fecha, cancha y estado. **Ver avisos** muestra el estado de los correos de esa reserva.

Las confirmaciones y cancelaciones crean avisos en cola. El trabajador procesa la cola y reintenta las entregas fallidas. En desarrollo los guarda como archivos `.eml` en `apps/api/.local/mail`, o en `MAIL_PREVIEW_DIR` si se configura. En recepción figuran como **Guardado para prueba**. Para enviar por SMTP configurá `SMTP_URL`, `MAIL_FROM` y `APP_ORIGIN` con el dominio público. En producción `BOOKING_LINK_SECRET` es obligatorio.

### Liquidaciones con datos de prueba

Con las migraciones y el club demo ya cargados, definí `DEMO_OPERATOR_PASSWORD` en `apps/api/.env` con una clave local de al menos 12 caracteres y ejecutá:

```sh
npm run db:seed:settlements
```

- [Operación de liquidaciones](http://localhost:5173/recepcion/operador) con `operador@example.test`. La cuenta de operador puede conciliar lotes, configurar la frecuencia de cada club, cerrar períodos y registrar transferencias ya realizadas con una referencia bancaria.
- [Informe por club](http://localhost:5173/recepcion/liquidaciones) con `recepcion@example.test`. Elegí **Club Liquidaciones A** en el selector para abrir el informe y descargar el detalle de un cierre por reserva.

El lote simulado de **$145.500** deja **$97.000** disponibles para Club Liquidaciones A y **$48.500** para Club Liquidaciones B. La caja de A muestra **$30.000** de efectivo cobrado, y el informe muestra **$20.000** online pendientes de acreditación. Elegí un período que incluya la fecha en la que cargaste el ejemplo. La carga de datos se puede repetir y conserva los cierres y las transferencias ya registradas.

Al conciliar, el importe bancario debe coincidir con la suma neta de las referencias del lote. Los lotes con diferencias se guardan en revisión. La vista previa de cierre aplica las deducciones registradas por movimiento e incluye los saldos anteriores pendientes. Los saldos negativos quedan a compensar con un próximo ingreso.

En **Liquidaciones por club**, el operador define un porcentaje general y puede configurar un recargo visible para cada club. Con un recargo visible del 5% sobre un turno de $10.000, el detalle del pago online muestra $500 de costo de servicio y $10.500 de total. Si el recargo queda vacío o en 0, el cliente ve un total de $10.000 y el porcentaje general se descuenta del bruto online del club. El porcentaje general comienza en 0 hasta que el operador lo configure. Cada movimiento conserva el cargo aplicado y lo informa en la liquidación y su CSV. Las devoluciones y los contracargos revierten el cargo de servicio en proporción al monto ajustado. La cotización está preparada para el futuro checkout con Nave.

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

Sigue el ensayo de operación con un club real. La integración con Nave queda al final del plan, incluida la validación del cobro centralizado y del reporte de acreditaciones.
