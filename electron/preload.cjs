
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("gmk", {
  appName: "GMK SMART XEROX",
  version: "1.0.0",
  platform: process.platform,

  // Database
  getDatabaseStatus: () =>
    ipcRenderer.invoke("database:get-status"),

  // Customers
  customers: {
    list: (search) =>
      ipcRenderer.invoke("customers:list", search),

    create: (data) =>
      ipcRenderer.invoke("customers:create", data),

    update: (data) =>
      ipcRenderer.invoke("customers:update", data),

    history: (id) =>
      ipcRenderer.invoke("customers:history", id)
  },

  // Orders
  orders: {
    create: (data) =>
      ipcRenderer.invoke("orders:create", data),

    list: (search) =>
      ipcRenderer.invoke("orders:list", search),

    getById: (id) =>
      ipcRenderer.invoke("orders:get-by-id", id)
  },

  // Documents
  documents: {
    save: (data) =>
      ipcRenderer.invoke("documents:save", data)
  },

  // Printers
  printers: {
    list: () =>
      ipcRenderer.invoke("printer:list"),

    getStatus: () =>
      ipcRenderer.invoke("printer:get-status"),

    print: (options) =>
      ipcRenderer.invoke("printer:print", options),

    lanInfo: () =>
      ipcRenderer.invoke("printer:lan-info")
  },

  // Cloud Approvals
  approvals: {
    listPending: () =>
      ipcRenderer.invoke("approval:list-pending"),

    accept: (jobId) =>
      ipcRenderer.invoke("approval:accept", jobId),

    cancel: (jobId) =>
      ipcRenderer.invoke("approval:cancel", jobId)
  },

  // Cloud Configuration
  cloudConfig: {
    get: () =>
      ipcRenderer.invoke("cloud-config:get"),

    save: (data) =>
      ipcRenderer.invoke("cloud-config:save", data)
  },

  // Backward Compatibility
  print: (options) =>
    ipcRenderer.invoke("printer:print", options),

  printerStatus: () =>
    ipcRenderer.invoke("printer:get-status")
});
