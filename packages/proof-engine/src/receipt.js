import { createPrivateKey, createPublicKey, sign as cryptoSign, verify as cryptoVerify } from 'node:crypto';
import { SCHEMA_VERSION, canonicalJson, sha256Hex, toIso } from './core.js';

export const RECEIPT_LAW = Object.freeze([
  'This receipt proves what VitalCV collected, from which source, when, and that the bytes have not changed since. It proves nothing about whether a clinician is licensed, eligible, or hireable.',
  'Collection/provenance, never verification. NCQA certifies the verifier, not the record. No receiver must accept this packet in place of its own primary-source verification.',
  'A SHA-256 hash is tamper-evidence, not identity: anyone can hash anything. A signature (when present) binds the hash to a key holder. Neither makes the underlying source data true.',
]);

/**
 * Signer interface: { keyId, sign(bytesBuffer) -> base64, algorithm }.
 * Keys come from the deployment environment / secret store, never from this repo.
 */
export function ed25519Signer({ privateKeyPem, keyId }) {
  const key = createPrivateKey(privateKeyPem);
  return { keyId, algorithm: 'Ed25519', sign: (bytes) => cryptoSign(null, bytes, key).toString('base64') };
}
export function signerFromEnv(env = process.env, { keyVar = 'VITALCV_PROOF_SIGNING_KEY_PEM', idVar = 'VITALCV_PROOF_SIGNING_KEY_ID' } = {}) {
  if (!env[keyVar]) return null; // unsigned receipts are honest hashes; absence is stated on the receipt
  return ed25519Signer({ privateKeyPem: env[keyVar], keyId: env[idVar] ?? 'unnamed-key' });
}

export function createReceipt({ subject, records, gate, previousReceiptHash = null, issuedAt = new Date(), signer = null }) {
  const content = {
    schemaVersion: SCHEMA_VERSION, kind: 'VITALCV_EVIDENCE_RECEIPT', issuedAt: toIso(issuedAt),
    subject, // { npi, caPaLicense } — identifiers the clinician/operator supplied, nothing inferred
    records: [...records].sort((a, b) => a.sourceId.localeCompare(b.sourceId)),
    gate, law: [...RECEIPT_LAW],
  };
  const contentHash = sha256Hex(canonicalJson(content));
  const chainHash = sha256Hex(`${previousReceiptHash ?? 'GENESIS'}:${contentHash}`);
  const receipt = { content, contentHash, previousReceiptHash, chainHash, signature: null };
  if (signer) {
    receipt.signature = { algorithm: signer.algorithm, keyId: signer.keyId, signedBytes: 'chainHash (utf8 hex)', value: signer.sign(Buffer.from(chainHash, 'utf8')) };
  } else {
    receipt.unsignedNote = 'Hash-chained only: tamper-evident, not attributable to a key holder. Configure an Ed25519 signer via environment to sign.';
  }
  return receipt;
}

export function verifyReceipt(receipt, { publicKeyPem = null } = {}) {
  const problems = [];
  const contentHash = sha256Hex(canonicalJson(receipt.content));
  if (contentHash !== receipt.contentHash) problems.push('contentHash mismatch: receipt content was altered after issue');
  const chainHash = sha256Hex(`${receipt.previousReceiptHash ?? 'GENESIS'}:${receipt.contentHash}`);
  if (chainHash !== receipt.chainHash) problems.push('chainHash mismatch: chain link was altered');
  let signatureValid = null;
  if (receipt.signature) {
    if (!publicKeyPem) problems.push('signature present but no public key supplied to check it');
    else {
      signatureValid = cryptoVerify(null, Buffer.from(receipt.chainHash, 'utf8'), createPublicKey(publicKeyPem), Buffer.from(receipt.signature.value, 'base64'));
      if (!signatureValid) problems.push('signature does not verify against the supplied public key');
    }
  }
  return { intact: problems.length === 0, signatureValid, problems, note: 'Intact means unaltered bytes (and, if signed, a known key holder). It never means the clinician is verified.' };
}
