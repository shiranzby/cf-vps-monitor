import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const nodeCard = readFileSync(new URL('./NodeCard.tsx', import.meta.url), 'utf8');
const kkceHook = readFileSync(new URL('../hooks/useKkceSummaries.ts', import.meta.url), 'utf8');
const publicRoutes = readFileSync(new URL('../../../worker/src/routes/public.ts', import.meta.url), 'utf8');

assert.match(nodeCard, /'us-sc-vps':\s*'https:\/\/sc\.shyvps\.cc\.cd\/'/);
assert.match(nodeCard, /'sc-vps':\s*'https:\/\/sc\.shyvps\.cc\.cd\/'/);
assert.match(nodeCard, /'jp-nat-vps':\s*'https:\/\/jp\.shyvps\.cc\.cd\/'/);
assert.match(kkceHook, /map\.byName\['sc-vps'\]/);
assert.match(kkceHook, /map\.byName\['jp-vps'\]/);
assert.match(publicRoutes, /KKCE_DEFAULT_MONITORS\s*=\s*\[[^\]]*'sc-vps'[^\]]*'jp-vps'/);
