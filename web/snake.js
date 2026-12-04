// The rules of the game. Used by index.html and by snake.test.js.
const SIZE = 20; // The board is SIZE x SIZE cells.
const MOVES = { UP: [0, -1], DOWN: [0, 1], LEFT: [-1, 0], RIGHT: [1, 0] };

const sameCell = (a, b) => a[0] === b[0] && a[1] === b[1];

// Picks a random free cell. Returns undefined when the snake fills the board.
function placeFood(snake) {
  const free = [];
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      if (!snake.some((cell) => sameCell(cell, [x, y]))) free.push([x, y]);
    }
  }
  return free[Math.floor(Math.random() * free.length)];
}

function newGame() {
  const snake = [[10, 10], [9, 10], [8, 10]]; // The head is first.
  return { snake, direction: 'RIGHT', food: placeFood(snake), score: 0, over: false };
}

// Moves the snake one cell in the wanted direction.
function step(game, wanted) {
  const [oldX, oldY] = MOVES[game.direction];
  const [newX, newY] = MOVES[wanted];
  const reverses = newX === -oldX && newY === -oldY;
  if (!reverses) game.direction = wanted;

  const [moveX, moveY] = MOVES[game.direction];
  const head = [game.snake[0][0] + moveX, game.snake[0][1] + moveY];
  const eats = sameCell(head, game.food);
  const body = eats ? game.snake : game.snake.slice(0, -1); // The tail moves away unless it eats.

  const hitsWall = head.some((position) => position < 0 || position >= SIZE);
  if (hitsWall || body.some((cell) => sameCell(cell, head))) {
    game.over = true;
    return;
  }

  game.snake = [head, ...body];
  if (eats) {
    game.score++;
    game.food = placeFood(game.snake);
    if (!game.food) game.over = true; // The board is full.
  }
}

if (typeof module !== 'undefined') module.exports = { SIZE, newGame, step };
