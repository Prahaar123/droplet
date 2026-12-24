// electron-builder: the package for the Microsoft Store. The identity is a
// placeholder until the name is reserved in Partner Center (Product identity).
const github = require('./github');

module.exports = {
  ...github,
  directories: { ...github.directories, output: 'dist/store' },
  extraResources: [{ from: 'build/bin/ccd-store.exe', to: 'ccd.exe' }, github.extraResources[1]],
  win: { ...github.win, target: 'appx' },
  appx: {
    identityName: 'PLACEHOLDER.dropletbyprahaar',
    publisher: 'CN=00000000-0000-0000-0000-000000000000',
    publisherDisplayName: 'prahaar',
    applicationId: 'droplet',
    displayName: 'droplet by prahaar',
    backgroundColor: 'transparent',
    minVersion: '10.0.19041.0',
    maxVersionTested: '10.0.26100.0',
    customManifestPath: 'store/appxmanifest.xml',
    customExtensionsPath: 'store/extensions.xml',
    artifactName: 'droplet-store-${version}.${ext}',
  },
};
