import crypto from "node:crypto"
import { describe, expect, it } from "vitest"
import {
  encryptAesCbcZeroPadding,
  encryptRsaPkcs1v15,
  encryptSeatPayload,
  generateRandomKey,
} from "./crypto"

describe("ysu-library-seat crypto", () => {
  it("matches Node AES-128-CBC ZeroPadding byte-for-byte with fixed IV", async () => {
    const key = "A1b2C3d4E5f6G7h8"
    const iv = "ABCDEF1234123412"
    const plaintext = "1081"

    const actual = await encryptAesCbcZeroPadding(plaintext, key, iv)

    const padded = Buffer.alloc(16, 0)
    Buffer.from(plaintext, "utf8").copy(padded)
    const cipher = crypto.createCipheriv("aes-128-cbc", Buffer.from(key, "utf8"), Buffer.from(iv, "utf8"))
    cipher.setAutoPadding(false)
    const expected = Buffer.concat([cipher.update(padded), cipher.final()]).toString("hex").toUpperCase()

    expect(actual).toBe(expected)
    expect(actual).toMatch(/^[0-9A-F]{32}$/)
  })

  it("encrypts with RSAES-PKCS1-v1_5 decryptable by Node crypto RSA_PKCS1_PADDING", () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", {
      modulusLength: 1024,
      publicKeyEncoding: { type: "spki", format: "der" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    })
    const spkiBase64 = publicKey.toString("base64")
    const randomKey = generateRandomKey(16)

    const ciphertextBase64 = encryptRsaPkcs1v15(randomKey, spkiBase64)
    const decrypted = crypto.privateDecrypt(
      {
        key: privateKey,
        padding: crypto.constants.RSA_PKCS1_PADDING,
      },
      Buffer.from(ciphertextBase64, "base64")
    )

    expect(decrypted.toString("utf8")).toBe(randomKey)
  })

  it("builds encrypted seat reservation payload fields", async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", {
      modulusLength: 1024,
      publicKeyEncoding: { type: "spki", format: "der" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    })

    const payload = await encryptSeatPayload(1081, publicKey.toString("base64"))
    const decryptedKey = crypto
      .privateDecrypt(
        {
          key: privateKey,
          padding: crypto.constants.RSA_PKCS1_PADDING,
        },
        Buffer.from(payload.encryptVlaue, "base64")
      )
      .toString("utf8")

    expect(decryptedKey).toHaveLength(16)
    const expectedDevHex = await encryptAesCbcZeroPadding("1081", decryptedKey)
    expect(payload.resvDevEncrypts).toEqual([expectedDevHex])
  })
})
