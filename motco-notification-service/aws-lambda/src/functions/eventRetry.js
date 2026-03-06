/**
 * Event Retry Lambda Function
 *
 * Handles: POST /api/events/:id/retry
 *
 * Replaces the legacy manual retry mechanism that sequentially re-attempted
 * HTTP calls to failed subscribers.
 *
 * New flow:
 * 1. Look up the event in DynamoDB
 * 2. Republish the event to its SNS topic
 * 3. SNS fans out to all subscribed SQS queues for redelivery
 *
 * This is significantly more robust than the legacy approach because:
 * - SQS provides automatic retry with exponential backoff
 * - Failed messages land in DLQ for investigation
 * - No manual intervention required for transient failures
 */

const { getEvent, updateEventStatus } = require('../shared/dynamodb');
const { publishEvent } = require('../shared/sns');
const { buildResponse } = require('../shared/validation');

async function handler(event) {
  try {
    const pathParameters = event.pathParameters || {};
    const eventId = pathParameters.id;

    if (!eventId) {
      return buildResponse(400, { error: 'Event ID is required' });
    }

    // Look up the event in DynamoDB
    const eventRecord = await getEvent(eventId);

    if (!eventRecord) {
      return buildResponse(404, { error: 'Event not found' });
    }

    // Republish to SNS for fan-out redelivery
    const publishResult = await publishEvent({
      id: eventRecord.eventId,
      type: eventRecord.type,
      tcn: eventRecord.tcn,
      sourceSystem: eventRecord.sourceSystem,
      sourceLocation: eventRecord.sourceLocation,
      priority: eventRecord.priority,
      payload: eventRecord.payload,
      createdAt: eventRecord.createdAt,
    });

    // Update event status
    await updateEventStatus(eventId, 'RETRIED');

    return buildResponse(200, {
      eventId: eventRecord.eventId,
      status: 'RETRIED',
      delivery: {
        method: 'SNS_FANOUT',
        messageId: publishResult.messageId,
        topicArn: publishResult.topicArn,
        note: 'Event republished to SNS. All subscribed queues will receive the message for redelivery.',
      },
    });
  } catch (err) {
    console.error('Error retrying event:', err);
    return buildResponse(500, { error: 'Internal server error' });
  }
}

module.exports = { handler };
