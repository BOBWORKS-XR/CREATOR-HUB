const { execFileSync } = require('node:child_process');
const path = require('node:path');

function build({ platform = process.platform, arch = process.arch, env = process.env, run = execFileSync } = {}) {
  if (platform !== 'linux' || arch !== 'x64') throw Error('This local build requires Linux x86_64.');
  if (!env.npm_execpath) throw Error('Use npm run build:linux.');
  for (const key of ['CREATOR_BUILTIN_MANIFEST', 'CREATOR_HUB_INTEGRATED_MCP_PAYLOAD',
    'CREATOR_HUB_INTERNAL_MODULE', 'STAGE_NODE_ARCHIVE_SHA256_LINUX_X64', 'STAGE_NODE_BINARY_SHA256_LINUX_X64']) {
    if (key in env) throw Error(`Unset ${key} for a local source build.`);
  }
  const root = path.resolve(__dirname, '..');
  const options = { env, cwd: root, stdio: 'inherit' };
  const mcp = (...args) => run(process.execPath, [env.npm_execpath, '--prefix', 'modules/mcp', ...args], options);
  mcp('ci', '--no-audit', '--no-fund');
  mcp('run', 'bundle:server');
  mcp('run', 'stage:runtime');
  // Both native pages are Rust libraries. The MCP build script binds the four
  // payload hashes and stages server/ beside the binary. No Tauri bundler.
  run('cargo', ['build', '--release', '--locked', '--manifest-path', 'src-tauri/Cargo.toml',
    '--features', 'linux-local-source'], options);
}

module.exports = { build };
if (require.main === module) build();
