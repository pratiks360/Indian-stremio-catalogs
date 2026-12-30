'use strict';
const assert = require('assert');
const { parseStudioQuery } = require('../lib/studio');

assert.deepStrictEqual(parseStudioQuery('give me latest movies in 2026 released by Dharma'), { company: 'Dharma Productions', year: 2026 });
assert.deepStrictEqual(parseStudioQuery('YRF films'), { company: 'Yash Raj Films', year: null });
assert.strictEqual(parseStudioQuery('Dharma'), null);
assert.strictEqual(parseStudioQuery('best action movies in 2009'), null);
console.log('PASS: studio query detection');
process.exit(0);
