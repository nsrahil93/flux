// All normal entry points use this file. Ignore inherited model or cloud preferences.
process.env.HARNESS_ENABLE_MODELS='0';
delete process.env.OPENROUTER_API_KEY;
delete process.env.OLLAMA_HOST;
if(process.argv.includes('--dev')) process.env.HARNESS_DEV='1';
else delete process.env.HARNESS_DEV;
export const {server}=await import('./index.js');
