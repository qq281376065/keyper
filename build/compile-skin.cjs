// NSIS is a 32-bit host even for Windows x64 installers. No runtime toolchain needed.
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname, '..')
const out = path.join(root, 'node_modules/.cache/keyper-skin')
fs.mkdirSync(out, { recursive: true })
const input = path.join(__dirname, 'KeyperSkin.cpp')
const dll = path.join(out, 'KeyperSkin.dll')
const opts = { cwd: out, windowsHide: true }
function run(bin, args) {
  const result = spawnSync(bin, args, { ...opts, stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status || 1)
}
const vswhere = path.join(process.env['ProgramFiles(x86)'] || '', 'Microsoft Visual Studio/Installer/vswhere.exe')
const vs = fs.existsSync(vswhere) && spawnSync(vswhere, [
  '-latest', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64',
  '-property', 'installationPath'
], { ...opts, encoding: 'utf8' }).stdout.trim()
if (vs && !process.env.ZIG) {
  // GitHub windows-latest includes the MSVC x86 compiler and Windows SDK.
  const vcvars = path.join(vs, 'VC/Auxiliary/Build/vcvars32.bat')
  fs.writeFileSync(path.join(out, 'compile.cmd'), [
    '@echo off', 'call "%KEYPER_VCVARS%" || exit /b 1',
    'cl /nologo /utf-8 /O2 /MT /LD /std:c++17 /EHsc "%KEYPER_SKIN%" /link /OUT:KeyperSkin.dll gdiplus.lib gdi32.lib user32.lib comctl32.lib'
  ].join('\r\n'))
  Object.assign(opts, { env: { ...process.env, KEYPER_VCVARS: vcvars, KEYPER_SKIN: input } })
  run(process.env.ComSpec, ['/d', '/c', 'compile.cmd'])
} else {
  const local = path.join(root, 'node_modules/.cache/keyper-compiler/ziglang/zig.exe')
  const zig = process.env.ZIG || (fs.existsSync(local) ? local : 'zig')
  if (spawnSync(zig, ['version'], opts).status !== 0) {
    throw new Error('Keyper installer needs MSVC x86 or Zig. Run: python -m pip install --target node_modules/.cache/keyper-compiler ziglang==0.13.0')
  }
  run(zig, ['c++', '-target', 'x86-windows-gnu', '-std=c++17', '-fno-rtti', '-fno-exceptions',
    '-nostdlib++', '-Os', '-s', '-shared', input, '-o', dll, '-lgdiplus', '-lgdi32', '-luser32', '-lcomctl32'])
}
