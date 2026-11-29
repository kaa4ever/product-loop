const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("work", {
  project: () => ipcRenderer.invoke("project"),
  listTasks: () => ipcRenderer.invoke("list-tasks"),
  openTask: (name) => ipcRenderer.invoke("open-task", name),
  newTask: () => ipcRenderer.invoke("new-task"),
  ask: (message) => ipcRenderer.invoke("ask", message),
  submitSpec: (markdown) => ipcRenderer.invoke("submit-spec", markdown),
  saveImage: (bytes, type) => ipcRenderer.invoke("save-image", bytes, type),
  pickImages: () => ipcRenderer.invoke("pick-images"),
});
