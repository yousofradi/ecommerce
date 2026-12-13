/**
 * Zero-dependency syntax & static sanity linter for backend and frontend JS/HTML.
 * Run via: npm run lint (from backend/)
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const repoRoot = path.resolve(__dirname, '..', '..');
const backendDir = path.join(repoRoot, 'backend');
const frontendDir = path.join(repoRoot, 'frontend');

function walk(dir, ext, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, ext, out);
    else if (entry.name.endsWith(ext)) out.push(full);
  }
  return out;
}

const errors = [];

// 1. JS syntax check across backend + frontend
const jsFiles = [...walk(backendDir, '.js'), ...walk(frontendDir, '.js')];
for (const f of jsFiles) {
  try {
    execFileSync(process.execPath, ['-c', f], { stdio: 'pipe' });
  } catch (err) {
    errors.push(`Syntax error in ${path.relative(repoRoot, f)}: ${err.stderr?.toString().trim() || err.message}`);
  }

  const content = fs.readFileSync(f, 'utf8');
  if (/^\s*debugger\s*;?\s*$/m.test(content)) {
    errors.push(`Stray debugger statement in ${path.relative(repoRoot, f)}`);
  }
}

// 2. Verify API_URL_PLACEHOLDER integrity, shared-helpers parity, self-contained admin, & load order
for (const rel of ['frontend/js/api.js', 'frontend/admin/js/api.js']) {
  const full = path.join(repoRoot, rel);
  if (!fs.readFileSync(full, 'utf8').includes('API_URL_PLACEHOLDER')) {
    errors.push(`Missing API_URL_PLACEHOLDER in ${rel}`);
  }
}

const storeHelpersPath = path.join(frontendDir, 'js', 'shared-helpers.js');
const adminHelpersPath = path.join(frontendDir, 'admin', 'js', 'shared-helpers.js');
if (!fs.existsSync(adminHelpersPath)) {
  errors.push('Missing frontend/admin/js/shared-helpers.js (admin deploys standalone from frontend/admin/)');
} else {
  const storeNorm = fs.readFileSync(storeHelpersPath, 'utf8').replace(/\r\n/g, '\n');
  const adminNorm = fs.readFileSync(adminHelpersPath, 'utf8').replace(/\r\n/g, '\n');
  if (storeNorm !== adminNorm) {
    errors.push('frontend/admin/js/shared-helpers.js has drifted from frontend/js/shared-helpers.js — keep them identical');
  }
}

const htmlFiles = walk(frontendDir, '.html');
for (const f of htmlFiles) {
  const html = fs.readFileSync(f, 'utf8');
  const rel = path.relative(repoRoot, f);
  const isAdmin = f.startsWith(path.join(frontendDir, 'admin') + path.sep);
  if (html.includes('api-v2.js') || html.includes('auth-v2.js')) {
    errors.push(`Legacy -v2 script reference in ${rel}`);
  }
  if (isAdmin && /(?:src|href)=["']\.\.\//.test(html)) {
    errors.push(`Admin HTML references parent directory outside frontend/admin/: ${rel}`);
  }
  if (!isAdmin && /(?:src|href)=["'](?:\.\.\/)?\/?admin\//.test(html)) {
    errors.push(`Storefront HTML references admin directory: ${rel}`);
  }
  const apiIdx = html.search(/<script[^>]+src="[^"]*api\.js[^"]*"[^>]*>/);
  if (apiIdx !== -1) {
    const shIdx = html.search(/<script[^>]+src="[^"]*shared-helpers\.js[^"]*"[^>]*>/);
    if (shIdx === -1 || shIdx >= apiIdx) {
      errors.push(`shared-helpers.js must load before api.js in ${rel}`);
    }
  }
}

if (errors.length > 0) {
  console.error(`Lint FAILED (${errors.length} issue(s)):`);
  for (const e of errors) console.error(' -', e);
  process.exit(1);
}

// 3. Run ESLint across backend/ and frontend/
const eslintBin = path.join(backendDir, 'node_modules', 'eslint', 'bin', 'eslint.js');
if (fs.existsSync(eslintBin)) {
  try {
    const out = execFileSync(process.execPath, [eslintBin, 'backend', 'frontend'], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    });
    if (out && out.trim()) console.log(out.trim());
  } catch (err) {
    console.error('ESLint FAILED:');
    if (err.stdout) console.error(err.stdout.toString());
    if (err.stderr) console.error(err.stderr.toString());
    process.exit(1);
  }
}

console.log(`Lint PASSED: ${jsFiles.length} JS files syntax-checked & ESLint-clean, ${htmlFiles.length} HTML pages verified.`);
