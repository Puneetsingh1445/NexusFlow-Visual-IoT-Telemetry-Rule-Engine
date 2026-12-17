import { useState, useEffect, useMemo } from 'react'
import { Link } from 'react-router-dom'
import { deviceService } from '../services/deviceService'
import { alertService } from '../services/alertService'
import { workflowService } from '../services/workflowService'
import { telemetryService } from '../services/telemetryService'
import { useAuth } from '../context/AuthContext'
import { useSocket } from '../context/SocketContext'
import {
  Cpu, Bell, Zap, Activity,
  CheckCircle, ArrowRight, Wifi,
} from 'lucide-react'

function StatCard({ icon: Icon, label, value, sub, color = 'primary' }) {
  const colorMap = {
    primary:  'bg-primary/10 text-primary border-primary/20',
    success:  'bg-success/10 text-success border-success/20',
    warning:  'bg-warning/10 text-warning border-warning/20',
    error:    'bg-error/10 text-error border-error/20',
    secondary:'bg-secondary/10 text-secondary border-secondary/20',
  }
  return (
    <div className="bg-surface border border-outline/40 rounded-xl p-5 flex items-start gap-4">
      <div className={`w-10 h-10 rounded-lg border flex items-center justify-center flex-shrink-0 ${colorMap[color]}`}>
        <Icon className="w-5 h-5" />
      </div>
      <div>
        <p className="text-label-md text-on-surface-variant">{label}</p>
        <p className="text-headline-md text-on-surface font-semibold mt-0.5">{value}</p>
        {sub && <p className="text-body-sm text-on-surface-variant mt-0.5">{sub}</p>}
      </div>
    </div>
  )
}

export default function Dashboard() {
  const { user } = useAuth()
  const { socket, connected } = useSocket()
  const [devices, setDevices] = useState([])
  const [alerts, setAlerts] = useState([])
  const [workflows, setWorkflows] = useState([])
  const [loading, setLoading] = useState(true)
  const [latestReadings, setLatestReadings] = useState({})
  const [telemetryLoading, setTelemetryLoading] = useState(false)
  const authorizedDeviceIds = useMemo(() => new Set(devices.map((device) => device.deviceId)), [devices])

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      try {
        const [dRes, aRes, wRes] = await Promise.allSettled([
          deviceService.getDevices(),
          alertService.getAllAlerts(),
          workflowService.getWorkflows(),
        ])
        if (cancelled) return
        if (dRes.status === 'fulfilled') {
          const fetchedDevices = dRes.value.data || []
          setDevices(fetchedDevices)
          if (fetchedDevices.length > 0) {
            setTelemetryLoading(true)
            Promise.allSettled(fetchedDevices.map((device) =>
              telemetryService.getDeviceTelemetry(device.deviceId)
            )).then((results) => {
              if (cancelled) return
              const latest = {}
              results.forEach((result, index) => {
                const reading = result.status === 'fulfilled' ? result.value.data?.[0] : null
                if (reading) latest[fetchedDevices[index].deviceId] = reading
              })
              setLatestReadings((previous) => mergeLatestReadings(previous, latest))
            }).finally(() => {
              if (!cancelled) setTelemetryLoading(false)
            })
          }
        }
        if (aRes.status === 'fulfilled') setAlerts(aRes.value.data || [])
        if (wRes.status === 'fulfilled') setWorkflows(wRes.value.data || [])
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    load()
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    if (!socket || authorizedDeviceIds.size === 0) return undefined

    const handleTelemetry = (reading) => {
      if (!reading?.deviceId || !authorizedDeviceIds.has(reading.deviceId)) return
      setLatestReadings((previous) => mergeLatestReadings(previous, { [reading.deviceId]: reading }))
    }

    socket.on('newTelemetry', handleTelemetry)
    return () => socket.off('newTelemetry', handleTelemetry)
  }, [socket, authorizedDeviceIds])

  const onlineDevices = devices.filter((d) => d.status === 'online').length
  const offlineDevices = devices.length - onlineDevices
  const unreadAlerts = alerts.filter((a) => !a.isRead).length
  const activeWorkflows = workflows.filter((w) => w.isActive).length
  const recentAlerts = alerts.slice(0, 5)

  const severityColor = { low: 'text-info', medium: 'text-warning', high: 'text-error', critical: 'text-error' }
  const severityBg = { low: 'bg-info/10', medium: 'bg-warning/10', high: 'bg-error/10', critical: 'bg-error/10' }

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="h-8 w-48 skeleton rounded-lg" />
        <div className="grid grid-cols-1 md:grid-cols-2 min-[1366px]:grid-cols-4 gap-3 sm:gap-4">
          {[...Array(4)].map((_, i) => (
            <div key={i} className="h-24 skeleton rounded-xl" />
          ))}
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-headline-lg text-on-surface">
          Good {getTimeOfDay()}, {user?.name?.split(' ')[0] || 'User'} 👋
        </h1>
        <p className="text-body-md text-on-surface-variant mt-1">
          Here&apos;s a live overview of your IoT infrastructure.
        </p>
      </div>

      {/* Stats grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 min-[1366px]:grid-cols-4 gap-3 sm:gap-4">
        <StatCard icon={Cpu}           label="Total Devices"    value={devices.length}      sub={`${onlineDevices} online`}       color="primary"   />
        <StatCard icon={Wifi}          label="Online Devices"   value={onlineDevices}        sub={offlineDevices > 0 ? `${offlineDevices} offline` : 'All online'} color="success" />
        <StatCard icon={Bell}          label="Unread Alerts"    value={unreadAlerts}         sub={`${alerts.length} total`}        color={unreadAlerts > 0 ? 'error' : 'success'} />
        <StatCard icon={Zap}           label="Active Workflows" value={activeWorkflows}      sub={`${workflows.length} total`}     color="secondary" />
      </div>

      {/* Latest readings */}
      <section className="bg-surface border border-outline/40 rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-primary" />
            <h2 className="text-title-md text-on-surface">Latest Sensor Readings</h2>
          </div>
          <span className="flex items-center gap-1.5 text-label-sm text-on-surface-variant">
            <span className={`w-2 h-2 rounded-full ${connected ? 'bg-success' : 'bg-warning'}`} />
            {connected ? 'Live updates connected' : 'Reconnecting to live updates…'}
          </span>
        </div>
        {devices.length === 0 ? (
          <p className="text-body-sm text-on-surface-variant">Register a device to see its latest sensor readings.</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
            {devices.map((device) => {
              const reading = latestReadings[device.deviceId]
              return (
                <div key={device.deviceId} className="rounded-lg bg-surface-container border border-outline/20 p-4">
                  <p className="text-body-sm text-on-surface font-medium truncate">{device.name}</p>
                  <p className="text-label-sm text-on-surface-variant font-mono truncate">{device.deviceId}</p>
                  {reading ? (
                    <>
                      <div className="flex flex-wrap gap-x-5 gap-y-2 mt-3">
                        <div>
                          <p className="text-label-sm text-on-surface-variant">Temperature</p>
                          <p className="text-title-md text-warning font-semibold">{formatReading(reading.temperature, '°C')}</p>
                        </div>
                        <div>
                          <p className="text-label-sm text-on-surface-variant">Humidity</p>
                          <p className="text-title-md text-secondary font-semibold">{formatReading(reading.humidity, '%')}</p>
                        </div>
                      </div>
                      {(reading.timestamp || reading.createdAt) && (
                        <p className="text-label-sm text-on-surface-variant mt-2">
                          Updated {new Date(reading.timestamp || reading.createdAt).toLocaleTimeString()}
                        </p>
                      )}
                    </>
                  ) : (
                    <p className="text-body-sm text-on-surface-variant mt-3">
                      {telemetryLoading ? 'Loading latest reading…' : 'Waiting for telemetry'}
                    </p>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </section>

      {/* Bottom row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Recent Alerts */}
        <div className="bg-surface border border-outline/40 rounded-xl p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-title-md text-on-surface">Recent Alerts</h2>
            <Link
              to="/alerts"
              className="text-label-md text-primary hover:text-primary-hover flex items-center gap-1 transition-colors"
            >
              View all <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
          {recentAlerts.length === 0 ? (
            <div className="text-center py-8">
              <CheckCircle className="w-10 h-10 text-success mx-auto mb-2" />
              <p className="text-body-md text-on-surface-variant">No alerts yet</p>
            </div>
          ) : (
            <ul className="space-y-2">
              {recentAlerts.map((alert) => (
                <li
                  key={alert._id}
                  className={`flex items-start gap-3 p-3 rounded-lg border border-outline/20 ${!alert.isRead ? 'bg-surface-container' : ''}`}
                >
                  <span className={`mt-0.5 flex-shrink-0 px-2 py-0.5 rounded text-label-sm font-semibold ${severityBg[alert.severity]} ${severityColor[alert.severity]}`}>
                    {alert.severity}
                  </span>
                  <div className="min-w-0">
                    <p className="text-body-sm text-on-surface truncate">{alert.message}</p>
                    <p className="text-label-sm text-on-surface-variant mt-0.5">
                      Device: {alert.deviceId} · {new Date(alert.createdAt).toLocaleString()}
                    </p>
                  </div>
                  {!alert.isRead && (
                    <span className="ml-auto w-2 h-2 rounded-full bg-primary flex-shrink-0 mt-1.5" />
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Device Status */}
        <div className="bg-surface border border-outline/40 rounded-xl p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-title-md text-on-surface">Device Status</h2>
            <Link
              to="/devices"
              className="text-label-md text-primary hover:text-primary-hover flex items-center gap-1 transition-colors"
            >
              Manage <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
          {devices.length === 0 ? (
            <div className="text-center py-8">
              <Cpu className="w-10 h-10 text-on-surface-variant mx-auto mb-2" />
              <p className="text-body-md text-on-surface-variant">No devices registered</p>
              <Link to="/devices" className="text-primary text-body-sm hover:underline">
                Register your first device →
              </Link>
            </div>
          ) : (
            <ul className="space-y-2">
              {devices.slice(0, 5).map((device) => (
                <li
                  key={device._id}
                  className="flex items-center justify-between p-3 rounded-lg bg-surface-container border border-outline/20"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className={`w-2 h-2 rounded-full flex-shrink-0 ${device.status === 'online' ? 'bg-success' : 'bg-on-surface-variant'}`} />
                    <div className="min-w-0">
                      <p className="text-body-sm text-on-surface font-medium truncate">{device.name}</p>
                      <p className="text-label-sm text-on-surface-variant break-all">{device.deviceId} · {device.deviceType}</p>
                    </div>
                  </div>
                  <span className={`text-label-sm font-semibold flex-shrink-0 ${device.status === 'online' ? 'text-success' : 'text-on-surface-variant'}`}>
                    {device.status}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  )
}

function getTimeOfDay() {
  const h = new Date().getHours()
  if (h < 12) return 'morning'
  if (h < 17) return 'afternoon'
  return 'evening'
}

function formatReading(value, unit) {
  return value !== null && value !== undefined && Number.isFinite(Number(value))
    ? `${value}${unit}`
    : '—'
}

function readingTimestamp(reading) {
  return Date.parse(reading?.timestamp || reading?.createdAt || '') || 0
}

function mergeLatestReadings(previous, incoming) {
  let next = previous
  for (const [deviceId, reading] of Object.entries(incoming)) {
    if (!reading) continue
    if (!previous[deviceId] || readingTimestamp(reading) >= readingTimestamp(previous[deviceId])) {
      if (next === previous) next = { ...previous }
      next[deviceId] = reading
    }
  }
  return next
}
