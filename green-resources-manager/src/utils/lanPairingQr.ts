const SIZE = 49
const DATA_PER_BLOCK = 97
const PARITY_PER_BLOCK = 24

function multiply(left: number, right: number): number {
  let product = 0
  while (right !== 0) {
    if (right & 1) product ^= left
    left = (left << 1) ^ ((left & 0x80) ? 0x11d : 0)
    right >>= 1
  }
  return product
}

function parity(data: number[]): number[] {
  // Multiply the Reed–Solomon generator by (x + α^i) for each root.
  let generator = [1]
  let root = 1
  for (let index = 0; index < PARITY_PER_BLOCK; index++) {
    const next = Array<number>(generator.length + 1).fill(0)
    generator.forEach((coefficient, column) => {
      next[column] ^= coefficient
      next[column + 1] ^= multiply(coefficient, root)
    })
    generator = next
    root = multiply(root, 2)
  }
  const remainder = [...data, ...Array<number>(PARITY_PER_BLOCK).fill(0)]
  for (let index = 0; index < data.length; index++) {
    const leading = remainder[index]
    generator.forEach((coefficient, offset) => {
      remainder[index + offset] ^= multiply(coefficient, leading)
    })
  }
  return remainder.slice(data.length)
}

function codewords(link: string): number[] {
  const bytes = new TextEncoder().encode(link)
  const capacity = DATA_PER_BLOCK * 2
  if (bytes.length > capacity - 2) throw new RangeError('Pairing link exceeds QR capacity')
  const bits: number[] = []
  function append(value: number, width: number) {
    for (let shift = width - 1; shift >= 0; shift--) bits.push((value >> shift) & 1)
  }
  append(4, 4) // Byte mode
  append(bytes.length, 8)
  bytes.forEach(byte => append(byte, 8))
  append(0, 4) // Terminator and byte boundary for this mode
  const data: number[] = []
  for (let index = 0; index < bits.length; index += 8) {
    data.push(bits.slice(index, index + 8).reduce((byte, bit) => (byte << 1) | bit, 0))
  }
  for (let pad = 0; data.length < capacity; pad++) data.push(pad % 2 === 0 ? 0xec : 0x11)

  const first = data.slice(0, DATA_PER_BLOCK)
  const second = data.slice(DATA_PER_BLOCK)
  const interleave = (a: number[], b: number[]) => a.flatMap((word, index) => [word, b[index]])
  return [...interleave(first, second), ...interleave(parity(first), parity(second))]
}

/** QR Model 2, version 8, error correction L, mask 0. */
export function pairingQrModules(link: string): boolean[][] {
  const words = codewords(link)
  const modules = Array.from({ length: SIZE }, () => Array<boolean | undefined>(SIZE).fill(undefined))
  function set(x: number, y: number, dark: boolean) {
    if (x >= 0 && x < SIZE && y >= 0 && y < SIZE) modules[y][x] = dark
  }
  for (let position = 0; position < SIZE; position++) {
    set(6, position, position % 2 === 0)
    set(position, 6, position % 2 === 0)
  }
  for (const [centerX, centerY] of [[3, 3], [SIZE - 4, 3], [3, SIZE - 4]]) {
    for (let y = -4; y <= 4; y++) {
      for (let x = -4; x <= 4; x++) {
        const radius = Math.max(Math.abs(x), Math.abs(y))
        set(centerX + x, centerY + y, radius !== 2 && radius !== 4)
      }
    }
  }
  for (const [centerX, centerY] of [[24, 6], [6, 24], [24, 24], [42, 24], [24, 42], [42, 42]]) {
    for (let y = -2; y <= 2; y++) {
      for (let x = -2; x <= 2; x++) {
        set(centerX + x, centerY + y, Math.max(Math.abs(x), Math.abs(y)) !== 1)
      }
    }
  }

  // BCH-protected version word for version 8.
  for (let index = 0; index < 18; index++) {
    const x = SIZE - 11 + index % 3
    const y = Math.floor(index / 3)
    const dark = Boolean((0x85bc >> index) & 1)
    set(x, y, dark)
    set(y, x, dark)
  }

  // BCH-protected format word for level L and mask 0, including the format XOR mask.
  const formatBit = (index: number) => Boolean((0x77c4 >> index) & 1)
  for (let index = 0; index < 6; index++) set(8, index, formatBit(index))
  set(8, 7, formatBit(6))
  set(8, 8, formatBit(7))
  set(7, 8, formatBit(8))
  for (let index = 9; index < 15; index++) set(14 - index, 8, formatBit(index))
  for (let index = 0; index < 8; index++) set(SIZE - 1 - index, 8, formatBit(index))
  for (let index = 8; index < 15; index++) set(8, SIZE - 15 + index, formatBit(index))
  set(8, SIZE - 8, true)

  let bitIndex = 0
  let upward = true
  for (let right = SIZE - 1; right > 0; right -= 2) {
    if (right === 6) right--
    for (let row = 0; row < SIZE; row++) {
      const y = upward ? SIZE - 1 - row : row
      for (const x of [right, right - 1]) {
        if (modules[y][x] !== undefined) continue
        const bit = bitIndex < words.length * 8 &&
          Boolean((words[Math.floor(bitIndex / 8)] >> (7 - bitIndex % 8)) & 1)
        set(x, y, bit !== ((x + y) % 2 === 0))
        bitIndex++
      }
    }
    upward = !upward
  }
  return modules.map(row => row.map(Boolean))
}

export function pairingQrPath(link: string): string {
  return pairingQrModules(link).flatMap((row, y) =>
    row.flatMap((dark, x) => dark ? [`M${x} ${y}h1v1h-1z`] : []),
  ).join('')
}
