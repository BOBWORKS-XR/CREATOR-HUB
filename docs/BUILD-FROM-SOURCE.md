# Build From Source

Windows x64 is the maintained binary release target. Official Linux binaries
are discontinued and new macOS builds are suspended. Source and historical
downloads remain available; this does not establish current Unix parity.

Use a separate checkout for development. Do not point test installers at a
working installation or use existing Unity projects as disposable fixtures.
Keep settings, active MCP routes and retained runtime generations intact.

## Linux x86_64

This experimental source build has no official Linux packages or automatic
updates. Windows feature parity and migration from older apps are unverified.
Use a checkout you own, on a filesystem that allows execution. Avoid symlinks
and directories writable by other users. Use umask `022` or more restrictive.

Install the Rust toolchain in `rust-toolchain.toml`, a C/C++ compiler,
pkg-config and Tauri 2's Linux development prerequisites, including GTK 3,
WebKitGTK 4.1 and OpenSSL. The full build also needs Node.js (24 recommended),
npm, tar and xz. Start in the repository root and choose one build.

**Hub alone** skips both optional pages and the private Node runtime.

```sh
cargo build --release --locked --manifest-path src-tauri/Cargo.toml
```

**Hub with MCP and Project Setup** builds both pages into the same window.

```sh
npm run build:linux
```

This installs the locked MCP dependencies with `npm ci`, bundles the stdio
server, stages the checksum-verified Node runtime and builds Hub with Cargo's
opt-in `linux-local-source` feature. Project Setup is a Rust library with its
page in Hub. It needs no separate app build. The command uses no signing key
and creates no installer.

Run either build with the following command. Both use the same output path
unless you set a custom Cargo target directory. Keep the full build's
`server/` directory next to the executable.

```sh
./src-tauri/target/release/creator-hub
```

To move the full build, copy `creator-hub` and the whole `server/` folder into
the same place. A shortcut or symlink to the program also works, because Hub
looks beside the real file.

Look for **Linux · Local unsigned build**. Open **Menu > Project Setup** to
create or inspect a project. In **Menu > MCP**, choose your Unity project and
review setup for Codex, Claude Code, Claude Desktop, OpenCode or Antigravity.
Quit Claude Desktop fully before connecting, applying, disconnecting or
recovering its settings. Check the selected clients, project and server in
the native confirmation. Existing client files are backed up before changes.

If you used the standalone app, choose setup or **Apply**. Hub checks every
selected app first. The **Connect** dialog lists recognised old `creator-works`
or `banter` connections and their server paths. Check that list before approving.
Hub backs up each existing settings file and replaces the listed connections.
Cancel to keep them all. The old app can stay installed, and its server files
can already be gone.

If Hub cannot recognise a connection, it stops the whole selection before
making changes. Untick that app or edit the entry in the AI app and try again.
**Disconnect** only removes connections owned by Hub.

Let Unity finish loading, fully restart the AI app, then ask it to call
`get_bridge_status` and check the project name.

### Local MCP trust

Hub checks the included server, private Node executable, Unity bridge and logo
against SHA-256 hashes compiled into this build. Those hashes tie the files to
your build. They do not identify a publisher. Signed routes and migration still
require the upstream signature.

To use a different server, click **Choose my MCP build** in the MCP page and
pick a self-contained `.mjs` bundle (up to 32 MiB). For example, the server
from another checkout is `modules/mcp/release/creator-works-mcp.mjs`. Hub supplies
Node and the Unity bridge. A launcher opens a GUI and a directory can contain
unreviewed dependencies. Only the selected server file is copied. It will run
with your account's permissions and can read files, import code or run other
programs. Only approve code you trust. Compare its SHA-256 and path in the
native dialog, for example with `sha256sum /path/to/my-server.mjs`.

Hub saves the selection in `$XDG_DATA_HOME/creator-hub-local-mcp/approved.json`
(by default under `~/.local/share`). Keep the original file in place. Hub
checks it again before connecting and asks you to choose again if it is missing,
unsafe or changed. **Use included server** resets the selection after confirmation.

Each connection points to a private copy of Node and the server under that
data directory, named by both hashes. Directories and the executable use mode
`0700`, and data files use `0600`. Keep older copies while clients use them.
Rebuilding Hub or changing your selection leaves existing commands in place.
Review setup or click **Apply** for each app you want to reconnect. Hub verifies
the retained bytes before writing a connection. Once an AI app starts Node on
its own, Hub cannot check the files again or control that app's environment,
other imports or later changes made by your account.

### Local Unity CLI approval

In Linux source builds (`linux-local-source`), Hub still prefers the pinned
official Unity CLI when present. If no pinned binary is found, Hub inspects
`PATH` for an owned, regular, non-symlinked `unity` executable without running
it or guessing its version. Under **Optional Unity CLI**, you can click
**Approve Unity CLI from PATH** or **Choose Unity CLI** to pick another file
natively. The native warning displays the path and SHA-256 and notes that Hub
has not verified the publisher, that the CLI runs as your user and can control
the Unity Editor, and that Unity CLI integration is experimental.

Approved CLI selections are saved in
`$XDG_DATA_HOME/creator-hub-local-mcp/approved-unity-cli.json` (mode `0600`)
alongside a private retained copy under
`$XDG_DATA_HOME/creator-hub-local-mcp/unity-cli-<sha256>/unity` (mode `0700`).
After approval, Hub may run the retained copy with `--version` (short timeout,
closed stdin, `UNITY_NO_UPDATE_CHECK=1`) to display its version. Client
`creator-unity-cli` entries bind to the retained copy, are listed in the native
**Connect** dialog, and are verified before every write and recovery step. If
the original file changes or disappears, Hub reports it and asks for approval
again while existing client entries keep their previous copy. Use
**Withdraw Unity CLI approval** to revoke future use. Unity 6,
`com.unity.pipeline`, and experimental consent remain required.

## Dependencies And Tests

Use the compiler pinned in `rust-toolchain.toml` (Rust 1.99.0 in this source),
Node 24 and the committed npm/Cargo lockfiles. Native compilation also needs
the platform's Tauri build prerequisites; Windows uses the MSVC toolchain.

From the repository root:

```sh
npm ci
npm --prefix modules/mcp ci
npm --prefix modules/project-setup ci
npm --prefix modules/mcp test
npm --prefix modules/project-setup run test:scripts
```

Root-only shell development is available through `npm run dev`. That shell
without a built-in payload is not the complete packaged integrated product.

The integrated native tests need generated MCP release resources first:

```sh
npm --prefix modules/mcp run release:launcher
npm run test:integration:native
```

These commands build/test development source; they do not install, migrate,
activate a managed runtime, sign an official update or publish a release.
The generated resources include a downloaded, version-pinned Node runtime.
Review any platform-specific failures instead of weakening guards or limits.

## Managed Windows Packaging

The existing Windows packaging entry point is:

```sh
npm run build:unified -- UNIQUE-BUILD-NAME --installer --managed --integrated-features
```

This requires the approved release-signing environment, including an existing
signing key outside the repository. Do not commit keys or credentials, generate
replacement production keys, or change the trusted public key to make a local
build appear official. The tool refuses an existing output name. Its immutable
output is under `artifacts/unified/UNIQUE-BUILD-NAME`.

Build/signature success is not installation, migration, update/restart or real
client acceptance. Official publication remains subject to the exact-artifact
qualification and legacy-client feed-size gate.

## Unix Contributions

See [experimental Unix packaging](EXPERIMENTAL-UNIX-PACKAGING.md) for the retained
native-host build API and limitations. Its base package path is read-only MCP,
not a supported replacement for the Windows integrated workflow. Experienced
maintainers can use these sources to investigate native dependencies, host
integration and packaging; no current official Unix installer is promised.
