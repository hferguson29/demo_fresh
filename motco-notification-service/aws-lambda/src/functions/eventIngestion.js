/**
 * Event Ingestion Lambda Function
 *
 * Handles: POST /api/events
 *
 * Replaces the legacy synchronous event ingestion that stored events in-memory
 * and delivered notifications via blocking HTTP calls.
 *
 * New flow:
 * 1. Validate incoming event payload
 * 2. Store event in DynamoDB (persistent, with TTL)
 * 3. Publish to SNS topic for asynchronous fan-out
 * 4. Return event ID and publish confirmation
 *
 * SNS handles delivery to all subscribed SQS queues automatically,
 * replacing the sequential HTTP delivery loop.
 */

const { v4: uuidv4 } = require('uuid');
const { NOTIFICATION_TYPES } = require('../shared/constants');
const { storeEvent } = require('../shared/dynamodb');
const { publishEvent } = require('../shared/sns');
const { validateEventPayload, buildResponse } = require('../shared/validation');

async function handler(event) {
  try {
    const body = typeof event.body === 'string' ? JSON.parse(event.body) : event.body;

    // Validate input
    const validation = validateEventPayload(body);
    if (!validation.valid) {
      return buildResponse(400, {
        error: 'Validation failed',
        details: validation.errors,
        validTypes: Object.keys(NOTIFICATION_TYPES),
      });
    }

    const { type, tcn, sourceSystem, sourceLocation, payload } = body;

    // Build the event object (same structure as legacy service)
    const notificationEvent = {
      id: uuidv4(),
      type,
      tcn,
      sourceSystem: sourceSystem || 'UNKNOWN',
      sourceLocation: sourceLocation || 'UNKNOWN',
      priority: NOTIFICATION_TYPES[type].priority,
      payload: payload || {},
      createdAt: new Date().toISOString(),
      deliveryReport: {},
    };

    // Store in DynamoDB (replaces in-memory store)
    await storeEvent(notificationEvent);

    // Publish to SNS topic (replaces synchronous HTTP delivery)
    const publishResult = await publishEvent(notificationEvent);

    return buildResponse(201, {
      id: notificationEvent.id,
      type: notificationEvent.type,
      tcn: notificationEvent.tcn,
      priority: notificationEvent.priority,
      createdAt: notificationEvent.createdAt,
      delivery: {
        method: 'SNS_FANOUT',
        messageId: publishResult.messageId,
        topicArn: publishResult.topicArn,
        note: 'Event published to SNS for asynchronous delivery to all subscribed systems',
      },
    });
  } catch (err) {
    console.error('Error processing event:', err);
    return buildResponse(500, { error: 'Internal server error' });
  }
}

module.exports = { handler };
