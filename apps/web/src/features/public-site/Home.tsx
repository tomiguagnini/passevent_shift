import { Link } from 'react-router'
import { PageShell, useTitle } from '../../shared/ui'

const steps = [
  { title: 'Elegí un club', description: 'Abrí su ficha para ver qué canchas tiene.' },
  { title: 'Buscá un horario', description: 'Elegí el día y el turno que te sirvan.' },
  { title: 'Confirmá tu turno', description: 'Completá tus datos, guardá el código y pagá en efectivo cuando llegues.' },
]

export function Home() {
  useTitle('Reservá tu cancha')

  return (
    <PageShell>
      <main id="contenido" className="public-site" tabIndex={-1}>
        <section className="home-hero" aria-labelledby="inicio-titulo">
          <div className="page home-hero-content">
            <h1 id="inicio-titulo">Reservá tu <span>próxima cancha.</span></h1>
            <p>Encontrá un turno en tu club y reservá desde el celular. Pagás en efectivo cuando llegás a la cancha.</p>
            <div className="home-actions">
              <Link className="button button-primary public-cta" to="/clubes">
                Ver clubes <span aria-hidden="true">→</span>
              </Link>
              <Link className="button public-outline" to="/registrar-club">Registrar club</Link>
            </div>
            <Link className="home-sign-in" to="/recepcion">¿Ya tenés cuenta? <span>Ingresá a tu club</span></Link>
          </div>
        </section>

        <section className="page home-guide" aria-labelledby="como-reservar">
          <h2 id="como-reservar" tabIndex={-1}>Cómo reservar</h2>
          <ol className="home-steps" role="list">
            {steps.map(({ title, description }, index) => (
              <li key={title}>
                <span className="home-step-number" aria-hidden="true">{index + 1}</span>
                <div><h3>{title}</h3><p>{description}</p></div>
              </li>
            ))}
          </ol>
        </section>

        <section className="page home-reception" aria-labelledby="para-clubes">
          <div>
            <h2 id="para-clubes">¿Administrás un club?</h2>
            <p>Creá tu cuenta, cargá tus canchas y publicá tus horarios.</p>
          </div>
          <Link className="button button-primary" to="/registrar-club">Registrá tu club</Link>
        </section>
      </main>
    </PageShell>
  )
}
