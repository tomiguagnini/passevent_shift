# PassEvent Shift

El piloto combina la reserva individual en efectivo con la operación diaria de recepción. El README explica cómo reproducir ambos recorridos.

| Frente | Carpetas y responsabilidad |
| --- | --- |
| Clubes | `apps/api/src/modules/auth`, `businesses`, `availability` y `fixed` para sesiones, membresías, configuración de canchas, grilla y turnos fijos. |
| Reservas | `apps/api/src/modules/bookings` y `scheduling` para ocupaciones, retenciones, agenda, reservas manuales, caja y cancelaciones. |
| Web | `apps/web/src/features` y `apps/web/src/shared` para reserva pública, agenda y configuración. Consultar `DESIGN.md` y `UX-CONTRACT.md` al tocar la interfaz. |
| Integración | `apps/api/db/migrations`, `apps/api/tests/integration`, arranque y scripts del monorepo. Coordinar todo cambio de contrato con los módulos que lo consumen. |

- El servidor valida horarios y fija los importes en centavos. PostgreSQL aplica la exclusión por cancha sobre intervalos semiabiertos.
- La vista previa informa choques y toda escritura vuelve a validar dentro de la transacción. Bloqueos, reservas y ocurrencias de fijos usan la misma tabla de ocupaciones.
- Las rutas de recepción comprueban la membresía del club. El código de turno se puede mostrar en recepción y el token privado autoriza acciones del jugador.
- Agregar una migración numerada para cambios de esquema posteriores a una migración aplicada.
- Para cerrar un cambio, ejecutar `npm run typecheck`, `npm run build` y las pruebas de integración con una base `*_test`.
