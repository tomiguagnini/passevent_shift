# Contrato de interacción de Shift

Los criterios de reserva, ocupación, efectivo y membresía provienen del plan de desarrollo de PassEvent Shift. La API valida estos criterios. La interfaz usa español de Argentina, moneda ARS y calendario del club. El objetivo de accesibilidad es WCAG 2.2 AA.

| Capability | Canonical owner | Source of truth | Allowed variants | Verification |
|---|---|---|---|---|
| Form | `apps/web/src/shared/ui.tsx` | Etiquetas, campos y avisos compartidos | Validación por formulario y errores de API | Enviar con datos incompletos y revisar el foco del primer error |
| Date | `Agenda`, `BookingSearch` y `ClubSettings` | Fecha del club y franjas semanales desde la API | Controles nativos de fecha y hora en recepción. Botones de fecha dentro del rango del club en la reserva pública. | Cambiar el día y comprobar la agenda y la disponibilidad |
| Select/Listbox | `Reception` y `SelectField` | Membresías, canchas, estados, alcance de cambios en fijos y unidades de cancelación | Controles nativos de selección | Cambiar de club o cancha y comprobar que la API recibe la selección correcta |
| Agenda | `Agenda` | Datos de la API y parámetros de ruta | Tabla semántica por club y día que reúne reservas, turnos fijos y bloqueos, con scroll horizontal en pantallas estrechas | Abrir la fecha ocupada y comprobar el turno o bloqueo y el estado del cobro |
| Dialog | `Dialog` | Confirmaciones de recepción y del jugador, historial de avisos y salida de edición | Modal nativo con contenido propio, foco dentro al abrir e interacción con Escape | Abrir con teclado, recorrer los controles y comprobar el retorno del foco |
| Search | `BookingSearch` | Búsqueda del club y paginación de la API | Envío explícito o después de 300 ms con dos caracteres o un filtro. Al borrar el texto, el foco vuelve al campo. | Buscar por código y por celular con separadores |
| Scrollbar | `apps/web/src/styles.css` | Variables globales de estilo | Colores del sistema para alto contraste | Revisar el scroll de la tabla sin desbordar la página |
| CRUD | `ClubSettings`, `ScheduleOperation` y `ConfirmAgendaAction` | Persistencia por API | Ajustes, altas y cambios de horarios, cobros, cancelaciones y liberaciones | Guardar un cambio y volver a leer el valor desde la API |

## Flujos

| Operación | Confirmación y destino | Recuperación |
|---|---|---|
| Tomar un turno | Formulario enfocado con cancha, hora, precio y vencimiento | Si otro jugador lo tomó, se actualizan los horarios y se conserva la fecha. |
| Confirmar en efectivo | Código de turno en el resumen y aviso de pago en cancha | La API autoriza y confirma. Si falla la conexión, se mantienen los datos para volver a intentar. |
| Volver a elegir | Se libera la retención activa y se actualiza la disponibilidad | La API expira la retención si se cierra la página sin liberarla. |
| Iniciar sesión | Acceso a la agenda mediante cookie de sesión | Las credenciales quedan en el formulario durante un error. Una sesión vencida vuelve al ingreso. |
| Guardar ajustes | Se actualiza la configuración y se confirma junto al formulario | Los datos se mantienen ante un error. Un cambio de cancha usa el guardado explícito. |
| Cargar un turno manual, bloqueo o fijo | Se revisa cancha, fecha y horario. Al guardar, la agenda muestra el item en la fecha elegida. | Los conflictos de vista previa o al guardar detallan fecha, hora y tipo de ocupación. Los campos conservan sus valores para corregirlos. |
| Editar o liberar un turno fijo | Recepción elige una fecha o esa fecha y las siguientes. La confirmación muestra el alcance y la agenda se actualiza. | La API vuelve a verificar conflictos al aplicar y devuelve detalles de los horarios ocupados. |
| Registrar efectivo o cancelar un turno | La confirmación identifica el turno y, para el efectivo, el importe. El resultado conserva el estado del cobro cuando corresponde. | Un error permite volver al formulario o reintentar. |
| Liberar un bloqueo | La confirmación identifica cancha, fecha y horario. La agenda se actualiza al liberar. | Un error queda visible dentro de la confirmación. |
| Consultar y cancelar el turno propio | El enlace privado abre el turno con su código, estado y política. Una confirmación explícita cancela el turno cuando la API lo permite. | Si la política o el cobro cambian al confirmar, se actualiza la vista. El WhatsApp configurado ofrece contacto con el club. |
| Buscar reservas | Los filtros aplican sobre la página inicial y permiten volver a la agenda del día o abrir los avisos del turno. | Se mantienen los filtros ante un error y se ofrece reintentar. Los resultados descartan respuestas reemplazadas por otra búsqueda. |
| Consultar avisos | El detalle indica el tipo, estado y cantidad de intentos. El modo de prueba identifica el aviso como guardado. | Los avisos pendientes se vuelven a consultar y siempre se puede actualizar manualmente. |

Las lecturas cancelan solicitudes superadas. Las mutaciones esperan confirmación de la API y bloquean el envío repetido mientras están pendientes. El token de una retención vive en memoria. La aplicación entrega el código visible de reserva después de confirmar. La validación de servidor puede elevar errores a nivel de campo o formulario.

La búsqueda conserva el texto, los filtros y la página en el estado de la pantalla. El texto puede contener el celular o email del jugador, por lo que se envía en el cuerpo de la consulta. La autorización del turno propio usa el fragmento del enlace privado y el encabezado de autorización al consultar la API.
