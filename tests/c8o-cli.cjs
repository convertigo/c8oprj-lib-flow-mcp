// The c8o command against its fake Flow MCP endpoint (cli/c8o.test.mjs), run with the suite of the library.
'use strict';
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const run = spawnSync(process.execPath, ['--test', path.join(__dirname, '../cli/c8o.test.mjs')], { encoding: 'utf8', env: process.env });
process.stdout.write(run.stdout || '');
process.stderr.write(run.stderr || '');
process.exit(run.status === null ? 1 : run.status);
