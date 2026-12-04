import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const within = (dir, root) => {
  const relative = path.relative(root, dir);
  return relative !== '' && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
};

// Never delete a supplied path. Only copy into a fresh/empty temporary directory.
export function createVerificationLibrary(source, requested) {
  const sourcePath = fs.realpathSync(source);
  // A copied save symlink could still write through to the original. Refuse such sources.
  const inspect = dir => {
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
      if (entry.isSymbolicLink()) throw new Error('实测源码含符号链接，拒绝创建可能写回原目录的副本');
      if (entry.isDirectory()) inspect(path.join(dir, entry.name));
    }
  };
  inspect(sourcePath);
  const roots = [...new Set([os.tmpdir(), '/tmp'].filter(p => fs.existsSync(p)).map(p => fs.realpathSync(p)))];
  let target;
  if (requested === undefined) {
    target = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'wiki-verify-'));
  } else {
    if (typeof requested !== 'string' || !requested.trim()) throw new Error('--lib 需要一个空的临时目录路径');
    const resolved = path.resolve(requested);
    // Canonicalize the parent, so a symlink leading outside temp cannot bypass this check.
    const parent = fs.realpathSync(path.dirname(resolved));
    target = path.join(parent, path.basename(resolved));
    if (!roots.some(root => within(target, root)) || roots.includes(target)) throw new Error('--lib 必须位于系统临时目录内，不能使用源码或存档目录');
    let stat;
    try {stat = fs.lstatSync(target);} catch (error) {if (error.code !== 'ENOENT') throw error;}
    if (stat && (stat.isSymbolicLink() || !stat.isDirectory())) throw new Error('--lib 不能是符号链接或普通文件');
    if (stat && fs.readdirSync(target).length) throw new Error('--lib 目录非空，拒绝删除或覆盖；请换一个新的空临时目录');
    if (target === sourcePath || within(target, sourcePath)) throw new Error('--lib 不能放在源码目录内');
    if (!stat) fs.mkdirSync(target);
  }
  if (target === sourcePath || within(target, sourcePath)) throw new Error('--lib 不能放在源码目录内');
  fs.cpSync(sourcePath, target, {recursive: true, force: false, errorOnExist: true});
  return target;
}
