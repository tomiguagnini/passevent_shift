import { useEffect, useRef } from 'react'
import { Link } from 'react-router'
import { revocationWhatsapp, supportPhone, supportWhatsapp } from '../../shared/support'
import { PageShell, useTitle } from '../../shared/ui'

function SupportLink() {
  return <a href={supportWhatsapp} target="_blank" rel="noopener noreferrer">WhatsApp {supportPhone}</a>
}

function Terms() {
  return <>
    <section>
      <h2>Qué ofrece PassEvent Shift</h2>
      <p>PassEvent Shift permite consultar horarios y reservar canchas de los clubes publicados. Cada club publica
        sus canchas, disponibilidad, precios y medios de pago, y presta el servicio reservado.</p>
    </section>
    <section>
      <h2>Precio y confirmación</h2>
      <p>La página de reserva muestra el horario y el importe antes de confirmar. Si elegís pagar online, vas a ver
        el total y cualquier cargo de servicio antes de continuar a Mercado Pago. La reserva online se confirma
        cuando Mercado Pago informa que se aprobó el cobro.</p>
    </section>
    <section>
      <h2>Uso de la cuenta y del turno</h2>
      <p>Usá datos de contacto correctos y mantené privado el enlace de gestión del turno. Si administrás un club,
        mantené actualizados los precios, horarios y datos de contacto que publicás.</p>
    </section>
    <section>
      <h2>Cambios, reclamos y consultas</h2>
      <p>Consultá la <Link to="/politica-de-reservas">política de reservas</Link> para gestionar un turno. Si tenés
        un problema con la plataforma o un pago, contactá a PassEvent por <SupportLink />. Se aplican los derechos
        reconocidos por la normativa de defensa del consumidor.</p>
    </section>
  </>
}

function Reservations() {
  return <>
    <section>
      <h2>Retención y confirmación</h2>
      <p>Cuando elegís un horario, Shift lo retiene mientras completás la reserva. Si vence el plazo de retención,
        el horario puede volver a quedar disponible. Guardá el código y el enlace privado cuando recibas la confirmación.</p>
    </section>
    <section>
      <h2>Pagos</h2>
      <p>Cuando elegís efectivo, pagás al club en la cancha. Cuando elegís Mercado Pago, completás el pago en su checkout y
        podés consultar el estado al volver a Shift.</p>
    </section>
    <section>
      <h2>Cancelar o pedir una devolución</h2>
      <p>Desde el enlace de tu turno podés cancelar cuando el club habilita esa opción y estás dentro del plazo que
        indica la reserva. Para cambiar un turno cobrado o pedir una devolución, contactá al club o a
        PassEvent por <SupportLink /> y tené a mano tu código. La devolución confirmada vuelve al medio de pago original.</p>
      <p>Podés solicitar la revocación de una contratación a distancia por
        {' '}<a href={revocationWhatsapp} target="_blank" rel="noopener noreferrer">WhatsApp de PassEvent</a>.
        Las condiciones de la reserva se aplican junto con los derechos que reconoce la normativa vigente.</p>
    </section>
  </>
}

function Privacy() {
  return <>
    <section>
      <h2>Datos que usamos</h2>
      <p>Para reservar pedimos nombre, celular y correo electrónico. Si pagás online, Shift comparte con Mercado Pago
        el nombre y el correo que ingresás para iniciar la operación. Los datos de pago se ingresan en Mercado Pago.
        Las cuentas de los clubes guardan el correo de acceso y los datos que publican en su perfil.</p>
    </section>
    <section>
      <h2>Para qué los usamos y con quién los compartimos</h2>
      <p>Usamos estos datos para gestionar turnos, pagos, devoluciones, avisos y consultas. El club accede a los
        datos necesarios para atender sus reservas. Los proveedores de alojamiento, correo y pagos procesan
        la información necesaria para prestar cada servicio.</p>
    </section>
    <section>
      <h2>Sesión y enlaces privados</h2>
      <p>Shift usa una cookie para mantener iniciada la sesión de recepción y guarda temporalmente la referencia
        del checkout en la pestaña en que empezaste el pago. Mantené privado el enlace que permite gestionar tu
        turno.</p>
    </section>
    <section>
      <h2>Tus derechos y cómo contactarnos</h2>
      <p>Podés pedir acceso a tus datos personales, corregirlos, actualizarlos o solicitar su supresión cuando
        corresponda. Contactá a PassEvent por <SupportLink />. También podés consultar a la Agencia de Acceso
        a la Información Pública. <a href="https://www.argentina.gob.ar/aaip/datospersonales"
          target="_blank" rel="noopener noreferrer">Información sobre datos personales</a>.</p>
    </section>
  </>
}

const pages = {
  terms: { title: 'Términos y condiciones', Content: Terms },
  reservations: { title: 'Política de reservas', Content: Reservations },
  privacy: { title: 'Política de privacidad', Content: Privacy },
}

export function LegalPage({ kind }: { kind: keyof typeof pages }) {
  const { title, Content } = pages[kind]
  const heading = useRef<HTMLHeadingElement>(null)
  useTitle(title)
  useEffect(() => {
    window.scrollTo(0, 0)
    heading.current?.focus({ preventScroll: true })
  }, [kind])

  return (
    <PageShell>
      <main id="contenido" className="page legal-page" tabIndex={-1}>
        <div className="page-heading"><h1 ref={heading} tabIndex={-1}>{title}</h1></div>
        <article className="panel legal-content"><Content /></article>
      </main>
    </PageShell>
  )
}
