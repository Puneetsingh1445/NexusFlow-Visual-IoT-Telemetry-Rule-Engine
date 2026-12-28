import api from './api'

export const deviceService = {
  // GET /api/devices — all devices for logged-in user
  getDevices: async () => {
    const response = await api.get('/devices')
    return response.data
  },

  getDeviceById: async (id) => {
    const response = await api.get(`/devices/${encodeURIComponent(id)}`)
    return response.data
  },

  // POST /api/devices — register a new device
  createDevice: async (deviceData) => {
    const response = await api.post('/devices', deviceData)
    return response.data
  },

  updateDevice: async (id, deviceData) => {
    const response = await api.put(`/devices/${encodeURIComponent(id)}`, deviceData)
    return response.data
  },

  deleteDevice: async (id) => {
    const response = await api.delete(`/devices/${encodeURIComponent(id)}`)
    return response.data
  },

  // POST /api/devices/:id/api-key — generate or rotate a device key
  generateApiKey: async (deviceId) => {
    const response = await api.post(`/devices/${encodeURIComponent(deviceId)}/api-key`)
    return response.data
  },
}
