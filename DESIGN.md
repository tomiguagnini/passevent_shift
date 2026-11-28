---
version: alpha
name: "PassEvent Shift"
description: "Reservas y agenda con el lenguaje visual de la señalética de un club."
colors:
  primary: "#e11d48"
  primary-hover: "#be123c"
  header: "#09090b"
  background: "#fafafa"
  surface: "#ffffff"
  ink: "#18181b"
  muted: "#52525b"
  line: "#d4d4d8"
  control-line: "#71717a"
  dark-line: "#3f3f46"
  soft: "#fff1f2"
  accent: "#fb7185"
  success: "#21624a"
  success-surface: "#e9f5ee"
  danger: "#9f1239"
  danger-surface: "#fcecef"
  warning: "#6a4b00"
  warning-surface: "#fcf1cc"
typography:
  sans:
    fontFamily: "Work Sans Variable, system-ui, sans-serif"
  display:
    fontFamily: "Barlow Condensed, Arial Narrow, sans-serif"
rounded:
  sm: "0.375rem"
  md: "0.625rem"
  lg: "1rem"
spacing:
  page-max: "72rem"
  section-gap: "2rem"
components:
  button: {}
  card: {}
  input: {}
  status: {}
---

# PassEvent Shift

La interfaz combina la tipografía condensada y los botones de esquinas cortas de la cartelera de un club con la paleta zinc y rosa de PassEvent. La cabecera compartida muestra Shift seguido del logo original de PassEvent, que lleva al inicio, y conserva los enlaces Inicio y Clubes. La portada del inicio usa una foto de la cancha a todo el ancho con un degradado oscuro para mantener el contraste del texto. El directorio combina un degradado zinc y rosa oscuro con tarjetas que muestran la foto del club, su precio desde y el acceso a sus horarios. Cuando falta la foto, la tarjeta usa el isotipo de PassEvent. Las grillas operativas usan superficies claras, cabeceras negras y rosa para marcar la fecha elegida. Las horas tienen el mayor contraste dentro de la grilla.

## Uso y lenguaje

El jugador elige una cancha desde el celular. Recepción lee la agenda y cambia horarios desde una pantalla de trabajo. La interfaz usa español rioplatense, pesos argentinos y la fecha y hora del club. El alcance y el mercado provienen del plan de desarrollo de PassEvent Shift.

El inicio presenta Ver clubes y Registrar club como acciones principales. Debajo, Ingresá a tu club abre Recepción. Tras el registro, Canchas y horarios indica el paso pendiente para publicar el club y ofrece su enlace público al guardar los primeros horarios. Configuración reúne el perfil público y los ajustes de cobro, contacto y cancelación.

## Tipografía y composición

Barlow Condensed da jerarquía a títulos, horas y códigos. Work Sans se usa en formularios, explicaciones y navegación. Las cifras de hora y duración usan números tabulares. El escritorio divide la selección y el resumen en dos columnas. En un celular los bloques se apilan y el resumen recibe foco al comenzar la reserva. Los bordes y los fondos organizan niveles. Los estados de turno y cobro tienen texto y color propios.

## Controles

Los botones primarios usan rosa sólido. Las acciones secundarias usan borde o fondo transparente. Las superficies interactivas tienen contraste de foco, área táctil de al menos 44 px y estados visibles de selección, espera y deshabilitado. Los campos preservan el valor al fallar. Los mensajes se ubican junto a la operación. Los errores críticos quedan en texto visible. El movimiento se limita a transiciones breves y se suprime si el sistema pide reducirlo.

El control Mostrar u Ocultar contraseña va dentro del campo y tiene 32 px de alto para caber sin tapar el texto ingresado.

La tarjeta de perfil muestra la foto elegida antes de guardar. La ficha pública coloca la foto y la descripción cerca del nombre del club.

El pie de página reúne el logo de Shift, el contacto de PassEvent y los enlaces legales en todas las vistas. Una línea separa los derechos de autor al pie. La grilla se apila en pantallas angostas y las páginas legales usan una columna de lectura con títulos de sección.

El Inicio de recepción reutiliza la foto y la descripción de la ficha pública, con el nombre del club como título de la vista previa. Al lado está el enlace para abrir o compartir las reservas. Si falta la foto del club, la vista previa muestra las iniciales con el mismo estilo que Configuración. En un celular, las dos tarjetas se apilan.

Las confirmaciones de cancelación y liberación usan el tono de peligro. El resto de la agenda permanece detrás del diálogo hasta aceptar o volver. Una vista previa muestra el horario y el alcance del cambio. Los conflictos identifican la fecha y la ocupación que requiere atención.

El turno del jugador conserva el código destacado de la confirmación y agrupa fecha, horario y cancha en la misma tarjeta. La búsqueda de recepción mantiene un orden por reserva y apila los datos y las acciones cuando falta ancho.

Los correos de confirmación y cancelación muestran la marca Shift y PassEvent sobre zinc oscuro. El fondo rosa suave destaca el código y el botón principal abre el turno. La plantilla de correo usa los colores de Shift en estilos inline y adjunta el logo como imagen PNG para que el mensaje incluya la marca.

Liquidaciones destaca el saldo actual en una tarjeta rosa suave encima del filtro por período. La recaudación online y los giros usan cifras tabulares. El efectivo se indica aparte en la vista del club. La cuenta de operador tiene el detalle de comisión y el control para registrar giros.

El Inicio del operador destaca el saldo disponible a transferir con la misma paleta de Liquidaciones. Debajo, la recaudación, las comisiones y las reservas confirmadas se reúnen bajo el período mensual en tarjetas que se apilan en el celular.

Los paneles autenticados mantienen visible la cabecera de marca al desplazar la página. En escritorio, el lateral zinc con la cuenta y sus secciones queda debajo de la cabecera. La sección activa lleva una marca rosa y un fondo visible. En pantallas estrechas, el botón de tres líneas a la izquierda de la cabecera abre el menú lateral desde ese mismo borde.

La tarjeta de reservas públicas muestra el estado y quién aplicó la pausa. Configuración y Clubes del operador comparten la tarjeta y el diálogo de confirmación. La agenda indica cuándo PassEvent clausuró el club. Los jugadores que abren un enlace pausado ven un aviso y un acceso al directorio.

## Tokens

El archivo [styles.css](apps/web/src/styles.css) es la fuente canónica de variables de ejecución. Las claves de color y radio se corresponden por nombre con `--shift-*`. Las familias son `--shift-font-sans` y `--shift-font-display`, y los límites de página y separación son `--shift-page-max` y `--shift-section-gap`. El mismo archivo adapta las familias y colores principales a Tailwind 4.
