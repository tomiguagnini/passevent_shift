# PassEvent Shift

El primer hito es una reserva individual con confirmación en efectivo que aparece en recepción. El README explica cómo reproducirlo.

| Frente | Carpetas y responsabilidad |
| --- | --- |
| Clubes | `apps/api/src/modules/auth`, `businesses` y `availability` para sesiones, membresías, configuración de canchas y grilla de horarios. |
| Reservas | `apps/api/src/modules/bookings` para ocupaciones, retenciones, confirmación en efectivo y agenda de recepción. |
| Web | `apps/web/src/features` y `apps/web/src/shared` para reserva pública, agenda y configuración. Consultar `DESIGN.md` y `UX-CONTRACT.md` al tocar la interfaz. |
| Integración | `apps/api/db/migrations`, `apps/api/tests/integration`, arranque y scripts del monorepo. Coordinar todo cambio de contrato con los módulos que lo consumen. |

- El servidor valida horarios y fija los importes en centavos. PostgreSQL aplica la exclusión por cancha sobre intervalos semiabiertos.
- Las rutas de recepción comprueban la membresía del club. El código de turno se puede mostrar en recepción y el token privado autoriza acciones del jugador.
- Agregar una migración numerada para cambios de esquema posteriores a una migración aplicada.
- Para cerrar un cambio, ejecutar `npm run typecheck`, `npm run build` y las pruebas de integración con una base `*_test`.
