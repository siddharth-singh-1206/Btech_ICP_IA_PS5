import { createSocketClient } from '../../../services/api.js';

export function connectAdminSocket() {
  return createSocketClient();
}
