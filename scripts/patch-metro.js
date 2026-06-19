const fs = require('fs');
const path = require('path');

const files = [
  path.resolve(__dirname, '../node_modules/.pnpm/@expo+metro@54.2.0/node_modules/@expo/metro/metro-config/loadConfig.js'),
  path.resolve(__dirname, '../node_modules/.pnpm/@react-native-community+cli-config@13.6.9/node_modules/@react-native-community/cli-config/build/loadConfig.js'),
  path.resolve(__dirname, '../node_modules/.pnpm/metro-config@0.80.12/node_modules/metro-config/src/loadConfig.js'),
  path.resolve(__dirname, '../node_modules/.pnpm/metro-config@0.82.5/node_modules/metro-config/src/loadConfig.js'),
  path.resolve(__dirname, '../node_modules/.pnpm/metro-config@0.83.3/node_modules/metro-config/src/loadConfig.js'),
  path.resolve(__dirname, '../node_modules/.pnpm/metro-config@0.84.4/node_modules/metro-config/src/loadConfig.js')
];

console.log(`Checking ${files.length} loadConfig.js files...`);

files.forEach(file => {
  if (!fs.existsSync(file)) {
    console.log(`File not found, skipping: ${file}`);
    return;
  }
  console.log(`Checking: ${file}`);
  let content = fs.readFileSync(file, 'utf8');
  let changed = false;

  if (content.includes('await import(absolutePath)')) {
    console.log(`-> Patching await import(absolutePath) in ${file}`);
    content = content.replace(
      'await import(absolutePath)',
      "await import(require('path').isAbsolute(absolutePath) && process.platform === 'win32' ? require('url').pathToFileURL(absolutePath).href : absolutePath)"
    );
    changed = true;
  }
  if (content.includes('import(absolutePath)')) {
    console.log(`-> Patching import(absolutePath) in ${file}`);
    content = content.replace(
      'import(absolutePath)',
      "import(require('path').isAbsolute(absolutePath) && process.platform === 'win32' ? require('url').pathToFileURL(absolutePath).href : absolutePath)"
    );
    changed = true;
  }

  if (changed) {
    fs.writeFileSync(file, content, 'utf8');
    console.log(`Saved patched file: ${file}`);
  } else {
    console.log(`Already patched or no matches found: ${file}`);
  }
});

console.log('Metro config patch check complete.');
