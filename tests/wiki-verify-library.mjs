import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createVerificationLibrary } from '../tools/wiki-verify-library.mjs';

export function wikiVerifyLibraryChecks(check) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-library-fixture-'));
  const source = path.join(root, 'source'), created = [];
  fs.mkdirSync(source);
  fs.writeFileSync(path.join(source, 'fixture.o'), 'fixture save: untouched');
  const rejected = target => {try {createVerificationLibrary(source, target); return false;} catch {return true;}};
  try {
    const a = createVerificationLibrary(source), b = createVerificationLibrary(source);
    created.push(a,b);
    check('wiki: default verification libraries are distinct fresh directories', a !== b && /wiki-verify-/.test(a) && /wiki-verify-/.test(b));
    check('wiki: temporary libraries copy source data without changing it', fs.readFileSync(path.join(a,'fixture.o'),'utf8') === 'fixture save: untouched' && fs.readFileSync(path.join(source,'fixture.o'),'utf8') === 'fixture save: untouched');
    const fresh = path.join(root,'fresh');
    check('wiki: a new explicit temporary path is accepted', createVerificationLibrary(source,fresh) === fs.realpathSync(fresh));
    const empty = path.join(root,'empty');fs.mkdirSync(empty);
    check('wiki: an existing empty temporary directory is accepted', createVerificationLibrary(source,empty) === fs.realpathSync(empty));
    fs.writeFileSync(path.join(fresh,'fixture.o'),'existing run: preserve');
    check('wiki: rerunning into a populated directory is refused without deleting data', rejected(fresh) && fs.readFileSync(path.join(fresh,'fixture.o'),'utf8') === 'existing run: preserve');
    const file = path.join(root,'file');fs.writeFileSync(file,'keep file');
    check('wiki: a regular file target is refused without overwriting it', rejected(file) && fs.readFileSync(file,'utf8') === 'keep file');
    const link = path.join(root,'linked');fs.symlinkSync(fresh,link);
    check('wiki: a symlink target is refused without touching its destination', rejected(link) && fs.lstatSync(link).isSymbolicLink() && fs.readFileSync(path.join(fresh,'fixture.o'),'utf8') === 'existing run: preserve');
    const dangling = path.join(root,'dangling');fs.symlinkSync(path.join(root,'absent'),dangling);
    check('wiki: a dangling symlink is not replaced', rejected(dangling) && fs.lstatSync(dangling).isSymbolicLink());
    const repo = fs.realpathSync(new URL('..',import.meta.url));
    const escape = path.join(root,'escape');fs.symlinkSync(repo,escape);
    const probe = 'must-not-create-' + path.basename(root);
    check('wiki: a parent symlink cannot escape the temporary roots', rejected(path.join(escape,probe)) && !fs.existsSync(path.join(repo,probe)));
    check('wiki: the game source directory itself cannot be used as a temporary target', rejected(source) && fs.readFileSync(path.join(source,'fixture.o'),'utf8') === 'fixture save: untouched');
    check('wiki: a source descendant is rejected before creating it', rejected(path.join(source,'nested')) && !fs.existsSync(path.join(source,'nested')));
    check('wiki: temporary directory roots cannot be used as targets', rejected(os.tmpdir()) && rejected('/tmp'));
    check('wiki: an empty explicit path is refused', rejected(''));
    const cli = spawnSync(process.execPath,[new URL('../tools/wiki-verify.mjs',import.meta.url).pathname,'--lib',fresh],{encoding:'utf8',timeout:30000});
    check('wiki: the real verification CLI refuses populated paths before booting a game', cli.status !== 0 && /目录非空/.test(cli.stderr) && fs.readFileSync(path.join(fresh,'fixture.o'),'utf8') === 'existing run: preserve');
    const linkedSource = path.join(source,'linked.o');fs.symlinkSync(path.join(source,'fixture.o'),linkedSource);
    const blockedCopy = path.join(root,'blocked-source-copy');
    check('wiki: source symlinks are refused before creating a write-through copy', rejected(blockedCopy) && !fs.existsSync(blockedCopy) && fs.readFileSync(path.join(source,'fixture.o'),'utf8') === 'fixture save: untouched');
    check('wiki: rejected attempts preserve every existing fixture save', fs.readFileSync(path.join(fresh,'fixture.o'),'utf8') === 'existing run: preserve' && fs.readFileSync(path.join(source,'fixture.o'),'utf8') === 'fixture save: untouched');
  } finally {
    // Only fixtures created by this test are removed, never any rejected target.
    for(const dir of created) fs.rmSync(dir,{recursive:true,force:true});
    fs.rmSync(root,{recursive:true,force:true});
  }
}
