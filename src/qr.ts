/** Error correction M, versions 1 to 9: bytes of correction per block, blocks and bytes in all. */
const ECC = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22]
const BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5]
const TOTAL = [0, 26, 44, 70, 100, 134, 172, 196, 242, 292]

const multiply = (x: number, y: number) => {
  let z = 0
  for (let i = 7; i >= 0; i--) z = ((z << 1) ^ ((z >>> 7) * 0x11d)) ^ (((y >>> i) & 1) * x)
  return z
}

/** Reed-Solomon bytes for one block. */
function correction(data: number[], degree: number) {
  const divisor = [...Array(degree - 1).fill(0), 1]
  for (let i = 0, root = 1; i < degree; i++, root = multiply(root, 2)) {
    for (let j = 0; j < degree; j++) divisor[j] = multiply(divisor[j], root) ^ (divisor[j + 1] ?? 0)
  }
  const rest = Array(degree).fill(0)
  for (const byte of data) {
    const factor = byte ^ rest.shift()
    rest.push(0)
    divisor.forEach((d, i) => { rest[i] ^= multiply(d, factor) })
  }
  return rest
}

/** Bits followed by the remainder of dividing them, which is how a QR code protects its own format and version. */
const checked = (value: number, bits: number, divisor: number) => {
  let rest = value
  for (let i = 0; i < bits; i++) rest = (rest << 1) ^ ((rest >>> (bits - 1)) * divisor)
  return (value << bits) | rest
}

/** The QR code of a text, as rows of dark (true) and light modules, without the light margin of 4 it needs around. */
export function qr(text: string): boolean[][] {
  const bytes = [...Buffer.from(text)]
  const room = (v: number) => TOTAL[v]! - ECC[v]! * BLOCKS[v]!
  const version = ECC.findIndex((_, v) => v > 0 && room(v) >= bytes.length + 2)
  if (version < 0) throw new Error('Too long for a QR code')

  // Mode "bytes", the length, the text and the padding, cut in blocks.
  const nibbles = [4, bytes.length >> 4, bytes.length & 15, ...bytes.flatMap(b => [b >> 4, b & 15]), 0]
  const data = Array.from({ length: nibbles.length / 2 }, (_, i) => (nibbles[2 * i]! << 4) | nibbles[2 * i + 1]!)
  for (let pad = 0xec; data.length < room(version); pad ^= 0xec ^ 0x11) data.push(pad)
  const count = BLOCKS[version]!, short = Math.floor(room(version) / count), longer = room(version) % count
  const blocks = Array.from({ length: count }, (_, i) => data.splice(0, short + (i >= count - longer ? 1 : 0)))
  const weave = (rows: number[][]) => Array.from({ length: Math.max(...rows.map(r => r.length)) }, (_, i) => rows.flatMap(r => r[i] ?? [])).flat()
  const stream = [...weave(blocks), ...weave(blocks.map(b => correction(b, ECC[version]!)))]

  const size = version * 4 + 17
  const dark: (boolean | undefined)[][] = Array.from({ length: size }, () => Array(size).fill(undefined))
  const set = (x: number, y: number, on: boolean) => { if (dark[y] && x >= 0 && x < size) dark[y][x] = on }
  for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0) }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]] as const) {
    for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) {
      const ring = Math.max(Math.abs(x), Math.abs(y))
      set(cx + x, cy + y, ring !== 2 && ring !== 4)
    }
  }
  const marks = version === 1 ? [] : version < 7 ? [6, size - 7] : [6, (size - 1) / 2, size - 7]
  for (const cy of marks) for (const cx of marks) {
    if ((cx === 6 && cy === 6) || (cx === 6 && cy === size - 7) || (cx === size - 7 && cy === 6)) continue
    for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) set(cx + x, cy + y, Math.max(Math.abs(x), Math.abs(y)) !== 1)
  }
  // Correction M is 0, and so is the mask. shortcut: always mask 0, choose by penalty if a reader ever struggles.
  const format = checked(0, 10, 0x537) ^ 0x5412
  const bit = (value: number, i: number) => ((value >>> i) & 1) === 1
  for (let i = 0; i < 15; i++) {
    set(8, i < 6 ? i : i < 8 ? i + 1 : size - 15 + i, bit(format, i))
    set(i < 8 ? size - 1 - i : i < 9 ? 7 : 14 - i, 8, bit(format, i))
  }
  set(8, size - 8, true)
  if (version >= 7) for (let i = 0, info = checked(version, 12, 0x1f25); i < 18; i++) {
    const a = size - 11 + (i % 3), b = Math.floor(i / 3)
    set(a, b, bit(info, i)); set(b, a, bit(info, i))
  }

  // The stream goes up and down in columns of two, from the right, around everything drawn so far.
  let at = 0
  for (let right = size - 1, up = true; right >= 1; right -= 2, up = !up) {
    if (right === 6) right = 5
    for (let i = 0; i < size; i++) for (const x of [right, right - 1]) {
      const y = up ? size - 1 - i : i
      if (dark[y]![x] !== undefined) continue
      dark[y]![x] = (((stream[at >> 3] ?? 0) >>> (7 - (at & 7))) & 1) === 1 !== ((x + y) % 2 === 0)
      at++
    }
  }
  return dark as boolean[][]
}

/** For a terminal of any colour: two rows in one line. */
export function print(code: boolean[][]) {
  const at = (x: number, y: number) => code[y]?.[x] ?? false
  const lines = []
  for (let y = -4; y < code.length + 4; y += 2) {
    let line = ''
    for (let x = -4; x < code.length + 4; x++) line += ' ▀▄█'[Number(at(x, y)) + 2 * Number(at(x, y + 1))]
    lines.push(`\x1b[30;107m${line}\x1b[0m`)
  }
  return lines.join('\n')
}

/** As the path of an SVG, one unit per module. */
export const path = (code: boolean[][]) =>
  code.flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : ''))).join('')
