import { execFileSync } from "node:child_process";
import { generateKeyPairSync, randomBytes, randomUUID, X509Certificate } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { isIPv4 } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const address = process.argv[2];
const port = Number(process.argv[3] ?? 4443);
const ownAddresses = Object.values(networkInterfaces()).flat().map((info) => info.address);
const isPrivateAddress = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address ?? "");
if (!isIPv4(address ?? "") || !isPrivateAddress || !ownAddresses.includes(address) ||
    !Number.isInteger(port) || port < 1024 || port > 65535) {
  throw new Error("请指定这台电脑在同一 Wi-Fi 上的局域网 IPv4 地址和可用端口。");
}

const directory = fileURLToPath(new URL(".runtime/local-https/", import.meta.url));
const config = join(directory, "config.json");
const profile = join(directory, "一起读-本地录音.mobileconfig");
const androidCertificate = join(directory, "一起读-本地录音.cer");
const certificatePath = join(directory, "server.pem");
const keyPath = join(directory, "server-key.pem");

if (existsSync(config) && existsSync(profile) && existsSync(androidCertificate) &&
    existsSync(certificatePath) && existsSync(keyPath)) {
  const previous = JSON.parse(readFileSync(config, "utf8"));
  const certificate = new X509Certificate(readFileSync(certificatePath));
  if (previous.address === address && certificate.checkIP(address) &&
      Date.parse(certificate.validTo) > Date.now() + 86400_000) {
    writeFileSync(config, JSON.stringify({ address, port }) + "\n", { mode: 0o600 });
    console.log("已复用这台 Mac 的本地录音证书。");
    console.log(profile);
    process.exit(0);
  }
}

const scratch = mkdtempSync(join(tmpdir(), "yiqidu-local-https-"));
const rootCertificate = join(scratch, "root.pem");
const leafRequest = join(scratch, "server.csr");
const rootConfig = join(scratch, "root.cnf");
const leafConfig = join(scratch, "server.cnf");

function newPrivateKey() {
  return generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
    privateKeyEncoding: { type: "pkcs8", format: "der" }
  }).privateKey;
}

function openssl(args, input) {
  return execFileSync("/usr/bin/openssl", args, { input });
}

function configurationProfile(derCertificate) {
  return '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n' +
    '<plist version="1.0"><dict>\n' +
    '  <key>PayloadType</key><string>Configuration</string>\n' +
    '  <key>PayloadVersion</key><integer>1</integer>\n' +
    '  <key>PayloadIdentifier</key><string>local.yiqidu.recording</string>\n' +
    '  <key>PayloadUUID</key><string>' + randomUUID() + '</string>\n' +
    '  <key>PayloadDisplayName</key><string>一起读本地录音</string>\n' +
    '  <key>PayloadDescription</key><string>让手机在同一 Wi-Fi 使用一起读的网页麦克风。此证书适用于 ' + address + '。</string>\n' +
    '  <key>PayloadContent</key><array><dict>\n' +
    '    <key>PayloadType</key><string>com.apple.security.root</string>\n' +
    '    <key>PayloadVersion</key><integer>1</integer>\n' +
    '    <key>PayloadIdentifier</key><string>local.yiqidu.recording.certificate</string>\n' +
    '    <key>PayloadUUID</key><string>' + randomUUID() + '</string>\n' +
    '    <key>PayloadDisplayName</key><string>一起读本地录音</string>\n' +
    '    <key>PayloadCertificateFileName</key><string>yiqidu-local-recording.cer</string>\n' +
    '    <key>PayloadContent</key><data>' + derCertificate.toString("base64") + '</data>\n' +
    '  </dict></array>\n' +
    '</dict></plist>\n';
}

try {
  writeFileSync(rootConfig, [
    "[req]", "distinguished_name=subject", "x509_extensions=local_ca", "[subject]",
    "[local_ca]", "basicConstraints=critical,CA:TRUE,pathlen:0",
    "keyUsage=critical,keyCertSign,cRLSign", "subjectKeyIdentifier=hash", "authorityKeyIdentifier=keyid:always",
    "nameConstraints=critical,permitted;IP:" + address + "/255.255.255.255"
  ].join("\n") + "\n", { mode: 0o600 });
  writeFileSync(leafConfig, [
    "[server]", "basicConstraints=critical,CA:FALSE", "keyUsage=critical,digitalSignature",
    "extendedKeyUsage=serverAuth", "subjectKeyIdentifier=hash", "authorityKeyIdentifier=keyid,issuer",
    "subjectAltName=IP:" + address
  ].join("\n") + "\n", { mode: 0o600 });

  // The CA key exists only in process memory and the signing pipes.
  const caKey = newPrivateKey();
  const serverKey = newPrivateKey();
  try {
    openssl(["req", "-x509", "-new", "-batch", "-sha256", "-days", "91", "-utf8",
      "-subj", "/CN=一起读本地录音", "-config", rootConfig, "-keyform", "DER",
      "-key", "/dev/stdin", "-out", rootCertificate], caKey);
    openssl(["req", "-new", "-batch", "-sha256", "-subj", "/CN=" + address,
      "-keyform", "DER", "-key", "/dev/stdin", "-out", leafRequest], serverKey);
    const certificate = openssl(["x509", "-req", "-in", leafRequest, "-CA", rootCertificate,
      "-CAkeyform", "DER", "-CAkey", "/dev/stdin", "-set_serial", "0x" + randomBytes(16).toString("hex"),
      "-days", "90", "-sha256", "-extfile", leafConfig, "-extensions", "server"], caKey);
    const ca = new X509Certificate(readFileSync(rootCertificate));
    const server = new X509Certificate(certificate);
    if (!server.checkIP(address) || !server.verify(ca.publicKey)) {
      throw new Error("本地录音证书验证失败。");
    }

    mkdirSync(directory, { recursive: true, mode: 0o700 });
    writeFileSync(certificatePath, certificate, { mode: 0o600 });
    const privateKeyPem = "-----BEGIN PRIVATE KEY-----\n" +
      (serverKey.toString("base64").match(/.{1,64}/g) ?? []).join("\n") +
      "\n-----END PRIVATE KEY-----\n";
    writeFileSync(keyPath, privateKeyPem, { mode: 0o600 });
    writeFileSync(join(directory, "root.pem"), ca.toString(), { mode: 0o600 });
    writeFileSync(androidCertificate, ca.raw, { mode: 0o600 });
    writeFileSync(profile, configurationProfile(ca.raw), { mode: 0o600 });
    writeFileSync(config, JSON.stringify({ address, port }) + "\n", { mode: 0o600 });
    console.log("已生成 iPhone 描述文件和 Android 证书。");
    console.log(profile);
  } finally {
    caKey.fill(0);
    serverKey.fill(0);
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
