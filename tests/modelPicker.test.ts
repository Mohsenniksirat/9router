import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildModelPickerGroups,
  createModelOption,
  formatModelDisplayName,
  isModelFavorite,
  MAX_RECENT_MODELS,
  matchesModelQuery,
  recordRecentModel,
  toggleFavoriteModel,
  type ModelFavoritesMap,
  type RecentModelEntry,
} from '../src/lib/modelPickerState';

test('formatModelDisplayName and matchesModelQuery: case-insensitive match on id and displayName', () => {
  const opt = createModelOption('openrouter', 'deepseek/deepseek-r1:free', 'OpenRouter');
  assert.equal(formatModelDisplayName('deepseek/deepseek-r1:free'), 'Deepseek · DeepSeek R1 (free)');
  assert.equal(opt.displayName, 'Deepseek · DeepSeek R1 (free)');

  // Match by raw id substring
  assert.equal(matchesModelQuery(opt, 'DEEPSEEK-R1'), true);
  assert.equal(matchesModelQuery(opt, 'deepseek/'), true);
  // Match by formatted displayName substring
  assert.equal(matchesModelQuery(opt, 'r1 (free)'), true);
  // Empty / whitespace query matches everything
  assert.equal(matchesModelQuery(opt, '   '), true);
  // Non-matching query returns false
  assert.equal(matchesModelQuery(opt, 'claude-opus'), false);
});

test('toggleFavoriteModel: isolates favourites per provider and toggles cleanly', () => {
  let favs: ModelFavoritesMap = {};
  favs = toggleFavoriteModel(favs, 'prov-a', 'gpt-4o');
  favs = toggleFavoriteModel(favs, 'prov-b', 'gpt-4o');

  assert.equal(isModelFavorite(favs, 'prov-a', 'gpt-4o'), true);
  assert.equal(isModelFavorite(favs, 'prov-b', 'gpt-4o'), true);
  assert.equal(isModelFavorite(favs, 'prov-c', 'gpt-4o'), false);

  // Removing from prov-a leaves prov-b untouched
  favs = toggleFavoriteModel(favs, 'prov-a', 'gpt-4o');
  assert.equal(isModelFavorite(favs, 'prov-a', 'gpt-4o'), false);
  assert.equal(isModelFavorite(favs, 'prov-b', 'gpt-4o'), true);
});

test('recordRecentModel: deduplicates entries and caps at last 5 models used', () => {
  let recents: RecentModelEntry[] = [];
  const models = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7'];
  models.forEach((m, idx) => {
    recents = recordRecentModel(recents, 'prov-a', m, MAX_RECENT_MODELS, 1000 + idx);
  });

  assert.equal(recents.length, MAX_RECENT_MODELS);
  assert.deepEqual(
    recents.map((r) => r.model),
    ['m7', 'm6', 'm5', 'm4', 'm3']
  );

  // Reusing an existing recent model moves it to front without growing length
  recents = recordRecentModel(recents, 'prov-a', 'm4', MAX_RECENT_MODELS, 2000);
  assert.equal(recents.length, MAX_RECENT_MODELS);
  assert.deepEqual(
    recents.map((r) => r.model),
    ['m4', 'm7', 'm6', 'm5', 'm3']
  );
});

test('buildModelPickerGroups: builds Favourites, Recent, and full list with live filtering & counts', () => {
  const options = [
    createModelOption('gemini', 'gemini-2.5-flash', 'Gemini'),
    createModelOption('gemini', 'gemini-2.5-pro', 'Gemini'),
    createModelOption('openai', 'gpt-4.1-mini', 'OpenAI'),
    createModelOption('openai', 'gpt-4o', 'OpenAI'),
  ];
  const favs: ModelFavoritesMap = {
    gemini: ['gemini-2.5-pro'],
  };
  const recents: RecentModelEntry[] = [
    { providerId: 'openai', model: 'gpt-4o', usedAt: 200 },
    { providerId: 'gemini', model: 'gemini-2.5-pro', usedAt: 150 },
    // Stale recent model not present in fetched list must be ignored
    { providerId: 'openai', model: 'deleted-model', usedAt: 100 },
  ];

  const allGroups = buildModelPickerGroups(options, favs, recents, '');
  assert.equal(allGroups.totalCount, 4);
  assert.equal(allGroups.totalMatches, 4);
  assert.deepEqual(
    allGroups.favorites.map((m) => m.id),
    ['gemini-2.5-pro']
  );
  // Recent keeps only valid options in recency order
  assert.deepEqual(
    allGroups.recent.map((m) => m.id),
    ['gpt-4o', 'gemini-2.5-pro']
  );
  assert.equal(allGroups.all.length, 4);

  // Filtered query narrows all three groups consistently
  const filtered = buildModelPickerGroups(options, favs, recents, 'PRO');
  assert.equal(filtered.totalCount, 4);
  assert.equal(filtered.totalMatches, 1);
  assert.deepEqual(
    filtered.favorites.map((m) => m.id),
    ['gemini-2.5-pro']
  );
  assert.deepEqual(
    filtered.recent.map((m) => m.id),
    ['gemini-2.5-pro']
  );
  assert.deepEqual(
    filtered.all.map((m) => m.id),
    ['gemini-2.5-pro']
  );

  // Non-matching query produces empty groups and zero totalMatches
  const empty = buildModelPickerGroups(options, favs, recents, 'nonexistent-xyz');
  assert.equal(empty.totalCount, 4);
  assert.equal(empty.totalMatches, 0);
  assert.equal(empty.favorites.length, 0);
  assert.equal(empty.recent.length, 0);
  assert.equal(empty.all.length, 0);
});
