import { useEffect, useState } from 'react'
import { Outlet } from 'react-router-dom'
import Sidebar from '../components/Sidebar'
import Navbar from '../components/Navbar'
import { SocketProvider } from '../context/SocketContext'

export default function DashboardLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(false)

  useEffect(() => {
    if (!sidebarOpen) return undefined
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setSidebarOpen(false)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [sidebarOpen])

  useEffect(() => {
    const closeDesktopDrawer = () => {
      if (window.innerWidth >= 1024) setSidebarOpen(false)
    }
    window.addEventListener('resize', closeDesktopDrawer)
    return () => window.removeEventListener('resize', closeDesktopDrawer)
  }, [])

  return (
    <SocketProvider>
      <div className="flex h-screen bg-background overflow-hidden">
        {/* Sidebar */}
        <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />

        {/* Main content area */}
        <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
          {/* Top navbar */}
          <Navbar onMenuClick={() => setSidebarOpen(true)} sidebarOpen={sidebarOpen} />

          {/* Page content */}
          <main className={`flex-1 min-w-0 ${sidebarOpen ? 'overflow-hidden' : 'overflow-y-auto'} p-3 sm:p-4 lg:p-6`}>
            <Outlet />
          </main>
        </div>
      </div>
    </SocketProvider>
  )
}
