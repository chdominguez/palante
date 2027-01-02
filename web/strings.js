import { host } from './host.js'

const en = {
  of: (n, all) => `${n} of ${all}`, earlier: 'Previous', chosen: 'Chosen', save: 'Save', goOn: n => (n ? `Go on with ${n}` : 'Go on'),
  other: 'Something else', later: 'Not now', back: 'Back', ask: 'Ask', send: 'Send', undo: 'Undo', close: 'Close',
  done: 'All clear', offline: 'Offline', agents: 'No agents', forbidden: 'Not allowed',
  failed: 'Not sent', changed: 'The agent said more', closed: 'No longer open',
  screen: 'Answer it on its own screen', blocks: x => `Blocks ${x}`, files: n => `${n} files`, asked: 'Asked',
  cards: 'Cards', waiting: 'Waiting for agents', risky: 'Push all the way', recommended: 'Recommended', details: 'Details',
  signIn: x => `Continue with ${x}`, signOut: 'Sign out', voice: 'Auto voice', noMic: 'No microphone', deaf: 'Can\'t hear you',
  phones: 'Connect a phone', qr: 'QR code', copy: 'Copy', copied: 'Copied', fresh: 'New code', remove: 'Remove', connected: 'Connected',
  unfinished: 'Unfinished', kept: n => `${n} not closed`, create: 'Create', newAgent: 'New agent', task: 'Task', repo: 'Repo', search: 'Search', recent: 'Recent', all: 'All', dictate: 'Dictate',
  model: 'Model', effort: 'Effort', usual: 'Default', older: 'Older', efforts: { none: 'None', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Very high', max: 'Maximum', thinking: 'Thinking' },
  newProject: 'New project', folders: 'Not added', nameOrPath: 'Name or path', goAhead: 'Continue', there: x => `${x} already exists`, use: 'Use it',
  taken: x => `${x} is there, without git`, missing: 'No such folder', invalid: 'Not a valid name', none: 'No results',
  clone: 'Clone', cloning: x => `Cloning ${x}`, cancel: 'Cancel',
  notCloned: {
    address: () => 'Not the address of a repo', scheme: () => 'Only https or ssh', taken: c => `Another ${c.name} is there already`, missing: c => `${c.name} doesn't exist or is private`, denied: c => `No access to ${c.name}`,
    offline: c => `${c.host} not answering`, full: () => 'No space left on the server', host: c => `The server doesn't know the SSH key of ${c.host}`, cut: c => `${c.name} was cut off halfway`, failed: c => `${c.name} not cloned`,
  },
  creating: 'Creating', running: 'is running', notStarted: x => `Didn't start: ${x}`, maybe: 'It may be running already', retry: 'Retry', late: 'Already started',
  now: 'Now', nobody: 'Nobody working', queued: 'in the queue', atWork: 'Working now', working: x => `${x} working`, left: x => `${x} left`, over: x => `${x} over`,
  attach: 'Attach', tooLarge: 'Too large', takeOff: x => `Remove ${x}`,
  away: x => `${x} not answering`, noQueue: 'Queue not answering',
  next: 'Next', hold: 'Hold', seen: 'Seen', updated: 'Updated', open: 'Open', start: 'Start', starting: 'Starting…', stopped: 'Yolook is not running', again: 'Try again', address: 'Yolook address', connect: 'Connect', install: 'Install the server', insecure: 'Must start with https://',
  minutes: n => `${n} min`, hours: (h, m) => (m ? `${h} h ${m} min` : `${h} h`), days: n => `${n} d`,
}
const es = {
  of: (n, all) => `${n} de ${all}`, earlier: 'Atrás', chosen: 'Elegida', save: 'Guardar', goOn: n => (n ? `Seguir con ${n}` : 'Seguir'),
  other: 'Otra cosa', later: 'Ahora no', back: 'Volver', ask: 'Preguntar', send: 'Enviar', undo: 'Deshacer', close: 'Cerrar',
  done: 'Al día', offline: 'Sin conexión', agents: 'Sin agentes', forbidden: 'Sin permiso',
  failed: 'No enviado', changed: 'El agente ha dicho algo más', closed: 'Ya no está abierta',
  screen: 'Se contesta en su pantalla', blocks: x => `Bloquea ${x}`, files: n => `${n} archivos`, asked: 'Preguntado',
  cards: 'Tarjetas', waiting: 'Esperando a los agentes', risky: 'Hasta el final', recommended: 'Recomendada', details: 'Detalles',
  signIn: x => `Continuar con ${x}`, signOut: 'Cerrar sesión', voice: 'Voz auto', noMic: 'Sin micrófono', deaf: 'No te oigo',
  phones: 'Conectar un móvil', qr: 'Código QR', copy: 'Copiar', copied: 'Copiado', fresh: 'Código nuevo', remove: 'Quitar', connected: 'Conectado',
  unfinished: 'A medias', kept: n => `${n} sin cerrar`, create: 'Crear', newAgent: 'Nuevo agente', task: 'Encargo', repo: 'Repo', search: 'Buscar', recent: 'Recientes', all: 'Todos', dictate: 'Dictar',
  model: 'Modelo', effort: 'Esfuerzo', usual: 'Por defecto', older: 'Anteriores', efforts: { none: 'Ninguno', minimal: 'Mínimo', low: 'Bajo', medium: 'Medio', high: 'Alto', xhigh: 'Muy alto', max: 'Máximo', thinking: 'Pensando' },
  newProject: 'Proyecto nuevo', folders: 'Sin añadir', nameOrPath: 'Nombre o ruta', goAhead: 'Continuar', there: x => `${x} ya existe`, use: 'Usarlo',
  taken: x => `${x} ya está, sin git`, missing: 'No existe esa carpeta', invalid: 'Nombre no válido', none: 'Sin resultados',
  clone: 'Clonar', cloning: x => `Clonando ${x}`, cancel: 'Cancelar',
  notCloned: {
    address: () => 'No es la dirección de un repo', scheme: () => 'Solo https o ssh', taken: c => `Ya hay otro ${c.name}`, missing: c => `${c.name} no existe o es privado`, denied: c => `Sin acceso a ${c.name}`,
    offline: c => `${c.host} no contesta`, full: () => 'No queda sitio en el servidor', host: c => `El servidor no conoce la clave SSH de ${c.host}`, cut: c => `${c.name} se ha quedado a medias`, failed: c => `${c.name} no se ha clonado`,
  },
  creating: 'Creando', running: 'en marcha', notStarted: x => `No ha arrancado: ${x}`, maybe: 'Puede que ya esté en marcha', retry: 'Reintentar', late: 'Ya ha arrancado',
  now: 'Ahora', nobody: 'Nadie trabaja', queued: 'en cola', atWork: 'Trabajando ahora', working: x => `${x} trabajando`, left: x => `faltan ${x}`, over: x => `${x} de más`,
  attach: 'Adjuntar', tooLarge: 'Demasiado grande', takeOff: x => `Quitar ${x}`,
  away: x => `${x} no contesta`, noQueue: 'La cola no contesta',
  next: 'Siguiente', hold: 'Mantén', seen: 'Vistas', updated: 'Actualizada', open: 'Abrir', start: 'Iniciar', starting: 'Iniciando…', stopped: 'Yolook no está en marcha', again: 'Reintentar', address: 'Dirección de Yolook', connect: 'Conectar', install: 'Instalar el servidor', insecure: 'Tiene que empezar por https://',
  minutes: en.minutes, hours: en.hours, days: en.days,
}
export const lang = host.lang.startsWith('es') ? 'es' : 'en'
export const t = lang === 'es' ? es : en

export const percent = n => new Intl.NumberFormat(lang, { style: 'percent' }).format(n / 100)
export const age = since => long(Date.now() - since)
export function long(ms) {
  const minutes = Math.max(1, Math.round(ms / 60_000))
  if (minutes < 60) return t.minutes(minutes)
  if (minutes < 1440) return t.hours(Math.floor(minutes / 60), minutes % 60)
  return t.days(Math.floor(minutes / 1440))
}
