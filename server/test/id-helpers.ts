const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const text = (value: unknown) => b64(new TextEncoder().encode(JSON.stringify(value)))

export async function makeKey(kid = 'k1') {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair
  const jwk = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as JsonWebKey
  return { kid, privateKey: pair.privateKey, jwk: { kty: jwk.kty!, crv: jwk.crv!, x: jwk.x!, y: jwk.y!, kid, alg: 'ES256', use: 'sig' } }
}

export async function signToken(key: Awaited<ReturnType<typeof makeKey>>, claims: Record<string, unknown>, header: Record<string, unknown> = {}) {
  const head = text({ alg: 'ES256', typ: 'JWT', kid: key.kid, ...header })
  const body = text(claims)
  const signature = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key.privateKey, new TextEncoder().encode(`${head}.${body}`)))
  return `${head}.${body}.${b64(signature)}`
}
