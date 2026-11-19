# Contrato de interacción de Shift

Los criterios de reserva, ocupación, efectivo y membresía provienen del plan de desarrollo de PassEvent Shift. La API valida estos criterios. La interfaz usa español de Argentina, moneda ARS y calendario del club. El objetivo de accesibilidad es WCAG 2.2 AA.

| Capability | Canonical owner | Source of truth | Allowed variants | Verification |
|---|---|---|---|---|
| Form | `apps/web/src/shared/ui.tsx` | Etiquetas, campos y avisos compartidos | Validación por formulario y errores de API | Enviar con datos incompletos y revisar el foco del primer error |
| Date | `Agenda`, `BookingSearch`, `ClubSettings` y `SettlementReport` | Fecha local del club para reservas y hora argentina para liquidaciones | Controles nativos de fecha y hora en recepción. Botones de fecha dentro del rango del club en la reserva pública. | Cambiar fechas y comprobar los datos del período |
| Select/Listbox | `Reception` y `SelectField` | Membresías, canchas, estados, alcance de cambios en fijos y unidades de cancelación | Controles nativos de selección | Cambiar de club o cancha y comprobar que la API recibe la selección correcta |
| Agenda | `Agenda` | Datos de la API y parámetros de ruta | Tabla semántica por club y día que reúne reservas, turnos fijos y bloqueos, con scroll horizontal en pantallas estrechas | Abrir la fecha ocupada y comprobar el turno o bloqueo y el estado del cobro |
| Dialog | `Dialog` | Confirmaciones de recepción y del jugador, historial de avisos, cierres y conciliación | Modal nativo con contenido propio, foco dentro al abrir e interacción con Escape | Abrir con teclado, recorrer los controles y comprobar el retorno del foco |
| Workspace navigation | `ReceptionShell` | Rol y membresías de la sesión | Lateral fijo en escritorio y menú lateral modal en pantallas estrechas | Ingresar con ambas cuentas, verificar la sección activa y abrir y cerrar el menú con teclado y toque |
| Search | `BookingSearch` | Búsqueda del club y paginación de la API | Envío explícito o después de 300 ms con dos caracteres o un filtro. Al borrar el texto, el foco vuelve al campo. | Buscar por código y por celular con separadores |
| Scrollbar | `apps/web/src/styles.css` | Variables globales de estilo | Colores del sistema para alto contraste | Revisar el scroll de la tabla sin desbordar la página |
| CRUD | `ClubSettings`, `ScheduleOperation` y `ConfirmAgendaAction` | Persistencia por API | Ajustes, altas y cambios de horarios, cobros, cancelaciones y liberaciones | Guardar un cambio y volver a leer el valor desde la API |

## Flujos

| Operación | Confirmación y destino | Recuperación |
|---|---|---|
| Tomar un turno | Formulario enfocado con cancha, hora, precio y vencimiento | Si otro jugador lo tomó, se actualizan los horarios y se conserva la fecha. |
| Confirmar en efectivo | Código de turno en el resumen y aviso de pago en cancha | La API autoriza y confirma. Si falla la conexión, se mantienen los datos para volver a intentar. |
| Volver a elegir | Se libera la retención activa y se actualiza la disponibilidad | La API expira la retención si se cierra la página sin liberarla. |
| Iniciar sesión | Desde `/recepcion` la cuenta de recepción abre la agenda y la de operador abre Liquidaciones por club. Cada panel ofrece su propia navegación. | Las credenciales quedan en el formulario durante un error. Una sesión vencida vuelve al ingreso. |
| Abrir una sección con otra cuenta | El aviso explica qué acceso requiere la sección. Si hay un panel disponible, ofrece abrirlo. | Cambiar de cuenta vuelve al ingreso en la misma página. |
| Guardar ajustes | Se actualiza la configuración y se confirma junto al formulario | Los datos se mantienen ante un error. Un cambio de cancha usa el guardado explícito. |
| Cargar un turno manual, bloqueo o fijo | Se revisa cancha, fecha y horario. Al guardar, la agenda muestra el item en la fecha elegida. | Los conflictos de vista previa o al guardar detallan fecha, hora y tipo de ocupación. Los campos conservan sus valores para corregirlos. |
| Editar o liberar un turno fijo | Recepción elige una fecha o esa fecha y las siguientes. La confirmación muestra el alcance y la agenda se actualiza. | La API vuelve a verificar conflictos al aplicar y devuelve detalles de los horarios ocupados. |
| Registrar efectivo o cancelar un turno | La confirmación identifica el turno y, para el efectivo, el importe. El resultado conserva el estado del cobro cuando corresponde. | Un error permite volver al formulario o reintentar. |
| Liberar un bloqueo | La confirmación identifica cancha, fecha y horario. La agenda se actualiza al liberar. | Un error queda visible dentro de la confirmación. |
| Consultar y cancelar el turno propio | El enlace privado abre el turno con su código, estado y política. Una confirmación explícita cancela el turno cuando la API lo permite. | Si la política o el cobro cambian al confirmar, se actualiza la vista. El WhatsApp configurado ofrece contacto con el club. |
| Buscar reservas | Los filtros aplican sobre la página inicial y permiten volver a la agenda del día o abrir los avisos del turno. | Se mantienen los filtros ante un error y se ofrece reintentar. Los resultados descartan respuestas reemplazadas por otra búsqueda. |
| Consultar avisos | El detalle indica el tipo, estado y cantidad de intentos. El modo de prueba identifica el aviso como guardado. | Los avisos pendientes se vuelven a consultar y siempre se puede actualizar manualmente. |
| Consultar liquidaciones | El club elige un período, consulta saldos y abre un cierre para ver sus líneas y descargar el CSV. | La consulta conserva período y página en la URL. Los errores de lectura ofrecen reintentar. |
| Configurar el costo de servicio online | El operador elige recargo al cliente o descuento interno en una sola tarjeta del club seleccionado. Cada club guarda su modalidad y su porcentaje. El cliente ve solo el total cuando el club usa descuento interno. | Al cambiar de club se carga su configuración. Si falla el guardado, el formulario conserva la modalidad y el porcentaje ingresados. Los cambios se aplican a cotizaciones nuevas. |
| Cerrar liquidación | El operador revisa movimientos, costos a cargo del club, saldo anterior y neto, y confirma el cierre. | La confirmación conserva el identificador del intento. Si cambia la vista previa, permite volver a revisarla antes de cerrar. |
| Registrar una transferencia | El operador registra la fecha y referencia de una transferencia realizada por el importe del cierre. | Si la API devuelve un error, se conservan los datos para corregir o reintentar. |
| Conciliar un depósito | El operador informa importe acreditado y referencias. Se muestra el estado y el neto de los movimientos encontrados. | Si quedan diferencias o referencias pendientes, el operador puede corregir y revisar el mismo depósito. |

Las lecturas cancelan solicitudes superadas. Las mutaciones esperan confirmación de la API y bloquean el envío repetido mientras están pendientes. El token de una retención vive en memoria. La aplicación entrega el código visible de reserva después de confirmar. La validación de servidor puede elevar errores a nivel de campo o formulario.

La búsqueda conserva el texto, los filtros y la página en el estado de la pantalla. El texto puede contener el celular o email del jugador, por lo que se envía en el cuerpo de la consulta. La autorización del turno propio usa el fragmento del enlace privado y el encabezado de autorización al consultar la API.
