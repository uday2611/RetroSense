import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  const api = env.VITE_API_ORIGIN;
  if (Object.keys(env).some(key => /^VITE_.*(GEMINI|TOKEN|SECRET|API_KEY)/i.test(key)))
    throw Error('Do not expose credentials in public Vite variables.');
  if (env.VERCEL && !api) throw Error('Set VITE_API_ORIGIN to the HTTPS Render origin.');
  if (api) {
    const url = new URL(api);
    const test = !env.VERCEL && ['localhost','127.0.0.1'].includes(url.hostname) && url.protocol === 'http:';
    if (url.origin !== api || (!test && url.protocol !== 'https:')) throw Error('Expected an HTTPS API origin without trailing slash');
  }
  return { server: { proxy: { '/api': 'http://127.0.0.1:8000', '/ws': { target: 'ws://127.0.0.1:8000', ws:true } } } };
});
