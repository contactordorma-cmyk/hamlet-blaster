import './style.css';
import { Game } from './game/Game';
import type { Mode } from './quiz/session';

const game = new Game();
const params = new URLSearchParams(location.search);
const q = params.get('q');
if (q) {
  // e.g. http://localhost:5173/?q=68,39,65  — jump straight to specific questions with the mouse
  game.debugStart(q.split(',').map(Number), (params.get('mode') as Mode) || 'study');
} else {
  game.showTitle();
}
(window as unknown as { game: Game }).game = game;
