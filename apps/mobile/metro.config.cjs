const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '../..');

const config = getDefaultConfig(projectRoot);

// Watch only mobile project files and shared workspaces, avoiding heavy folders like test_env
config.watchFolders = [
  projectRoot,
  path.resolve(workspaceRoot, 'packages/shared-types'),
  path.resolve(workspaceRoot, 'packages/shared-utils'),
];

// Exclude non-javascript folders to prevent scanning permission and symlink errors
const metroConfigMain = require.resolve('metro-config');
const metroConfigDir = path.dirname(metroConfigMain);
let exclusionListPath = path.join(metroConfigDir, 'defaults/exclusionList.js');
if (!require('fs').existsSync(exclusionListPath)) {
  exclusionListPath = path.join(metroConfigDir, 'src/defaults/exclusionList.js');
}
const exclusionList = require(exclusionListPath).default || require(exclusionListPath);

config.resolver.blockList = exclusionList([
  /test_env\/.*/,
  /apps\/quant\/.*/,
  /docker\/.*/,
  /scripts\/.*/,
]);

// Let Metro know where to resolve packages and in what order.
// Include the pnpm virtual store so transitive dependencies (e.g. whatwg-fetch,
// anser, stacktrace-parser, pretty-format) that are hoisted there but not
// symlinked to a top-level node_modules can still be resolved.
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(workspaceRoot, 'node_modules'),
  path.resolve(workspaceRoot, 'node_modules/.pnpm/node_modules'),
];

// NOTE: disableHierarchicalLookup is intentionally removed.
// With pnpm's virtual store layout, disabling hierarchical lookup prevents
// Metro from finding transitive dependencies that live in the .pnpm store.
// The explicit nodeModulesPaths above already controls resolution order.

module.exports = config;
