# Creator Hub 0.1.28 Windows qualification

Released 2026-11-26 for Windows x64. [Download and notes](https://github.com/BOBWORKS-XR/CREATOR-HUB/releases/tag/v0.1.28).

- Product commit `989bccc6d6e204dc581b662d59b2a0f3471b35b1`.
- Installer SHA-256 `1cb612c8cff49950004d0c429cf4b4ddb9adf2e2821ab72e31e8351490cad1b1`.
- Installed Hub SHA-256 `0d0dac1967c65c1f0ba1373949122596825751e87a9a2c27030794d89a6856f8`.
- The final tag points to validation-only child `68b4b74192f762e76ec1489bb144d3bcd35bef4f`.
  [Final draft verification](https://github.com/BOBWORKS-XR/CREATOR-HUB/actions/runs/45878237094)
  checked the four uploaded assets and both update signatures without rebuilding.

[Private Windows qualification](https://github.com/BOBWORKS-XR/CREATOR-HUB/actions/runs/45732233800)
passed fresh install, manual upgrade and signed in-app upgrade with restart and
protected settings checks. Independently, the installed Codex CLI made two
read-only calls through the exact bundled MCP 2.7.11 server and a live Unity
6000.3.21f1 disposable fixture. Unity returned the marker asset's matching GUID.
That check did not use a live user project or exercise an entire game scene.

The first public run reached the signed update and both restarts, then failed
at a test-only protocol allowlist that lacked 0.1.28. A focused regression
reproduced and verified the harness fix. No release bytes or tag changed.
[The successful public rerun](https://github.com/BOBWORKS-XR/CREATOR-HUB/actions/runs/45879464933)
used the exact previous public stable 0.1.27 and the opt-in prerelease. All
three MCP and Setup lanes passed public discovery, Cancel, approved install,
both kinds of restart, exact executable and version, and preservation of AI
client settings and project connections. Existing MCP 2.7.10 sessions stayed
live while new connections picked up 2.7.11.

After independent archive and report verification, the same four assets were
promoted to stable latest. The public feed read back at 98,163 bytes, under the
legacy 262,144-byte limit. No new Mac or Linux packages were released.
