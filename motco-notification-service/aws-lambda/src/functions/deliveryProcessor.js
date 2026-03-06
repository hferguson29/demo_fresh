/**
 * Delivery Processor Lambda Function
 *
 * Triggered by: SQS queues (one per downstream system)
 *
 * Replaces the synchronous HTTP delivery loop from the legacy service.
 *
 * This function:
 * 1. Receives messages from an SQS queue (automatically retried by SQS)
 * 2. Delivers the notification to the downstream system endpoint
 * 3. Updates the delivery report in DynamoDB
 *
 * If delivery fails, SQS will automatically retry (up to maxReceiveCount=3)
 * with the visibility timeout providing exponential backoff. After all retries
 * are exhausted, the message moves to the dead letter queue.
 *
 * This solves the legacy problems of:
 * - No retry logic → SQS automatic retry with backoff
 * - Synchronous blocking → parallel async processing
 * - No dead letter handling → DLQ captures permanently failed messages
 */

const https = require('https');
const http = require('http');
const { URL } = require('url');
const { updateEventDeliveryReport } = require('../shared/dynamodb');

// Subscriber endpoint configuration (injected via environment variable)
const SUBSCRIBER_ENDPOINTS = JSON.parse(process.env.SUBSCRIBER_ENDPOINTS || '{}');

// The queue name tells us which subscriber this processor serves
const SUBSCRIBER_ID = process.env.SUBSCRIBER_ID || 'UNKNOWN';

async function handler(event) {
  const results = [];

  for (const record of event.Records) {
    try {
      // Parse the SNS message wrapped in SQS
      const snsMessage = JSON.parse(record.body);
      const notificationEvent = JSON.parse(snsMessage.Message);

      console.log(
        `Processing delivery: ${notificationEvent.type} (TCN: ${notificationEvent.tcn}) -> ${SUBSCRIBER_ID}`
      );

      // Get subscriber endpoint configuration
      const subscriberConfig = SUBSCRIBER_ENDPOINTS[SUBSCRIBER_ID];

      if (!subscriberConfig) {
        console.error(`No endpoint configured for subscriber: ${SUBSCRIBER_ID}`);
        // Update DynamoDB delivery report
        await updateEventDeliveryReport(
          notificationEvent.eventId,
          SUBSCRIBER_ID,
          'FAILED',
          `No endpoint configured for subscriber: ${SUBSCRIBER_ID}`
        );
        // Don't throw — this is a config issue, not a transient failure
        results.push({ eventId: notificationEvent.eventId, status: 'FAILED' });
        continue;
      }

      // Deliver to downstream system
      await deliverToEndpoint(subscriberConfig.endpoint, notificationEvent, subscriberConfig.timeout || 5000);

      // Update delivery report in DynamoDB
      await updateEventDeliveryReport(
        notificationEvent.eventId,
        SUBSCRIBER_ID,
        'SUCCESS',
        null
      );

      console.log(`Successfully delivered to ${SUBSCRIBER_ID}`);
      results.push({ eventId: notificationEvent.eventId, status: 'SUCCESS' });
    } catch (err) {
      console.error(`Delivery failed for ${SUBSCRIBER_ID}: ${err.message}`);

      // Try to update delivery report
      try {
        const snsMessage = JSON.parse(record.body);
        const notificationEvent = JSON.parse(snsMessage.Message);
        await updateEventDeliveryReport(
          notificationEvent.eventId,
          SUBSCRIBER_ID,
          'FAILED',
          err.message
        );
      } catch (updateErr) {
        console.error(`Failed to update delivery report: ${updateErr.message}`);
      }

      // Throw to trigger SQS retry (message becomes visible again after visibility timeout)
      throw err;
    }
  }

  return { results };
}

/**
 * Deliver notification payload to a downstream system endpoint.
 * Uses the same HTTP delivery mechanism as the legacy service.
 */
function deliverToEndpoint(endpoint, payload, timeout) {
  return new Promise((resolve, reject) => {
    const url = new URL(endpoint);
    const transport = url.protocol === 'https:' ? https : http;

    const postData = JSON.stringify(payload);

    const options = {
      hostname: url.hostname,
      port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: url.pathname,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(postData),
        'X-Source-System': 'MOTCO-NOTIFICATION-SERVICE',
        'X-Correlation-Id': payload.eventId || payload.id,
      },
      timeout,
    };

    const req = transport.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve({ status: res.statusCode, body: data });
        } else {
          reject(new Error(`HTTP ${res.statusCode} from ${url.hostname}:${url.port}`));
        }
      });
    });

    req.on('timeout', () => {
      req.destroy();
      reject(new Error(`Timeout after ${timeout}ms to ${url.hostname}:${url.port}`));
    });

    req.on('error', (err) => {
      reject(new Error(`Connection failed to ${url.hostname}:${url.port}: ${err.message}`));
    });

    req.write(postData);
    req.end();
  });
}

module.exports = { handler, deliverToEndpoint };
