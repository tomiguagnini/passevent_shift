import '@fontsource/barlow-condensed/600.css'
import '@fontsource/barlow-condensed/700.css'
import '@fontsource-variable/work-sans'
import './styles.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router'
import { Reception } from './features/admin-calendar/Reception'
import { ManageBooking } from './features/public-booking/ManageBooking'
import { PublicBooking } from './features/public-booking/PublicBooking'
import { PageShell, useTitle } from './shared/ui'

const router = createBrowserRouter([
  { path: '/', element: <Navigate replace to="/club/club-demo" /> },
  { path: '/club/:slug', element: <PublicBooking /> },
  { path: '/turno', element: <ManageBooking /> },
  { path: '/recepcion/*', element: <Reception /> },
  { path: '*', element: <NotFound /> },
])

function NotFound() {
  useTitle('Página no encontrada')
  return (
    <PageShell>
      <main id="contenido" className="page narrow" tabIndex={-1}>
        <div className="page-heading"><h1>Página no encontrada</h1></div>
        <a className="button button-primary" href="/">Volver al inicio</a>
      </main>
    </PageShell>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode><RouterProvider router={router} /></StrictMode>,
)
