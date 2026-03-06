/**
 * DynamoDB client and helper functions.
 * Replaces the in-memory event store from the legacy service.
 *
 * Provides persistent storage with:
 * - Automatic TTL cleanup after 90 days
 * - GSI queries by notification type and TCN
 * - Point-in-time recovery capability
 */

const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const {
  DynamoDBDocumentClient,
  PutCommand,
  GetCommand,
  QueryCommand,
  UpdateCommand,
  DeleteCommand,
  ScanCommand,
} = require('@aws-sdk/lib-dynamodb');
const { EVENTS_TABLE, SUBSCRIBERS_TABLE, TTL_DURATION_SECONDS } = require('./constants');

const client = new DynamoDBClient({});
const docClient = DynamoDBDocumentClient.from(client, {
  marshallOptions: { removeUndefinedValues: true },
});

// ─── Event Operations ───

async function storeEvent(event) {
  const ttl = Math.floor(Date.now() / 1000) + TTL_DURATION_SECONDS;

  const item = {
    eventId: event.id,
    type: event.type,
    tcn: event.tcn,
    sourceSystem: event.sourceSystem,
    sourceLocation: event.sourceLocation,
    priority: event.priority,
    payload: event.payload,
    createdAt: event.createdAt,
    deliveryReport: event.deliveryReport || {},
    status: 'PUBLISHED',
    ttl,
  };

  await docClient.send(
    new PutCommand({
      TableName: EVENTS_TABLE,
      Item: item,
    })
  );

  return item;
}

async function getEvent(eventId) {
  const result = await docClient.send(
    new GetCommand({
      TableName: EVENTS_TABLE,
      Key: { eventId },
    })
  );

  return result.Item || null;
}

async function listEvents({ type, limit = 50 } = {}) {
  if (type) {
    // Use the GSI on type + createdAt
    const result = await docClient.send(
      new QueryCommand({
        TableName: EVENTS_TABLE,
        IndexName: 'type-createdAt-index',
        KeyConditionExpression: '#type = :type',
        ExpressionAttributeNames: { '#type': 'type' },
        ExpressionAttributeValues: { ':type': type },
        ScanIndexForward: false, // descending by createdAt
        Limit: limit,
      })
    );
    return result.Items || [];
  }

  // No type filter — scan with limit (sorted client-side)
  const result = await docClient.send(
    new ScanCommand({
      TableName: EVENTS_TABLE,
      Limit: limit,
    })
  );

  const items = result.Items || [];
  items.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  return items;
}

async function updateEventStatus(eventId, status) {
  await docClient.send(
    new UpdateCommand({
      TableName: EVENTS_TABLE,
      Key: { eventId },
      UpdateExpression: 'SET #status = :status',
      ExpressionAttributeNames: { '#status': 'status' },
      ExpressionAttributeValues: { ':status': status },
    })
  );
}

async function updateEventDeliveryReport(eventId, subscriberId, deliveryStatus, error) {
  const timestamp = new Date().toISOString();

  await docClient.send(
    new UpdateCommand({
      TableName: EVENTS_TABLE,
      Key: { eventId },
      UpdateExpression: 'SET deliveryReport.#sub = :report',
      ExpressionAttributeNames: { '#sub': subscriberId },
      ExpressionAttributeValues: {
        ':report': {
          status: deliveryStatus,
          timestamp,
          error: error || null,
        },
      },
    })
  );
}

// ─── Subscriber Operations ───

async function storeSubscriber(subscriber) {
  await docClient.send(
    new PutCommand({
      TableName: SUBSCRIBERS_TABLE,
      Item: subscriber,
    })
  );

  return subscriber;
}

async function getSubscriber(subscriberId) {
  const result = await docClient.send(
    new GetCommand({
      TableName: SUBSCRIBERS_TABLE,
      Key: { subscriberId },
    })
  );

  return result.Item || null;
}

async function deleteSubscriber(subscriberId) {
  await docClient.send(
    new DeleteCommand({
      TableName: SUBSCRIBERS_TABLE,
      Key: { subscriberId },
    })
  );
}

async function listSubscribers() {
  const result = await docClient.send(
    new ScanCommand({
      TableName: SUBSCRIBERS_TABLE,
    })
  );

  return result.Items || [];
}

module.exports = {
  docClient,
  storeEvent,
  getEvent,
  listEvents,
  updateEventStatus,
  updateEventDeliveryReport,
  storeSubscriber,
  getSubscriber,
  deleteSubscriber,
  listSubscribers,
};
