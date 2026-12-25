// electron-builder: the installer for GitHub. Per user, no administrator.
module.exports = {
  appId: 'com.prahaar.droplet',
  productName: 'droplet by prahaar',
  copyright: 'Copyright © 2026 Prahaar Akkaldevi',
  directories: { output: 'dist', buildResources: 'build' },
  files: ['*.js', 'panel.html', 'panel.css', 'settings/**', 'note/**', 'helper/index.js', 'assets/**', 'package.json'],
  extraResources: [
    { from: 'build/bin/ccd.exe', to: 'ccd.exe' },
    { from: 'LICENSE', to: 'LICENSE.txt' },
  ],
  electronLanguages: ['en-US'],
  npmRebuild: false,
  publish: null, // never uploads anything
  // Nothing but this app's own code runs in droplet.exe.
  electronFuses: {
    runAsNode: false,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true,
  },
  win: { target: 'nsis', icon: 'build/icon.ico', executableName: 'droplet' },
  nsis: {
    oneClick: true,
    perMachine: false,
    packElevateHelper: false, // never needs an administrator
    runAfterFinish: true,
    createDesktopShortcut: false,
    createStartMenuShortcut: true,
    deleteAppDataOnUninstall: false, // Dragnote's notes are in there: they are the user's
    shortcutName: 'droplet by prahaar',
    include: 'build/installer.nsh',
    artifactName: 'droplet-setup-${version}.${ext}',
  },
};
