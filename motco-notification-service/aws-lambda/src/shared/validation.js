/**
 * Input validation utilities for the MOTCO Notification Service.
 * Centralizes validation logic used across Lambda functions.
 */

const { VALID_NOTIFICATION_TYPES } = require('./constants');

/**
 * Validate an incoming event payload from POST /events.
 * Returns { valid: true } or { valid: false, errors: [...] }
 */
function validateEventPayload(body) {
  const errors = [];

  if (!body) {
    return { valid: false, errors: ['Request body is required'] };
  }

  if (!body.type) {
    errors.push('type is required');
  } else if (!VALID_NOTIFICATION_TYPES.includes(body.type)) {
    errors.push(`Invalid notification type: ${body.type}. Valid types: ${VALID_NOTIFICATION_TYPES.join(', ')}`);
  }

  if (!body.tcn) {
    errors.push('Transportation Control Number (tcn) is required');
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return { valid: true };
}

/**
 * Validate a subscriber registration payload from POST /subscribe.
 * Returns { valid: true } or { valid: false, errors: [...] }
 */
function validateSubscriberPayload(body) {
  const errors = [];

  if (!body) {
    return { valid: false, errors: ['Request body is required'] };
  }

  if (!body.name) {
    errors.push('name is required');
  }

  if (!body.endpoint) {
    errors.push('endpoint is required');
  }

  if (body.eventTypes && !Array.isArray(body.eventTypes)) {
    errors.push('eventTypes must be an array');
  }

  if (body.eventTypes && Array.isArray(body.eventTypes)) {
    const invalidTypes = body.eventTypes.filter(
      (t) => !VALID_NOTIFICATION_TYPES.includes(t)
    );
    if (invalidTypes.length > 0) {
      errors.push(`Invalid event types: ${invalidTypes.join(', ')}`);
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return { valid: true };
}

/**
 * Build a standard API Gateway response.
 */
function buildResponse(statusCode, body) {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
    },
    body: JSON.stringify(body),
  };
}

module.exports = {
  validateEventPayload,
  validateSubscriberPayload,
  buildResponse,
};
