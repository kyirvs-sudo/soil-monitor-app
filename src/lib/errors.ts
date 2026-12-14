// Turns raw Supabase / network / device messages into a plain sentence with one next step.
// The raw text is still shown, collapsed, by <ErrorText> for the technician.

export function plainError(raw: string): string {
  const m = raw.toLowerCase()
  if (m.includes('failed to fetch') || m.includes('network') || m.includes('timeout') || m.includes('load failed'))
    return 'No internet connection. Check your signal and try again.'
  if (m.includes('row-level security') || m.includes('permission denied') || m.includes('not allowed') || m.includes('jwt'))
    return 'Your account is not allowed to change this device. Sign in with the account that owns it.'
  if (m.includes('duplicate key')) return 'This was already saved.'
  if (m.includes('check constraint') || m.includes('violates') || m.includes('invalid input'))
    return 'One of the values was not accepted. Check the numbers and try again.'
  return 'Something went wrong. Try again in a moment.'
}

/** What a device "status" on a settings change means, in plain words. */
export function plainDeviceStatus(status: string): string {
  if (status === 'invalid') return 'The device rejected this change'
  if (status === 'stale') return 'The device skipped this change because newer settings arrived'
  return `The device did not apply this change (${status})`
}
