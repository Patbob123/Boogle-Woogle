import { createHash, createPublicKey, verify } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, sep } from 'node:path'
import { unzipSync } from 'fflate'

/** SHA-256 of the key the Chrome Web Store signs every package with (Chromium's crx_verifier.cc). */
export const WEB_STORE_KEY = '61f7f2a6bfcf74cd0bc1fe2497cc9b04254c658f79f2145392867ea8366367cf'

const MAX_UNPACKED = 1024 * 1024 * 1024

const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')

/** Extension IDs are the first 32 hex digits of the key's hash, written with a-p. */
export const idFromHex = (hex: string): string =>
  hex
    .slice(0, 32)
    .replace(/./g, (c) => String.fromCharCode('a'.charCodeAt(0) + Number.parseInt(c, 16)))

/** The length-delimited fields of a protobuf message, which is all a CRX header uses. */
function* fields(b: Buffer): Generator<[number, Buffer]> {
  let at = 0
  const varint = () => {
    let value = 0
    for (let shift = 0; shift < 35; shift += 7) {
      const byte = b[at++]
      if (byte === undefined) break
      value += (byte & 0x7f) * 2 ** shift
      if (byte < 0x80) return value
    }
    throw new Error('The package is damaged.')
  }
  while (at < b.length) {
    const key = varint()
    if ((key & 7) !== 2) throw new Error('The package is damaged.')
    const length = varint()
    if (at + length > b.length) throw new Error('The package is damaged.')
    yield [key >>> 3, b.subarray(at, at + length)]
    at += length
  }
}

/**
 * Check a CRX3 package and return its zip and public key. It must be signed both by the key that
 * the extension's ID comes from and by the Web Store, over the whole package.
 */
export function openCrx(
  crx: Buffer,
  id: string,
  storeKey = WEB_STORE_KEY,
): { zip: Buffer; key: string } {
  if (crx.length < 12 || crx.toString('latin1', 0, 4) !== 'Cr24' || crx.readUInt32LE(4) !== 3)
    throw new Error('That is not an extension package.')
  const headerEnd = 12 + crx.readUInt32LE(8)
  if (headerEnd > crx.length) throw new Error('The package is damaged.')
  const zip = crx.subarray(headerEnd)

  const proofs: { key: Buffer; signature: Buffer }[] = []
  let signedHeader: Buffer | undefined
  for (const [field, value] of fields(crx.subarray(12, headerEnd))) {
    // 2: RSA proofs, 3: ECDSA proofs, 10000: the signed part of the header.
    if (field === 2 || field === 3) {
      const parts = new Map(fields(value))
      const [key, signature] = [parts.get(1), parts.get(2)]
      if (key && signature) proofs.push({ key, signature })
    } else if (field === 10000) signedHeader = value
  }
  const declared = signedHeader && new Map(fields(signedHeader)).get(1)
  if (!signedHeader || !declared || idFromHex(declared.toString('hex')) !== id)
    throw new Error('The package is for a different extension.')

  const length = Buffer.alloc(4)
  length.writeUInt32LE(signedHeader.length)
  const signed = Buffer.concat([Buffer.from('CRX3 SignedData\0'), length, signedHeader, zip])
  const signedBy = (wanted: (hash: string) => boolean) =>
    proofs.find(
      (p) =>
        wanted(sha256(p.key)) &&
        verify(
          'sha256',
          signed,
          createPublicKey({ key: p.key, format: 'der', type: 'spki' }),
          p.signature,
        ),
    )
  const own = signedBy((hash) => idFromHex(hash) === id)
  if (!own || !signedBy((hash) => hash === storeKey))
    throw new Error('The package’s signature is not valid, so it was not installed.')
  return { zip, key: own.key.toString('base64') }
}

/** Unpack into `dest`, which must be a new folder. Nothing can be written outside it. */
export function unpackZip(zip: Buffer, dest: string, key: string): void {
  let total = 0
  const files = unzipSync(zip, {
    filter: (f) => {
      total += f.originalSize
      if (total > MAX_UNPACKED) throw new Error('The extension is too large.')
      // _metadata is only for Chrome's own checks, and unpacked extensions may not contain it.
      return !f.name.endsWith('/') && !f.name.startsWith('_metadata/')
    },
  })
  for (const [name, data] of Object.entries(files)) {
    const file = join(dest, name)
    if (!file.startsWith(dest + sep) || name.includes('\\') || name.includes('\0'))
      throw new Error('The package contains an unsafe file name.')
    let out: Uint8Array | string = data
    if (name === 'manifest.json') {
      // The key gives the unpacked copy the same ID as in the store.
      const text = Buffer.from(data)
        .toString('utf8')
        .replace(/^\uFEFF/, '')
      out = JSON.stringify({ ...JSON.parse(text), key }, null, 2)
    }
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, out)
  }
}
