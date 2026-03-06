/**
 * Dead Letter Queue Processor Lambda Function
 *
 * Triggered by: DLQ (one per subscriber queue)
 *
 * This function handles messages that have permanently failed delivery
 * after exhausting all SQS retry attempts (maxReceiveCount=3).
 *
 * It:
 * 1. Logs the permanently failed delivery for audit/investigation
 * 2. Updates the delivery report in DynamoDB with PERMANENTLY_FAILED status
 * 3. Publishes a CloudWatch metric for alerting
 *
 * This solves the legacy problem where failed notifications were silently
 * lost with no visibility or alerting mechanism.
 */

const { CloudWatchClient, PutMetricDataCommand } = require('@aws-sdk/client-cloudwatch');
const { updateEventDeliveryReport } = require('../shared/dynamodb');

const cloudwatchClient = new CloudWatchClient({});
const SUBSCRIBER_ID = process.env.SUBSCRIBER_ID || 'UNKNOWN';

async function handler(event) {
  const results = [];

  for (const record of event.Records) {
    try {
      // Parse the SNS message wrapped in SQS
      const snsMessage = JSON.parse(record.body);
      const notificationEvent = JSON.parse(snsMessage.Message);

      console.error(
        `PERMANENTLY FAILED DELIVERY: ${notificationEvent.type} ` +
        `(EventId: ${notificationEvent.eventId}, TCN: ${notificationEvent.tcn}) ` +
        `-> ${SUBSCRIBER_ID}`
      );

      console.error('Full event payload:', JSON.stringify(notificationEvent, null, 2));

      // Update delivery report in DynamoDB
      await updateEventDeliveryReport(
        notificationEvent.eventId,
        SUBSCRIBER_ID,
        'PERMANENTLY_FAILED',
        `Message exhausted all retry attempts for subscriber ${SUBSCRIBER_ID}`
      );

      // Publish CloudWatch metric for alerting
      await publishDlqMetric(notificationEvent);

      results.push({
        eventId: notificationEvent.eventId,
        subscriberId: SUBSCRIBER_ID,
        status: 'PERMANENTLY_FAILED',
      });
    } catch (err) {
      console.error(`Error processing DLQ message: ${err.message}`);
      console.error('Raw record body:', record.body);

      // Still try to publish metric even if parsing fails
      try {
        await publishDlqMetric({ type: 'UNKNOWN' });
      } catch (metricErr) {
        console.error(`Failed to publish DLQ metric: ${metricErr.message}`);
      }

      results.push({
        subscriberId: SUBSCRIBER_ID,
        status: 'PROCESSING_ERROR',
        error: err.message,
      });
    }
  }

  return { results };
}

/**
 * Publish a CloudWatch custom metric for DLQ depth monitoring.
 * This enables CloudWatch alarms to alert operators when messages
 * are landing in the DLQ.
 */
async function publishDlqMetric(notificationEvent) {
  const params = {
    Namespace: 'MOTCO/NotificationService',
    MetricData: [
      {
        MetricName: 'DLQMessageCount',
        Dimensions: [
          {
            Name: 'SubscriberId',
            Value: SUBSCRIBER_ID,
          },
          {
            Name: 'EventType',
            Value: notificationEvent.type || 'UNKNOWN',
          },
        ],
        Value: 1,
        Unit: 'Count',
        Timestamp: new Date(),
      },
    ],
  };

  await cloudwatchClient.send(new PutMetricDataCommand(params));
}

module.exports = { handler };
