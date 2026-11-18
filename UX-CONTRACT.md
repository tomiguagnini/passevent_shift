# Contrato de interacción de Shift

Los criterios de reserva, ocupación, efectivo y membresía provienen del plan de desarrollo de PassEvent Shift. La API valida estos criterios. La interfaz usa español de Argentina, moneda ARS y calendario del club. El objetivo de accesibilidad es WCAG 2.2 AA.

| Capability | Canonical owner | Source of truth | Allowed variants | Verification |
|---|---|---|---|---|
| Form | `apps/web/src/shared/ui.tsx` | Etiquetas, campos y avisos compartidos | Validación por formulario y errores de API | Enviar con datos incompletos y revisar el foco del primer error |
| Date | `Agenda` y `ClubSettings` | Fecha del club y franjas semanales desde la API | Controles nativos de fecha y hora en recepción. Botones de fecha dentro del rango del club en la reserva pública. | Cambiar el día y comprobar la agenda y la disponibilidad |
| Select/Listbox | `Reception` | Membresías devueltas por la API | Selector nativo cuando la cuenta pertenece a varios clubes | Cambiar de club y comprobar el nombre y el alcance de la agenda |
| Agenda | `Agenda` | Datos de la API y parámetros de ruta | Tabla semántica por club y día, con scroll horizontal en pantallas estrechas | Abrir la fecha reservada y comprobar por separado el turno y el cobro |
| Scrollbar | `apps/web/src/styles.css` | Variables globales de estilo | Colores del sistema para alto contraste | Revisar el scroll de la tabla sin desbordar la página |
| CRUD | `ClubSettings` | Persistencia por API | Alta y edición de canchas, y edición de ajustes del club | Guardar un cambio y volver a leer el valor desde la API |

## Flujos

| Operación | Confirmación y destino | Recuperación |
|---|---|---|
| Tomar un turno | Formulario enfocado con cancha, hora, precio y vencimiento | Si otro jugador lo tomó, se actualizan los horarios y se conserva la fecha. |
| Confirmar en efectivo | Código de turno en el resumen y aviso de pago en cancha | La API autoriza y confirma. Si falla la conexión, se mantienen los datos para volver a intentar. |
| Volver a elegir | Se libera la retención activa y se actualiza la disponibilidad | La API expira la retención si se cierra la página sin liberarla. |
| Iniciar sesión | Acceso a la agenda mediante cookie de sesión | Las credenciales quedan en el formulario durante un error. Una sesión vencida vuelve al ingreso. |
| Guardar ajustes | Se actualiza la configuración y se confirma junto al formulario | Los datos se mantienen ante un error. Un cambio de cancha usa el guardado explícito. |

Las lecturas cancelan solicitudes superadas. Las mutaciones esperan confirmación de la API y bloquean el envío repetido mientras están pendientes. El token de una retención vive en memoria. La aplicación entrega el código visible de reserva después de confirmar. La validación de servidor puede elevar errores a nivel de campo o formulario.
