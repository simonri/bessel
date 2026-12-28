import type { Configuration } from "electron-builder";

const config: Configuration = {
  appId: "dev.bessel.app",
  productName: "Bessel",
  executableName: "bessel",
  directories: {
    output: "release",
  },
  afterPack: "scripts/afterPack.js",
  afterSign: "scripts/afterSign.js",
  // node-pty is Node-API, so its prebuilt and install-time binaries already
  // load in Electron; rebuilding only recompiled it (~2 min on Windows).
  npmRebuild: false,
  files: ["dist/**/*", "node_modules/**/*"],
  asarUnpack: [
    "**/node_modules/node-pty/**",
    // Loaded as a worker thread, which can't read from inside the asar.
    "dist/agent-usage-worker.js",
    "dist/agent-usage-core.js",
  ],
  extraResources: [
    {
      from: "../web/dist/client",
      to: "web/dist/client",
    },
    {
      from: "../../services/monitor",
      to: "monitor",
    },
    // Built with Go before packaging: `make build` in services/whatsapp.
    {
      from: "../../services/whatsapp/build/whatsapp-reader",
      to: "whatsapp/whatsapp-reader",
    },
    // `make parakeet` there.
    {
      from: "../../services/whatsapp/build/bessel-parakeet",
      to: "whatsapp/bessel-parakeet",
    },
    {
      from: "../../services/whatsapp/bessel-whatsapp.service",
      to: "whatsapp/bessel-whatsapp.service",
    },
    {
      from: "../../services/whatsapp/README.md",
      to: "whatsapp/README.md",
    },
  ],
  publish: {
    provider: "github",
    owner: "simonri",
    repo: "bessel-releases",
    releaseType: "release",
  },
  // biome-ignore lint/suspicious/noTemplateCurlyInString: electron-builder fills in these placeholders itself
  artifactName: "${productName}-${os}-${arch}.${ext}",
  linux: {
    target: ["AppImage"],
    icon: "assets/icon.png",
    category: "Development",
  },
  mac: {
    target: [
      {
        target: "dmg",
        arch: ["arm64"],
      },
    ],
    icon: "assets/icon.png",
    identity: null,
  },
  win: {
    target: [
      {
        target: "nsis",
        arch: ["x64"],
      },
    ],
    icon: "assets/icon.ico",
  },
};

export default config;
