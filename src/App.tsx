import { lazy, Suspense } from 'react'
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AuthProvider, useAuth } from './lib/auth'
import { DeviceProvider } from './lib/device'
import Layout from './components/Layout'
import { Loading } from './components/ui'
import Login from './pages/Login'
import Dashboard from './pages/Dashboard'
import Calibrate from './pages/Calibrate'
import SettingsPage from './pages/Settings'
import Crop from './pages/Crop'
import MoistureSetup from './pages/MoistureSetup'

const History = lazy(() => import('./pages/History'))  // recharts is big: load on demand

function Gate() {
  const { session, loading } = useAuth()
  if (loading) return (
    // Same green band and mark as the app, so opening it does not flash a blank page.
    <div role="status" className="relative flex min-h-dvh flex-col items-center justify-center gap-4 p-4">
      <div aria-hidden="true" className="top-glow pointer-events-none absolute inset-x-0 top-0 h-[60dvh]" />
      <img src="/icon.svg" alt="" className="relative h-16 w-16 rounded-card ring-1 ring-beige/30" />
      <p className="relative text-lg font-semibold text-white">Opening Rice Soil Monitor…</p>
    </div>
  )
  if (!session) return <Login />
  return (
    <DeviceProvider>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Dashboard />} />
          <Route path="history" element={<Suspense fallback={<Loading />}><History /></Suspense>} />
          <Route path="crop" element={<Crop />} />
          <Route path="calibrate" element={<Navigate to="/settings/calibrate" replace />} />
          <Route path="settings/calibrate" element={<Calibrate />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="settings/moisture" element={<MoistureSetup />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </DeviceProvider>
  )
}

export default function App() {
  return (
    <AuthProvider>
      {/* Behind the iPhone clock and battery, so they stay readable when cards scroll under them. No height anywhere else. */}
      <div aria-hidden="true" className="fixed inset-x-0 top-0 z-30 bg-band-top" style={{ height: 'env(safe-area-inset-top)' }} />
      <HashRouter><Gate /></HashRouter>
    </AuthProvider>
  )
}
