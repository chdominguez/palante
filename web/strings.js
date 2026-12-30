const en = {
  other: 'Something else', later: 'Not now', back: 'Back', ask: 'Ask', send: 'Send', undo: 'Undo', close: 'Close',
  done: 'All clear', offline: 'Offline', agents: 'No agents', forbidden: 'Not allowed',
  failed: 'Not sent', changed: 'The agent said more', closed: 'No longer open', faceFailed: 'Not confirmed',
  screen: 'Answer it on its own screen', blocks: x => `Blocks ${x}`, files: n => `${n} files`, asked: 'Asked',
  cards: 'Cards', waiting: 'Waiting for agents', risky: 'Asks for your passkey', recommended: 'Recommended', details: 'Details',
  minutes: n => `${n} min`, hours: (h, m) => (m ? `${h} h ${m} min` : `${h} h`), days: n => `${n} d`,
}
const es = {
  other: 'Otra cosa', later: 'Ahora no', back: 'Volver', ask: 'Preguntar', send: 'Enviar', undo: 'Deshacer', close: 'Cerrar',
  done: 'Al día', offline: 'Sin conexión', agents: 'Sin agentes', forbidden: 'Sin permiso',
  failed: 'No enviado', changed: 'El agente ha dicho algo más', closed: 'Ya no está abierta', faceFailed: 'Sin confirmar',
  screen: 'Se contesta en su pantalla', blocks: x => `Bloquea ${x}`, files: n => `${n} archivos`, asked: 'Preguntado',
  cards: 'Tarjetas', waiting: 'Esperando a los agentes', risky: 'Pide tu llave', recommended: 'Recomendada', details: 'Detalles',
  minutes: en.minutes, hours: en.hours, days: en.days,
}
export const lang = navigator.language.startsWith('es') ? 'es' : 'en'
export const t = lang === 'es' ? es : en

export function age(since) {
  const minutes = Math.max(1, Math.round((Date.now() - since) / 60_000))
  if (minutes < 60) return t.minutes(minutes)
  if (minutes < 1440) return t.hours(Math.floor(minutes / 60), minutes % 60)
  return t.days(Math.floor(minutes / 1440))
}
