// Checks the rules of the game. Run: node --test
const test = require('node:test');
const assert = require('node:assert');
const { SIZE, newGame, step } = require('./snake.js');

test('moves one cell and keeps its length', () => {
  const game = newGame();
  game.food = [0, 0];
  step(game, 'RIGHT');
  assert.deepStrictEqual(game.snake, [[11, 10], [10, 10], [9, 10]]);
  assert.strictEqual(game.over, false);
});

test('turns, but cannot reverse into itself', () => {
  const game = newGame();
  game.food = [0, 0];
  step(game, 'LEFT');
  assert.deepStrictEqual(game.snake[0], [11, 10]);
  step(game, 'UP');
  assert.deepStrictEqual(game.snake[0], [11, 9]);
});

test('grows, scores and gets new food when it eats', () => {
  const game = newGame();
  game.food = [11, 10];
  step(game, 'RIGHT');
  assert.strictEqual(game.score, 1);
  assert.strictEqual(game.snake.length, 4);
  assert.ok(!game.snake.some(([x, y]) => x === game.food[0] && y === game.food[1]));
});

test('loses at the wall', () => {
  const game = newGame();
  game.food = [0, 0];
  for (let i = 0; i < SIZE; i++) step(game, 'RIGHT');
  assert.strictEqual(game.over, true);
  assert.deepStrictEqual(game.snake[0], [SIZE - 1, 10]);
});

test('loses when it hits itself', () => {
  const game = newGame();
  game.food = [0, 0];
  game.snake = [[10, 10], [9, 10], [8, 10], [7, 10], [6, 10]];
  for (const direction of ['DOWN', 'LEFT', 'UP']) step(game, direction);
  assert.strictEqual(game.over, true);
});

test('may move into the cell its tail is leaving', () => {
  const game = newGame();
  game.food = [0, 0];
  game.snake = [[10, 10], [9, 10], [9, 11], [10, 11]];
  step(game, 'DOWN');
  assert.strictEqual(game.over, false);
});

test('ends when the board is full', () => {
  const game = newGame();
  const cells = [];
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) cells.push([x, y]);
  game.snake = [[1, 0], ...cells.filter(([x, y]) => !(y === 0 && x < 3))];
  game.snake.push([0, 0]);
  game.food = [2, 0];
  step(game, 'RIGHT');
  assert.strictEqual(game.score, 1);
  assert.strictEqual(game.over, true);
});
