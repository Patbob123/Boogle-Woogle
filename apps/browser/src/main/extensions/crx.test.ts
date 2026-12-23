import { createHash, generateKeyPairSync, type KeyObject, sign } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { idFromHex, openCrx, unpackZip } from './crx'

const newKey = () => generateKeyPairSync('ec', { namedCurve: 'P-256' })
const der = (k: KeyObject) => k.export({ format: 'der', type: 'spki' })
const hash = (b: Buffer) => createHash('sha256').update(b).digest('hex')

const own = newKey()
const store = newKey()
const id = idFromHex(hash(der(own.publicKey)))
const storeKey = hash(der(store.publicKey))

function varint(n: number): Buffer {
  const out: number[] = []
  let rest = n
  for (; rest > 0x7f; rest = Math.floor(rest / 128)) out.push((rest & 0x7f) | 0x80)
  return Buffer.from([...out, rest])
}
const field = (n: number, data: Buffer) =>
  Buffer.concat([varint(n * 8 + 2), varint(data.length), data])
const u32 = (n: number) => {
  const b = Buffer.alloc(4)
  b.writeUInt32LE(n)
  return b
}

/** A CRX3 package signed by the given keys. */
function pack(zip: Buffer, signers = [own, store]): Buffer {
  const signedHeader = field(1, Buffer.from(hash(der(own.publicKey)).slice(0, 32), 'hex'))
  const signed = Buffer.concat([
    Buffer.from('CRX3 SignedData\0'),
    u32(signedHeader.length),
    signedHeader,
    zip,
  ])
  const header = Buffer.concat([
    ...signers.map((s) =>
      field(
        3,
        Buffer.concat([field(1, der(s.publicKey)), field(2, sign('sha256', signed, s.privateKey))]),
      ),
    ),
    field(10000, signedHeader),
  ])
  return Buffer.concat([Buffer.from('Cr24'), u32(3), u32(header.length), header, zip])
}

const zipOf = (files: Record<string, string>) =>
  Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)]))))

describe('openCrx', () => {
  const zip = zipOf({ 'manifest.json': '{}' })

  it('returns the zip and the key of a properly signed package', () => {
    const out = openCrx(pack(zip), id, storeKey)
    expect(out.zip.equals(zip)).toBe(true)
    expect(out.key).toBe(der(own.publicKey).toString('base64'))
  })

  it('refuses a package that was changed after signing', () => {
    const crx = pack(zip)
    crx[crx.length - 1] = (crx[crx.length - 1] ?? 0) ^ 1
    expect(() => openCrx(crx, id, storeKey)).toThrow('signature')
  })

  it('needs both the extension’s and the store’s signature', () => {
    expect(() => openCrx(pack(zip, [own]), id, storeKey)).toThrow('signature')
    expect(() => openCrx(pack(zip, [store]), id, storeKey)).toThrow('signature')
    // By default only the real Web Store's key counts.
    expect(() => openCrx(pack(zip), id)).toThrow('signature')
  })

  it('refuses another extension’s package', () => {
    expect(() => openCrx(pack(zip), 'a'.repeat(32), storeKey)).toThrow('different extension')
  })

  it('refuses damaged packages', () => {
    const crx = pack(zip)
    for (const bad of [Buffer.alloc(0), Buffer.from('<html>not a package'), crx.subarray(0, 40)])
      expect(() => openCrx(bad, id, storeKey)).toThrow()
  })
})

describe('unpackZip', () => {
  let root: string
  let dest: string
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'boogle-crx-'))
    dest = join(root, 'ext')
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('writes the files, adds the key and leaves out _metadata', () => {
    const zip = zipOf({
      'manifest.json': '\uFEFF{"name":"X"}',
      'js/a.js': 'a',
      '_metadata/verified_contents.json': '[]',
    })
    unpackZip(zip, dest, 'KEY')
    expect(JSON.parse(readFileSync(join(dest, 'manifest.json'), 'utf8'))).toEqual({
      name: 'X',
      key: 'KEY',
    })
    expect(readFileSync(join(dest, 'js/a.js'), 'utf8')).toBe('a')
    expect(existsSync(join(dest, '_metadata'))).toBe(false)
  })

  it('never writes outside its folder', () => {
    for (const name of ['../evil', 'a/../../evil', '../ext-evil/x', 'a\\b'])
      expect(() => unpackZip(zipOf({ [name]: 'x' }), dest, 'KEY')).toThrow('unsafe')
    expect(existsSync(join(root, 'evil'))).toBe(false)
  })
})
