// amplify_outputs.json is generated (by `npx ampx sandbox` locally, by the backend step on
// Amplify Hosting) and is not committed. The /food chunk imports it, so without the file the
// whole site would fail to build. This writes an empty stub when it is missing; the dashboard
// then reports that sign-in is not connected, and the public pages are unaffected.
import { existsSync, writeFileSync } from 'node:fs';

const file = new URL('../amplify_outputs.json', import.meta.url);
if (!existsSync(file)) {
    writeFileSync(file, '{}\n');
    console.log('Wrote an empty amplify_outputs.json (no backend connected).');
}
