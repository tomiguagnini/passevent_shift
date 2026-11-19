---
version: alpha
name: "PassEvent Shift"
description: "Reservas y agenda con el lenguaje visual de la señalética de un club."
colors:
  primary: "#273b90"
  primary-hover: "#1c2d73"
  header: "#18264f"
  background: "#f5f6fa"
  surface: "#ffffff"
  ink: "#171e32"
  muted: "#505b74"
  line: "#cbd1e1"
  soft: "#e9edf9"
  accent: "#f8d56b"
  success: "#21624a"
  success-surface: "#e9f5ee"
  danger: "#a0203b"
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

La interfaz toma la tipografía condensada, los campos alineados y las marcas de color de la cartelera de horarios de un club. Las horas son el elemento de mayor contraste dentro de la grilla. Las tarjetas de cada cancha comparten una banda de cabecera y casilleros alineados. El celeste índigo agrupa información, el amarillo marca la fecha elegida y el blanco deja espacio para operar.

## Uso y lenguaje

El jugador elige una cancha desde el celular. Recepción lee la agenda y cambia horarios desde una pantalla de trabajo. La interfaz usa español rioplatense, pesos argentinos y la fecha y hora del club. El alcance y el mercado provienen del plan de desarrollo de PassEvent Shift.

## Tipografía y composición

Barlow Condensed da jerarquía a títulos, horas y códigos. Work Sans se usa en formularios, explicaciones y navegación. Las cifras de hora y duración usan números tabulares. El escritorio divide la selección y el resumen en dos columnas. En un celular los bloques se apilan y el resumen recibe foco al comenzar la reserva. Los bordes y los fondos organizan niveles. Los estados de turno y cobro tienen texto y color propios.

## Controles

Los botones primarios usan índigo sólido. Las acciones secundarias usan borde o fondo transparente. Las superficies interactivas tienen contraste de foco, área táctil de al menos 44 px y estados visibles de selección, espera y deshabilitado. Los campos preservan el valor al fallar. Los mensajes se ubican junto a la operación. Los errores críticos quedan en texto visible. El movimiento se limita a transiciones breves y se suprime si el sistema pide reducirlo.

Las confirmaciones de cancelación y liberación usan el tono de peligro. El resto de la agenda permanece detrás del diálogo hasta aceptar o volver. Una vista previa muestra el horario y el alcance del cambio. Los conflictos identifican la fecha y la ocupación que requiere atención.

El turno del jugador conserva el código destacado de la confirmación y agrupa fecha, horario y cancha en la misma tarjeta. La búsqueda de recepción mantiene un orden por reserva y apila los datos y las acciones cuando falta ancho.

Liquidaciones agrupa los saldos por origen. La caja del club usa un fondo neutro y los pagos online usan el fondo índigo suave. Los importes tabulares muestran centavos y los estados identifican qué parte del circuito falta completar.

Los paneles autenticados usan un lateral índigo con la cuenta y las secciones que le corresponden. La sección activa lleva una marca amarilla y un fondo visible. En pantallas estrechas, un botón en la cabecera abre el menú lateral y deja todo el ancho libre para el contenido.

## Tokens

El archivo [styles.css](apps/web/src/styles.css) es la fuente canónica de variables de ejecución. Las claves de color y radio se corresponden por nombre con `--shift-*`. Las familias son `--shift-font-sans` y `--shift-font-display`, y los límites de página y separación son `--shift-page-max` y `--shift-section-gap`. El mismo archivo adapta las familias y colores principales a Tailwind 4.
