import { useState, useEffect } from 'react'
import { deviceService } from '../services/deviceService'
import {
  Cpu, Plus, X, Loader2, AlertCircle, CheckCircle, Pencil, Trash2,
  Wifi, WifiOff, MapPin, Tag, Clock, KeyRound, Copy, Check,
} from 'lucide-react'

const DEVICE_TYPES = ['temperature', 'humidity', 'pressure', 'other']

const INITIAL_FORM = {
  name: '', deviceId: '', deviceType: 'temperature', location: '',
}

function DeviceTypeIcon({ type }) {
  const icons = {
    temperature: '🌡️',
    humidity: '💧',
    pressure: '🔵',
    other: '📡',
  }
  return <span className="text-sm">{icons[type] || '📡'}</span>
}

export default function Devices() {
  const [devices, setDevices] = useState([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [editingDevice, setEditingDevice] = useState(null)
  const [deletingId, setDeletingId] = useState('')
  const [form, setForm] = useState(INITIAL_FORM)
  const [formLoading, setFormLoading] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [keyLoadingId, setKeyLoadingId] = useState('')
  const [keyError, setKeyError] = useState('')
  const [generatedKey, setGeneratedKey] = useState(null)
  const [copied, setCopied] = useState(false)

  const loadDevices = async () => {
    try {
      const data = await deviceService.getDevices()
      setDevices(data.data || [])
    } catch {
      setError('Failed to load devices.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { loadDevices() }, [])

  const handleChange = (e) => {
    setForm((prev) => ({ ...prev, [e.target.name]: e.target.value }))
    setError('')
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!form.name.trim() || (!editingDevice && !form.deviceId.trim())) {
      setError(editingDevice ? 'Device name is required.' : 'Name and Device ID are required.')
      return
    }
    setFormLoading(true)
    setError('')
    try {
      const payload = {
        name: form.name.trim(),
        deviceType: form.deviceType,
        location: form.location.trim() || 'Unknown',
      }
      if (editingDevice) {
        const data = await deviceService.updateDevice(editingDevice._id, payload)
        setDevices((prev) => prev.map((device) => device._id === editingDevice._id ? data.data : device))
      } else {
        const data = await deviceService.createDevice({ ...payload, deviceId: form.deviceId.trim() })
        setDevices((prev) => [data.data, ...prev])
      }
      setForm(INITIAL_FORM)
      setShowForm(false)
      setEditingDevice(null)
      setSuccess(editingDevice ? 'Device updated successfully.' : 'Device registered successfully!')
      setTimeout(() => setSuccess(''), 3000)
    } catch (err) {
      setError(
        err?.response?.data?.message ||
        err?.response?.data?.error ||
        'Failed to register device.'
      )
    } finally {
      setFormLoading(false)
    }
  }

  const openEdit = async (device) => {
    setError('')
    setFormLoading(true)
    try {
      const result = await deviceService.getDeviceById(device._id)
      const current = result.data
      setEditingDevice(current)
      setForm({ name: current.name || '', deviceId: current.deviceId || '', deviceType: current.deviceType || 'other', location: current.location || '' })
      setShowForm(true)
    } catch (err) {
      setError(err?.response?.data?.message || 'Failed to load device details.')
    } finally {
      setFormLoading(false)
    }
  }

  const handleDelete = async (device) => {
    if (!window.confirm(`Delete device “${device.name}” (${device.deviceId})? Associated telemetry and workflows will remain.`)) return
    setDeletingId(device._id)
    try {
      await deviceService.deleteDevice(device._id)
      setDevices((prev) => prev.filter((item) => item._id !== device._id))
      setSuccess(`Device “${device.name}” deleted.`)
      setTimeout(() => setSuccess(''), 3000)
    } catch (err) {
      setError(err?.response?.data?.message || 'Failed to delete device. Please try again.')
    } finally {
      setDeletingId('')
    }
  }

  const handleGenerateApiKey = async (device) => {
    setKeyLoadingId(device._id)
    setKeyError('')
    setGeneratedKey(null)
    setCopied(false)
    try {
      const result = await deviceService.generateApiKey(device._id)
      // Keep the one-time secret only in component memory until the dialog is dismissed.
      setGeneratedKey({ name: device.name, apiKey: result.data.apiKey, rotated: result.data.rotated })
      setDevices((prev) => prev.map((item) => item._id === device._id
        ? { ...item, apiKeyPrefix: result.data.apiKeyPrefix, apiKeyCreatedAt: result.data.apiKeyCreatedAt }
        : item))
    } catch (err) {
      setKeyError(err?.response?.data?.message || err?.response?.data?.error || 'Failed to generate the device API key.')
    } finally {
      setKeyLoadingId('')
    }
  }

  const closeKeyDialog = () => {
    setGeneratedKey(null)
    setCopied(false)
  }

  const copyApiKey = async () => {
    try {
      await navigator.clipboard.writeText(generatedKey.apiKey)
      setCopied(true)
    } catch {
      setKeyError('Could not copy automatically. Select and copy the key manually.')
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-headline-lg text-on-surface">Devices</h1>
          <p className="text-body-md text-on-surface-variant mt-0.5">
            Manage and monitor your registered IoT devices.
          </p>
        </div>
        <button
          onClick={() => { setShowForm(true); setError('') }}
          className="flex w-full sm:w-auto justify-center items-center gap-2 bg-primary hover:bg-primary-hover text-on-primary text-label-lg font-semibold px-4 py-2.5 rounded-lg transition-all"
        >
          <Plus className="w-4 h-4" />
          Add Device
        </button>
      </div>

      {/* Success toast */}
      {success && (
        <div className="flex items-center gap-2 bg-success/10 border border-success/30 rounded-lg px-4 py-3">
          <CheckCircle className="w-4 h-4 text-success" />
          <p className="text-body-sm text-on-success-container">{success}</p>
        </div>
      )}

      {keyError && !generatedKey && (
        <div role="alert" className="flex items-start gap-2 bg-error-container border border-error/30 rounded-lg px-3 py-2.5">
          <AlertCircle className="w-4 h-4 text-error mt-0.5 flex-shrink-0" />
          <p className="text-body-sm text-on-error-container">{keyError}</p>
          <button type="button" onClick={() => setKeyError('')} className="ml-auto text-on-error-container" aria-label="Dismiss error"><X className="w-4 h-4" /></button>
        </div>
      )}

      {generatedKey && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 overflow-y-auto" role="dialog" aria-modal="true" aria-labelledby="api-key-title">
          <div className="bg-surface border border-outline/40 rounded-xl w-full max-w-lg max-h-[calc(100dvh-1.5rem)] overflow-y-auto shadow-2xl">
            <div className="flex items-center justify-between p-5 border-b border-outline/40">
              <div>
                <h2 id="api-key-title" className="text-title-lg text-on-surface">{generatedKey.rotated ? 'API Key Rotated' : 'API Key Generated'}</h2>
                <p className="text-body-sm text-on-surface-variant mt-1">{generatedKey.name}</p>
              </div>
              <button onClick={closeKeyDialog} className="text-on-surface-variant hover:text-on-surface" aria-label="Close and hide API key"><X className="w-5 h-5" /></button>
            </div>
            <div className="p-5 space-y-4">
              <div className="flex items-start gap-2 bg-warning-container border border-warning/30 rounded-lg px-3 py-2.5">
                <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
                <p className="text-body-sm">Keep this key private. It will only be shown once. Copy and store it securely now; closing this window permanently hides it.</p>
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <code className="min-w-0 flex-1 break-all rounded-lg bg-surface-container border border-outline/50 p-3 text-body-sm text-on-surface select-all">{generatedKey.apiKey}</code>
                <button type="button" onClick={copyApiKey} className="shrink-0 self-start flex items-center gap-2 bg-primary hover:bg-primary-hover text-on-primary px-3 py-2.5 rounded-lg text-label-md font-semibold">
                  {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}{copied ? 'Copied' : 'Copy'}
                </button>
              </div>
              {keyError && <p role="alert" className="text-body-sm text-error">{keyError}</p>}
              <button type="button" onClick={closeKeyDialog} className="w-full border border-outline/60 text-on-surface-variant hover:text-on-surface py-2.5 rounded-lg text-label-lg">I’ve saved the key</button>
            </div>
          </div>
        </div>
      )}

      {/* Add Device modal */}
      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 overflow-y-auto">
          <div className="bg-surface border border-outline/40 rounded-xl w-full max-w-md max-h-[calc(100dvh-1.5rem)] overflow-y-auto shadow-2xl">
            <div className="flex items-center justify-between p-5 border-b border-outline/40">
              <h2 className="text-title-lg text-on-surface">{editingDevice ? 'Edit Device' : 'Register New Device'}</h2>
              <button onClick={() => { setShowForm(false); setError(''); setForm(INITIAL_FORM) }} className="text-on-surface-variant hover:text-on-surface transition-colors">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSubmit} className="p-5 space-y-4">
              {error && (
                <div className="flex items-start gap-2 bg-error-container border border-error/30 rounded-lg px-3 py-2.5">
                  <AlertCircle className="w-4 h-4 text-error mt-0.5 flex-shrink-0" />
                  <p className="text-body-sm text-on-error-container">{error}</p>
                </div>
              )}
              <Field label="Device Name" name="name" value={form.name} onChange={handleChange} placeholder="Living Room Sensor" required />
              {!editingDevice && <Field label="Device ID" name="deviceId" value={form.deviceId} onChange={handleChange} placeholder="device-001" required hint="Unique identifier (e.g. device-001)" />}
              <div>
                <label className="block text-label-md text-on-surface-variant mb-1.5">Device Type</label>
                <select
                  name="deviceType"
                  value={form.deviceType}
                  onChange={handleChange}
                  className="w-full bg-surface-container border border-outline/60 rounded-lg px-3 py-2.5 text-body-md text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/60 transition-all"
                >
                  {DEVICE_TYPES.map((t) => (
                    <option key={t} value={t}>{t.charAt(0).toUpperCase() + t.slice(1)}</option>
                  ))}
                </select>
              </div>
              <Field label="Location" name="location" value={form.location} onChange={handleChange} placeholder="Living Room (optional)" />
              <div className="flex gap-3 pt-2">
                <button type="button" onClick={() => { setShowForm(false); setEditingDevice(null); setError(''); setForm(INITIAL_FORM) }} className="flex-1 border border-outline/60 text-on-surface-variant hover:text-on-surface py-2.5 rounded-lg text-label-lg transition-all">
                  Cancel
                </button>
                <button type="submit" disabled={formLoading} className="flex-1 bg-primary hover:bg-primary-hover text-on-primary py-2.5 rounded-lg text-label-lg font-semibold transition-all disabled:opacity-60 flex items-center justify-center gap-2">
                  {formLoading ? <><Loader2 className="w-4 h-4 animate-spin" />Saving…</> : editingDevice ? 'Save Changes' : 'Register'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Device list */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {[...Array(6)].map((_, i) => <div key={i} className="h-40 skeleton rounded-xl" />)}
        </div>
      ) : devices.length === 0 ? (
        <div className="text-center py-16 bg-surface border border-outline/40 rounded-xl">
          <Cpu className="w-12 h-12 text-on-surface-variant mx-auto mb-3" />
          <h3 className="text-title-md text-on-surface mb-1">No devices yet</h3>
          <p className="text-body-md text-on-surface-variant mb-4">Register your first IoT device to get started.</p>
          <button onClick={() => setShowForm(true)} className="bg-primary hover:bg-primary-hover text-on-primary px-5 py-2.5 rounded-lg text-label-lg font-semibold transition-all">
            Add Device
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {devices.map((device) => (
            <DeviceCard key={device._id} device={device} deleting={deletingId === device._id} loading={keyLoadingId === device._id || deletingId === device._id} onGenerateApiKey={handleGenerateApiKey} onEdit={openEdit} onDelete={handleDelete} />
          ))}
        </div>
      )}
    </div>
  )
}

function Field({ label, name, value, onChange, placeholder, required, hint }) {
  return (
    <div>
      <label className="block text-label-md text-on-surface-variant mb-1.5" htmlFor={name}>
        {label}{required && <span className="text-error ml-1">*</span>}
      </label>
      <input
        id={name}
        name={name}
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        className="w-full bg-surface-container border border-outline/60 rounded-lg px-3 py-2.5 text-body-md text-on-surface placeholder:text-on-surface-variant/50
          focus:outline-none focus:ring-2 focus:ring-primary/60 focus:border-primary transition-all"
      />
      {hint && <p className="text-label-sm text-on-surface-variant mt-1">{hint}</p>}
    </div>
  )
}

function DeviceCard({ device, loading, deleting, onGenerateApiKey, onEdit, onDelete }) {
  const isOnline = device.status === 'online'
  return (
    <div className="bg-surface border border-outline/40 rounded-xl p-5 hover:border-outline/60 transition-all">
      <div className="flex items-start justify-between gap-2 mb-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="w-9 h-9 rounded-lg bg-primary/10 border border-primary/20 flex items-center justify-center text-lg">
            <DeviceTypeIcon type={device.deviceType} />
          </div>
          <div className="min-w-0">
            <h3 className="text-title-md text-on-surface font-semibold break-words">{device.name}</h3>
            <p className="text-label-sm text-on-surface-variant font-mono break-all">{device.deviceId}</p>
          </div>
        </div>
        <span className={`flex shrink-0 items-center gap-1.5 text-label-sm font-semibold px-2.5 py-1 rounded-full ${isOnline ? 'bg-success/10 text-success border border-success/20' : 'bg-surface-container-high text-on-surface-variant border border-outline/30'}`}>
          {isOnline ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
          {device.status}
        </span>
      </div>
      <div className="space-y-1.5 mt-4">
        <div className="flex items-center gap-2 text-body-sm text-on-surface-variant">
          <Tag className="w-3.5 h-3.5 flex-shrink-0" />
          <span className="capitalize">{device.deviceType}</span>
        </div>
        <div className="flex items-center gap-2 text-body-sm text-on-surface-variant">
          <MapPin className="w-3.5 h-3.5 flex-shrink-0" />
          <span>{device.location || 'Unknown'}</span>
        </div>
        {device.lastSeen && (
          <div className="flex items-center gap-2 text-body-sm text-on-surface-variant">
            <Clock className="w-3.5 h-3.5 flex-shrink-0" />
            <span>Last seen {new Date(device.lastSeen).toLocaleString()}</span>
          </div>
        )}
      </div>
      <div className="mt-4 pt-4 border-t border-outline/30">
        <div className="grid grid-cols-2 gap-2 mb-2">
          <button type="button" onClick={() => onEdit(device)} disabled={loading} className="flex items-center justify-center gap-1.5 border border-outline/60 hover:border-primary/60 text-on-surface-variant py-2 rounded-lg text-label-md disabled:opacity-50"><Pencil className="w-3.5 h-3.5" />Edit</button>
          <button type="button" onClick={() => onDelete(device)} disabled={loading} className="flex items-center justify-center gap-1.5 border border-error/40 hover:bg-error/10 text-error py-2 rounded-lg text-label-md disabled:opacity-50">{deleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}{deleting ? 'Deleting…' : 'Delete'}</button>
        </div>
        {device.apiKeyPrefix && <p className="text-label-sm text-on-surface-variant mb-2">Active key: <span className="font-mono">{device.apiKeyPrefix}…</span></p>}
        <button type="button" onClick={() => onGenerateApiKey(device)} disabled={loading} className="w-full flex items-center justify-center gap-2 border border-outline/60 hover:border-primary/60 text-on-surface-variant hover:text-on-surface py-2 rounded-lg text-label-md transition-all disabled:opacity-60">
          {loading ? <><Loader2 className="w-4 h-4 animate-spin" />{device.apiKeyPrefix ? 'Rotating…' : 'Generating…'}</> : <><KeyRound className="w-4 h-4" />{device.apiKeyPrefix ? 'Rotate API Key' : 'Generate API Key'}</>}
        </button>
      </div>
    </div>
  )
}
