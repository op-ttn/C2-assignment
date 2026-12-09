// Fixed messages. They never contain the requested ID, title, team or any document text,
// so "restricted" and "missing" are indistinguishable to the caller.
export const IDK_MESSAGE =
  "I don't know. I could not find this in the documents available to you.";

export const NOT_FOUND_MESSAGE = 'Not found. No matching content is available to you.';

export const OUT_OF_SCOPE_MESSAGE =
  'I can only answer questions about company policies and documents available to your team.';

export const UNAUTHORIZED_BODY = { error: 'unauthorized' } as const;

export const MAX_QUESTION_LENGTH = 1000;
