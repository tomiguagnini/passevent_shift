# Contrato de interacción de Shift

Los criterios de reserva, ocupación, efectivo y membresía provienen del plan de desarrollo de PassEvent Shift. La API valida estos criterios. La interfaz usa español de Argentina, moneda ARS y calendario del club. El objetivo de accesibilidad es WCAG 2.2 AA.

| Capability | Canonical owner | Source of truth | Allowed variants | Verification |
|---|---|---|---|---|
| Form | `apps/web/src/shared/ui.tsx` | Etiquetas, campos y avisos compartidos | Validación por formulario y errores de API | Enviar con datos incompletos y revisar el foco del primer error |
| Date | `Agenda`, `BookingSearch`, `ClubSettings` y `SettlementReport` | Fecha local del club para reservas y hora argentina para liquidaciones | Controles nativos de fecha y hora en recepción. Botones de fecha dentro del rango del club en la reserva pública. | Cambiar fechas y comprobar los datos del período |
| Select/Listbox | `Reception` y `SelectField` | Membresías, canchas, estados, alcance de cambios en fijos y unidades de cancelación | Controles nativos de selección | Cambiar de club o cancha y comprobar que la API recibe la selección correcta |
| Agenda | `Agenda` | Datos de la API y parámetros de ruta | Tabla semántica por club y día que reúne reservas, turnos fijos y bloqueos, con scroll horizontal en pantallas estrechas | Abrir la fecha ocupada y comprobar el turno o bloqueo y el estado del cobro |
| Dialog | `Dialog` | Confirmaciones de recepción y del jugador, historial de avisos y giros | Modal nativo con contenido propio, foco dentro al abrir e interacción con Escape | Abrir con teclado, recorrer los controles y comprobar el retorno del foco |
| Workspace navigation | `ReceptionShell` | Rol y membresías de la sesión | Cabecera visible al desplazar la página, lateral fijo en escritorio y menú lateral modal en pantallas estrechas | Ingresar con ambas cuentas, verificar la cabecera al desplazar, la sección activa y el menú con teclado y toque |
| Public navigation | `PageShell` | Rutas de inicio, clubes y recepción | Navegación visible en una o dos filas según el ancho | Abrir Inicio y Clubes con el teclado y comprobar la página activa |
| Footer | `SiteFooter` | Contacto de PassEvent y rutas legales | El mismo pie en la web pública y en recepción, al borde inferior de la ventana si la página es corta | Comprobar la posición en páginas cortas y que el título recibe el foco al abrir un enlace legal |
| Club directory | `ClubDirectory` | `GET /api/public/businesses` | Lista de nombres con enlace a la grilla de cada club | Comprobar los estados de carga, lista vacía y error con reintento |
| Search | `BookingSearch` | Búsqueda del club y paginación de la API | Envío explícito o después de 300 ms con dos caracteres o un filtro. Al borrar el texto, el foco vuelve al campo. | Buscar por código y por celular con separadores |
| Scrollbar | `apps/web/src/styles.css` | Variables globales de estilo | Colores del sistema para alto contraste | Revisar el scroll de la tabla sin desbordar la página |
| CRUD | `ClubSettings`, `ScheduleOperation` y `ConfirmAgendaAction` | Persistencia por API | Ajustes, altas y cambios de horarios, cobros, cancelaciones y liberaciones | Guardar un cambio y volver a leer el valor desde la API |

## Flujos

| Operación | Confirmación y destino | Recuperación |
|---|---|---|
| Elegir un club | El directorio abre la grilla pública del club elegido | Si el listado falla, ofrece volver a cargarlo. |
| Registrar un club | El alta crea su cuenta y abre Canchas y horarios con la sesión iniciada. La primera cancha con horarios y pago en cancha habilitado publica el club en el directorio. | Si falla el alta, se conservan los datos y se enfoca el primer campo que necesita corrección. |
| Tomar un turno | Formulario enfocado con cancha, hora, precio y vencimiento | Si otro jugador lo tomó, se actualizan los horarios y se conserva la fecha. |
| Confirmar en efectivo | Código de turno en el resumen y aviso de pago en cancha | La API autoriza y confirma. Si falla la conexión, se mantienen los datos para volver a intentar. |
| Pagar con Mercado Pago | Total online antes de ir al checkout. Al volver, el jugador puede actualizar el estado y abrir su turno si ya está confirmado. | Shift consulta a Mercado Pago antes de confirmar. Un intento rechazado permite continuar si el turno sigue retenido. |
| Gestionar un pago online | Buscar reservas muestra el proveedor y pide confirmación antes de una devolución total. | Shift conserva el turno hasta que el proveedor confirme la devolución. Los cobros posteriores al vencimiento quedan disponibles para devolver desde recepción. |
| Volver a elegir | Se libera la retención activa y se actualiza la disponibilidad | La API expira la retención si se cierra la página sin liberarla. |
| Iniciar sesión | Desde `/recepcion` la cuenta de recepción abre el Inicio del club y la de operador abre Liquidaciones por club. Los enlaces anteriores de agenda que incluyen fecha abren la misma fecha en `/recepcion/agenda`. | Las credenciales quedan en el formulario durante un error. Una sesión vencida vuelve al ingreso. |
| Compartir reservas | Inicio muestra la foto y la descripción de la ficha pública. Abrir reservas, copiar el enlace y el menú nativo de compartir, cuando está disponible, usan la misma dirección pública. | Si el portapapeles falla, el campo queda enfocado con el enlace seleccionado para copiarlo manualmente. |
| Abrir una sección con otra cuenta | El aviso explica qué acceso requiere la sección. Si hay un panel disponible, ofrece abrirlo. | Cambiar de cuenta vuelve al ingreso en la misma página. |
| Guardar ajustes | Configuración guarda el pago en efectivo, el tiempo para confirmar, WhatsApp y la cancelación. | Los datos se mantienen ante un error. |
| Guardar el perfil del club | Configuración guarda nombre, descripción y foto en una sola operación. La ficha pública usa los datos guardados y conserva el enlace del club. | La foto se puede descartar antes de guardar. Se conservan los datos ingresados y la foto elegida si falla el guardado. |
| Cargar canchas y horarios | Se calcula el fin de cada horario a partir de su inicio y duración. Otro horario del mismo día toma el fin del último como inicio si entra hasta medianoche. Las franjas amplias tienen un fin editable. | Los cambios requieren guardado explícito. Se indica si dos horarios se superponen o un turno cruza al día siguiente. |
| Cargar un turno manual, bloqueo o fijo | Se revisa cancha, fecha y horario. Al guardar, la agenda muestra el item en la fecha elegida. | Los conflictos de vista previa o al guardar detallan fecha, hora y tipo de ocupación. Los campos conservan sus valores para corregirlos. |
| Editar o liberar un turno fijo | Recepción elige una fecha o esa fecha y las siguientes. La confirmación muestra el alcance y la agenda se actualiza. | La API vuelve a verificar conflictos al aplicar y devuelve detalles de los horarios ocupados. |
| Registrar efectivo o cancelar un turno | La confirmación identifica el turno y, para el efectivo, el importe. El resultado conserva el estado del cobro cuando corresponde. | Un error permite volver al formulario o reintentar. |
| Liberar un bloqueo | La confirmación identifica cancha, fecha y horario. La agenda se actualiza al liberar. | Un error queda visible dentro de la confirmación. |
| Consultar y cancelar el turno propio | El enlace privado abre el turno con su código, estado y política. Una confirmación explícita cancela el turno cuando la API lo permite. | Si la política o el cobro cambian al confirmar, se actualiza la vista. El WhatsApp configurado ofrece contacto con el club. |
| Buscar reservas | Los filtros aplican sobre la página inicial y permiten volver a la agenda del día o abrir los avisos del turno. | Se mantienen los filtros ante un error y se ofrece reintentar. Los resultados descartan respuestas reemplazadas por otra búsqueda. |
| Consultar avisos | El detalle indica el tipo, estado y cantidad de intentos. El modo de prueba identifica el aviso como guardado. | Los avisos pendientes se vuelven a consultar y siempre se puede actualizar manualmente. |
| Consultar liquidaciones | El club ve el saldo actual para todo el historial. El período filtra la recaudación online y los giros. El efectivo se informa aparte. La comisión se muestra en la vista del operador. | La consulta conserva período y página en la URL. Los errores de lectura ofrecen reintentar. |
| Configurar el costo de servicio online | El operador elige recargo al cliente o descuento interno en una sola tarjeta del club seleccionado. Cada club guarda su modalidad y su porcentaje. El cliente ve solo el total cuando el club usa descuento interno. | Al cambiar de club se carga su configuración. Si falla el guardado, el formulario conserva la modalidad y el porcentaje ingresados. Los cambios se aplican a cotizaciones nuevas. |
| Registrar un giro | El operador registra el importe, la fecha opcional y la referencia de una transferencia o depósito que realizó al club. El giro descuenta saldo al guardarse. | El formulario conserva los datos y el identificador del intento ante un error. Si el saldo bajó, el operador puede ajustar el importe y reintentar. |

Las lecturas cancelan solicitudes superadas. Las mutaciones esperan confirmación de la API y bloquean el envío repetido mientras están pendientes. El token de una retención vive en memoria. La aplicación entrega el código visible de reserva después de confirmar. La validación de servidor puede elevar errores a nivel de campo o formulario.

La búsqueda conserva el texto, los filtros y la página en el estado de la pantalla. El texto puede contener el celular o email del jugador, por lo que se envía en el cuerpo de la consulta. La autorización del turno propio usa el fragmento del enlace privado y el encabezado de autorización al consultar la API.
