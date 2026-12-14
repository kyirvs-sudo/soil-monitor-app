import { SUPPORT_CONTACT, useT } from '../lib/i18n'
import { Icon } from './icons'

// The phone number inside VITE_SUPPORT_CONTACT (e.g. "Juan Dela Cruz, 0917 123 4567"), for a tap-to-call link.
const PHONE = SUPPORT_CONTACT.match(/\+?\d[\d\s-]{5,}\d/)?.[0] ?? ''
const NAME = SUPPORT_CONTACT.replace(PHONE, '').replace(/[,·\-–\s]+$/, '').trim()
if (!SUPPORT_CONTACT) console.info('No VITE_SUPPORT_CONTACT set: farmers see "ask the technician" without a number.')

/** Tap-to-call the technician. Renders nothing until VITE_SUPPORT_CONTACT is set. */
export function CallTechnician({ compact = false }: { compact?: boolean }) {
  const t = useT()
  if (!SUPPORT_CONTACT) return null
  if (!PHONE) return <span className="font-semibold text-deep">{SUPPORT_CONTACT}</span>
  const label = t('contact.call', { name: NAME || t('contact.technician') })
  return compact
    ? <a href={`tel:${PHONE.replace(/[\s-]/g, '')}`} className="tap-link text-forest"><Icon name="phone" size={18} /> {label}</a>
    : <a href={`tel:${PHONE.replace(/[\s-]/g, '')}`} className="btn-secondary w-full"><Icon name="phone" size={20} /> {label}<span className="sr-only">, {PHONE}</span></a>
}
