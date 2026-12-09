import { IDK_MESSAGE, OUT_OF_SCOPE_MESSAGE } from '../../shared/constants.js';
import type { AgentStateType } from '../state.js';

// Fixed text, no LLM call: "restricted" and "missing" always look exactly the same.

export function refuseNode() {
  return (): Partial<AgentStateType> => ({
    answer: OUT_OF_SCOPE_MESSAGE,
    citations: [],
    outcome: 'refused',
    path: ['refuse'],
  });
}

export function idkNode() {
  return (): Partial<AgentStateType> => ({
    answer: IDK_MESSAGE,
    citations: [],
    outcome: 'idk',
    path: ['idk'],
  });
}

export function doneNode() {
  return (): Partial<AgentStateType> => ({ outcome: 'answered', path: ['done'] });
}
