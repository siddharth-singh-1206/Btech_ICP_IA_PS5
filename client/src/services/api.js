import axios from 'axios';
import { io } from 'socket.io-client';

const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';
const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || 'http://localhost:5000';

const TOKEN_KEY = 'rapido_lite_token';
const USER_KEY = 'rapido_lite_user';

export const api = axios.create({
  baseURL: API_BASE_URL,
  headers: { 'Content-Type': 'application/json' },
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem(TOKEN_KEY);
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response.data,
  (error) => {
    const payload = error.response?.data;
    const message = payload?.error?.message || error.message || 'Request failed';
    const code = payload?.error?.code || 'NETWORK_ERROR';
    const err = new Error(message);
    err.code = code;
    err.status = error.response?.status;
    return Promise.reject(err);
  }
);

export function setAuthSession(token, user) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearAuthSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

export function getAuthToken() {
  return localStorage.getItem(TOKEN_KEY);
}

export function getStoredUser() {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function createSocketClient(token = getAuthToken()) {
  return io(SOCKET_URL, {
    auth: { token },
    autoConnect: Boolean(token),
  });
}

export const authApi = {
  register: (payload) => api.post('/auth/register', payload),
  login: (payload) => api.post('/auth/login', payload),
  me: () => api.get('/auth/me'),
};

export const dispatchApi = {
  startDispatch: (rideId) => api.post(`/dispatch/rides/${rideId}/start`),
  getStatus: (rideId) => api.get(`/dispatch/rides/${rideId}/status`),
  acceptOffer: (offerId) => api.post(`/dispatch/offers/${offerId}/accept`),
  declineOffer: (offerId) => api.post(`/dispatch/offers/${offerId}/decline`),
  createMockRide: (payload) => api.post('/dispatch/mock-ride', payload),
};

export default api;
