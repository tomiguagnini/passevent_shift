import '@fontsource/barlow-condensed/600.css'
import '@fontsource/barlow-condensed/700.css'
import '@fontsource-variable/work-sans'
import './styles.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, Link, RouterProvider } from 'react-router'
import { Reception } from './features/admin-calendar/Reception'
import { ManageBooking } from './features/public-booking/ManageBooking'
import { OnlinePaymentStatus } from './features/public-booking/OnlinePaymentStatus'
import { PublicBooking } from './features/public-booking/PublicBooking'
import { ClubDirectory } from './features/public-site/ClubDirectory'
import { Home } from './features/public-site/Home'
import { LegalPage } from './features/public-site/LegalPages'
import { RegisterClub } from './features/club-settings/RegisterClub'
import { PageShell, useTitle } from './shared/ui'
import './features/public-site/public-site.css'

const router = createBrowserRouter([
  { path: '/', element: <Home /> },
  { path: '/clubes', element: <ClubDirectory /> },
  { path: '/registrar-club', element: <RegisterClub /> },
  { path: '/club/:slug', element: <PublicBooking /> },
  { path: '/turno', element: <ManageBooking /> },
  { path: '/pago', element: <OnlinePaymentStatus /> },
  { path: '/terminos-y-condiciones', element: <LegalPage kind="terms" /> },
  { path: '/politica-de-reservas', element: <LegalPage kind="reservations" /> },
  { path: '/politica-de-privacidad', element: <LegalPage kind="privacy" /> },
  { path: '/recepcion/*', element: <Reception /> },
  { path: '*', element: <NotFound /> },
])

function NotFound() {
  useTitle('Página no encontrada')
  return (
    <PageShell>
      <main id="contenido" className="page narrow" tabIndex={-1}>
        <div className="page-heading"><h1>Página no encontrada</h1></div>
        <Link className="button button-primary" to="/">Volver al inicio</Link>
      </main>
    </PageShell>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode><RouterProvider router={router} /></StrictMode>,
)
