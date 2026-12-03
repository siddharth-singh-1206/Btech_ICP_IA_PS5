import { createSocketClient } from '../../../services/api.js';

export function connectCaptainSocket() {
  return createSocketClient();
}
