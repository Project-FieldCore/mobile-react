#!/usr/bin/env node
/**
 * After `expo prebuild`, ensure release AndroidManifest allows HTTP cleartext.
 * expo-build-properties should already set this; this script is a safety net for
 * local APK builds against DEV (http://…) hosts such as Learner Lab.
 */
import fs from 'node:fs';
import path from 'node:path';

const manifestPath = path.join(
  process.cwd(),
  'android',
  'app',
  'src',
  'main',
  'AndroidManifest.xml',
);

if (!fs.existsSync(manifestPath)) {
  console.error(`Missing ${manifestPath}. Run expo prebuild first.`);
  process.exit(1);
}

let xml = fs.readFileSync(manifestPath, 'utf8');
if (xml.includes('android:usesCleartextTraffic="true"')) {
  console.log('usesCleartextTraffic already present in main AndroidManifest.xml');
  process.exit(0);
}

if (!xml.includes('<application ')) {
  console.error('Could not find <application in AndroidManifest.xml');
  process.exit(1);
}

xml = xml.replace(
  /<application\b([^>]*)>/,
  (full, attrs) => {
    if (attrs.includes('usesCleartextTraffic')) {
      return full.replace(/android:usesCleartextTraffic="[^"]*"/, 'android:usesCleartextTraffic="true"');
    }
    return `<application${attrs} android:usesCleartextTraffic="true">`;
  },
);

fs.writeFileSync(manifestPath, xml);
console.log('Patched main AndroidManifest.xml with android:usesCleartextTraffic="true"');
