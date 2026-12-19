// Builds the installable Android app: dist-android/FITMIND.apk
//   npm run android:build
// Needs: JDK 21 and the Android SDK (ANDROID_HOME). The first run creates a
// signing key in android/keystore/ — back it up: future updates must be signed
// with the same key or phones will refuse to install them over the old version.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync, copyFileSync, chmodSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const win = process.platform === 'win32';
const run = (cmd, args, cwd = root) => execFileSync(cmd, args, { cwd, stdio: 'inherit', shell: win });

if (
  !process.env.ANDROID_HOME &&
  !process.env.ANDROID_SDK_ROOT &&
  !existsSync(join(root, 'android', 'local.properties'))
) {
  console.error(
    '\n  Set ANDROID_HOME to your Android SDK (install Android Studio, or the command-line tools).\n',
  );
  process.exit(1);
}

console.log('\n› Building the web app');
run('npm', ['run', 'build']);
console.log('\n› Copying it into the Android project');
run('npx', ['cap', 'sync', 'android']);

const ksDir = join(root, 'android', 'keystore');
const props = join(root, 'android', 'keystore.properties');
if (!existsSync(props) && !process.env.FITMIND_KEYSTORE_FILE) {
  console.log('\n› Creating your release signing key (first build only)');
  mkdirSync(ksDir, { recursive: true, mode: 0o700 });
  const pass = randomBytes(24).toString('base64url');
  const store = join(ksDir, 'fitmind-release.jks');
  run('keytool', [
    '-genkeypair',
    '-v',
    '-keystore',
    store,
    '-alias',
    'fitmind',
    '-keyalg',
    'RSA',
    '-keysize',
    '3072',
    '-validity',
    '10000',
    '-storepass',
    pass,
    '-keypass',
    pass,
    '-dname',
    'CN=FITMIND, O=FITMIND self-built',
  ]);
  writeFileSync(
    props,
    `storeFile=${store.replace(/\\/g, '/')}\nstorePassword=${pass}\nkeyAlias=fitmind\nkeyPassword=${pass}\n`,
    { mode: 0o600 },
  );
  try {
    chmodSync(props, 0o600);
    chmodSync(store, 0o600);
  } catch {
    /* windows */
  }
  console.log(
    '  Saved to android/keystore/ and android/keystore.properties (both git-ignored). Back them up somewhere safe.',
  );
}

console.log('\n› Compiling the APK');
run(win ? 'gradlew.bat' : './gradlew', ['assembleRelease', '--no-daemon', '-q'], join(root, 'android'));
const out = join(root, 'android', 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');
mkdirSync(join(root, 'dist-android'), { recursive: true });
copyFileSync(out, join(root, 'dist-android', 'FITMIND.apk'));
console.log('\n✓ dist-android/FITMIND.apk is ready. `npm start` serves it to phones from the QR page.\n');
