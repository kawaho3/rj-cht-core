export interface Envelope {
  resourceId: string;
  vaultKeyId: string;
  ciphertextB64: string;
  envelopeIv: string;
  envelopeTag: string;
  wrappedKey: string;
  commitmentSha256: string;
}

const utf8 = new TextEncoder();
const encode = (bytes: Uint8Array) => {
  let result = '';
  for (const byte of bytes) {
    result += String.fromCharCode(byte);
  }
  return btoa(result);
};
const decode = (value: string, length?: number) => {
  if (typeof value !== 'string' || !value || value.length > 87384) {
    throw new Error('INVALID_ENVELOPE');
  }
  const bytes = Uint8Array.from(atob(value), char => char.charCodeAt(0));
  if (encode(bytes) !== value || (length && bytes.length !== length) || bytes.length > 65536) {
    throw new Error('INVALID_ENVELOPE');
  }
  return bytes;
};

const hash = async (bytes: Uint8Array<ArrayBuffer>) => {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
};

const wrapping = async (value: string) => {
  const raw = decode(value, 32);
  try {
    const id = await hash(raw);
    const key = await crypto.subtle.importKey('raw', raw, 'AES-KW', false, ['wrapKey', 'unwrapKey']);
    return { key, id };
  } finally {
    raw.fill(0);
  }
};

const context = (id: string, iv: Uint8Array<ArrayBuffer>) => ({
  name: 'AES-GCM', iv, additionalData: utf8.encode('R39-F18/v1/' + id), tagLength: 128
});

export const seal = async (text: string, keyMaterial: string): Promise<Envelope> => {
  if (!text.trim() || utf8.encode(text).length > 65536) {
    throw new Error('INVALID_NOTE');
  }
  const { id, key } = await wrapping(keyMaterial);
  const resourceId = crypto.randomUUID();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const dataKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  const wrapped = await crypto.subtle.wrapKey('raw', dataKey, key, 'AES-KW');
  const raw = utf8.encode(text);
  try {
    const sealed = new Uint8Array(await crypto.subtle.encrypt(context(resourceId, iv), dataKey, raw));
    const ciphertextB64 = encode(sealed.slice(0, -16));
    return {
      resourceId, vaultKeyId: id, ciphertextB64, wrappedKey: encode(new Uint8Array(wrapped)),
      envelopeIv: encode(iv), envelopeTag: encode(sealed.slice(-16)),
      commitmentSha256: await hash(utf8.encode(ciphertextB64))
    };
  } finally {
    raw.fill(0);
  }
};

export const recover = async (item: Envelope, keyMaterial: string) => {
  const { id, key } = await wrapping(keyMaterial);
  const ciphertext = decode(item.ciphertextB64);
  if (item.vaultKeyId !== id || await hash(utf8.encode(item.ciphertextB64)) !== item.commitmentSha256) {
    throw new Error('INVALID_ENVELOPE');
  }
  const dataKey = await crypto.subtle.unwrapKey(
    'raw', decode(item.wrappedKey, 40), key, 'AES-KW', 'AES-GCM', false, ['decrypt']
  );
  const sealed = new Uint8Array(ciphertext.length + 16);
  sealed.set(ciphertext);
  sealed.set(decode(item.envelopeTag, 16), ciphertext.length);
  const params = context(item.resourceId, decode(item.envelopeIv, 12));
  const raw = new Uint8Array(await crypto.subtle.decrypt(params, dataKey, sealed));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(raw);
  } finally {
    raw.fill(0);
  }
};
