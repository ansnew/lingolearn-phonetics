#!/usr/bin/env node
/*
 * Cross-check suite for LingoLearn Phonetics.
 *
 * Verifies:
 *   1. JS syntax across src/, scripts/, and tests/
 *   2. JSON & bundled asset integrity (E2B, CMU IPA, lessons, PNG icons)
 *   3. Offline Lens engine lookups (English -> Bangla + IPA, phrase, reverse, link)
 *   4. HTML / JS DOM ID parity & relative asset/import path checks
 *   5. Practice alignment & DOM QA test suites
 *   6. Packaging, Inno Setup & Microsoft Store config consistency (+ tag parity)
 *   7. PowerShell syntax + selection-watch.ps1 hook smoke test (on Windows)
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
let checksRun = 0;
const failures = [];

function pass(label) {
    checksRun += 1;
    console.log(`  PASS  ${label}`);
}

function fail(label, detail) {
    checksRun += 1;
    const msg = detail ? `${label}: ${detail}` : label;
    failures.push(msg);
    console.error(`  FAIL  ${msg}`);
}

function assert(cond, label, detail) {
    if (cond) pass(label);
    else fail(label, detail);
}

function section(title) {
    console.log(`\n=== ${title} ===`);
}

function listJsFilesRecursive(dir) {
    if (!fs.existsSync(dir)) return [];
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...listJsFilesRecursive(full));
        else if (entry.name.endsWith('.js')) out.push(full);
    }
    return out.sort();
}

function checkJsSyntax() {
    section('1. JS Syntax');
    const files = [
        ...listJsFilesRecursive(path.join(ROOT, 'src')),
        ...listJsFilesRecursive(path.join(ROOT, 'scripts')),
        ...listJsFilesRecursive(path.join(ROOT, 'tests'))
    ];
    for (const file of files) {
        const rel = path.relative(ROOT, file);
        const res = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
        assert(res.status === 0, `node --check ${rel}`, (res.stderr || '').trim());
    }
}

function checkAssetsAndJson() {
    section('2. JSON & Bundled Assets');
    const pkgPath = path.join(ROOT, 'package.json');
    const storePath = path.join(ROOT, 'installer', 'store.config.json');
    let pkg;
    let store;

    try {
        pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
        assert(/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(String(pkg.version || '')),
            `package.json semver (${pkg.version})`, 'invalid version format');
    } catch (err) {
        fail('package.json valid JSON', err.message);
        return {};
    }

    try {
        store = JSON.parse(fs.readFileSync(storePath, 'utf8'));
        pass('installer/store.config.json valid JSON');
    } catch (err) {
        fail('installer/store.config.json valid JSON', err.message);
    }

    try {
        const e2b = JSON.parse(fs.readFileSync(path.join(ROOT, 'asset', 'E2Bdatabase.json'), 'utf8'));
        const valid = Array.isArray(e2b) && e2b.length > 1000 &&
            typeof e2b[0].en === 'string' && typeof e2b[0].bn === 'string';
        assert(valid, `asset/E2Bdatabase.json (${Array.isArray(e2b) ? e2b.length : 0} entries)`);
    } catch (err) {
        fail('asset/E2Bdatabase.json valid', err.message);
    }

    try {
        const lessons = JSON.parse(fs.readFileSync(path.join(ROOT, 'asset', 'practice-lessons.json'), 'utf8'));
        const valid = Array.isArray(lessons) && lessons.length > 0 &&
            lessons.every((l) => l && typeof l.title === 'string' && l.title.trim() && typeof l.text === 'string' && l.text.trim());
        assert(valid, `asset/practice-lessons.json (${Array.isArray(lessons) ? lessons.length : 0} lessons)`);
    } catch (err) {
        fail('asset/practice-lessons.json valid', err.message);
    }

    const ipaSize = fs.statSync(path.join(ROOT, 'asset', 'cmudict-0.7b-ipa.txt')).size;
    assert(ipaSize > 100000, `asset/cmudict-0.7b-ipa.txt (${ipaSize} bytes)`);

    const bnDictSize = fs.statSync(path.join(ROOT, 'asset', 'bangla_dictionary.txt')).size;
    assert(bnDictSize > 10000, `asset/bangla_dictionary.txt (${bnDictSize} bytes)`);

    const pngSig = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
    for (const imgName of ['icon.png', 'logo.png', 'github_profile.png']) {
        const buf = fs.readFileSync(path.join(ROOT, 'asset', imgName));
        assert(buf.length > 16 && buf.subarray(0, 8).equals(pngSig), `asset/${imgName} valid PNG`);
    }

    return { pkg, store };
}

async function checkLensEngine() {
    section('3. Offline Lens Engine');
    const lensEngine = require(path.join(ROOT, 'src', 'main', 'lens-engine.js'));
    await lensEngine.init({
        loadMaterial: (name) => fs.readFileSync(path.join(ROOT, 'asset', name), 'utf8')
    });
    pass('lensEngine.init() loaded bundled dictionaries');

    const hello = await lensEngine.translate('hello', 'bn');
    assert(hello && hello.ok && Boolean(hello.translation), 'translate("hello", "bn") returns Bangla meaning');
    assert(hello && typeof hello.ipa === 'string' && hello.ipa.length > 0, `translate("hello") returns IPA (${hello && hello.ipa})`);

    const pron = await lensEngine.translate('pronunciation', 'bn');
    assert(pron && pron.ok && Boolean(pron.translation), 'translate("pronunciation", "bn") returns Bangla meaning');

    const phrase = await lensEngine.translate('good morning', 'bn');
    assert(phrase && phrase.ok && Boolean(phrase.translation), 'translate("good morning", "bn") returns phrase translation');

    const firstGloss = String((hello && hello.translation) || '')
        .split(',')[0]
        .replace(/\([^)]*\)/g, '')
        .trim();
    if (firstGloss && !/\s/.test(firstGloss)) {
        const rev = await lensEngine.translate(firstGloss, 'bn');
        assert(rev && rev.ok && rev.detectedLanguage === 'bn' && Boolean(rev.translation),
            `reverse Bangla lookup ("${firstGloss}")`);
    } else {
        pass('reverse Bangla lookup skipped (gloss contains spaces)');
    }

    const link = lensEngine.buildTranslateLink('hello world', 'bn');
    assert(link.startsWith('https://translate.google.com/') && link.includes('tl=bn'), 'buildTranslateLink() valid URL');
}

function checkDomIdsAndPaths() {
    section('4. HTML / JS DOM ID Parity & Relative Paths');
    const pairs = [
        ['src/renderer/renderer.js', 'src/renderer/index.html'],
        ['src/renderer/lens.js', 'src/renderer/lens.html'],
        ['src/renderer/practice.js', 'src/renderer/practice.html']
    ];
    for (const [jsRel, htmlRel] of pairs) {
        const js = fs.readFileSync(path.join(ROOT, jsRel), 'utf8');
        const html = fs.readFileSync(path.join(ROOT, htmlRel), 'utf8');
        const ids = [...new Set([...js.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)].map((m) => m[1]))];
        const missing = ids.filter((id) => !new RegExp(`id=['"]${id}['"]`).test(html));
        assert(missing.length === 0, `${jsRel} -> ${htmlRel} (${ids.length} IDs)`, `missing: ${missing.join(', ')}`);
    }

    const indexHtml = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'index.html'), 'utf8');
    for (const rel of ['../../asset/logo.png', '../../asset/github_profile.png']) {
        assert(indexHtml.includes(rel), `index.html references ${rel}`);
        assert(fs.existsSync(path.resolve(ROOT, 'src', 'renderer', rel)), `resolved ${rel} exists on disk`);
    }

    const mainJs = fs.readFileSync(path.join(ROOT, 'src', 'main', 'main.js'), 'utf8');
    for (const rel of [
        '../../asset/icon.png',
        '../renderer/index.html',
        '../renderer/practice.html',
        '../renderer/lens.html',
        '../native/windows-asr.ps1',
        '../native/capture-selection.ps1',
        '../native/selection-watch.ps1'
    ]) {
        assert(mainJs.includes(rel), `main.js references ${rel}`);
        assert(fs.existsSync(path.resolve(ROOT, 'src', 'main', rel)), `resolved ${rel} exists on disk`);
    }

    const whisperJs = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'asr-whisper.js'), 'utf8');
    assert(whisperJs.includes('../../node_modules/@huggingface/transformers/dist/transformers.web.js'),
        'asr-whisper.js imports transformers from ../../node_modules/...');
}

function checkQaSuites() {
    section('5. QA Test Suites');
    for (const scriptRel of ['tests/qa-practice-align.js', 'tests/qa-practice-dom.js']) {
        const res = spawnSync(process.execPath, [path.join(ROOT, scriptRel)], {
            cwd: ROOT,
            encoding: 'utf8'
        });
        const summary = (res.stdout || '').split(/\r?\n/).find((line) => line.startsWith('RESULT:')) || '';
        assert(res.status === 0, `${scriptRel} (${summary || 'exit 0'})`, (res.stderr || res.stdout || '').trim());
    }
}

function checkPackagingConfig(pkg, store) {
    section('6. Packaging & Store Config Consistency');
    if (!pkg || !store) {
        fail('Packaging config skipped due to invalid JSON');
        return;
    }

    assert(pkg.main === 'src/main/main.js' && fs.existsSync(path.join(ROOT, pkg.main)),
        `package.json main (${pkg.main}) exists`);

    const build = pkg.build || {};
    const win = build.win || {};
    const appx = build.appx || {};
    const asarUnpack = Array.isArray(build.asarUnpack) ? build.asarUnpack : [];

    assert(win.signAndEditExecutable === false, 'win.signAndEditExecutable is false (rcedit icon hook safety)');
    const linux = build.linux || {};
    const authorStr = typeof pkg.author === 'string' ? pkg.author : ((pkg.author && pkg.author.email) || '');
    assert(/@/.test(authorStr) || /@/.test(String(linux.maintainer || '')),
        'package.json author or build.linux.maintainer includes an email (required for .deb)');
    assert(/^https?:\/\//.test(String(pkg.homepage || '')),
        'package.json homepage is a valid URL (required for .deb)');
    for (const ps1 of ['src/native/windows-asr.ps1', 'src/native/capture-selection.ps1', 'src/native/selection-watch.ps1']) {
        assert(asarUnpack.includes(ps1), `build.asarUnpack includes ${ps1}`);
        assert(fs.existsSync(path.join(ROOT, ps1)), `${ps1} exists`);
    }

    const issPath = path.join(ROOT, 'installer', 'lingolearn.iss');
    const iss = fs.readFileSync(issPath, 'utf8');
    assert(iss.includes('LingoLearn Phonetics.exe'), 'installer/lingolearn.iss references LingoLearn Phonetics.exe');
    assert(iss.includes('--autostart'), 'installer/lingolearn.iss passes --autostart on startup shortcut');

    for (const field of ['identityName', 'publisher', 'publisherDisplayName', 'applicationId', 'displayName']) {
        const storeVal = String(store[field] || '');
        const pkgVal = String(appx[field] || '');
        assert(storeVal.length > 0 && !storeVal.includes('XXXX'), `store.config.json.${field} is populated`);
        assert(storeVal === pkgVal, `store.config.json.${field} matches package.json build.appx.${field}`,
            `"${storeVal}" !== "${pkgVal}"`);
    }

    const tagArgIdx = process.argv.indexOf('--tag');
    let tag = tagArgIdx >= 0 ? process.argv[tagArgIdx + 1] : '';
    if (!tag && process.env.GITHUB_REF_TYPE === 'tag' && process.env.GITHUB_REF_NAME) {
        tag = process.env.GITHUB_REF_NAME;
    }
    if (tag) {
        const cleanTag = tag.replace(/^v/, '');
        assert(cleanTag === pkg.version, `release tag (${tag}) matches package.json version (${pkg.version})`);
    }
}

function checkWindowsScripts() {
    if (process.platform !== 'win32') {
        section('7. Windows PowerShell Checks (skipped on non-Windows)');
        pass(`running on ${process.platform}`);
        return;
    }

    section('7. Windows PowerShell Parse & Hook Smoke Test');
    const psScripts = ['src/native/selection-watch.ps1', 'src/native/capture-selection.ps1', 'src/native/windows-asr.ps1'];
    for (const rel of psScripts) {
        const full = path.join(ROOT, rel).replace(/'/g, "''");
        const cmd = `$errors = $null; $null = [System.Management.Automation.Language.Parser]::ParseFile('${full}', [ref]$null, [ref]$errors); if ($errors -and $errors.Count -gt 0) { $errors | ForEach-Object { Write-Error $_.Message }; exit 1 }`;
        const res = spawnSync('powershell.exe', ['-NoProfile', '-Command', cmd], { encoding: 'utf8' });
        assert(res.status === 0, `PowerShell AST parse ${rel}`, (res.stderr || '').trim());
    }

    const watchPath = path.join(ROOT, 'src', 'native', 'selection-watch.ps1');
    const smoke = spawnSync('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', watchPath], {
        input: 'AUTO:1\nMOD:alt\nMOD:ctrl+shift\nMOD:f2\nMOD:alt+q\nMOD:ctrl+shift+a\nMOD:q+w+e\nMOD:none\nMOD:ctrl\nTRIGGER:hold\nTRIGGER:after\nTRIGGER:both\nPING\nQUIT\n',
        encoding: 'utf8',
        timeout: 15000
    });
    const lines = String(smoke.stdout || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const decoded = lines
        .filter((l) => l !== 'READY')
        .map((l) => {
            try { return JSON.parse(Buffer.from(l, 'base64').toString('utf8')); }
            catch (_) { return null; }
        })
        .filter(Boolean);

    assert(smoke.status === 0, 'selection-watch.ps1 exited cleanly on QUIT', `exit=${smoke.status} err=${smoke.stderr}`);
    assert(lines.includes('READY'), 'selection-watch.ps1 emitted READY');
    assert(decoded.some((m) => m.hook === true && m.kbd === true), 'selection-watch.ps1 installed WH_MOUSE_LL and WH_KEYBOARD_LL hooks');
    assert(
        decoded.some((m) => m.mod === 'alt')
        && decoded.some((m) => m.mod === 'ctrl+shift')
        && decoded.some((m) => m.mod === 'f2')
        && decoded.some((m) => m.mod === 'alt+q')
        && decoded.some((m) => m.mod === 'ctrl+shift+a')
        && decoded.some((m) => m.mod === 'q+w+e')
        && decoded.some((m) => m.mod === 'none'),
        'selection-watch.ps1 accepted 1-, 2-, and 3-key custom MOD:<keys> commands'
    );
    assert(
        decoded.some((m) => m.trigger === 'hold')
        && decoded.some((m) => m.trigger === 'after')
        && decoded.some((m) => m.trigger === 'both'),
        'selection-watch.ps1 accepted TRIGGER:<both|hold|after> commands'
    );
    assert(decoded.some((m) => m.pong === true && m.mod === 'ctrl' && m.trigger === 'both'), 'selection-watch.ps1 responded to PING with active modifier & trigger mode');
}

async function main() {
    console.log(`LingoLearn Phonetics cross-check (${process.platform} / Node ${process.version})`);
    checkJsSyntax();
    const { pkg, store } = checkAssetsAndJson();
    await checkLensEngine();
    checkDomIdsAndPaths();
    checkQaSuites();
    checkPackagingConfig(pkg, store);
    checkWindowsScripts();

    console.log('\n' + '='.repeat(56));
    console.log(`CROSS-CHECK SUMMARY: ${checksRun - failures.length} passed, ${failures.length} failed`);
    console.log('='.repeat(56));
    if (failures.length > 0) process.exit(1);
}

main().catch((err) => {
    console.error('Fatal cross-check error:', err);
    process.exit(1);
});
