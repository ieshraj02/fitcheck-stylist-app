// "Your PC is the server": LAN discovery, a self-signed HTTPS certificate,
// and QR codes for pairing phones.
//
// The certificate's *key* is generated once and kept; the certificate is
// re-issued (same key) whenever the PC's network addresses change. The phone
// app pins the public key (SPKI), so it keeps trusting this PC — and only this
// PC — across Wi-Fi changes.

import { webcrypto, createHash, X509Certificate } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { networkInterfaces, hostname } from 'node:os';
import { join } from 'node:path';
import * as x509 from '@peculiar/x509';
import QRCode from 'qrcode';

x509.cryptoProvider.set(webcrypto);

const VIRTUAL = /^(docker|br-|veth|virbr|vmnet|vboxnet|zt|tailscale|utun|llw|awdl|lo|vEthernet|wsl)/i;
const isPrivate = (ip) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);

/** IPv4 addresses a phone on the same Wi-Fi can reach, best first. */
export function lanAddresses() {
  const out = [];
  for (const [name, addrs] of Object.entries(networkInterfaces())) {
    for (const a of addrs ?? []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      out.push({
        ip: a.address,
        name,
        score:
          (isPrivate(a.address) ? 2 : 0) +
          (VIRTUAL.test(name) ? -3 : 0) +
          (/^(en|eth|wl|wi-?fi|wlan)/i.test(name) ? 1 : 0),
      });
    }
  }
  return out
    .sort((a, b) => b.score - a.score)
    .filter((a) => a.score > -1)
    .map((a) => a.ip);
}

export function localHostnames() {
  const h = hostname().toLowerCase();
  return [...new Set([h, `${h}.local`, h.replace(/\.local$/, '')])];
}

const write600 = (file, data) => {
  writeFileSync(file, data, { mode: 0o600 });
  try {
    chmodSync(file, 0o600);
  } catch {
    /* windows */
  }
};

/**
 * Load or create the TLS identity. Re-issues the certificate (same key) when
 * the set of addresses changes or it is close to expiry.
 */
export async function ensureTls(dataDir, ips = lanAddresses()) {
  const dir = join(dataDir, 'tls');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const keyFile = join(dir, 'key.pem'),
    pubFile = join(dir, 'pub.pem'),
    certFile = join(dir, 'cert.pem');
  const alg = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' };
  let keys;
  if (existsSync(keyFile) && existsSync(pubFile)) {
    const priv = await webcrypto.subtle.importKey(
      'pkcs8',
      pemToDer(readFileSync(keyFile, 'utf8')),
      alg,
      true,
      ['sign'],
    );
    const pub = await webcrypto.subtle.importKey('spki', pemToDer(readFileSync(pubFile, 'utf8')), alg, true, [
      'verify',
    ]);
    keys = { privateKey: priv, publicKey: pub };
  } else {
    keys = await webcrypto.subtle.generateKey(alg, true, ['sign', 'verify']);
    write600(keyFile, derToPem(await webcrypto.subtle.exportKey('pkcs8', keys.privateKey), 'PRIVATE KEY'));
    writeFileSync(pubFile, derToPem(await webcrypto.subtle.exportKey('spki', keys.publicKey), 'PUBLIC KEY'));
  }
  const names = localHostnames();
  const wanted = [...new Set(['127.0.0.1', ...ips])].sort();
  let reissue = true;
  if (existsSync(certFile)) {
    try {
      const c = new X509Certificate(readFileSync(certFile));
      const san = c.subjectAltName ?? '';
      const haveIps = [...san.matchAll(/IP Address:([\d.]+)/g)].map((m) => m[1]).sort();
      const fresh = Date.parse(c.validTo) - Date.now() > 30 * 86400000;
      reissue = !fresh || JSON.stringify(haveIps) !== JSON.stringify(wanted);
    } catch {
      reissue = true;
    }
  }
  if (reissue) {
    const cert = await x509.X509CertificateGenerator.createSelfSigned({
      serialNumber: createHash('sha256').update(String(Date.now())).digest('hex').slice(0, 16),
      name: `CN=FITMIND on ${hostname()}`,
      notBefore: new Date(Date.now() - 86400000),
      notAfter: new Date(Date.now() + 825 * 86400000),
      keys,
      signingAlgorithm: alg,
      extensions: [
        new x509.BasicConstraintsExtension(false, undefined, true),
        new x509.KeyUsagesExtension(
          x509.KeyUsageFlags.digitalSignature | x509.KeyUsageFlags.keyEncipherment,
          true,
        ),
        new x509.ExtendedKeyUsageExtension(['1.3.6.1.5.5.7.3.1']),
        new x509.SubjectAlternativeNameExtension([
          { type: 'dns', value: 'localhost' },
          ...names.map((n) => ({ type: 'dns', value: n })),
          ...wanted.map((ip) => ({ type: 'ip', value: ip })),
        ]),
      ],
    });
    writeFileSync(certFile, cert.toString('pem'));
  }
  const key = readFileSync(keyFile, 'utf8'),
    cert = readFileSync(certFile, 'utf8');
  return {
    key,
    cert,
    spkiPin: spkiPin(readFileSync(pubFile, 'utf8')),
    ips: wanted.filter((i) => i !== '127.0.0.1'),
  };
}

/** SHA-256 of the public key (SubjectPublicKeyInfo), base64url — what the app pins. */
export function spkiPin(pubPem) {
  return createHash('sha256').update(pemToDer(pubPem)).digest('base64url');
}

function pemToDer(pem) {
  return Buffer.from(pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''), 'base64');
}
function derToPem(der, label) {
  return `-----BEGIN ${label}-----\n${Buffer.from(der)
    .toString('base64')
    .match(/.{1,64}/g)
    .join('\n')}\n-----END ${label}-----\n`;
}

export const pairUrl = (ip, port, code, pin) =>
  `https://${ip}:${port}/#/pair?code=${encodeURIComponent(code)}&pin=${encodeURIComponent(pin)}`;
export const qrTerminal = (text) =>
  QRCode.toString(text, { type: 'terminal', small: true, errorCorrectionLevel: 'M' });
export const qrSvg = (text) =>
  QRCode.toString(text, {
    type: 'svg',
    margin: 1,
    errorCorrectionLevel: 'M',
    color: { dark: '#161514', light: '#fbf9f4' },
  });
