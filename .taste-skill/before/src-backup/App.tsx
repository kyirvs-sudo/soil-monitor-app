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
  if (loading) return <div className="p-8 text-center text-base text-ink2">Loading…</div>
  if (!session) return <Login />
  return (
    <DeviceProvider>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Dashboard />} />
          <Route path="history" element={<Suspense fallback={<Loading />}><History /></Suspense>} />
          <Route path="crop" element={<Crop />} />
          <Route path="calibrate" element={<Calibrate />} />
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
      <HashRouter><Gate /></HashRouter>
    </AuthProvider>
  )
}
