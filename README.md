# PassEvent Shift

Piloto para clubes. Un jugador elige una cancha, retiene un turno y paga en cancha o con Mercado Pago según la configuración del club. Recepción administra reservas, cobros, bloqueos y turnos fijos en la misma agenda.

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

- [Inicio](http://localhost:5173/) y [clubes con reservas habilitadas](http://localhost:5173/clubes).
- [Registro de un club](http://localhost:5173/registrar-club).
- [Reserva pública del Club Demo](http://localhost:5173/club/club-demo).
- [Inicio de recepción](http://localhost:5173/recepcion), con `recepcion@example.test` y la clave elegida. Muestra la ficha pública y el enlace para compartir las reservas.
- [Agenda de recepción](http://localhost:5173/recepcion/agenda).
- [Configuración del club](http://localhost:5173/recepcion/configuracion).
- [Canchas y horarios](http://localhost:5173/recepcion/canchas).

`db:seed` crea dos canchas de 90 minutos con disponibilidad todos los días de 17 a 23. Se puede repetir y conserva la configuración y la clave que ya existen.

## Producción

1. Creá una base PostgreSQL dedicada con backups. Para aplicar las migraciones, el usuario de la base debe poder crear tablas y activar `btree_gist` y `unaccent`. Si tu proveedor administra las extensiones, habilitalas antes de migrar.
2. Usá [el ejemplo de la API](apps/api/.env.example) para completar `apps/api/.env` o cargar las variables desde el gestor de secretos del hosting. Definí `NODE_ENV=production`, `DATABASE_URL`, `APP_ORIGIN` con el dominio público HTTPS y un `BOOKING_LINK_SECRET` persistente. Completá el bloque de operador para crear la primera cuenta de administrador superior, el de correo para enviar avisos y el de Mercado Pago para cobrar online.
3. Dirigí el tráfico de todo el dominio al puerto de Shift detrás de un proxy o balanceador que termine HTTPS. Ajustá `TRUST_PROXY_HOPS` al número de proxies confiables. El proxy debe reemplazar los encabezados de reenvío recibidos del cliente y permitir hasta 3 MiB para las fotos.

### Arranque con Node

Aplicá las migraciones antes del primer arranque y cada vez que una versión agregue una. Hacé un backup antes de actualizar una base con datos.

```sh
npm ci --include=dev
npm run build
npm run db:migrate:prod
npm start
```

### Arranque con Docker

La imagen incluye Node 24, la web compilada y la API. Usá una base PostgreSQL accesible desde los contenedores.

```sh
docker build -t passevent-shift .
docker run --rm --env-file apps/api/.env -e NODE_ENV=production passevent-shift node apps/api/dist/migrate-cli.js
docker run -d --name passevent-shift --restart unless-stopped --stop-timeout 60 --env-file apps/api/.env -e NODE_ENV=production -p 127.0.0.1:3001:3001 passevent-shift
```

La publicación del puerto del ejemplo supone que el proxy corre en el mismo servidor. Si el proxy corre en otro contenedor, conectalo a la misma red y dirigí el tráfico al puerto interno de Shift.

### Backend en Railway y web en Vercel

Podés conectar el mismo repositorio a los dos servicios. Usá la raíz del repositorio en ambos proyectos para que encuentren el lockfile y los workspaces. Elegí primero el dominio público que va a usar Vercel, porque Railway lo necesita como `APP_ORIGIN`. Los enlaces de reserva y el retorno de Mercado Pago usan ese dominio.

**Railway**

1. Creá un servicio de aplicación y otro de PostgreSQL en el mismo proyecto. En el servicio de la API, configurá `RAILWAY_DOCKERFILE_PATH=Dockerfile.railway` y `DATABASE_URL=${{Postgres.DATABASE_URL}}`, adaptando `Postgres` al nombre del servicio de base de datos. La imagen inicia únicamente la API con Node 24.
2. En **Variables**, usá [el ejemplo de la API](apps/api/.env.example). Cargá `APP_ORIGIN=https://<dominio-de-vercel>` y un `BOOKING_LINK_SECRET` persistente. Cargá también `OPERATOR_EMAIL`, `OPERATOR_PASSWORD` y las credenciales de Amazon SES y Mercado Pago. Railway asigna `PORT`. Ajustá `TRUST_PROXY_HOPS` a la cadena de proxies del servicio.
3. En **Deploy**, configurá **Pre-deploy Command** como `node apps/api/dist/migrate-cli.js` y el **Healthcheck Path** como `/api/ready`. En **Networking**, generá el dominio HTTPS público para la API.
4. En Mercado Pago, registrá `https://<dominio-de-railway>/api/webhooks/mercadopago` para el evento **Pagos**. Guardá la clave de firma en Railway. Los jugadores volverán a `/pago` en Vercel.

La conexión SMTP de Shift requiere un plan Railway Pro o superior. Con SMTP sin configurar, los avisos quedan en cola. [Correo saliente en Railway](https://docs.railway.com/networking/outbound-networking#email-delivery).

**Vercel**

1. Importá la raíz del repositorio y elegí Node 24.x. [La configuración de Vercel](vercel.mjs) compila el workspace de la web, publica `apps/web/dist` y habilita las rutas directas de React.
2. Agregá `SHIFT_API_ORIGIN=https://<dominio-de-railway>` como variable de **Production**, sin `/api`. Vercel reenvía las peticiones de `/api` a Railway y mantiene el dominio de la web en el navegador, incluida la sesión de recepción.
3. Desplegá y verificá `/api/ready` desde el dominio de Vercel. Probá ingresar a recepción, recargar una ruta interna y abrir las páginas legales desde el pie. Para probar el inicio de sesión desde un dominio Preview, usá una API de pruebas con ese dominio como `APP_ORIGIN`.

Antes del lanzamiento público, completá en los textos legales la razón social, el CUIT y el domicilio del responsable. Revisá la política de conservación de datos y el canal de revocación a distancia, incluido el registro y la respuesta a las solicitudes. El sitio ofrece por ahora el contacto de atención por WhatsApp. [Protección de datos personales](https://www.argentina.gob.ar/normativa/nacional/ley-25326-64790/actualizacion) y [revocación de contrataciones a distancia](https://www.argentina.gob.ar/normativa/nacional/norma-417152/texto).

### Verificar el despliegue

- Consultá `/api/ready` en el dominio público. Devuelve `200` cuando la API puede consultar PostgreSQL y `503` si pierde la conexión. `/api/health` comprueba que el proceso responde.
- Registrá el primer club desde la web y verificá el recorrido de reserva. Si configuraste el correo, comprobá que llegue el aviso con un enlace al dominio público. Probá el checkout, el webhook y las devoluciones de Mercado Pago en un entorno de pruebas antes de habilitarlo por club.
- Ingresá a **Recepción** con el correo y la contraseña del operador configurados en el servidor. La sesión debe abrir el **Inicio** del operador.

### Operador de producción

Definí `OPERATOR_EMAIL` y `OPERATOR_PASSWORD` antes de publicar el registro de clubes. El primer arranque crea la cuenta con acceso de operador y guarda la contraseña como hash. Si la cuenta de operador ya existe, el arranque verifica la contraseña configurada. Podés retirar ambas variables después del alta y seguir ingresando con la cuenta creada.

Para asignar el rol a una cuenta que ya existía, comprobá primero quién controla esa cuenta y ejecutá en el servidor `npm run admin:grant-operator -- correo@tudominio.com`. Con Docker, ejecutá `docker exec passevent-shift node apps/api/dist/grant-operator-cli.js correo@tudominio.com`.

### Correo con Amazon SES

Completá `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` y `MAIL_FROM` en Railway. Usá el endpoint y las credenciales SMTP de la misma región. Con `587`, Shift exige STARTTLS. Con `465`, usa TLS directo. `MAIL_FROM` debe pertenecer a una identidad verificada de SES. Si SES está en sandbox, solicitá acceso de producción para enviar a destinatarios sin verificar. [Credenciales SMTP](https://docs.aws.amazon.com/ses/latest/dg/smtp-credentials.html) y [salir del sandbox de SES](https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html).

### Fotos de los clubes con Cloudinary

En Cloudinary, abrí **Settings → API Keys** y completá `CLOUDINARY_URL=cloudinary://API_KEY:API_SECRET@CLOUD_NAME` en `apps/api/.env` para desarrollo o en las variables de la API en producción. Reiniciá la API después de cambiar la variable. [Credenciales de Cloudinary](https://cloudinary.com/documentation/developer_onboarding_faq_find_credentials).

Las nuevas fotos que se guarden con esa configuración se entregan desde Cloudinary. PostgreSQL conserva la referencia y la versión de la foto. Las fotos anteriores siguen disponibles y pasan a Cloudinary cuando se reemplazan. Con la variable vacía, las nuevas fotos se guardan en PostgreSQL.

## Recorrido de prueba

1. Abrí la reserva pública y elegí mañana. Las dos canchas ofrecen 17:00, 18:30, 20:00 y 21:30.
2. Elegí Cancha 1 a las 20:00, completá los datos del jugador y confirmá el pago en efectivo.
3. En recepción, elegí la misma fecha y comprobá que el turno figura como **Confirmada · A cobrar en cancha**.
4. Volvé a la reserva pública. Cancha 2 conserva su turno de las 20:00.

### Registrar y publicar un club

1. Desde **Inicio**, elegí **Registrar club** y creá la cuenta con el nombre del club, tu email y una contraseña.
2. En **Canchas y horarios**, elegí **Cargar primera cancha**. Indicá el nombre, el precio, la duración y al menos un horario semanal. El fin se calcula con la duración y cada horario nuevo toma el fin del último de ese día como inicio.
3. Guardá la cancha. El club aparece automáticamente en **Clubes** si tiene un horario reservable y un método de pago habilitado.

Los clubes nuevos empiezan con un recargo online del 15% visible en el checkout. El efectivo se cobra en cancha y aparece por separado en la vista del club.

### Pago online con Mercado Pago

1. En **Tus integraciones**, abrí la app **PassEvent Shift** de Checkout Pro. Para probar con el vendedor de prueba, cargá su Access Token en `MERCADO_PAGO_ACCESS_TOKEN`. Usá un comprador de prueba separado. El servidor utiliza el token y el navegador abre el checkout alojado por Mercado Pago. [Cuentas de prueba de Checkout Pro](https://www.mercadopago.com.ar/developers/es/docs/checkout-pro-preferences/test-accounts).
2. Registrá `https://<dominio-de-la-api>/api/webhooks/mercadopago` para el evento **Pagos** y guardá la clave de firma en `MERCADO_PAGO_WEBHOOK_SECRET`. Usá el `APP_ORIGIN` HTTPS de la web para el retorno del checkout. Cargá ambos secretos en la API. [Webhooks de Checkout Pro](https://www.mercadopago.com.ar/developers/es/docs/checkout-pro-preferences/additional-settings/optional-notifications).
3. Abrí **Configuración** en recepción y activá **Permitir pagar online con Mercado Pago**. En la reserva pública de un turno con precio, elegí **Online con Mercado Pago** si también aparece efectivo. El pago online está disponible hasta 15 minutos antes del turno.

Shift usa Checkout Pro por preferencias. Antes de confirmar un turno, verifica el pago, la moneda, el importe y la referencia de la reserva en Mercado Pago. El checkout cobra el precio y el cargo de servicio fijados en la reserva. Los pagos confirmados actualizan automáticamente el saldo del club.

Esta integración usa dos secretos de Mercado Pago en la API, `MERCADO_PAGO_ACCESS_TOKEN` y `MERCADO_PAGO_WEBHOOK_SECRET`. `APP_ORIGIN` define el dominio de regreso. El checkout se abre con el enlace que devuelve Mercado Pago y funciona sin Public Key en Vercel ni credenciales OAuth adicionales.

En **Buscar reservas → Ver pago online** podés consultar el estado o solicitar una devolución total. Los cobros que llegan después del vencimiento quedan disponibles para devolver. Shift descuenta las devoluciones confirmadas y reserva el saldo correspondiente a devoluciones en verificación.

Para consultar o devolver pagos históricos de Nave, conservá el bloque de credenciales históricas y su webhook si todavía los usás. El historial y sus movimientos quedan disponibles en Shift.

### Operación diaria

- Desde **Agenda**, elegí la fecha y cargá una reserva manual con nombre, celular y email. El sistema aplica la duración y el precio de la cancha.
- Al recibir efectivo, abrí las acciones de la reserva y registrá el cobro. Si después cancelás el turno, la cancha se libera y el recibo sigue en la caja del club.
- Creá un bloqueo para un mantenimiento o un fijo para un horario que se repite cada semana. Revisá los choques por cancha, fecha y hora antes de confirmar. Desde un turno fijo podés editar o liberar esa fecha, o aplicar el cambio desde esa fecha en adelante.

La disponibilidad pública y las altas o ediciones de horarios en recepción usan una ventana de 14 fechas en la zona horaria del club. Las series se mantienen semana a semana hasta que recepción las cierre. Se puede configurar el WhatsApp del club desde recepción. El pie de página muestra el WhatsApp de atención de PassEvent y los enlaces de redes y legales.

### Gestión del turno

- Después de confirmar, **Ver mi turno** abre la ficha privada del jugador. El email de confirmación incluye el mismo enlace, el código de turno y los datos del club, la cancha y el horario.
- En **Configuración**, habilitá la cancelación desde el enlace y fijá la anticipación mínima. Los clubes existentes conservan la gestión por recepción hasta que activen la opción. El Club Demo se crea con cancelación habilitada hasta el inicio. Los turnos ya cobrados se gestionan en recepción.
- En **Buscar reservas**, ingresá código, nombre, email o celular. También podés filtrar por fecha, cancha y estado. **Ver avisos** muestra el estado de los correos de esa reserva.

Las confirmaciones y cancelaciones crean avisos en cola. El trabajador procesa la cola y reintenta las entregas fallidas. En desarrollo, con SMTP deshabilitado, los guarda como archivos `.eml` en `apps/api/.local/mail` o en `MAIL_PREVIEW_DIR` si se configura. En recepción figuran como **Guardado para prueba**.

### Saldo y giros por club

- En el [Inicio del operador](http://localhost:5173/recepcion/operador) se ve el saldo disponible a transferir de todos los clubes y la actividad del mes. La recaudación mensual agrupa el online con el efectivo registrado y muestra ambos importes por separado.
- En [Liquidaciones por club](http://localhost:5173/recepcion/operador/liquidaciones), el operador ve la recaudación online, la comisión de PassEvent y el saldo actual. PassEvent absorbe los costos del proveedor de pagos. Los cobros en efectivo aparecen en la vista del club como dato de caja, sin comisión ni efecto sobre el saldo online.
- Para registrar una transferencia o un depósito ya realizado al club, elegí **Registrar transferencia o depósito**. Ingresá el importe y un texto de referencia. Si dejás vacía la fecha, se usa la actual en Argentina. El giro se descuenta del saldo y su importe no puede exceder lo disponible.
- En [Liquidaciones](http://localhost:5173/recepcion/liquidaciones), recepción elige un rango de fechas para ver lo recaudado y los giros del período. El saldo actual toma toda la recaudación y los giros registrados.

Para un turno de $10.000, un recargo al cliente del 15% implica que el jugador paga $11.500 y el saldo del club suma $10.000. Con un descuento interno del 15%, el cliente paga $10.000 y el saldo suma $8.500. La configuración y el importe de la comisión se muestran en la vista de operador. Las devoluciones confirmadas revierten el importe correspondiente y su comisión. Shift reserva el importe disponible de un pago mientras verifica una devolución.

### Datos de prueba de liquidaciones

Con las migraciones y el club demo ya cargados, definí `DEMO_OPERATOR_PASSWORD` en `apps/api/.env` con una clave local de al menos 12 caracteres y ejecutá:

```sh
npm run db:seed:settlements
```

- Ingresá como operador con `operador@example.test` o como recepción con `recepcion@example.test` y elegí **Club Liquidaciones A**. Usá un período que incluya la fecha en que cargaste el ejemplo. La carga de datos se puede repetir y conserva los giros ya registrados.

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

La aplicación usa el mismo origen para la web y la API. En desarrollo, Vite hace de proxy para `/api`.

## Estructura y alcance

- `apps/api` contiene Express, los módulos de dominio, las migraciones SQL y las pruebas de integración.
- `apps/web` contiene React, la reserva pública, la agenda y la configuración.
- `AGENTS.md` registra la división de responsabilidades del repositorio.
