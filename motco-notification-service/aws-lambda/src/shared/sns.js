/**
 * SNS client for publishing events to notification topics.
 * Replaces the synchronous point-to-point delivery from the legacy service.
 *
 * Each notification type has its own SNS topic, enabling:
 * - Fan-out to multiple SQS queues (one per downstream system)
 * - Decoupled subscriber management
 * - No code changes needed to add new consumers
 */

const { SNSClient, PublishCommand } = require('@aws-sdk/client-sns');
const { SNS_TOPIC_ARN_PREFIX } = require('./constants');

const snsClient = new SNSClient({});

/**
 * Get the SNS topic ARN for a given notification type.
 * Topic ARNs follow the pattern: {prefix}-{type}
 * e.g., arn:aws:sns:us-east-1:123456789:motco-MANIFEST_READY
 */
function getTopicArn(notificationType) {
  return `${SNS_TOPIC_ARN_PREFIX}-${notificationType}`;
}

/**
 * Publish an event to the appropriate SNS topic.
 * This replaces the synchronous HTTP delivery loop in the legacy service.
 *
 * SNS will fan out the message to all subscribed SQS queues automatically,
 * providing parallel, asynchronous delivery with built-in retry.
 */
async function publishEvent(event) {
  const topicArn = getTopicArn(event.type);

  const message = {
    eventId: event.id || event.eventId,
    type: event.type,
    tcn: event.tcn,
    sourceSystem: event.sourceSystem,
    sourceLocation: event.sourceLocation,
    priority: event.priority,
    payload: event.payload,
    createdAt: event.createdAt,
  };

  const params = {
    TopicArn: topicArn,
    Message: JSON.stringify(message),
    MessageAttributes: {
      eventType: {
        DataType: 'String',
        StringValue: event.type,
      },
      priority: {
        DataType: 'String',
        StringValue: event.priority,
      },
      tcn: {
        DataType: 'String',
        StringValue: event.tcn,
      },
    },
  };

  const result = await snsClient.send(new PublishCommand(params));

  return {
    messageId: result.MessageId,
    topicArn,
  };
}

module.exports = {
  snsClient,
  getTopicArn,
  publishEvent,
};
