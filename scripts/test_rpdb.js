'use strict';
const assert = require('assert');
const { withRatingPosters } = require('../lib/rpdb');

const metas = [{ id: 'tt1', poster: 'a' }, { id: 'kitsu:2', poster: 'b' }];
assert.deepStrictEqual(withRatingPosters(metas, ''), metas);
assert.deepStrictEqual(withRatingPosters(metas, 'k').map(m => m.poster),
  ['https://api.ratingposterdb.com/k/imdb/poster-default/tt1.jpg?fallback=true', 'b']);
console.log('PASS: rating posters');
process.exit(0);
