/**
 * Health Check Lambda Function
 *
 * Handles: GET /api/health
 *
 * Replaces the legacy health check that only confirmed the process was running.
 * This version reports the serverless architecture status and checks DynamoDB
 * connectivity.
 */

const { DynamoDBClient, DescribeTableCommand } = require('@aws-sdk/client-dynamodb');
const {
  SERVICE_NAME,
  SERVICE_VERSION,
  ARCHITECTURE,
  EVENTS_TABLE,
  SUBSCRIBERS_TABLE,
} = require('../shared/constants');
const { buildResponse } = require('../shared/validation');

const dynamoClient = new DynamoDBClient({});

async function handler() {
  let dynamoStatus = 'UNKNOWN';
  let eventsCount = 0;

  try {
    const result = await dynamoClient.send(
      new DescribeTableCommand({ TableName: EVENTS_TABLE })
    );
    dynamoStatus = result.Table.TableStatus;
    eventsCount = result.Table.ItemCount || 0;
  } catch (err) {
    dynamoStatus = `ERROR: ${err.message}`;
  }

  return buildResponse(200, {
    status: 'OK',
    service: SERVICE_NAME,
    version: SERVICE_VERSION,
    architecture: ARCHITECTURE,
    dynamodb: {
      eventsTable: EVENTS_TABLE,
      subscribersTable: SUBSCRIBERS_TABLE,
      status: dynamoStatus,
      approximateEventCount: eventsCount,
    },
    capabilities: [
      'Event persistence in DynamoDB with 90-day TTL',
      'SNS fan-out to all subscribed systems',
      'SQS retry with exponential backoff',
      'Dead letter queue for permanently failed deliveries',
      'CloudWatch alerting on DLQ depth',
      'Independent function deployment',
      'Auto-scaling via Lambda concurrency',
    ],
  });
}

module.exports = { handler };
