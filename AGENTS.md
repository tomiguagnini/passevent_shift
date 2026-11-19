# PassEvent Shift

El piloto combina la reserva individual en efectivo con la operación diaria de recepción. El README explica cómo reproducir ambos recorridos.

| Frente | Carpetas y responsabilidad |
| --- | --- |
| Clubes | `apps/api/src/modules/auth`, `businesses`, `availability`, `fixed` y `notifications` para sesiones, configuración, grilla, turnos fijos y entrega de avisos. |
| Reservas | `apps/api/src/modules/bookings`, `booking-access` y `scheduling` para ocupaciones, retenciones, agenda, búsqueda, caja y gestión del turno por enlace. |
| Web | `apps/web/src/features` y `apps/web/src/shared` para reserva pública, agenda y configuración. Consultar `DESIGN.md` y `UX-CONTRACT.md` al tocar la interfaz. |
| Liquidaciones | `apps/api/src/modules/settlements/ledger` concilia pagos y depósitos. `apps/api/src/modules/settlements/closing` calcula, cierra y exporta los movimientos por club. |
| Integración | `apps/api/db/migrations`, `apps/api/tests/integration`, arranque y scripts del monorepo. Coordinar todo cambio de contrato con los módulos que lo consumen. |

- El servidor valida horarios y fija los importes en centavos. PostgreSQL aplica la exclusión por cancha sobre intervalos semiabiertos.
- La vista previa informa choques y toda escritura vuelve a validar dentro de la transacción. Bloqueos, reservas y ocurrencias de fijos usan la misma tabla de ocupaciones.
- Las rutas de recepción comprueban la membresía del club. El código de turno se puede mostrar en recepción y el token privado autoriza acciones del jugador.
- Encolar el aviso en la transacción del cambio de reserva. El trabajador procesa la cola y distingue el archivo de prueba del envío por SMTP.
- Usar importes enteros en centavos. La conciliación confirma el monto bancario y el cierre conserva los importes que correspondieron a cada club. Las transferencias registran el comprobante por referencia.
- Agregar una migración numerada para cambios de esquema posteriores a una migración aplicada.
- Para cerrar un cambio, ejecutar `npm run typecheck`, `npm run build` y las pruebas de integración con una base `*_test`.
