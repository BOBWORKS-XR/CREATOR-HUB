'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');
const root = path.resolve(__dirname, '..');
const hook = path.join(root, 'src-tauri/windows/installer-hooks.nsh');

test('Retry repeats the unchanged preflight; silent cancellation remains fail-closed', () => {
  const source = fs.readFileSync(hook, 'utf8');
  const macro = source.slice(source.indexOf('!macro CheckIfAppIsRunning'), source.indexOf('!macroend', source.indexOf('!macro CheckIfAppIsRunning')));
  assert.match(macro, /\$\{Do\}[\s\S]+!insertmacro CreatorHubExtractPreflight[\s\S]+\$\{GetOptions\} \$2 "\/UPDATE" \$3/);
  const command = 'nsExec::ExecToStack /TIMEOUT=12000 `"$PLUGINSDIR\\creator-hub-preflight.exe" --installer-preflight';
  const probe = macro.slice(macro.indexOf('${GetOptions}'), macro.indexOf('Pop $0'));
  assert.deepEqual(probe.trim().split(/\r?\n/).map(line => line.trim()), [
    '${GetOptions} $2 "/UPDATE" $3', '${IfNot} ${Errors}', command + '-wait`',
    '${Else}', command + '`', '${EndIf}',
  ]);
  assert.match(macro, /MB_ICONEXCLAMATION\|MB_RETRYCANCEL "\$1" \/SD IDCANCEL IDRETRY \+3\s+SetErrorLevel 10\s+Abort\s+\$\{EndIf\}\s+\$\{LoopUntil\} \$0 == "0"/);
  assert.doesNotMatch(source, /taskkill|Stop-Process|ExecShell|RMDir|DeleteReg|SetRegView/i);
});

test('Tauri keeps the early GUI guard and only one check at each file boundary', () => {
  const source = fs.readFileSync(hook, 'utf8');
  assert.match(source, /!define MUI_CUSTOMFUNCTION_GUIINIT CreatorHubEarlyPreflight\s+Function CreatorHubEarlyPreflight\s+Push \$0\s+Push \$1\s+!insertmacro CheckIfAppIsRunning "creator-hub.exe" "Creator Hub"\s+Pop \$1\s+Pop \$0\s+FunctionEnd/);
  assert.doesNotMatch(source, /!macro\s+NSIS_HOOK_PRE(?:UN)?INSTALL\b/i);
  const fixture = fs.readFileSync(path.join(__dirname, 'installer-guard-fixture.nsi'), 'utf8');
  assert.match(fixture, /Section\s+!insertmacro CheckIfAppIsRunning "creator-hub.exe" "Creator Hub"\s+FileOpen \$0 "\$EXEDIR\\install-section\.reached"/);
});

test('Tauri Windows template calls the override immediately before copy and delete', { skip: process.platform !== 'win32' }, () => {
  // Inspect the installed CLI resource without loading native code or building Hub.
  const cli = fs.readFileSync(require.resolve('@tauri-apps/cli-win32-' + process.arch + '-msvc'));
  const start = cli.indexOf('!include "{{installer_hooks}}"');
  const end = cli.indexOf('Function un.SkipIfPassive', start);
  assert.ok(start >= 0 && end > start, 'Review the Tauri NSIS template before changing the guard');
  const lines = cli.toString('utf8', start, end).split(/\r?\n/).map(line => line.trim())
    .filter(line => line && !line.startsWith(';'));
  const guard = '!insertmacro CheckIfAppIsRunning "${MAINBINARYNAME}.exe" "${PRODUCTNAME}"';
  assert.equal(lines.filter(line => line.startsWith('!insertmacro CheckIfAppIsRunning')).length, 2);
  for (const [section, fileAction] of [
    ['Install', 'File "${MAINBINARYSRCPATH}"'],
    ['Uninstall', 'Delete "$INSTDIR\\${MAINBINARYNAME}.exe"'],
  ]) {
    const pre = 'NSIS_HOOK_PRE' + section.toUpperCase();
    const index = lines.indexOf('Section ' + section);
    assert.ok(index >= 0);
    assert.deepEqual(lines.slice(index + 1, lines.indexOf(fileAction, index) + 1), [
      ...(section === 'Install' ? ['SetOutPath $INSTDIR'] : []),
      '!ifmacrodef ' + pre, '!insertmacro ' + pre, '!endif', guard, fileAction,
    ]);
  }
});

test('a refused visible install exposes its owner before the warning, but silent installs do not', () => {
  const source = fs.readFileSync(hook, 'utf8');
  assert.match(source, /\$\{If\} \$0 != "0"\s+;[^\r\n]+\s+\$\{IfNot\} \$\{Silent\}\s+SendMessage \$HWNDPARENT \$\{WM_SETTEXT\} 0 "STR:\$\{productName\}"\s+ShowWindow \$HWNDPARENT \$\{SW_SHOW\}\s+BringToFront\s+\$\{EndIf\}\s+\$\{If\} \$0 == "10"/);
  assert.equal(source.match(/^\s*BringToFront\s*$/gm)?.length, 2);
  assert.match(source, /\/SD IDCANCEL IDRETRY \+3\s+SetErrorLevel 10\s+Abort/);
});

test('only an active Hub prompts for closure; failed checks do not assume an installed app', () => {
  const source = fs.readFileSync(hook, 'utf8');
  assert.match(source, /\$\{If\} \$0 == "10"\s+StrCpy \$1 "Creator Hub is still running\.[^"]+Retry[^"]+Cancel[^"]*"\s+\$\{Else\}\s+StrCpy \$1 "Setup could not verify that Creator Hub is closed\.[^"]+Retry[^"]+Cancel[^"]*"\s+\$\{EndIf\}/);
  assert.doesNotMatch(source, /reopen your installed Hub|try the update again|MB_ICONSTOP/i);
});

const nsis = path.join(process.env.LOCALAPPDATA || '', 'tauri/NSIS/makensis.exe');
const native = process.platform === 'win32' && fs.existsSync(nsis);
test('temporary extraction errors get bounded retries and never skip the guard', () => {
  const source = fs.readFileSync(hook, 'utf8');
  const extraction = source.slice(source.indexOf('!macro CreatorHubExtractPreflight'), source.indexOf('!macroundef'));
  assert.match(extraction, /SetOverwrite try\s+File[^\r\n]+\s+SetOverwrite lastused\s+\$\{IfNot\} \$\{Errors\}\s+\$\{ExitDo\}/);
  assert.match(extraction, /\$4 >= 12[\s\S]+\/SD IDCANCEL IDRETRY \+3\s+SetErrorLevel 11\s+Abort\s+StrCpy \$4 0[\s\S]+Sleep 500/);
  assert.match(source, /!insertmacro CreatorHubExtractPreflight[^\r\n]+[\s\S]+nsExec::ExecToStack/);
});
test('the real hook compiles into the no-install guard fixture', { skip: process.platform !== 'win32' || !fs.existsSync(nsis) }, () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-installer-retry-'));
  const file = path.join(folder, 'guard-fixture.exe');
  try {
    const result = spawnSync(nsis, ['/V2', `/DGUARD_FILE=${hook}`, `/DCREATOR_HUB_PREFLIGHT_EXE=${process.execPath}`,
      `/DFIXTURE_EXE=${file}`, path.join(__dirname, 'installer-guard-fixture.nsi')],
    { windowsHide: true, timeout: 30000, encoding: 'utf8', maxBuffer: 1024 * 1024 });
    assert.equal(result.status, 0, result.stderr || result.error?.message || result.stdout);
    assert.ok(fs.statSync(file).size > 0);
  } finally {
    if (fs.existsSync(file)) fs.unlinkSync(file);
    fs.rmdirSync(folder);
  }
});

test('an OS-locked preflight payload cannot be executed or bypassed in silent install', { skip: !native }, () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-installer-file-lock-'));
  const file = path.join(folder, 'locked-guard-fixture.exe');
  const reached = path.join(folder, 'install-section.reached');
  const temp = path.join(folder, 'temp');
  try {
    fs.mkdirSync(temp);
    const compiled = spawnSync(nsis, ['/V2', '/DLOCK_PREFLIGHT_FIXTURE', `/DGUARD_FILE=${hook}`,
      `/DCREATOR_HUB_PREFLIGHT_EXE=${process.execPath}`, `/DFIXTURE_EXE=${file}`,
      path.join(__dirname, 'installer-guard-fixture.nsi')],
    { windowsHide: true, timeout: 30000, encoding: 'utf8' });
    assert.equal(compiled.status, 0, compiled.stderr || compiled.error?.message || compiled.stdout);
    const child = spawnSync(file, ['/S'], { cwd: folder, windowsHide: true, timeout: 30000,
      env: { ...process.env, TEMP: temp, TMP: temp } });
    assert.equal(child.status, 11, child.error?.message || 'Expected preflight extraction failure, not guard refusal');
    assert.equal(fs.existsSync(reached), false, 'Nothing can reach installation after extraction fails');
    assert.deepEqual(fs.readdirSync(temp), [], 'The locked helper must not survive fixture exit');
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
    if (fs.existsSync(reached)) fs.unlinkSync(reached);
    if (fs.existsSync(file)) fs.unlinkSync(file);
    fs.rmdirSync(folder);
  }
});

for (const update of [false, true]) {
test(`a temporary lock clears and the ${update ? 'in-app update' : 'regular installer'} safety check runs`, { skip: !native }, () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'creator-installer-transient-lock-'));
  const files = ['guard.nsi', 'guard.exe', 'transient-guard-fixture.exe', 'lock-target.txt', 'lock-held.txt', 'install-section.reached', 'guard-ran.txt'];
  const [helperSource, helper, fixture, , , reached, guardRan] = files.map(n => path.join(folder, n));
  const temp = path.join(folder, 'temp');
  try {
    fs.mkdirSync(temp);
    fs.writeFileSync(helperSource, 'Unicode true\nRequestExecutionLevel user\nSilentInstall silent\n!include FileFunc.nsh\n'
      + 'Name "Disposable synthetic guard"\nOutFile "${OUTPUT}"\nSection\n'
      + '${GetParameters} $2\nReadEnvStr $0 CREATOR_HUB_GUARD_FIXTURE_ROOT\nStrCmp $0 "" +4\n'
      + 'FileOpen $1 "$0\\guard-ran.txt" w\nFileWrite $1 "$2"\nFileClose $1\n'
      + 'SetErrorLevel 0\nSectionEnd\n', { flag: 'wx' });
    for (const args of [[`/DOUTPUT=${helper}`, helperSource],
      ['/DTRANSIENT_PREFLIGHT_FIXTURE', `/DGUARD_FILE=${hook}`,
        `/DCREATOR_HUB_PREFLIGHT_EXE=${helper}`, `/DFIXTURE_EXE=${fixture}`, path.join(__dirname, 'installer-guard-fixture.nsi')]]) {
      const compiled = spawnSync(nsis, ['/V2', ...args], { windowsHide: true, timeout: 30000, encoding: 'utf8' });
      assert.equal(compiled.status, 0, compiled.stderr || compiled.error?.message || compiled.stdout);
    }
    const run = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-File',
      path.join(__dirname, 'installer-transient-lock-fixture.ps1'), '-Folder', folder, ...(update ? ['-Update'] : [])],
    { cwd: folder, windowsHide: true, timeout: 32000, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr || run.error?.message || run.stdout);
    assert.equal(fs.readFileSync(guardRan, 'utf8'), update ? '--installer-preflight-wait' : '--installer-preflight');
    assert.equal(fs.readFileSync(reached, 'utf8'), 'reached');
  } finally {
    for (const file of files.map(name => path.join(folder, name))) {
      if (fs.existsSync(file)) fs.unlinkSync(file);
    }
    fs.rmdirSync(temp);
    fs.rmdirSync(folder);
  }
});
}
