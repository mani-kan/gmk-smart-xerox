
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("gmk", {
  appName: "GMK SMART XEROX",
  version: "1.0.0",
  platform: process.platform,

  getDatabaseStatus: () =>
    ipcRenderer.invoke("database:get-status"),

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

  orders: {
    create: (data) =>
      ipcRenderer.invoke("orders:create", data),

    list: (search) =>
      ipcRenderer.invoke("orders:list", search),

    getById: (id) =>
      ipcRenderer.invoke("orders:get-by-id", id)
  },

  documents: {
    save: (data) =>
      ipcRenderer.invoke("documents:save", data)
  },

  printers: {
    list: () =>
      ipcRenderer.invoke("printer:list"),

    getStatus: () =>
      ipcRenderer.invoke("printer:get-status"),

    print: (options) =>
      ipcRenderer.invoke("printer:print", options),

    // LAN connection information
    lanInfo: () =>
      ipcRenderer.invoke("printer:lan-info")
  },

payment: {
  listJobs: () => ipcRenderer.invoke("payment:list-jobs"),
  setAmount: (data) => ipcRenderer.invoke("payment:set-amount", data),
  markPaid: (data) => ipcRenderer.invoke("payment:mark-paid", data)
},

approvals: {
  listPending: () =>
    ipcRenderer.invoke("approval:list-pending"),

  accept: (jobId) =>
    ipcRenderer.invoke("approval:accept", jobId),

  cancel: (jobId) =>
    ipcRenderer.invoke("approval:cancel", jobId)
},

cloudConfig: {
  get: () =>
    ipcRenderer.invoke("cloud-config:get"),

  save: (data) =>
    ipcRenderer.invoke("cloud-config:save", data)
},


  // Backward compatibility
  print: (options) =>
    ipcRenderer.invoke("printer:print", options),

  printerStatus: () =>
    ipcRenderer.invoke("printer:get-status")
});
