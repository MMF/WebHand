// One-time: generate the RSA key that pins LocalPilot's extension ID.
// Writes the private key to .keys/localpilot.pem (gitignored; only needed to pack a .crx)
// and the public key + derived ID to extension-key.json (committed).
// Refuses to overwrite: a new key means a new extension ID (and new OLLAMA_ORIGINS).
import { generateKeyPairSync, createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';

const OUT = new URL('../extension-key.json', import.meta.url);
if (existsSync(OUT) && !process.argv.includes('--force')) {
  console.error('extension-key.json already exists. Re-run with --force to replace it (changes the extension ID).');
  process.exit(1);
}

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const der = publicKey.export({ type: 'spki', format: 'der' });
const id = extensionId(der);

mkdirSync(new URL('../.keys/', import.meta.url), { recursive: true });
writeFileSync(new URL('../.keys/localpilot.pem', import.meta.url), privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
writeFileSync(OUT, `${JSON.stringify({ id, key: der.toString('base64') }, null, 2)}\n`);
console.log(`Extension ID: ${id}`);

/** Chrome's ID: first 128 bits of SHA-256(public key DER), hex digits mapped 0-f → a-p. */
export function extensionId(derBytes) {
  const hex = createHash('sha256').update(derBytes).digest('hex').slice(0, 32);
  return [...hex].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');
}
