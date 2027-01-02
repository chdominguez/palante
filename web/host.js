/** What the deck runs in: a browser, with the server behind it. The page in Orca changes this before the rest loads, see orca.js. */
export const host = {
  lang: navigator.language,
  /** Asks the server, and gives back the status and what it said. It fails only without a connection. */
  async call(path, body) {
    const response = await fetch(`/api/${path}`, body && {
      method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' },
    })
    return { status: response.status, reply: await response.json().catch(() => ({})) }
  },
  async upload(file) {
    const response = await fetch(`/api/files?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file, headers: { 'content-type': 'application/octet-stream' } })
    return { status: response.status, reply: response.ok ? await response.json() : {} }
  },
  /** Puts a picture of the server in its place. */
  show(img, path) { img.src = path },
}
