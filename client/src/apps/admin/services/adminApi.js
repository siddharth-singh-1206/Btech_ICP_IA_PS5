import api from '../../../services/api.js';

function data(request) {
  return request.then((response) => response.data);
}

export const adminApi = {
  stats: () => data(api.get('/admin/stats')),
  live: (status) => data(api.get('/admin/live', { params: status ? { status } : {} })),
  captains: (approvalStatus) => data(api.get('/admin/captains', {
    params: approvalStatus ? { approvalStatus } : {},
  })),
  captainDetail: (id) => data(api.get(`/admin/captains/${encodeURIComponent(id)}`)),
  updateApproval: (id, approvalStatus, rejectionReason) => data(
    api.patch(`/admin/captains/${encodeURIComponent(id)}/approval`, {
      approvalStatus,
      ...(rejectionReason ? { rejectionReason } : {}),
    })
  ),
  setBlocked: (id, blocked) => data(
    api.patch(`/admin/captains/${encodeURIComponent(id)}/block`, { blocked })
  ),
  settings: () => data(api.get('/admin/settings')),
  updateSettings: (settings) => data(api.patch('/admin/settings', settings)),
  sosIncidents: () => data(api.get('/admin/sos')),
  disputes: () => data(api.get('/admin/disputes')),
  refundDispute: (rideId, amount) => data(
    api.post(`/admin/disputes/${encodeURIComponent(rideId)}/refund`, amount ? { amount } : {})
  ),
};
