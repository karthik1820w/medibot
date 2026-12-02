// Bundles the REAL app code (app/src) for the browser with react-native-web.
// Only the native/Firebase edges are replaced by mocks (fixtures), so layout and behaviour are the app's own.
import { build } from 'esbuild'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)); const m = (f) => path.join(here, 'mocks', f);
const swap = { 'jail-monkey': m('jailmonkey.js'), 'react-native-flag-secure-android': m('flagsecure.js'), '@react-native-community/netinfo': m('netinfo.js') };
for (const [entry, out, fb] of [['entry.js', 'bundle.js', 'firebase.js'], ['entry_sync.js', 'bundle_sync.js', 'firebase_sync.js']]) await build({
  entryPoints: [path.join(here, entry)], bundle: true, outfile: path.join(here, 'dist', out),
  loader: { '.js': 'jsx' }, nodePaths: [path.join(here, 'node_modules')], logLevel: 'error',
  define: { __DEV__: 'true', 'process.env.NODE_ENV': '"development"', 'process.env.USE_EMULATOR': '""' },
  // One copy of React only: if app/node_modules exists (after `npm install` in app/), app/src would otherwise
  // resolve its own React while react-dom uses ours, which breaks hooks ("Invalid hook call").
  alias: { 'react-native': path.join(here, 'node_modules/react-native-web'), react: path.join(here, 'node_modules/react'), 'react-dom': path.join(here, 'node_modules/react-dom') },
  plugins: [{ name: 'mocks', setup(b) {
    b.onResolve({ filter: /.*/ }, (a) => {
      if (swap[a.path]) return { path: swap[a.path] };
      if (/(^|\/)firebase$/.test(a.path) && a.importer.includes(`${path.sep}app${path.sep}src`)) return { path: m(fb) };
    });
  } }],
});
console.log('built');
