import api from '../../../services/api.js';

function data(request) {
  return request.then((response) => response.data);
}

export const captainApi = {
  onboard: (profile) => data(api.post('/captains/onboard', profile)),
  me: () => data(api.get('/captains/me')),
  pendingOffer: () => data(api.get('/captains/offers/pending')),
  earnings: () => data(api.get('/wallet/earnings')),
  setAvailability: (isOnline, location = null) =>
    data(
      api.patch('/captains/availability', {
        isOnline,
        ...(location
          ? {
              lat: location.latitude,
              lng: location.longitude,
              heading: location.heading || 0,
              speed: location.speed || 0,
            }
          : {}),
      })
    ),
  ride: (rideId) => data(api.get(`/rides/${encodeURIComponent(rideId)}`)),
  arrive: (rideId) => data(api.post(`/rides/${encodeURIComponent(rideId)}/arrive`)),
  start: (rideId, otp) => data(api.post(`/rides/${encodeURIComponent(rideId)}/verify-otp`, { otp })),
  complete: (rideId) => data(api.post(`/rides/${encodeURIComponent(rideId)}/complete`)),
};
