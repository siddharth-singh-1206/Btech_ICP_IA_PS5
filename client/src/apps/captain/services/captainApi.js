import api from '../../../services/api.js';

function data(request) {
  return request.then((response) => response.data);
}

export const captainApi = {
  onboard: (profile) => data(api.post('/captains/onboard', profile)),
  me: () => data(api.get('/captains/me')),
  setAvailability: (isOnline) => data(api.patch('/captains/availability', { isOnline })),
  ride: (rideId) => data(api.get(`/rides/${encodeURIComponent(rideId)}`)),
  start: (rideId, otp) => data(api.post(`/rides/${encodeURIComponent(rideId)}/verify-otp`, { otp })),
  complete: (rideId) => data(api.post(`/rides/${encodeURIComponent(rideId)}/complete`)),
};
