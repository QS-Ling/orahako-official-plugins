/**
 * Zero-dependency cryptographic helpers for `seat.ysu.edu.cn` reservation payloads:
 * - `AES-CBC / ZeroPadding` with fixed IV `ABCDEF1234123412` (uppercase hex)
 * - `RSAES-PKCS1-v1_5` with X.509 SPKI Base64 public key (Base64 output)
 */

const RANDOM_KEY_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
const SEAT_AES_IV = "ABCDEF1234123412"

export function generateRandomKey(length = 16): string {
  const bytes = new Uint8Array(length)
  crypto.getRandomValues(bytes)
  let result = ""
  for (let i = 0; i < length; i += 1) {
    result += RANDOM_KEY_ALPHABET[bytes[i]! % RANDOM_KEY_ALPHABET.length]
  }
  return result
}

function bytesToUpperHex(bytes: Uint8Array): string {
  let out = ""
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i]!.toString(16).padStart(2, "0")
  }
  return out.toUpperCase()
}

function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, "")
  const bin = atob(clean)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i)
  }
  return out
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = ""
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]!)
  }
  return btoa(bin)
}

/**
 * Encrypts `plaintext` with AES-CBC / ZeroPadding using `key` (16-byte UTF-8)
 * and fixed IV `ABCDEF1234123412`, returning uppercase hexadecimal.
 */
export async function encryptAesCbcZeroPadding(
  plaintext: string,
  key: string,
  ivText = SEAT_AES_IV
): Promise<string> {
  const encoder = new TextEncoder()
  const raw = encoder.encode(plaintext)
  const blockSize = 16
  const paddedLen = raw.length === 0 ? blockSize : Math.ceil(raw.length / blockSize) * blockSize
  const padded = new Uint8Array(paddedLen)
  padded.set(raw)

  const keyBytes = encoder.encode(key)
  const ivBytes = encoder.encode(ivText)
  const cryptoKey = await crypto.subtle.importKey("raw", keyBytes, { name: "AES-CBC" }, false, [
    "encrypt",
  ])
  // Web Crypto AES-CBC always appends a 16-byte PKCS#7 padding block when input
  // is already block-aligned; stripping the trailing block yields exact ZeroPadding.
  const encrypted = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-CBC", iv: ivBytes }, cryptoKey, padded)
  )
  return bytesToUpperHex(encrypted.subarray(0, paddedLen))
}

interface DerNode {
  readonly tag: number
  readonly contentStart: number
  readonly contentLength: number
  readonly nextOffset: number
}

function readDerNode(bytes: Uint8Array, offset: number): DerNode {
  if (offset >= bytes.length) {
    throw new Error("Unexpected end of DER data")
  }
  const tag = bytes[offset]!
  let pos = offset + 1
  if (pos >= bytes.length) {
    throw new Error("Truncated DER length")
  }
  const firstLen = bytes[pos]!
  pos += 1
  let contentLength: number
  if ((firstLen & 0x80) === 0) {
    contentLength = firstLen
  } else {
    const numOctets = firstLen & 0x7f
    if (numOctets === 0 || numOctets > 4 || pos + numOctets > bytes.length) {
      throw new Error("Unsupported DER length encoding")
    }
    contentLength = 0
    for (let i = 0; i < numOctets; i += 1) {
      contentLength = (contentLength << 8) | bytes[pos + i]!
    }
    pos += numOctets
  }
  const nextOffset = pos + contentLength
  if (nextOffset > bytes.length) {
    throw new Error("DER node exceeds buffer")
  }
  return { tag, contentStart: pos, contentLength, nextOffset }
}

function bytesToBigInt(bytes: Uint8Array): bigint {
  let result = 0n
  for (let i = 0; i < bytes.length; i += 1) {
    result = (result << 8n) | BigInt(bytes[i]!)
  }
  return result
}

function bigIntToFixedBytes(value: bigint, length: number): Uint8Array {
  const out = new Uint8Array(length)
  let cur = value
  for (let i = length - 1; i >= 0; i -= 1) {
    out[i] = Number(cur & 0xffn)
    cur >>= 8n
  }
  return out
}

function modPow(base: bigint, exponent: bigint, modulus: bigint): bigint {
  if (modulus === 1n) return 0n
  let result = 1n
  let b = base % modulus
  let e = exponent
  while (e > 0n) {
    if (e & 1n) {
      result = (result * b) % modulus
    }
    e >>= 1n
    b = (b * b) % modulus
  }
  return result
}

export interface RsaPublicKeyParts {
  readonly modulus: bigint
  readonly exponent: bigint
  readonly keySizeBytes: number
}

/**
 * Extracts RSA `(n, e)` from an X.509 SubjectPublicKeyInfo (SPKI) Base64 string
 * (or raw PEM with BEGIN/END headers).
 */
export function parseRsaSpkiPublicKey(spkiBase64OrPem: string): RsaPublicKeyParts {
  const stripped = spkiBase64OrPem
    .replace(/-----BEGIN [^-]+-----/g, "")
    .replace(/-----END [^-]+-----/g, "")
  const der = base64ToBytes(stripped)

  const outerSeq = readDerNode(der, 0)
  if (outerSeq.tag !== 0x30) throw new Error("Invalid SPKI: expected SEQUENCE")

  // Skip AlgorithmIdentifier SEQUENCE, then read BIT STRING
  const algId = readDerNode(der, outerSeq.contentStart)
  const bitString = readDerNode(der, algId.nextOffset)
  if (bitString.tag !== 0x03 || bitString.contentLength < 2) {
    throw new Error("Invalid SPKI: expected BIT STRING")
  }
  // First byte of BIT STRING is unused bits count (must be 0)
  const rsaKeyOffset = bitString.contentStart + 1
  const rsaSeq = readDerNode(der, rsaKeyOffset)
  if (rsaSeq.tag !== 0x30) throw new Error("Invalid RSAPublicKey: expected SEQUENCE")

  const modulusNode = readDerNode(der, rsaSeq.contentStart)
  const exponentNode = readDerNode(der, modulusNode.nextOffset)
  if (modulusNode.tag !== 0x02 || exponentNode.tag !== 0x02) {
    throw new Error("Invalid RSAPublicKey: expected INTEGER modulus and exponent")
  }

  let modStart = modulusNode.contentStart
  let modLen = modulusNode.contentLength
  while (modLen > 0 && der[modStart] === 0x00) {
    modStart += 1
    modLen -= 1
  }

  const modulus = bytesToBigInt(der.subarray(modStart, modStart + modLen))
  const exponent = bytesToBigInt(
    der.subarray(exponentNode.contentStart, exponentNode.contentStart + exponentNode.contentLength)
  )
  return { modulus, exponent, keySizeBytes: modLen }
}

function randomNonZeroBytes(count: number): Uint8Array {
  const out = new Uint8Array(count)
  let filled = 0
  while (filled < count) {
    const chunk = new Uint8Array(count - filled)
    crypto.getRandomValues(chunk)
    for (let i = 0; i < chunk.length && filled < count; i += 1) {
      if (chunk[i] !== 0) {
        out[filled] = chunk[i]!
        filled += 1
      }
    }
  }
  return out
}

/**
 * Encrypts `plaintext` with RSAES-PKCS1-v1_5 using an X.509 SPKI Base64 public key,
 * returning Base64 ciphertext (compatible with JSEncrypt).
 */
export function encryptRsaPkcs1v15(plaintext: string, spkiBase64: string): string {
  const { modulus, exponent, keySizeBytes } = parseRsaSpkiPublicKey(spkiBase64)
  const message = new TextEncoder().encode(plaintext)
  const psLength = keySizeBytes - message.length - 3
  if (psLength < 8) {
    throw new Error("Message too long for RSA PKCS#1 v1.5 key size")
  }

  // EM = 0x00 || 0x02 || PS || 0x00 || M
  const em = new Uint8Array(keySizeBytes)
  em[0] = 0x00
  em[1] = 0x02
  em.set(randomNonZeroBytes(psLength), 2)
  em[2 + psLength] = 0x00
  em.set(message, 3 + psLength)

  const m = bytesToBigInt(em)
  const c = modPow(m, exponent, modulus)
  return bytesToBase64(bigIntToFixedBytes(c, keySizeBytes))
}

export async function encryptSeatPayload(
  devId: number,
  publicKeyBase64: string,
  randomKey = generateRandomKey(16)
): Promise<{ readonly encryptVlaue: string; readonly resvDevEncrypts: readonly [string] }> {
  const encryptVlaue = encryptRsaPkcs1v15(randomKey, publicKeyBase64)
  const encryptedDevId = await encryptAesCbcZeroPadding(String(devId), randomKey)
  return {
    encryptVlaue,
    resvDevEncrypts: [encryptedDevId],
  }
}
