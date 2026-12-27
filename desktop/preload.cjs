const {contextBridge,ipcRenderer}=require('electron')
contextBridge.exposeInMainWorld('recall',{
  call:(name,args)=>ipcRenderer.invoke('rpc',name,args),
  term:(action,key,data)=>ipcRenderer.send('term:action',action,key,data),
  onOutput:callback=>ipcRenderer.on('term:out',(_,key,text)=>callback(key,text)),
  onExit:callback=>ipcRenderer.on('term:exit',(_,key,code)=>callback(key,code)),
  onStarted:callback=>ipcRenderer.on('term:started',(_,info)=>callback(info)),
  onProviderEvent:callback=>ipcRenderer.on('provider:event',(_,ev)=>callback(ev))
})
