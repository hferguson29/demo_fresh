/**
 * Constants for the MOTCO Notification Service Lambda architecture.
 * Replaces hardcoded values from the legacy on-premise service.
 */

// Notification types corresponding to JDDE shipment lifecycle events
const NOTIFICATION_TYPES = {
  MANIFEST_READY: {
    description: 'CMOS has completed cargo manifest for a vessel load',
    priority: 'HIGH',
  },
  SHIPMENT_DEPARTED: {
    description: 'Vessel has departed port with cargo',
    priority: 'HIGH',
  },
  SHIPMENT_DELAYED: {
    description: 'Delay detected — weather, mechanical, port congestion, or contested conditions',
    priority: 'CRITICAL',
  },
  RFID_SCAN_EVENT: {
    description: 'RFID interrogator has read a tag at a checkpoint',
    priority: 'NORMAL',
  },
  SUSTAINMENT_REQUEST: {
    description: 'Forward-deployed unit has requested resupply',
    priority: 'HIGH',
  },
  DIVERSION_ALERT: {
    description: 'Shipment rerouted due to contested port, threat, or priority change',
    priority: 'CRITICAL',
  },
};

const VALID_NOTIFICATION_TYPES = Object.keys(NOTIFICATION_TYPES);

// DynamoDB table names (injected via environment variables)
const EVENTS_TABLE = process.env.EVENTS_TABLE || 'motco-events';
const SUBSCRIBERS_TABLE = process.env.SUBSCRIBERS_TABLE || 'motco-subscribers';

// SNS topic ARN prefix (injected via environment variables)
const SNS_TOPIC_ARN_PREFIX = process.env.SNS_TOPIC_ARN_PREFIX || '';

// TTL duration: 90 days in seconds
const TTL_DURATION_SECONDS = 90 * 24 * 60 * 60;

// Service metadata
const SERVICE_NAME = 'MOTCO Notification Service';
const SERVICE_VERSION = '2.0.0';
const ARCHITECTURE = 'AWS_LAMBDA / SNS_SQS / DYNAMODB';

module.exports = {
  NOTIFICATION_TYPES,
  VALID_NOTIFICATION_TYPES,
  EVENTS_TABLE,
  SUBSCRIBERS_TABLE,
  SNS_TOPIC_ARN_PREFIX,
  TTL_DURATION_SECONDS,
  SERVICE_NAME,
  SERVICE_VERSION,
  ARCHITECTURE,
};
