// Writes nginx.conf next to the built index.html: security headers, and how
// long each file may be kept. The inline bootstrap scripts change every build,
// so script-src allows them by hash rather than 'unsafe-inline': an injected
// <script> then never runs, and it can't read the Auth0 tokens in storage.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const dist = path.resolve(import.meta.dirname, "../dist/client");
const html = fs.readFileSync(path.join(dist, "index.html"), "utf8");

function inlineScriptHashes(source) {
  const hashes = new Set();
  for (const [, body] of source.matchAll(
    /<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g,
  )) {
    // Hash what the browser runs: the HTML parser normalizes newlines and
    // turns NUL (in the router's hydration script) into U+FFFD.
    const parsed = body.replace(/\r\n?/g, "\n").replace(/\0/g, "�");
    if (!parsed.trim()) continue;
    hashes.add(
      `'sha256-${crypto.createHash("sha256").update(parsed).digest("base64")}'`,
    );
  }
  return [...hashes];
}

const policy = [
  `script-src 'self' ${inlineScriptHashes(html).join(" ")}`,
  "default-src 'self'",
  "connect-src 'self' https: wss:",
  "img-src 'self' https: data: blob:",
  "media-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "worker-src 'self' blob:",
  "frame-src https:",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const headers = {
  "Content-Security-Policy": policy,
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
};

// A location with an add_header of its own inherits none, so each repeats them.
const securityHeaders = Object.entries(headers)
  .map(([name, value]) => `    add_header ${name} "${value}" always;`)
  .join("\n");

const config = `server {
  listen 3000;
  root /usr/share/nginx/html;
  server_tokens off;
  absolute_redirect off;

  gzip on;
  gzip_vary on;
  gzip_proxied any;
  gzip_comp_level 6;
  gzip_types text/css application/javascript application/json image/svg+xml application/manifest+json;

  # Named by their content, so they never change. One that is missing is a 404,
  # not the app's page: kept for a year under a script's name, that page would
  # break the app. Without "always", the header stays off the 404 too.
  location /assets/ {
${securityHeaders}
    add_header Cache-Control "public, max-age=31536000, immutable";
    try_files $uri =404;
  }

  location = /nginx.conf {
    return 404;
  }

  location / {
${securityHeaders}
    add_header Cache-Control "no-cache" always;
    try_files $uri /index.html;
  }
}
`;

fs.writeFileSync(path.join(dist, "nginx.conf"), config);
