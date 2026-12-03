const MAX_DOCUMENT_DATA_URL_LENGTH = 900_000;
const allowedDocumentTypes = new Set(['image/jpeg', 'image/png', 'application/pdf']);

export function validateOnboarding(input = {}) {
  const errors = {};

  for (const field of ['vehicleNumber', 'vehicleModel', 'vehicleColour']) {
    if (typeof input[field] !== 'string' || !input[field].trim()) {
      errors[field] = 'This field is required.';
    }
  }

  const document = input.drivingLicence;
  if (
    !document ||
    typeof document.dataUrl !== 'string' ||
    !allowedDocumentTypes.has(document.contentType) ||
    !document.dataUrl.startsWith(`data:${document.contentType};base64,`)
  ) {
    errors.drivingLicence = 'Upload a JPG, PNG, or PDF document.';
  } else if (document.dataUrl.length > MAX_DOCUMENT_DATA_URL_LENGTH) {
    errors.drivingLicence = 'Document must be 600 KB or smaller.';
  }

  return errors;
}

export function validateCoordinates(latitude, longitude) {
  return (
    typeof latitude === 'number' &&
    Number.isFinite(latitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    typeof longitude === 'number' &&
    Number.isFinite(longitude) &&
    longitude >= -180 &&
    longitude <= 180
  );
}
