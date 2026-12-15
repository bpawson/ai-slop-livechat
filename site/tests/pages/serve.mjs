// Build dist/ and serve it the way the v1 previews are served (tools/static_server.py: plain files plus
// HTTP Range, so video seeks work) on a free port the OS picks, never one of the crew's (8000, 8765, 8766, 4321).
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

export const SITE = fileURLToPath(new URL('../../', import.meta.url));
export const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const TAKEN = new Set([8000, 8765, 8766, 4321, 4322]);

/** Runs a command, streaming its output; resolves on exit 0. */
export function run(cmd, args, { cwd = SITE, env = {} } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'inherit', 'inherit'] });
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} ${args.join(' ')} exited ${code}`))));
  });
}

/** The check build: the site plus its dev pages, in its own folder so dist/ stays a production build. */
export const CHECK_DIST = `${SITE}.check/dist`;
export const build = () => run('npx', ['astro', 'build', '--outDir', CHECK_DIST], { env: { SITE_DEV_PAGES: '1', ASTRO_TELEMETRY_DISABLED: '1' } });

async function freePort() {
  for (;;) {
    const port = await new Promise((resolve, reject) => {
      const s = createServer().once('error', reject).listen(0, '127.0.0.1', () => { const { port: p } = /** @type {any} */ (s.address()); s.close(() => resolve(p)); });
    });
    if (!TAKEN.has(port)) return port;
  }
}

/** Serves `dir` and resolves once it answers. @returns {Promise<{ origin: string, stop: () => void }>} */
export async function serve(dir = CHECK_DIST) {
  const port = await freePort();
  const p = spawn('python3', [`${ROOT}tools/static_server.py`, String(port), dir], { cwd: ROOT, stdio: 'ignore' });
  const origin = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(origin + '/')).ok) return { origin, stop: () => p.kill() }; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  p.kill();
  throw new Error(`static server didn't start on ${port}`);
}
