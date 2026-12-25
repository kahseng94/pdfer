const fs = require('node:fs')
const path = require('node:path')
const { releaseSettings, normalizeSigningEnvironment } = require('./release-config.cjs')
const { distribution } = require('./sparkle/prepare.cjs')

normalizeSigningEnvironment()
const settings = releaseSettings()

// The signer runs codesign once per binary-looking file, including thousands of
// timezone, locale and font files. The app's own signature already seals those,
// so only code needs an individual one. Patterns match the full path.
const signIgnore = [
  '/Resources/.*\\.(asar|bin|dat|gz|icns|mo|nib|pak|pfb|strings|traineddata|ttf|wasm|zip)$',
  '/Resources/.*/tzdata/zoneinfo/',
]

module.exports = {
  appId: 'com.pdfer.desktop', productName: 'pdfer',
  directories: { output: process.env.PDFER_OUTPUT_DIR || 'release', buildResources: 'desktop/assets' },
  files: ['desktop/*.cjs', '!desktop/electron-builder.cjs', '!desktop/release-config.cjs', 'package.json'],
  ...(process.env.PDFER_BUILD_VERSION ? { extraMetadata: { version: process.env.PDFER_BUILD_VERSION } } : {}),
  beforePack: () => {
    if (!fs.existsSync(path.join(__dirname, 'resources/pdfer-backend'))) throw new Error('Run pnpm desktop:backend first.')
  },
  afterPack: async ({ appOutDir, packager, electronPlatformName }) => {
    if (electronPlatformName === 'darwin') {
      await fs.promises.writeFile(path.join(packager.getResourcesDir(appOutDir), 'sparkle.json'), JSON.stringify({ enabled: settings.sparkleEnabled, feedURL: settings.feedURL }))
    }
  },
  extraResources: [
    { from: 'frontend/dist', to: 'frontend' },
    { from: 'desktop/resources/pdfer-backend', to: 'pdfer-backend' },
    { from: 'desktop/resources/tools', to: 'tools' },
    { from: 'desktop/resources/ocr-runtime', to: 'ocr-runtime' },
    { from: 'desktop/THIRD_PARTY.md', to: 'THIRD_PARTY.md' },
  ],
  asar: true, npmRebuild: false,
  artifactName: '${productName}-${version}-${os}-${arch}.${ext}',
  forceCodeSigning: settings.forceCodeSigning,
  generateUpdatesFilesForAllChannels: false,
  // macOS uses signed Sparkle feeds; NSIS/AppImage continue using electron-updater.
  publish: process.platform === 'darwin' ? null : settings.publish,
  mac: { category: 'public.app-category.productivity', target: ['dmg', 'zip'], minimumSystemVersion: '15.0',
    identity: settings.osSigning ? undefined : '-', signIgnore,
    hardenedRuntime: settings.osSigning, notarize: settings.notarize,
    extraFiles: [{ from: path.join(distribution, 'Sparkle.framework'), to: 'Frameworks/Sparkle.framework' }],
    extraResources: [{ from: 'desktop/resources/native', to: 'native' }],
    entitlements: 'desktop/capture-entitlements.plist',
    entitlementsInherit: 'desktop/capture-entitlements.plist',
    extendInfo: {
      NSCameraUsageDescription: 'Use the camera when you choose to scan a code, take a photo, or record a video.',
      NSMicrophoneUsageDescription: 'Use your microphone when you choose to record audio or video.',
      NSAudioCaptureUsageDescription: 'Include system audio when you choose to record your screen.',
      ...(settings.publicKey ? { SUPublicEDKey: settings.publicKey } : {}),
      ...(settings.feedURL ? { SUFeedURL: settings.feedURL } : {}),
      SUEnableAutomaticChecks: false, SUAutomaticallyUpdate: false, SUAllowsAutomaticUpdates: false,
      SUEnableSystemProfiling: false, SUShowReleaseNotes: false,
      SUVerifyUpdateBeforeExtraction: true, SURequireSignedFeed: true,
      ...(!settings.release && settings.feedURL?.startsWith('http:') ? { NSAppTransportSecurity: { NSAllowsLocalNetworking: true } } : {}),
    } },
  win: { target: ['nsis'] },
  nsis: { oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true,
    deleteAppDataOnUninstall: false, createDesktopShortcut: true },
  linux: { target: ['AppImage'], category: 'Office', maintainer: 'Jayson Ng' },
}
