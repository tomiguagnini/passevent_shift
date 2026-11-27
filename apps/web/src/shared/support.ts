import { whatsappLink } from './format'

export const supportPhone = '+54 9 2355 550176'
export const supportWhatsapp = whatsappLink(supportPhone)!
export const supportInstagram = 'https://www.instagram.com/passevent.ar/'
export const revocationWhatsapp = `${supportWhatsapp}?${new URLSearchParams({
  text: 'Hola, quiero solicitar el arrepentimiento de una reserva en PassEvent Shift.',
})}`
